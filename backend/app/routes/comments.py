from typing import Annotated

from fastapi import APIRouter, Query, status

from app.auth.dependencies import CurrentUser, OptionalUser
from app.database.dependencies import Database
from app.models.comments import (
    CommentCreate,
    CommentPublic,
    CommentsQuery,
    CommentThread,
    CommentUpdate,
)
from app.models.common import Page
from app.services import comments as comments_service

router = APIRouter(tags=["comments"])


@router.get("/events/{event_id}/comments")
async def list_comments(
    event_id: str, query: Annotated[CommentsQuery, Query()], user: OptionalUser, db: Database
) -> Page[CommentThread]:
    """Top-level comments, newest first, each with its replies, oldest first."""
    items, total = await comments_service.list_comments(db, event_id, user, query)
    return Page(items=items, total=total, page=query.page, page_size=query.page_size)


@router.post("/events/{event_id}/comments", status_code=status.HTTP_201_CREATED)
async def create_comment(
    event_id: str, data: CommentCreate, user: CurrentUser, db: Database
) -> CommentPublic:
    """With `parent_id` it is a reply. 422 for a reply to a reply."""
    return await comments_service.create_comment(db, event_id, data, user)


@router.put("/comments/{comment_id}")
async def update_comment(
    comment_id: str, data: CommentUpdate, user: CurrentUser, db: Database
) -> CommentPublic:
    """The author only."""
    return await comments_service.update_comment(db, comment_id, data, user)


@router.delete("/comments/{comment_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_comment(comment_id: str, user: CurrentUser, db: Database) -> None:
    """The author or an admin."""
    await comments_service.delete_comment(db, comment_id, user)


@router.post("/comments/{comment_id}/hide")
async def hide_comment(comment_id: str, user: CurrentUser, db: Database) -> CommentPublic:
    """The organizer of the event or an admin."""
    return await comments_service.set_hidden(db, comment_id, user, hidden=True)


@router.post("/comments/{comment_id}/unhide")
async def unhide_comment(comment_id: str, user: CurrentUser, db: Database) -> CommentPublic:
    """The organizer of the event or an admin."""
    return await comments_service.set_hidden(db, comment_id, user, hidden=False)
