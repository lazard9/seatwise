from pydantic import BaseModel


class ImagePublic(BaseModel):
    """An uploaded image. Send `url` as the event's `image` to use it."""

    url: str
