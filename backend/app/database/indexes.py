from typing import Any

from pymongo import ASCENDING, DESCENDING, IndexModel
from pymongo.asynchronous.database import AsyncDatabase

# Collection name -> indexes. Each later phase adds its collections here (brief, section 5).
INDEXES: dict[str, list[IndexModel]] = {
    "users": [
        IndexModel([("email", ASCENDING)], unique=True, name="email_unique"),
        # The admin user list, newest first.
        IndexModel([("created_at", DESCENDING), ("_id", DESCENDING)], name="created_at_id"),
    ],
    "events": [
        IndexModel([("slug", ASCENDING)], unique=True, name="slug_unique"),
        # The public list: published, upcoming, soonest first.
        IndexModel(
            [("status", ASCENDING), ("starts_at", ASCENDING), ("_id", ASCENDING)],
            name="status_starts_at_id",
        ),
        IndexModel([("city", ASCENDING)], name="city"),
        IndexModel([("category", ASCENDING)], name="category"),
        IndexModel([("organizer_id", ASCENDING)], name="organizer_id"),
        # Multikey indexes: one entry per tag and per participant.
        IndexModel([("tags", ASCENDING)], name="tags"),
        IndexModel([("participants.key", ASCENDING)], name="participants_key"),
        # Is this upload still used by an event?
        IndexModel([("image", ASCENDING)], name="image"),
    ],
    "uploads": [
        IndexModel([("url", ASCENDING)], unique=True, name="url_unique"),
        # The cleanup looks for uploads nobody has touched for a while.
        IndexModel([("touched_at", ASCENDING)], name="touched_at"),
    ],
    "reservations": [
        # Cancel and delete look up the reservations of one event.
        IndexModel([("event_id", ASCENDING)], name="event_id"),
        # One confirmed reservation per user and event; cancelled ones do not count.
        IndexModel(
            [("event_id", ASCENDING), ("user_id", ASCENDING)],
            unique=True,
            partialFilterExpression={"status": "confirmed"},
            name="event_user_confirmed_unique",
        ),
        # "My reservations".
        IndexModel([("user_id", ASCENDING), ("created_at", DESCENDING)], name="user_created_at"),
    ],
    "reviews": [
        # One review per user and event.
        IndexModel(
            [("event_id", ASCENDING), ("user_id", ASCENDING)],
            unique=True,
            name="event_user_unique",
        ),
        # The list on the event page, newest first.
        IndexModel(
            [("event_id", ASCENDING), ("created_at", DESCENDING), ("_id", DESCENDING)],
            name="event_created_at_id",
        ),
    ],
    "comments": [
        # Threads of an event, newest first, and the replies of one page of threads.
        IndexModel(
            [
                ("event_id", ASCENDING),
                ("parent_id", ASCENDING),
                ("created_at", DESCENDING),
                ("_id", DESCENDING),
            ],
            name="event_parent_created_at_id",
        ),
    ],
    "favorites": [
        # One row per user and event; also serves the caller's list and `is_favorite`.
        IndexModel(
            [("user_id", ASCENDING), ("event_id", ASCENDING)],
            unique=True,
            name="user_event_unique",
        ),
        # Deleting an event removes its favorites.
        IndexModel([("event_id", ASCENDING)], name="event_id"),
    ],
    "refresh_tokens": [
        IndexModel([("token_hash", ASCENDING)], unique=True, name="token_hash_unique"),
        IndexModel([("family_id", ASCENDING)], name="family_id"),
        # MongoDB deletes each row once its expires_at has passed.
        IndexModel([("expires_at", ASCENDING)], expireAfterSeconds=0, name="expires_at_ttl"),
    ],
}


async def ensure_indexes(db: AsyncDatabase[dict[str, Any]]) -> None:
    """Create every index. Safe to run on each startup: existing indexes are left as they are."""
    for collection, indexes in INDEXES.items():
        await db[collection].create_indexes(indexes)
