import re
from datetime import UTC, datetime
from enum import StrEnum
from typing import Annotated, Literal, Self

from pydantic import (
    AfterValidator,
    AwareDatetime,
    BaseModel,
    BeforeValidator,
    Field,
    StringConstraints,
    model_validator,
)

from app.models.common import DEFAULT_PAGE_SIZE, PageNumber, PageSize
from app.utils.html import html_to_text, sanitize_html

TITLE_MIN_LENGTH = 3
TITLE_MAX_LENGTH = 120
# Measured on the HTML the editor sends, tags included.
DESCRIPTION_MAX_LENGTH = 20_000
TAG_MIN_LENGTH = 2
TAG_MAX_LENGTH = 30
TAGS_MAX = 10
PARTICIPANTS_MAX = 20
CAPACITY_MAX = 100_000
PRICE_MAX = 1_000_000

# Hours before the start until which a reservation can be cancelled; 0 means until the start.
type CancellationHours = Literal[0, 24, 48]


class Category(StrEnum):
    MUSIC = "music"
    THEATRE = "theatre"
    TALK = "talk"
    WORKSHOP = "workshop"
    SPORT = "sport"
    FESTIVAL = "festival"
    OTHER = "other"


class EventStatus(StrEnum):
    DRAFT = "draft"
    PUBLISHED = "published"
    CANCELLED = "cancelled"


def _to_utc(value: datetime) -> datetime:
    return value.astimezone(UTC)


def _blank_to_none(value: object) -> object:
    # Forms send "" for an empty optional field; store it as missing.
    if isinstance(value, str) and not value.strip():
        return None
    return value


def _round_price(value: float) -> float:
    return round(value, 2)


def _clean_description(value: str) -> str:
    cleaned = sanitize_html(value)
    if not html_to_text(cleaned):
        raise ValueError("description must contain text")
    return cleaned


_SPACES = re.compile(r"\s+")


def _normalize_tag(value: object) -> object:
    # "  Jazz   Night " and "jazz night" are the same tag.
    if isinstance(value, str):
        return _SPACES.sub(" ", value).strip().lower()
    return value


def _unique[T](values: list[T]) -> list[T]:
    return list(dict.fromkeys(values))


Title = Annotated[
    str,
    StringConstraints(
        strip_whitespace=True, min_length=TITLE_MIN_LENGTH, max_length=TITLE_MAX_LENGTH
    ),
]
Description = Annotated[
    str,
    StringConstraints(min_length=1, max_length=DESCRIPTION_MAX_LENGTH),
    AfterValidator(_clean_description),
]
City = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=80)]
Venue = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=120)]
AddressText = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=200)]
Address = Annotated[AddressText | None, BeforeValidator(_blank_to_none)]
# The URL `POST /images` returned. The service checks it belongs to a known upload.
ImageUrlText = Annotated[
    str, StringConstraints(strip_whitespace=True, min_length=1, max_length=500)
]
ImageUrl = Annotated[ImageUrlText | None, BeforeValidator(_blank_to_none)]
# A time without an offset is ambiguous, so it is rejected instead of guessed.
UtcDatetime = Annotated[AwareDatetime, AfterValidator(_to_utc)]
Capacity = Annotated[int, Field(ge=1, le=CAPACITY_MAX)]
Price = Annotated[float, Field(ge=0, le=PRICE_MAX), AfterValidator(_round_price)]
Tag = Annotated[
    str,
    BeforeValidator(_normalize_tag),
    StringConstraints(min_length=TAG_MIN_LENGTH, max_length=TAG_MAX_LENGTH),
]
Tags = Annotated[list[Tag], AfterValidator(_unique), Field(max_length=TAGS_MAX)]
PersonName = Annotated[str, StringConstraints(strip_whitespace=True, min_length=2, max_length=80)]
PersonRoleText = Annotated[
    str, StringConstraints(strip_whitespace=True, min_length=1, max_length=40)
]
PersonRole = Annotated[PersonRoleText | None, BeforeValidator(_blank_to_none)]


class ParticipantWrite(BaseModel):
    name: PersonName
    role: PersonRole = None


class Participant(BaseModel):
    name: str
    role: str | None
    # From the name, the same way as slugs: links and the person filter use it.
    key: str


class EventWrite(BaseModel):
    """Fields an organizer sets, on create and on edit. Everything else is the backend's."""

    title: Title
    description: Description
    category: Category
    city: City
    venue: Venue
    address: Address = None
    starts_at: UtcDatetime
    ends_at: UtcDatetime
    capacity: Capacity
    price: Price = 0
    cancellation_hours: CancellationHours = 0
    tags: Tags = []
    participants: Annotated[list[ParticipantWrite], Field(max_length=PARTICIPANTS_MAX)] = []
    # None shows the category motif instead.
    image: ImageUrl = None

    @model_validator(mode="after")
    def _ends_after_start(self) -> Self:
        if self.ends_at <= self.starts_at:
            raise ValueError("ends_at must be after starts_at")
        return self


class EventPublic(BaseModel):
    id: str
    title: str
    slug: str
    description: str
    category: Category
    city: str
    venue: str
    address: str | None
    starts_at: datetime
    ends_at: datetime
    capacity: int
    seats_taken: int
    seats_left: int
    price: float
    cancellation_hours: CancellationHours
    tags: list[str]
    participants: list[Participant]
    image: str | None
    status: EventStatus
    organizer_id: str
    organizer_name: str
    rating_avg: float
    rating_count: int
    is_past: bool
    created_at: datetime
    updated_at: datetime


class EventListItem(EventPublic):
    """An event as lists show it. `is_favorite` is false for anonymous callers."""

    is_favorite: bool


class MyReservationRef(BaseModel):
    """The caller's confirmed reservation for this event."""

    id: str
    seats: int


class EventDetail(EventListItem):
    """One event, for the event page: adds what only the signed-in caller sees."""

    my_reservation: MyReservationRef | None = None


class When(StrEnum):
    UPCOMING = "upcoming"
    PAST = "past"


class EventSort(StrEnum):
    SOONEST = "soonest"
    LATEST = "latest"
    NEWEST = "newest"
    PRICE_ASC = "price_asc"
    PRICE_DESC = "price_desc"
    RATING_DESC = "rating_desc"


SearchText = Annotated[str, StringConstraints(strip_whitespace=True, max_length=100)]
TagFilter = Annotated[str, BeforeValidator(_normalize_tag), StringConstraints(max_length=30)]


class EventListQuery(BaseModel):
    """Query parameters of `GET /events`. Every filter is optional and they combine with AND."""

    page: PageNumber = 1
    page_size: PageSize = DEFAULT_PAGE_SIZE
    search: SearchText | None = None
    category: Category | None = None
    tag: TagFilter | None = None
    city: Annotated[str, StringConstraints(strip_whitespace=True, max_length=80)] | None = None
    organizer: str | None = None
    person: Annotated[str, StringConstraints(max_length=100)] | None = None
    # Events that overlap the range: a festival running through date_from is included.
    date_from: UtcDatetime | None = None
    date_to: UtcDatetime | None = None
    min_price: Annotated[float, Field(ge=0)] | None = None
    max_price: Annotated[float, Field(ge=0)] | None = None
    free: bool = False
    has_seats: bool = False
    when: When = When.UPCOMING
    # None means the default for `when`: soonest for upcoming, latest for past.
    sort: EventSort | None = None
    # The caller's own events in every status, instead of the public list.
    mine: bool = False
