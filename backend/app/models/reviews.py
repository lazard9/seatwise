from datetime import datetime
from typing import Annotated

from pydantic import BaseModel, BeforeValidator, Field, StringConstraints

from app.models.common import DEFAULT_PAGE_SIZE, PageNumber, PageSize, blank_to_none

RATING_MIN = 1
RATING_MAX = 5
REVIEW_TEXT_MAX_LENGTH = 2000

ReviewTextValue = Annotated[
    str, StringConstraints(strip_whitespace=True, max_length=REVIEW_TEXT_MAX_LENGTH)
]


class ReviewWrite(BaseModel):
    """Body for create and edit. The text is plain text, never HTML."""

    rating: Annotated[int, Field(strict=True, ge=RATING_MIN, le=RATING_MAX)]
    text: Annotated[ReviewTextValue | None, BeforeValidator(blank_to_none)] = None


class ReviewAuthor(BaseModel):
    id: str
    display_name: str


class ReviewPublic(BaseModel):
    id: str
    event_id: str
    author: ReviewAuthor
    rating: int
    text: str | None
    created_at: datetime
    updated_at: datetime


class ReviewsQuery(BaseModel):
    page: PageNumber = 1
    page_size: PageSize = DEFAULT_PAGE_SIZE
