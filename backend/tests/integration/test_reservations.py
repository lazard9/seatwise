"""Reservations: reserve, cancel, the two lists, and the seat count under load.

Rules come from brief section 6, permission rows from section 7.
"""

import asyncio
from datetime import timedelta
from typing import Any

import pytest
from bson import ObjectId
from httpx import AsyncClient
from pymongo.asynchronous.database import AsyncDatabase

from app.errors import Conflict
from app.models.reservations import ReservationCreate
from app.models.users import Role
from app.services.reservations import create_reservation
from app.utils.time import utcnow
from tests.helpers import bearer, login, make_user
from tests.integration.test_events import headers_for, make_event, past_times, payload

type Db = AsyncDatabase[dict[str, Any]]


async def reserve(
    client: AsyncClient, headers: dict[str, str], event_id: Any, seats: int = 2
) -> tuple[int, dict[str, Any]]:
    response = await client.post(
        f"/events/{event_id}/reservations", json={"seats": seats}, headers=headers
    )
    return response.status_code, response.json()


async def seats_taken(db: Db, event_id: ObjectId) -> int:
    doc = await db.events.find_one({"_id": event_id})
    assert doc is not None
    return doc["seats_taken"]


async def attendee(client: AsyncClient, db: Db, email: str) -> dict[str, str]:
    await make_user(db, email=email, role=Role.ATTENDEE, display_name=email.split("@")[0])
    return bearer(await login(client, email))


# Reserve


async def test_reserving_takes_seats_and_returns_the_reservation(
    client: AsyncClient, db: Db
) -> None:
    event = await make_event(db, "published", capacity=10)
    headers = await headers_for(client, db, "attendee")

    status, body = await reserve(client, headers, event["_id"], seats=3)

    assert status == 201
    assert body["seats"] == 3
    assert body["status"] == "confirmed"
    assert body["event_id"] == str(event["_id"])
    assert body["cancelled_at"] is None
    assert await seats_taken(db, event["_id"]) == 3


@pytest.mark.parametrize(
    ("who", "status"),
    [("admin", 201), ("owner", 403), ("other", 201), ("attendee", 201), ("anonymous", 401)],
)
async def test_reserve_permission_per_role(
    client: AsyncClient, db: Db, who: str, status: int
) -> None:
    event = await make_event(db, "published")

    code, body = await reserve(client, await headers_for(client, db, who), event["_id"])

    assert code == status
    if who == "owner":
        assert body["code"] == "OWN_EVENT"


@pytest.mark.parametrize("seats", [0, 7])
async def test_seats_must_be_between_one_and_six(client: AsyncClient, db: Db, seats: int) -> None:
    event = await make_event(db, "published")
    status, _ = await reserve(
        client, await headers_for(client, db, "attendee"), event["_id"], seats
    )
    assert status == 422


@pytest.mark.parametrize(
    ("state", "changes", "code"),
    [
        ("cancelled", {}, "EVENT_CANCELLED"),
        ("published", {"starts_at": utcnow() - timedelta(minutes=5)}, "EVENT_STARTED"),
        ("published", past_times(), "EVENT_STARTED"),
    ],
)
async def test_closed_events_refuse_reservations(
    client: AsyncClient, db: Db, state: str, changes: dict[str, Any], code: str
) -> None:
    event = await make_event(db, state, **changes)

    status, body = await reserve(client, await headers_for(client, db, "attendee"), event["_id"])

    assert status == 409
    assert body["code"] == code
    assert await seats_taken(db, event["_id"]) == 0


async def test_a_draft_is_hidden_from_attendees_and_closed_for_admins(
    client: AsyncClient, db: Db
) -> None:
    event = await make_event(db, "draft")

    hidden, _ = await reserve(client, await headers_for(client, db, "attendee"), event["_id"])
    status, body = await reserve(client, await headers_for(client, db, "admin"), event["_id"])

    assert hidden == 404
    assert status == 409 and body["code"] == "EVENT_NOT_PUBLISHED"


async def test_seats_that_do_not_fit_are_refused(client: AsyncClient, db: Db) -> None:
    event = await make_event(db, "published", capacity=4, seats_taken=3)

    status, body = await reserve(client, await headers_for(client, db, "attendee"), event["_id"], 2)

    assert status == 409 and body["code"] == "EVENT_FULL"
    assert await seats_taken(db, event["_id"]) == 3


async def test_the_last_seats_can_be_taken_exactly(client: AsyncClient, db: Db) -> None:
    event = await make_event(db, "published", capacity=4, seats_taken=2)

    status, _ = await reserve(client, await headers_for(client, db, "attendee"), event["_id"], 2)

    assert status == 201
    assert await seats_taken(db, event["_id"]) == 4


