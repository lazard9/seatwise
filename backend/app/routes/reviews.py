from typing import Annotated

from fastapi import APIRouter, Query, status

from app.auth.dependencies import CurrentUser, OptionalUser
from app.database.dependencies import Database
from app.models.common import Page
from app.models.reviews import ReviewPublic, ReviewsQuery, ReviewWrite
from app.services import reviews as reviews_service

router = APIRouter(tags=["reviews"])


@router.get("/events/{event_id}/reviews")
async def list_reviews(
    event_id: str, query: Annotated[ReviewsQuery, Query()], user: OptionalUser, db: Database
) -> Page[ReviewPublic]:
    """Newest first."""
    items, total = await reviews_service.list_reviews(db, event_id, user, query)
    return Page(items=items, total=total, page=query.page, page_size=query.page_size)


@router.post("/events/{event_id}/reviews", status_code=status.HTTP_201_CREATED)
async def create_review(
    event_id: str, data: ReviewWrite, user: CurrentUser, db: Database
) -> ReviewPublic:
    """403 before the event ends or without a confirmed reservation; 409 for a second review."""
    return await reviews_service.create_review(db, event_id, data, user)


@router.put("/reviews/{review_id}")
async def update_review(
    review_id: str, data: ReviewWrite, user: CurrentUser, db: Database
) -> ReviewPublic:
    """The author only."""
    return await reviews_service.update_review(db, review_id, data, user)


@router.delete("/reviews/{review_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_review(review_id: str, user: CurrentUser, db: Database) -> None:
    """The author or an admin."""
    await reviews_service.delete_review(db, review_id, user)
