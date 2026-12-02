"""Reviews: who may review, edit and delete, and the rating kept on the event.

Rules come from brief section 6, permission rows from section 7.
"""

import asyncio
from datetime import timedelta
from typing import Any

import pytest
from bson import ObjectId
from httpx import AsyncClient
from pymongo.asynchronous.database import AsyncDatabase

from app.models.users import Role
from app.utils.time import utcnow
from tests.helpers import bearer, login, make_user
from tests.integration.test_events import OWNER, headers_for, make_event, past_times

type Db = AsyncDatabase[dict[str, Any]]

EMAILS = {
    "admin": "admin-caller@example.com",
    "owner": OWNER,
    "other": "organizer-caller@example.com",
    "attendee": "attendee-caller@example.com",
}


async def attend(db: Db, event: dict[str, Any], email: str, status: str = "confirmed") -> None:
    """A reservation as if made before the event, which the API would refuse now."""
    user = await db.users.find_one({"email": email})
    assert user is not None
    await db.reservations.insert_one(
        {
            "event_id": event["_id"],
            "user_id": user["_id"],
            "seats": 1,
            "status": status,
            "created_at": utcnow() - timedelta(days=5),
            "cancelled_at": None,
            "cancelled_by": None,
        }
    )


async def past_event(db: Db) -> dict[str, Any]:
    return await make_event(db, "published", **past_times())


async def guest_of(client: AsyncClient, db: Db, event: dict[str, Any], name: str) -> dict[str, str]:
    """Headers of a new attendee who was at `event`."""
    email = f"{name}@example.com"
    await make_user(db, email=email, role=Role.ATTENDEE, display_name=name)
    await attend(db, event, email)
    return bearer(await login(client, email))


async def review(
    client: AsyncClient,
    headers: dict[str, str],
    event: dict[str, Any],
    rating: int = 4,
    **body: Any,
) -> dict[str, Any]:
    response = await client.post(
        f"/events/{event['_id']}/reviews", json={"rating": rating, **body}, headers=headers
    )
    assert response.status_code == 201, response.text
    return response.json()


async def rating(client: AsyncClient, event: dict[str, Any]) -> tuple[float, int]:
    body = (await client.get(f"/events/{event['_id']}")).json()
    return body["rating_avg"], body["rating_count"]


# Create


async def test_a_review_is_stored_and_rates_the_event(client: AsyncClient, db: Db) -> None:
    event = await past_event(db)
    ana = await guest_of(client, db, event, "ana")
    marko = await guest_of(client, db, event, "marko")
    vera = await guest_of(client, db, event, "vera")

    body = await review(client, ana, event, 5, text="  Great sound.  ", user_id=str(ObjectId()))
    await review(client, marko, event, 4)
    await review(client, vera, event, 4)

    assert body["rating"] == 5
    assert body["text"] == "Great sound."
    assert body["event_id"] == str(event["_id"])
    assert body["author"]["display_name"] == "ana"
    assert set(body["author"]) == {"id", "display_name"}
    assert await rating(client, event) == (4.33, 3)


@pytest.mark.parametrize(
    ("who", "status"),
    [("admin", 201), ("owner", 403), ("other", 201), ("attendee", 201), ("anonymous", 401)],
)
async def test_review_permission_per_role(
    client: AsyncClient, db: Db, who: str, status: int
) -> None:
    event = await past_event(db)
    headers = await headers_for(client, db, who)
    if who in EMAILS:
        await attend(db, event, EMAILS[who])

    response = await client.post(
        f"/events/{event['_id']}/reviews", json={"rating": 5}, headers=headers
    )

    assert response.status_code == status
    if who == "owner":
        assert response.json()["code"] == "OWN_EVENT"
    assert await db.reviews.count_documents({}) == (1 if status == 201 else 0)


@pytest.mark.parametrize("reservation", [None, "cancelled"])
async def test_only_people_who_attended_can_review(
    client: AsyncClient, db: Db, reservation: str | None
) -> None:
    event = await past_event(db)
    headers = await headers_for(client, db, "attendee")
    if reservation:
        await attend(db, event, EMAILS["attendee"], reservation)

    response = await client.post(
        f"/events/{event['_id']}/reviews", json={"rating": 5}, headers=headers
    )

    assert response.status_code == 403
    assert response.json()["code"] == "NOT_ATTENDED"
    assert await rating(client, event) == (0, 0)


