from typing import Annotated

from fastapi import APIRouter, Query, status

from app.auth.dependencies import CurrentUser
from app.database.dependencies import Database
from app.models.common import Page
from app.models.events import EventListItem
from app.models.favorites import FavoritesQuery
from app.services import favorites as favorites_service
from app.services.events import serialize_list_item
from app.utils.time import utcnow

router = APIRouter(prefix="/me/favorites", tags=["favorites"])


@router.get("")
async def list_favorites(
    query: Annotated[FavoritesQuery, Query()], user: CurrentUser, db: Database
) -> Page[EventListItem]:
    """The caller's saved events. Upcoming first by default."""
    docs, total = await favorites_service.list_favorites(db, user, query)
    now = utcnow()
    return Page(
        items=[serialize_list_item(doc, is_favorite=True, now=now) for doc in docs],
        total=total,
        page=query.page,
        page_size=query.page_size,
    )


@router.put("/{event_id}", status_code=status.HTTP_204_NO_CONTENT)
async def add_favorite(event_id: str, user: CurrentUser, db: Database) -> None:
    """Idempotent. 409 for a draft or a cancelled event."""
    await favorites_service.add_favorite(db, event_id, user)


@router.delete("/{event_id}", status_code=status.HTTP_204_NO_CONTENT)
async def remove_favorite(event_id: str, user: CurrentUser, db: Database) -> None:
    """Idempotent: 204 also when the event was not saved."""
    await favorites_service.remove_favorite(db, event_id, user)
