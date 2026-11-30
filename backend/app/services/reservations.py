"""Reservations: reserve seats, cancel, and the two lists.

The seat count lives on the event (`seats_taken`). Reserving raises it with a
conditional update that matches only while the seats still fit, and inserts the
reservation in the same transaction; cancelling lowers it in the same transaction
as the status change. Two reservations for one event both write the event
document, so MongoDB lets one transaction through and retries the other, which
then sees the seats the first one took.
"""

from datetime import datetime, timedelta
from enum import StrEnum
from typing import Any

from bson import ObjectId
from pymongo import ASCENDING, DESCENDING, ReturnDocument
from pymongo.asynchronous.client_session import AsyncClientSession
from pymongo.asynchronous.database import AsyncDatabase
from pymongo.errors import DuplicateKeyError

from app.database.transactions import run_in_transaction
from app.errors import Conflict, Forbidden, NotFound
from app.ids import parse_object_id
from app.models.events import Category, EventStatus, MyReservationRef, When
from app.models.reservations import (
    Attendee,
    CancelledBy,
    EventReservation,
    EventReservationsQuery,
    MyReservation,
    MyReservationsQuery,
    ReservationCreate,
    ReservationEvent,
    ReservationPublic,
    ReservationStatus,
)
from app.models.users import Role
from app.services.events import EventDoc, get_event, is_past
from app.services.users import UserDoc
from app.utils.time import utcnow

type ReservationDoc = dict[str, Any]
type Db = AsyncDatabase[dict[str, Any]]

CONFIRMED = ReservationStatus.CONFIRMED.value


def _not_found() -> NotFound:
    return NotFound("Reservation not found", code="RESERVATION_NOT_FOUND")


# Serialization


def _public_fields(doc: ReservationDoc) -> dict[str, Any]:
    cancelled_by = doc.get("cancelled_by")
    return {
        "id": str(doc["_id"]),
        "event_id": str(doc["event_id"]),
        "seats": doc["seats"],
        "status": ReservationStatus(doc["status"]),
        "created_at": doc["created_at"],
        "cancelled_at": doc.get("cancelled_at"),
        "cancelled_by": CancelledBy(cancelled_by) if cancelled_by else None,
    }


def serialize_reservation(doc: ReservationDoc) -> ReservationPublic:
    return ReservationPublic(**_public_fields(doc))


def _serialize_mine(doc: ReservationDoc, now: datetime) -> MyReservation:
    event = doc["event"]
    return MyReservation(
        **_public_fields(doc),
        event=ReservationEvent(
            id=str(event["_id"]),
            title=event["title"],
            slug=event["slug"],
            category=Category(event["category"]),
            city=event["city"],
            venue=event["venue"],
            starts_at=event["starts_at"],
            ends_at=event["ends_at"],
            image=event.get("image"),
            status=EventStatus(event["status"]),
            is_past=is_past(event, now),
            cancellation_hours=event.get("cancellation_hours", 0),
        ),
    )


def _serialize_for_event(doc: ReservationDoc) -> EventReservation:
    user = doc["user"]
    return EventReservation(
        **_public_fields(doc),
        user=Attendee(id=str(user["_id"]), display_name=user["display_name"], email=user["email"]),
    )


# Reserve


def _check_open(event: EventDoc, now: datetime) -> None:
    """Reservations are open for published events that have not started."""
    if event["status"] == EventStatus.CANCELLED.value:
        raise Conflict("This event was cancelled", code="EVENT_CANCELLED")
    if event["status"] != EventStatus.PUBLISHED.value:
        raise Conflict("This event is not published yet", code="EVENT_NOT_PUBLISHED")
    if event["starts_at"] <= now:
        raise Conflict("This event has already started", code="EVENT_STARTED")


def _full() -> Conflict:
    return Conflict("Not enough seats left", code="EVENT_FULL")


def _already_reserved() -> Conflict:
    return Conflict("You already have a reservation for this event", code="ALREADY_RESERVED")


class _Outcome(StrEnum):
    CREATED = "created"
    ALREADY = "already"
    NO_SEATS = "no_seats"


async def create_reservation(
    db: Db, event_id: str, data: ReservationCreate, user: UserDoc
) -> ReservationDoc:
    event = await get_event(db.events, event_id, user)
    if user["role"] == Role.ORGANIZER.value and event["organizer_id"] == user["_id"]:
        raise Forbidden("Organizers cannot reserve their own events", code="OWN_EVENT")
    now = utcnow()
    _check_open(event, now)

    async def reserve(session: AsyncClientSession) -> tuple[_Outcome, ReservationDoc | None]:
        existing = await db.reservations.find_one(
            {"event_id": event["_id"], "user_id": user["_id"], "status": CONFIRMED},
            {"_id": 1},
            session=session,
        )
        if existing is not None:
            return _Outcome.ALREADY, None
        # Matches only while the event is open and the seats still fit.
        taken = await db.events.find_one_and_update(
            {
                "_id": event["_id"],
                "status": EventStatus.PUBLISHED.value,
                "starts_at": {"$gt": now},
                "$expr": {"$lte": [{"$add": ["$seats_taken", data.seats]}, "$capacity"]},
            },
            {"$inc": {"seats_taken": data.seats}},
            session=session,
        )
        if taken is None:
            return _Outcome.NO_SEATS, None
        doc: ReservationDoc = {
            "event_id": event["_id"],
            "user_id": user["_id"],
            "seats": data.seats,
            "status": CONFIRMED,
            "created_at": now,
            "cancelled_at": None,
            "cancelled_by": None,
        }
        result = await db.reservations.insert_one(doc, session=session)
        doc["_id"] = result.inserted_id
        return _Outcome.CREATED, doc

    try:
        outcome, doc = await run_in_transaction(db, reserve)
    except DuplicateKeyError:
        # The unique index is the last guard against a second confirmed reservation.
        raise _already_reserved() from None
    if doc is not None:
        return doc
    if outcome is _Outcome.ALREADY:
        raise _already_reserved()
    # No seats: closed in the meantime, or full. Read it again to say which.
    current = await db.events.find_one({"_id": event["_id"]})
    if current is None:
        raise NotFound("Event not found", code="EVENT_NOT_FOUND")
    _check_open(current, utcnow())
    raise _full()


