"""Favorites: events a user saved. One row per user and event, kept unique by an index."""

import contextlib
from collections.abc import Iterable
from typing import Any

from bson import ObjectId
from pymongo import ASCENDING, DESCENDING
from pymongo.asynchronous.database import AsyncDatabase
from pymongo.errors import DuplicateKeyError

from app.errors import Conflict
from app.ids import parse_object_id
from app.models.events import EventStatus, When
from app.models.favorites import FavoritesQuery
from app.services.events import EventDoc, get_event
from app.services.users import UserDoc
from app.utils.time import utcnow

type Db = AsyncDatabase[dict[str, Any]]


async def add_favorite(db: Db, event_id: str, user: UserDoc) -> None:
    """Save a published event, past or future. Saving it again changes nothing."""
    event = await get_event(db.events, event_id, user)
    if event["status"] == EventStatus.CANCELLED.value:
        raise Conflict("This event was cancelled", code="EVENT_CANCELLED")
    if event["status"] != EventStatus.PUBLISHED.value:
        raise Conflict("This event is not published yet", code="EVENT_NOT_PUBLISHED")
    # Two upserts at once can both try to insert. The loser finds the row already there,
    # which is what the caller asked for.
    with contextlib.suppress(DuplicateKeyError):
        await db.favorites.update_one(
            {"user_id": user["_id"], "event_id": event["_id"]},
            {"$setOnInsert": {"created_at": utcnow()}},
            upsert=True,
        )


async def remove_favorite(db: Db, event_id: str, user: UserDoc) -> None:
    """Forget an event. The event is not looked up: a cancelled or deleted one can go too."""
    oid = parse_object_id(event_id, what="event id")
    await db.favorites.delete_one({"user_id": user["_id"], "event_id": oid})


async def favorite_ids(db: Db, events: Iterable[EventDoc], user: UserDoc | None) -> set[ObjectId]:
    """Which of `events` the caller saved. One query for a whole page of events."""
    ids = [event["_id"] for event in events]
    if user is None or not ids:
        return set()
    cursor = db.favorites.find({"user_id": user["_id"], "event_id": {"$in": ids}}, {"event_id": 1})
    return {row["event_id"] async for row in cursor}


async def list_favorites(
    db: Db, user: UserDoc, query: FavoritesQuery
) -> tuple[list[EventDoc], int]:
    """The caller's saved events, cancelled ones included, so a cancellation is noticed.
    Upcoming: soonest first; past: latest first."""
    now = utcnow()
    upcoming = query.when is When.UPCOMING
    direction = ASCENDING if upcoming else DESCENDING
    pipeline: list[dict[str, Any]] = [
        {"$match": {"user_id": user["_id"]}},
        {
            "$lookup": {
                "from": "events",
                "localField": "event_id",
                "foreignField": "_id",
                "as": "event",
            }
        },
        # Drops a favorite whose event is gone.
        {"$unwind": "$event"},
        {"$replaceRoot": {"newRoot": "$event"}},
        {"$match": {"ends_at": {"$gt": now} if upcoming else {"$lte": now}}},
        {
            "$facet": {
                "items": [
                    {"$sort": {"starts_at": direction, "_id": direction}},
                    {"$skip": (query.page - 1) * query.page_size},
                    {"$limit": query.page_size},
                ],
                "total": [{"$count": "n"}],
            }
        },
    ]
    facet = (await (await db.favorites.aggregate(pipeline)).to_list())[0]
    return facet["items"], facet["total"][0]["n"] if facet["total"] else 0
