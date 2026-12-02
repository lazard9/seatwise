from datetime import datetime
from enum import StrEnum
from typing import Annotated

from pydantic import BaseModel, StringConstraints

from app.models.common import DEFAULT_PAGE_SIZE, PageNumber, PageSize

COMMENT_MAX_LENGTH = 1000

CommentBody = Annotated[
    str, StringConstraints(strip_whitespace=True, min_length=1, max_length=COMMENT_MAX_LENGTH)
]


class CommentStatus(StrEnum):
    VISIBLE = "visible"
    HIDDEN = "hidden"


class CommentUpdate(BaseModel):
    """The body is plain text, never HTML."""

    body: CommentBody


class CommentCreate(CommentUpdate):
    # The top-level comment this one answers; None starts a thread.
    parent_id: str | None = None


class CommentAuthor(BaseModel):
    id: str
    display_name: str


class CommentPublic(BaseModel):
    id: str
    event_id: str
    parent_id: str | None
    # Both are None for a deleted comment that is kept for its replies.
    author: CommentAuthor | None
    body: str | None
    is_deleted: bool
    # Only moderators ever receive a hidden comment.
    is_hidden: bool
    edited_at: datetime | None
    created_at: datetime


class CommentThread(CommentPublic):
    """A top-level comment with its replies, oldest first."""

    replies: list[CommentPublic]


class CommentsQuery(BaseModel):
    page: PageNumber = 1
    page_size: PageSize = DEFAULT_PAGE_SIZE
