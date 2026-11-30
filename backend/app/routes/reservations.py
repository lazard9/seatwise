from typing import Annotated

from fastapi import APIRouter, Query, status

from app.auth.dependencies import CurrentUser, OrganizerUser
from app.database.dependencies import Database
from app.models.common import Page
from app.models.reservations import (
    EventReservation,
    EventReservationsQuery,
    MyReservation,
    MyReservationsQuery,
    ReservationCreate,
    ReservationPublic,
)
from app.services import reservations as reservations_service
from app.services.reservations import serialize_reservation

router = APIRouter(tags=["reservations"])


@router.post("/events/{event_id}/reservations", status_code=status.HTTP_201_CREATED)
async def create_reservation(
    event_id: str, data: ReservationCreate, user: CurrentUser, db: Database
) -> ReservationPublic:
    """Reserve 1 to 6 seats. 409 when the seats do not fit or the caller already has one."""
    doc = await reservations_service.create_reservation(db, event_id, data, user)
    return serialize_reservation(doc)


@router.get("/events/{event_id}/reservations")
async def list_event_reservations(
    event_id: str,
    query: Annotated[EventReservationsQuery, Query()],
    user: OrganizerUser,
    db: Database,
) -> Page[EventReservation]:
    """For the organizer of the event and admins, newest first."""
    items, total = await reservations_service.list_event_reservations(db, event_id, user, query)
    return Page(items=items, total=total, page=query.page, page_size=query.page_size)


@router.get("/me/reservations")
async def list_my_reservations(
    query: Annotated[MyReservationsQuery, Query()], user: CurrentUser, db: Database
) -> Page[MyReservation]:
    """The caller's reservations with their events. Upcoming first by default."""
    items, total = await reservations_service.list_my_reservations(db, user, query)
    return Page(items=items, total=total, page=query.page, page_size=query.page_size)


@router.post("/reservations/{reservation_id}/cancel")
async def cancel_reservation(
    reservation_id: str, user: CurrentUser, db: Database
) -> ReservationPublic:
    """The owner cancels before the event starts; the seats are released."""
    doc = await reservations_service.cancel_reservation(db, reservation_id, user)
    return serialize_reservation(doc)