async def test_one_confirmed_reservation_per_user_and_event(client: AsyncClient, db: Db) -> None:
    event = await make_event(db, "published")
    headers = await headers_for(client, db, "attendee")
    await reserve(client, headers, event["_id"])

    status, body = await reserve(client, headers, event["_id"])

    assert status == 409 and body["code"] == "ALREADY_RESERVED"
    assert await seats_taken(db, event["_id"]) == 2


async def test_after_cancelling_the_user_may_reserve_again(client: AsyncClient, db: Db) -> None:
    event = await make_event(db, "published")
    headers = await headers_for(client, db, "attendee")
    _, first = await reserve(client, headers, event["_id"])
    await client.post(f"/reservations/{first['id']}/cancel", headers=headers)

    status, _ = await reserve(client, headers, event["_id"], 1)

    assert status == 201
    assert await seats_taken(db, event["_id"]) == 1


# Under load


async def test_concurrent_reservations_never_exceed_capacity(db: Db) -> None:
    """Twelve people ask for the last five seats at the same moment."""
    event = await make_event(db, "published", capacity=5)
    users = [
        await make_user(db, email=f"racer{i}@example.com", role=Role.ATTENDEE) for i in range(12)
    ]

    results = await asyncio.gather(
        *(create_reservation(db, str(event["_id"]), ReservationCreate(seats=1), u) for u in users),
        return_exceptions=True,
    )

    created = [r for r in results if isinstance(r, dict)]
    refused = [r for r in results if isinstance(r, Conflict)]
    assert len(created) == 5
    assert len(refused) == 7
    assert {r.code for r in refused} == {"EVENT_FULL"}
    assert await seats_taken(db, event["_id"]) == 5
    assert await db.reservations.count_documents({"event_id": event["_id"]}) == 5


async def test_concurrent_requests_from_one_user_make_one_reservation(db: Db) -> None:
    event = await make_event(db, "published", capacity=50)
    user = await make_user(db, email="double@example.com", role=Role.ATTENDEE)

    results = await asyncio.gather(
        *(
            create_reservation(db, str(event["_id"]), ReservationCreate(seats=2), user)
            for _ in range(4)
        ),
        return_exceptions=True,
    )

    assert len([r for r in results if isinstance(r, dict)]) == 1
    assert {r.code for r in results if isinstance(r, Conflict)} == {"ALREADY_RESERVED"}
    assert await seats_taken(db, event["_id"]) == 2


# Cancel


async def test_cancelling_releases_the_seats(client: AsyncClient, db: Db) -> None:
    event = await make_event(db, "published")
    headers = await headers_for(client, db, "attendee")
    _, reservation = await reserve(client, headers, event["_id"], 3)

    response = await client.post(f"/reservations/{reservation['id']}/cancel", headers=headers)

    assert response.status_code == 200
    body = response.json()
    assert body["status"] == "cancelled"
    assert body["cancelled_by"] == "user"
    assert body["cancelled_at"] is not None
    assert await seats_taken(db, event["_id"]) == 0


async def test_cancelling_twice_is_refused_and_releases_once(client: AsyncClient, db: Db) -> None:
    event = await make_event(db, "published")
    headers = await headers_for(client, db, "attendee")
    _, reservation = await reserve(client, headers, event["_id"], 2)
    await reserve(client, await headers_for(client, db, "admin"), event["_id"], 1)
    path = f"/reservations/{reservation['id']}/cancel"
    await client.post(path, headers=headers)

    response = await client.post(path, headers=headers)

    assert response.status_code == 409
    assert response.json()["code"] == "ALREADY_CANCELLED"
    assert await seats_taken(db, event["_id"]) == 1


async def test_cancelling_after_the_start_is_refused(client: AsyncClient, db: Db) -> None:
    event = await make_event(db, "published")
    headers = await headers_for(client, db, "attendee")
    _, reservation = await reserve(client, headers, event["_id"])
    await db.events.update_one(
        {"_id": event["_id"]}, {"$set": {"starts_at": utcnow() - timedelta(minutes=1)}}
    )

    response = await client.post(f"/reservations/{reservation['id']}/cancel", headers=headers)

    assert response.status_code == 409
    assert response.json()["code"] == "EVENT_STARTED"
    assert await seats_taken(db, event["_id"]) == 2


@pytest.mark.parametrize(
    ("who", "status"),
    [("admin", 404), ("owner", 404), ("other", 404), ("attendee", 200), ("anonymous", 401)],
)
async def test_only_the_owner_cancels_a_reservation(
    client: AsyncClient, db: Db, who: str, status: int
) -> None:
    """The attendee row is the owner; everyone else is told it does not exist."""
    event = await make_event(db, "published")
    owner_headers = await headers_for(client, db, "attendee")
    _, reservation = await reserve(client, owner_headers, event["_id"])
    headers = owner_headers if who == "attendee" else await headers_for(client, db, who)

    response = await client.post(f"/reservations/{reservation['id']}/cancel", headers=headers)

    assert response.status_code == status


