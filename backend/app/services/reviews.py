"""Reviews: one per user and event, only from people who attended, after the event ended.

The event keeps `rating_avg` and `rating_count`. Every change to a review computes both
again in the same transaction. Two changes for one event both write the event document,
so MongoDB lets one transaction through and retries the other with fresh reviews.
"""

from typing import Any

from bson import ObjectId
from pymongo import DESCENDING, ReturnDocument
from pymongo.asynchronous.client_session import AsyncClientSession
from pymongo.asynchronous.database import AsyncDatabase
from pymongo.errors import DuplicateKeyError

from app.database.transactions import run_in_transaction
from app.errors import Conflict, Forbidden, NotFound
from app.ids import parse_object_id
from app.models.reservations import ReservationStatus
from app.models.reviews import ReviewAuthor, ReviewPublic, ReviewsQuery, ReviewWrite
from app.models.users import Role
from app.services.events import EventDoc, get_event, is_past
from app.services.users import UserDoc
from app.utils.time import utcnow

type ReviewDoc = dict[str, Any]
type Db = AsyncDatabase[dict[str, Any]]


def _not_found() -> NotFound:
    return NotFound("Review not found", code="REVIEW_NOT_FOUND")


def serialize_review(doc: ReviewDoc, author: UserDoc) -> ReviewPublic:
    return ReviewPublic(
        id=str(doc["_id"]),
        event_id=str(doc["event_id"]),
        author=ReviewAuthor(id=str(author["_id"]), display_name=author["display_name"]),
        rating=doc["rating"],
        text=doc["text"],
        created_at=doc["created_at"],
        updated_at=doc["updated_at"],
    )


async def _update_event_rating(db: Db, event_id: ObjectId, session: AsyncClientSession) -> None:
    """Compute the event's rating from its reviews, inside the caller's transaction.

    The average is stored unrounded. A rounded one could come out unchanged, MongoDB would
    then skip the write, and a concurrent change would not be noticed as a conflict.
    """
    pipeline: list[dict[str, Any]] = [
        {"$match": {"event_id": event_id}},
        {"$group": {"_id": None, "avg": {"$avg": "$rating"}, "count": {"$sum": 1}}},
    ]
    rows = await (await db.reviews.aggregate(pipeline, session=session)).to_list()
    rating = {"rating_avg": 0.0, "rating_count": 0}
    if rows:
        rating = {"rating_avg": rows[0]["avg"], "rating_count": rows[0]["count"]}
    await db.events.update_one({"_id": event_id}, {"$set": rating}, session=session)


async def create_review(db: Db, event_id: str, data: ReviewWrite, user: UserDoc) -> ReviewPublic:
    event = await get_event(db.events, event_id, user)
    if user["role"] == Role.ORGANIZER.value and event["organizer_id"] == user["_id"]:
        raise Forbidden("Organizers cannot review their own events", code="OWN_EVENT")
    if not is_past(event):
        raise Forbidden("You can review an event after it has ended", code="EVENT_NOT_ENDED")

    async def create(session: AsyncClientSession) -> ReviewDoc | None:
        # Cancelling the event cancels its reservations and writes the event, so it
        # conflicts with this transaction and the reservation read here stays true.
        attended = await db.reservations.find_one(
            {
                "event_id": event["_id"],
                "user_id": user["_id"],
                "status": ReservationStatus.CONFIRMED.value,
            },
            {"_id": 1},
            session=session,
        )
        if attended is None:
            return None
        now = utcnow()
        doc: ReviewDoc = {
            "event_id": event["_id"],
            "user_id": user["_id"],
            **data.model_dump(),
            "created_at": now,
            "updated_at": now,
        }
        doc["_id"] = (await db.reviews.insert_one(doc, session=session)).inserted_id
        await _update_event_rating(db, event["_id"], session)
        return doc

    try:
        created = await run_in_transaction(db, create)
    except DuplicateKeyError:
        raise Conflict("You already reviewed this event", code="ALREADY_REVIEWED") from None
    if created is None:
        raise Forbidden(
            "Only people with a confirmed reservation can review this event", code="NOT_ATTENDED"
        )
    return serialize_review(created, user)


async def _get_review(db: Db, review_id: str) -> ReviewDoc:
    doc = await db.reviews.find_one({"_id": parse_object_id(review_id, what="review id")})
    if doc is None:
        raise _not_found()
    return doc


def _not_author() -> Forbidden:
    return Forbidden("Only the author can change this review", code="NOT_REVIEW_AUTHOR")


async def update_review(db: Db, review_id: str, data: ReviewWrite, user: UserDoc) -> ReviewPublic:
    """Replace the rating and the text. Only the author, admins included."""
    review = await _get_review(db, review_id)
    if review["user_id"] != user["_id"]:
        raise _not_author()

    async def update(session: AsyncClientSession) -> ReviewDoc | None:
        updated = await db.reviews.find_one_and_update(
            {"_id": review["_id"]},
            {"$set": {**data.model_dump(), "updated_at": utcnow()}},
            return_document=ReturnDocument.AFTER,
            session=session,
        )
        if updated is not None:
            await _update_event_rating(db, review["event_id"], session)
        return updated

    updated = await run_in_transaction(db, update)
    if updated is None:
        raise _not_found()
    return serialize_review(updated, user)


async def delete_review(db: Db, review_id: str, user: UserDoc) -> None:
    """The author or an admin."""
    review = await _get_review(db, review_id)
    if review["user_id"] != user["_id"] and user["role"] != Role.ADMIN.value:
        raise _not_author()

    async def delete(session: AsyncClientSession) -> bool:
        result = await db.reviews.delete_one({"_id": review["_id"]}, session=session)
        if result.deleted_count:
            await _update_event_rating(db, review["event_id"], session)
        return bool(result.deleted_count)

    if not await run_in_transaction(db, delete):
        raise _not_found()


async def list_reviews(
    db: Db, event_id: str, user: UserDoc | None, query: ReviewsQuery
) -> tuple[list[ReviewPublic], int]:
    """Reviews of an event the caller can see, newest first."""
    event = await get_event(db.events, event_id, user)
    match = {"event_id": event["_id"]}
    total = await db.reviews.count_documents(match)
    pipeline: list[dict[str, Any]] = [
        {"$match": match},
        {"$sort": {"created_at": DESCENDING, "_id": DESCENDING}},
        {"$skip": (query.page - 1) * query.page_size},
        {"$limit": query.page_size},
        {
            "$lookup": {
                "from": "users",
                "localField": "user_id",
                "foreignField": "_id",
                "pipeline": [{"$project": {"display_name": 1}}],
                "as": "author",
            }
        },
        {"$set": {"author": {"$first": "$author"}}},
    ]
    docs = await (await db.reviews.aggregate(pipeline)).to_list()
    return [serialize_review(doc, doc["author"]) for doc in docs], total


async def my_review(db: Db, event: EventDoc, user: UserDoc | None) -> ReviewPublic | None:
    """The caller's review of `event`, for the event page."""
    if user is None:
        return None
    doc = await db.reviews.find_one({"event_id": event["_id"], "user_id": user["_id"]})
    return serialize_review(doc, user) if doc else None