async def test_a_running_event_cannot_be_reviewed_yet(client: AsyncClient, db: Db) -> None:
    now = utcnow()
    event = await make_event(
        db, "published", starts_at=now - timedelta(hours=1), ends_at=now + timedelta(hours=1)
    )
    headers = await guest_of(client, db, event, "ana")

    response = await client.post(
        f"/events/{event['_id']}/reviews", json={"rating": 5}, headers=headers
    )

    assert response.status_code == 403
    assert response.json()["code"] == "EVENT_NOT_ENDED"


async def test_one_review_per_user_also_for_requests_at_once(client: AsyncClient, db: Db) -> None:
    event = await past_event(db)
    headers = await guest_of(client, db, event, "ana")

    responses = await asyncio.gather(
        *(
            client.post(f"/events/{event['_id']}/reviews", json={"rating": 5}, headers=headers)
            for _ in range(5)
        )
    )

    assert sorted(r.status_code for r in responses) == [201, 409, 409, 409, 409]
    assert {r.json()["code"] for r in responses if r.status_code == 409} == {"ALREADY_REVIEWED"}
    assert await rating(client, event) == (5, 1)


@pytest.mark.parametrize(
    "body",
    [{}, {"rating": 0}, {"rating": 6}, {"rating": 4.5}, {"rating": 5, "text": "x" * 2001}],
)
async def test_invalid_bodies(client: AsyncClient, db: Db, body: dict[str, Any]) -> None:
    event = await past_event(db)
    headers = await guest_of(client, db, event, "ana")

    response = await client.post(f"/events/{event['_id']}/reviews", json=body, headers=headers)

    assert response.status_code == 422


async def test_blank_text_is_stored_as_missing(client: AsyncClient, db: Db) -> None:
    event = await past_event(db)
    headers = await guest_of(client, db, event, "ana")

    assert (await review(client, headers, event, text="   "))["text"] is None


async def test_reviews_at_the_same_time_are_all_counted(client: AsyncClient, db: Db) -> None:
    event = await past_event(db)
    ratings = [1, 2, 3, 4, 5, 5, 5, 5]
    guests = [await guest_of(client, db, event, f"guest{i}") for i in range(len(ratings))]

    await asyncio.gather(
        *(review(client, guest, event, r) for guest, r in zip(guests, ratings, strict=True))
    )

    assert await rating(client, event) == (3.75, 8)


# Edit and delete


async def test_the_author_edits_and_the_rating_follows(client: AsyncClient, db: Db) -> None:
    event = await past_event(db)
    ana = await guest_of(client, db, event, "ana")
    await review(client, await guest_of(client, db, event, "marko"), event, 5)
    mine = await review(client, ana, event, 1, text="Too loud.")

    response = await client.put(f"/reviews/{mine['id']}", json={"rating": 4}, headers=ana)

    assert response.status_code == 200
    body = response.json()
    assert (body["rating"], body["text"]) == (4, None)
    assert body["created_at"] == mine["created_at"]
    assert body["updated_at"] > mine["updated_at"]
    assert await rating(client, event) == (4.5, 2)


async def test_the_author_deletes_and_may_review_again(client: AsyncClient, db: Db) -> None:
    event = await past_event(db)
    ana = await guest_of(client, db, event, "ana")
    mine = await review(client, ana, event, 2)

    assert (await client.delete(f"/reviews/{mine['id']}", headers=ana)).status_code == 204

    assert await rating(client, event) == (0, 0)
    assert (await client.delete(f"/reviews/{mine['id']}", headers=ana)).status_code == 404
    await review(client, ana, event, 3)
    assert await rating(client, event) == (3, 1)