async def test_cancelling_an_event_cancels_its_reservations_for_the_organizer(
    client: AsyncClient, db: Db
) -> None:
    event = await make_event(db, "published")
    headers = await headers_for(client, db, "attendee")
    _, reservation = await reserve(client, headers, event["_id"])

    await client.post(
        f"/events/{event['_id']}/cancel", headers=await headers_for(client, db, "owner")
    )
    mine = (await client.get("/me/reservations", headers=headers)).json()

    assert mine["items"][0]["status"] == "cancelled"
    assert mine["items"][0]["cancelled_by"] == "organizer"
    assert mine["items"][0]["event"]["status"] == "cancelled"
    response = await client.post(f"/reservations/{reservation['id']}/cancel", headers=headers)
    assert response.json()["code"] == "ALREADY_CANCELLED"


# My reservations


async def test_my_reservations_lists_upcoming_soonest_first_with_the_event(
    client: AsyncClient, db: Db
) -> None:
    later = await make_event(
        db,
        "published",
        starts_at=utcnow() + timedelta(days=20),
        ends_at=utcnow() + timedelta(days=20, hours=2),
    )
    sooner = await make_event(
        db,
        "published",
        starts_at=utcnow() + timedelta(days=2),
        ends_at=utcnow() + timedelta(days=2, hours=2),
    )
    headers = await headers_for(client, db, "attendee")
    await reserve(client, headers, later["_id"])
    await reserve(client, headers, sooner["_id"])
    # Someone else's reservation never shows.
    await reserve(client, await attendee(client, db, "zoe@example.com"), sooner["_id"])

    body = (await client.get("/me/reservations", headers=headers)).json()

    assert body["total"] == 2
    assert [r["event_id"] for r in body["items"]] == [str(sooner["_id"]), str(later["_id"])]
    event = body["items"][0]["event"]
    assert event["slug"] == sooner["slug"]
    assert event["is_past"] is False
    assert "description" not in event


async def test_my_reservations_past_lists_ended_events(client: AsyncClient, db: Db) -> None:
    event = await make_event(db, "published")
    headers = await headers_for(client, db, "attendee")
    await reserve(client, headers, event["_id"])
    await db.events.update_one({"_id": event["_id"]}, {"$set": past_times()})

    upcoming = (await client.get("/me/reservations", headers=headers)).json()
    past = (await client.get("/me/reservations", params={"when": "past"}, headers=headers)).json()

    assert upcoming["total"] == 0
    assert past["total"] == 1
    assert past["items"][0]["event"]["is_past"] is True


async def test_my_reservations_needs_sign_in(client: AsyncClient) -> None:
    assert (await client.get("/me/reservations")).status_code == 401


# The organizer's list


async def test_event_reservations_show_who_reserved_newest_first(
    client: AsyncClient, db: Db
) -> None:
    event = await make_event(db, "published")
    await reserve(client, await attendee(client, db, "first@example.com"), event["_id"], 1)
    await reserve(client, await attendee(client, db, "second@example.com"), event["_id"], 3)

    response = await client.get(
        f"/events/{event['_id']}/reservations", headers=await headers_for(client, db, "owner")
    )

    body = response.json()
    assert body["total"] == 2
    assert [r["user"]["email"] for r in body["items"]] == [
        "second@example.com",
        "first@example.com",
    ]
    assert body["items"][0]["user"]["display_name"] == "second"
    assert body["items"][0]["seats"] == 3


async def test_event_reservations_filter_by_status(client: AsyncClient, db: Db) -> None:
    event = await make_event(db, "published")
    headers = await attendee(client, db, "first@example.com")
    _, first = await reserve(client, headers, event["_id"], 1)
    await client.post(f"/reservations/{first['id']}/cancel", headers=headers)
    await reserve(client, await attendee(client, db, "second@example.com"), event["_id"], 1)
    owner = await headers_for(client, db, "owner")

    confirmed = await client.get(
        f"/events/{event['_id']}/reservations", params={"status": "confirmed"}, headers=owner
    )

    assert [r["user"]["email"] for r in confirmed.json()["items"]] == ["second@example.com"]


@pytest.mark.parametrize(
    ("who", "status"),
    [("admin", 200), ("owner", 200), ("other", 403), ("attendee", 403), ("anonymous", 401)],
)
async def test_event_reservations_permission_per_role(
    client: AsyncClient, db: Db, who: str, status: int
) -> None:
    event = await make_event(db, "published")

    response = await client.get(
        f"/events/{event['_id']}/reservations", headers=await headers_for(client, db, who)
    )

    assert response.status_code == status


