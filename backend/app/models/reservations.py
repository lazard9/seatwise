from datetime import datetime
from enum import StrEnum
from typing import Annotated

from pydantic import BaseModel, Field

from app.models.common import DEFAULT_PAGE_SIZE, PageNumber, PageSize
from app.models.events import CancellationHours, Category, EventStatus, When

SEATS_MIN = 1
SEATS_MAX = 6


class ReservationStatus(StrEnum):
    CONFIRMED = "confirmed"
    CANCELLED = "cancelled"


class CancelledBy(StrEnum):
    USER = "user"
    ORGANIZER = "organizer"
    SYSTEM = "system"


class ReservationCreate(BaseModel):
    seats: Annotated[int, Field(ge=SEATS_MIN, le=SEATS_MAX)]


class ReservationPublic(BaseModel):
    id: str
    event_id: str
    seats: int
    status: ReservationStatus
    created_at: datetime
    cancelled_at: datetime | None
    cancelled_by: CancelledBy | None


class ReservationEvent(BaseModel):
    """What "my reservations" shows about the event, so the list needs no second request."""

    id: str
    title: str
    slug: str
    category: Category
    city: str
    venue: str
    starts_at: datetime
    ends_at: datetime
    image: str | None
    status: EventStatus
    is_past: bool
    cancellation_hours: CancellationHours


class MyReservation(ReservationPublic):
    event: ReservationEvent


class Attendee(BaseModel):
    id: str
    display_name: str
    email: str


class EventReservation(ReservationPublic):
    """A row in the organizer's list for one event."""

    user: Attendee


class MyReservationsQuery(BaseModel):
    """`upcoming` (default): events that have not ended, soonest first. `past`: latest first."""

    when: When = When.UPCOMING
    page: PageNumber = 1
    page_size: PageSize = DEFAULT_PAGE_SIZE


class EventReservationsQuery(BaseModel):
    """Newest first. `status` narrows the list; without it every reservation is listed."""

    status: ReservationStatus | None = None
    page: PageNumber = 1
    page_size: PageSize = DEFAULT_PAGE_SIZE
