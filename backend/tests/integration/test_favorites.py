"""Favorites: save, forget, the list, and `is_favorite` in event responses.

Rules come from brief section 6, permission rows from section 7.
"""

import asyncio
from datetime import timedelta
from typing import Any

import pytest
from bson import ObjectId
from httpx import AsyncClient
from pymongo.asynchronous.database import AsyncDatabase

from app.utils.time import utcnow
from tests.integration.test_events import headers_for, make_event, past_times

type Db = AsyncDatabase[dict[str, Any]]


async def save(client: AsyncClient, headers: dict[str, str], event: dict[str, Any]) -> None:
    response = await client.put(f"/me/favorites/{event['_id']}", headers=headers)
    assert response.status_code == 204, response.text


async def saved_slugs(client: AsyncClient, headers: dict[str, str], **params: Any) -> list[str]:
    response = await client.get("/me/favorites", params=params, headers=headers)
    assert response.status_code == 200, response.text
    return [item["slug"] for item in response.json()["items"]]


# Save and forget


@pytest.mark.parametrize(
    ("who", "status"),
    [("admin", 204), ("owner", 204), ("other", 204), ("attendee", 204), ("anonymous", 401)],
)
async def test_favorite_permission_per_role(
    client: AsyncClient, db: Db, who: str, status: int
) -> None:
    event = await make_event(db, "published")
    headers = await headers_for(client, db, who)
    url = f"/me/favorites/{event['_id']}"

    assert (await client.put(url, headers=headers)).status_code == status
    assert await db.favorites.count_documents({}) == (1 if status == 204 else 0)
    assert (await client.delete(url, headers=headers)).status_code == status
    assert await db.favorites.count_documents({}) == 0


async def test_the_list_needs_a_signed_in_user(client: AsyncClient) -> None:
    assert (await client.get("/me/favorites")).status_code == 401


async def test_saving_and_forgetting_twice_changes_nothing(client: AsyncClient, db: Db) -> None:
    event = await make_event(db, "published")
    headers = await headers_for(client, db, "attendee")

    await save(client, headers, event)
    first = await db.favorites.find_one({})
    await save(client, headers, event)

    assert await db.favorites.find().to_list() == [first]
    for _ in range(2):
        response = await client.delete(f"/me/favorites/{event['_id']}", headers=headers)
        assert response.status_code == 204


async def test_saving_many_times_at_once_keeps_one_row(client: AsyncClient, db: Db) -> None:
    event = await make_event(db, "published")
    headers = await headers_for(client, db, "attendee")

    await asyncio.gather(*(save(client, headers, event) for _ in range(10)))

    assert await db.favorites.count_documents({}) == 1


async def test_a_past_event_can_be_saved(client: AsyncClient, db: Db) -> None:
    event = await make_event(db, "published", **past_times())
    headers = await headers_for(client, db, "attendee")

    await save(client, headers, event)

    assert await saved_slugs(client, headers, when="past") == [event["slug"]]
    assert await saved_slugs(client, headers) == []


@pytest.mark.parametrize(
    ("state", "who", "status", "code"),
    [
        ("cancelled", "attendee", 409, "EVENT_CANCELLED"),
        ("draft", "owner", 409, "EVENT_NOT_PUBLISHED"),
        # Hidden, so it answers like a missing event.
        ("draft", "attendee", 404, "EVENT_NOT_FOUND"),
    ],
)
async def test_only_published_events_can_be_saved(
    client: AsyncClient, db: Db, state: str, who: str, status: int, code: str
) -> None:
    event = await make_event(db, state)
    headers = await headers_for(client, db, who)

    response = await client.put(f"/me/favorites/{event['_id']}", headers=headers)

    assert response.status_code == status
    assert response.json()["code"] == code
    assert await db.favorites.count_documents({}) == 0


async def test_unknown_and_invalid_ids(client: AsyncClient, db: Db) -> None:
    headers = await headers_for(client, db, "attendee")

    assert (await client.put(f"/me/favorites/{ObjectId()}", headers=headers)).status_code == 404
    assert (await client.delete(f"/me/favorites/{ObjectId()}", headers=headers)).status_code == 204
    assert (await client.put("/me/favorites/nope", headers=headers)).status_code == 400
    assert (await client.delete("/me/favorites/nope", headers=headers)).status_code == 400


async def test_forgetting_leaves_other_users_favorites(client: AsyncClient, db: Db) -> None:
    event = await make_event(db, "published")
    mine = await headers_for(client, db, "attendee")
    theirs = await headers_for(client, db, "other")
    await save(client, mine, event)
    await save(client, theirs, event)

    await client.delete(f"/me/favorites/{event['_id']}", headers=mine)

    assert await saved_slugs(client, mine) == []
    assert await saved_slugs(client, theirs) == [event["slug"]]


# List


async def test_the_list_is_sorted_by_start_and_paginated(client: AsyncClient, db: Db) -> None:
    headers = await headers_for(client, db, "attendee")
    slugs = {}
    for days in (5, 2, 8):
        starts = utcnow() + timedelta(days=days)
        event = await make_event(
            db, "published", starts_at=starts, ends_at=starts + timedelta(hours=2)
        )
        slugs[days] = event["slug"]
        await save(client, headers, event)
    await make_event(db, "published")

    assert await saved_slugs(client, headers) == [slugs[2], slugs[5], slugs[8]]
    assert await saved_slugs(client, headers, page=2, page_size=2) == [slugs[8]]
    body = (await client.get("/me/favorites?page_size=2", headers=headers)).json()
    assert (body["total"], body["page"], body["page_size"]) == (3, 1, 2)
    assert all(item["is_favorite"] for item in body["items"])
    assert "image_public_id" not in body["items"][0]


async def test_a_cancelled_event_stays_in_the_list_and_can_be_forgotten(
    client: AsyncClient, db: Db
) -> None:
    event = await make_event(db, "published")
    headers = await headers_for(client, db, "attendee")
    await save(client, headers, event)
    await db.events.update_one({"_id": event["_id"]}, {"$set": {"status": "cancelled"}})

    body = (await client.get("/me/favorites", headers=headers)).json()
    assert [item["status"] for item in body["items"]] == ["cancelled"]

    await client.delete(f"/me/favorites/{event['_id']}", headers=headers)
    assert await saved_slugs(client, headers) == []


async def test_deleting_an_event_deletes_its_favorites(client: AsyncClient, db: Db) -> None:
    event, other = await make_event(db, "published"), await make_event(db, "published")
    headers = await headers_for(client, db, "admin")
    await save(client, headers, event)
    await save(client, headers, other)

    response = await client.delete(f"/events/{event['_id']}", headers=headers)

    assert response.status_code == 204
    assert [row["event_id"] async for row in db.favorites.find()] == [other["_id"]]


# is_favorite


async def test_is_favorite_is_the_callers_own(client: AsyncClient, db: Db) -> None:
    saved, plain = await make_event(db, "published"), await make_event(db, "published")
    mine = await headers_for(client, db, "attendee")
    theirs = await headers_for(client, db, "other")
    await save(client, mine, saved)

    for headers, expected in ((mine, True), (theirs, False), ({}, False)):
        items = (await client.get("/events", headers=headers)).json()["items"]
        flags = {item["id"]: item["is_favorite"] for item in items}
        assert flags == {str(saved["_id"]): expected, str(plain["_id"]): False}
        for path in (f"/events/{saved['_id']}", f"/events/by-slug/{saved['slug']}"):
            assert (await client.get(path, headers=headers)).json()["is_favorite"] is expected