# The event page


async def test_the_event_page_shows_the_callers_reservation(client: AsyncClient, db: Db) -> None:
    event = await make_event(db, "published")
    headers = await headers_for(client, db, "attendee")
    _, reservation = await reserve(client, headers, event["_id"], 2)

    mine = (await client.get(f"/events/by-slug/{event['slug']}", headers=headers)).json()
    by_id = (await client.get(f"/events/{event['_id']}", headers=headers)).json()
    anonymous = (await client.get(f"/events/by-slug/{event['slug']}")).json()
    other = (
        await client.get(
            f"/events/by-slug/{event['slug']}", headers=await headers_for(client, db, "admin")
        )
    ).json()

    assert mine["my_reservation"] == {"id": reservation["id"], "seats": 2}
    assert by_id["my_reservation"] == mine["my_reservation"]
    assert anonymous["my_reservation"] is None
    assert other["my_reservation"] is None


async def test_the_event_page_forgets_a_cancelled_reservation(client: AsyncClient, db: Db) -> None:
    event = await make_event(db, "published")
    headers = await headers_for(client, db, "attendee")
    _, reservation = await reserve(client, headers, event["_id"])
    await client.post(f"/reservations/{reservation['id']}/cancel", headers=headers)

    page = (await client.get(f"/events/by-slug/{event['slug']}", headers=headers)).json()

    assert page["my_reservation"] is None
    assert page["seats_left"] == page["capacity"]


async def test_deleting_an_event_with_a_real_reservation_is_refused(
    client: AsyncClient, db: Db
) -> None:
    event = await make_event(db, "published")
    await reserve(client, await headers_for(client, db, "attendee"), event["_id"])

    response = await client.delete(
        f"/events/{event['_id']}", headers=await headers_for(client, db, "admin")
    )

    assert response.status_code == 409


# The organizer's cancellation deadline


@pytest.mark.parametrize("hours", [0, 24, 48])
async def test_the_organizer_chooses_a_cancellation_deadline(
    client: AsyncClient, db: Db, hours: int
) -> None:
    response = await client.post(
        "/events",
        json=payload(cancellation_hours=hours),
        headers=await headers_for(client, db, "owner"),
    )

    assert response.status_code == 201
    assert response.json()["cancellation_hours"] == hours


async def test_the_deadline_defaults_to_the_start(client: AsyncClient, db: Db) -> None:
    body = payload()
    body.pop("cancellation_hours", None)

    response = await client.post(
        "/events", json=body, headers=await headers_for(client, db, "owner")
    )

    assert response.json()["cancellation_hours"] == 0


@pytest.mark.parametrize("hours", [12, -24, 72])
async def test_only_the_offered_deadlines_are_accepted(
    client: AsyncClient, db: Db, hours: int
) -> None:
    response = await client.post(
        "/events",
        json=payload(cancellation_hours=hours),
        headers=await headers_for(client, db, "owner"),
    )
    assert response.status_code == 422


async def test_cancelling_before_the_deadline_is_allowed(client: AsyncClient, db: Db) -> None:
    starts = utcnow() + timedelta(hours=30)
    event = await make_event(
        db,
        "published",
        starts_at=starts,
        ends_at=starts + timedelta(hours=2),
        cancellation_hours=24,
    )
    headers = await headers_for(client, db, "attendee")
    _, reservation = await reserve(client, headers, event["_id"])

    response = await client.post(f"/reservations/{reservation['id']}/cancel", headers=headers)

    assert response.status_code == 200
    assert await seats_taken(db, event["_id"]) == 0


async def test_cancelling_after_the_deadline_is_refused(client: AsyncClient, db: Db) -> None:
    starts = utcnow() + timedelta(hours=30)
    event = await make_event(
        db,
        "published",
        starts_at=starts,
        ends_at=starts + timedelta(hours=2),
        cancellation_hours=48,
    )
    headers = await headers_for(client, db, "attendee")
    _, reservation = await reserve(client, headers, event["_id"])

    response = await client.post(f"/reservations/{reservation['id']}/cancel", headers=headers)

    assert response.status_code == 409
    assert response.json()["code"] == "CANCELLATION_CLOSED"
    assert await seats_taken(db, event["_id"]) == 2


async def test_my_reservations_show_the_deadline(client: AsyncClient, db: Db) -> None:
    event = await make_event(db, "published", cancellation_hours=24)
    headers = await headers_for(client, db, "attendee")
    await reserve(client, headers, event["_id"])

    body = (await client.get("/me/reservations", headers=headers)).json()

    assert body["items"][0]["event"]["cancellation_hours"] == 24
