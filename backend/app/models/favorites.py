from pydantic import BaseModel

from app.models.common import DEFAULT_PAGE_SIZE, PageNumber, PageSize
from app.models.events import When


class FavoritesQuery(BaseModel):
    """Query parameters of `GET /me/favorites`."""

    page: PageNumber = 1
    page_size: PageSize = DEFAULT_PAGE_SIZE
    when: When = When.UPCOMING