# Someone else's review: only an admin may delete it, and nobody may edit it.
@pytest.mark.parametrize(
    ("who", "edit", "delete"),
    [
        ("admin", 403, 204),
        ("owner", 403, 403),
        ("other", 403, 403),
        ("attendee", 403, 403),
        ("anonymous", 401, 401),
    ],
)
async def test_someone_elses_review_per_role(
    client: AsyncClient, db: Db, who: str, edit: int, delete: int
) -> None:
    event = await past_event(db)
    theirs = await review(client, await guest_of(client, db, event, "ana"), event, 2)
    headers = await headers_for(client, db, who)
    url = f"/reviews/{theirs['id']}"

    edited = await client.put(url, json={"rating": 5}, headers=headers)
    assert edited.status_code == edit
    if edit == 403:
        assert edited.json()["code"] == "NOT_REVIEW_AUTHOR"
    assert await rating(client, event) == (2, 1)

    assert (await client.delete(url, headers=headers)).status_code == delete
    assert await rating(client, event) == ((0, 0) if delete == 204 else (2, 1))


# Matrix: "Edit/delete own comment or review" is every signed-in role.
@pytest.mark.parametrize("who", ["admin", "other", "attendee"])
async def test_own_review_per_role(client: AsyncClient, db: Db, who: str) -> None:
    event = await past_event(db)
    headers = await headers_for(client, db, who)
    await attend(db, event, EMAILS[who])
    url = f"/reviews/{(await review(client, headers, event))['id']}"

    assert (await client.put(url, json={"rating": 1}, headers=headers)).status_code == 200
    assert (await client.delete(url, headers=headers)).status_code == 204


async def test_unknown_and_invalid_ids(client: AsyncClient, db: Db) -> None:
    headers = await headers_for(client, db, "attendee")
    body = {"rating": 5}

    for review_id, status in ((ObjectId(), 404), ("nope", 400)):
        url = f"/reviews/{review_id}"
        assert (await client.put(url, json=body, headers=headers)).status_code == status
        assert (await client.delete(url, headers=headers)).status_code == status
        url = f"/events/{review_id}/reviews"
        assert (await client.post(url, json=body, headers=headers)).status_code == status
        assert (await client.get(url)).status_code == status


# Read


async def test_the_list_is_public_newest_first_and_paginated(client: AsyncClient, db: Db) -> None:
    event = await past_event(db)
    for name in ("ana", "marko", "vera"):
        await review(client, await guest_of(client, db, event, name), event)
    url = f"/events/{event['_id']}/reviews"

    first = (await client.get(url, params={"page_size": 2})).json()
    second = (await client.get(url, params={"page_size": 2, "page": 2})).json()

    assert [r["author"]["display_name"] for r in first["items"]] == ["vera", "marko"]
    assert [r["author"]["display_name"] for r in second["items"]] == ["ana"]
    assert (first["total"], first["page"], first["page_size"]) == (3, 1, 2)
    assert "email" not in first["items"][0]["author"]


async def test_reviews_of_a_hidden_event_are_hidden(client: AsyncClient, db: Db) -> None:
    event = await make_event(db, "draft")

    assert (await client.get(f"/events/{event['_id']}/reviews")).status_code == 404


async def test_my_review_is_the_callers_own(client: AsyncClient, db: Db) -> None:
    event = await past_event(db)
    ana = await guest_of(client, db, event, "ana")
    marko = await guest_of(client, db, event, "marko")
    mine = await review(client, ana, event)

    for path in (f"/events/{event['_id']}", f"/events/by-slug/{event['slug']}"):
        assert (await client.get(path, headers=ana)).json()["my_review"] == mine
        assert (await client.get(path, headers=marko)).json()["my_review"] is None
        assert (await client.get(path)).json()["my_review"] is None


async def test_the_best_rated_event_comes_first(client: AsyncClient, db: Db) -> None:
    fine, great = await past_event(db), await past_event(db)
    ana = await guest_of(client, db, fine, "ana")
    await attend(db, great, "ana@example.com")
    await review(client, ana, fine, 3)
    await review(client, ana, great, 5)

    params = {"when": "past", "sort": "rating_desc"}
    items = (await client.get("/events", params=params)).json()["items"]

    assert [item["id"] for item in items] == [str(great["_id"]), str(fine["_id"])]