# Cancel


async def cancel_reservation(db: Db, reservation_id: str, user: UserDoc) -> ReservationDoc:
    """The owner cancels before the event's cancellation deadline; the seats are released
    in the same transaction. Someone else's reservation answers like a missing one."""
    oid: ObjectId = parse_object_id(reservation_id, what="reservation id")
    reservation = await db.reservations.find_one({"_id": oid})
    if reservation is None or reservation["user_id"] != user["_id"]:
        raise _not_found()
    if reservation["status"] != CONFIRMED:
        raise Conflict("This reservation is already cancelled", code="ALREADY_CANCELLED")
    event = await db.events.find_one(
        {"_id": reservation["event_id"]}, {"starts_at": 1, "cancellation_hours": 1}
    )
    now = utcnow()
    if event is not None:
        if event["starts_at"] <= now:
            raise Conflict(
                "The event has started; the reservation can no longer be cancelled",
                code="EVENT_STARTED",
            )
        hours = event.get("cancellation_hours", 0)
        if event["starts_at"] - timedelta(hours=hours) <= now:
            raise Conflict(
                f"Reservations can be cancelled until {hours} hours before the start",
                code="CANCELLATION_CLOSED",
            )

    async def cancel(session: AsyncClientSession) -> ReservationDoc | None:
        updated = await db.reservations.find_one_and_update(
            {"_id": oid, "status": CONFIRMED},
            {
                "$set": {
                    "status": ReservationStatus.CANCELLED.value,
                    "cancelled_at": now,
                    "cancelled_by": CancelledBy.USER.value,
                }
            },
            return_document=ReturnDocument.AFTER,
            session=session,
        )
        if updated is None:
            return None
        await db.events.update_one(
            {"_id": updated["event_id"]},
            {"$inc": {"seats_taken": -updated["seats"]}},
            session=session,
        )
        return updated

    cancelled = await run_in_transaction(db, cancel)
    if cancelled is None:
        raise Conflict("This reservation is already cancelled", code="ALREADY_CANCELLED")
    return cancelled


# Read

# The event fields "my reservations" shows.
_EVENT_FIELDS = {
    field: 1
    for field in (
        "title",
        "slug",
        "category",
        "city",
        "venue",
        "starts_at",
        "ends_at",
        "image",
        "status",
        "cancellation_hours",
    )
}


async def list_my_reservations(
    db: Db, user: UserDoc, query: MyReservationsQuery
) -> tuple[list[MyReservation], int]:
    """The caller's reservations, cancelled ones included. Upcoming: soonest event first;
    past: latest first."""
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
                "pipeline": [{"$project": _EVENT_FIELDS}],
                "as": "event",
            }
        },
        {"$unwind": "$event"},
        {"$match": {"event.ends_at": {"$gt": now} if upcoming else {"$lte": now}}},
        {
            "$facet": {
                "items": [
                    {"$sort": {"event.starts_at": direction, "_id": direction}},
                    {"$skip": (query.page - 1) * query.page_size},
                    {"$limit": query.page_size},
                ],
                "total": [{"$count": "n"}],
            }
        },
    ]
    result = await (await db.reservations.aggregate(pipeline)).to_list()
    facet = result[0]
    total = facet["total"][0]["n"] if facet["total"] else 0
    return [_serialize_mine(doc, now) for doc in facet["items"]], total


async def list_event_reservations(
    db: Db, event_id: str, user: UserDoc, query: EventReservationsQuery
) -> tuple[list[EventReservation], int]:
    """Reservations for one event, newest first, for its organizer and admins."""
    event = await get_event(db.events, event_id, user)
    is_admin = user["role"] == Role.ADMIN.value
    if not is_admin and event["organizer_id"] != user["_id"]:
        raise Forbidden(
            "Only the organizer of this event can see its reservations", code="NOT_EVENT_OWNER"
        )
    match: dict[str, Any] = {"event_id": event["_id"]}
    if query.status is not None:
        match["status"] = query.status.value
    total = await db.reservations.count_documents(match)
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
                "pipeline": [{"$project": {"display_name": 1, "email": 1}}],
                "as": "user",
            }
        },
        {"$set": {"user": {"$first": "$user"}}},
    ]
    docs = await (await db.reservations.aggregate(pipeline)).to_list()
    return [_serialize_for_event(doc) for doc in docs], total


async def my_reservation(db: Db, event: EventDoc, user: UserDoc | None) -> MyReservationRef | None:
    """The caller's confirmed reservation for `event`, for the event page."""
    if user is None:
        return None
    doc = await db.reservations.find_one(
        {"event_id": event["_id"], "user_id": user["_id"], "status": CONFIRMED},
        {"seats": 1},
    )
    return MyReservationRef(id=str(doc["_id"]), seats=doc["seats"]) if doc else None
