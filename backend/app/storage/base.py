from dataclasses import dataclass
from typing import Protocol

from app.config import StorageName


@dataclass(frozen=True)
class StoredImage:
    url: str
    # What the storage needs to delete the file later. Internal, never returned.
    storage_id: str


class ImageStorage(Protocol):
    """Somewhere to keep processed images. Every image is WebP."""

    name: StorageName

    async def save(self, data: bytes, key: str) -> StoredImage:
        """Store `data` under `key` (unique, no extension) and return where it lives."""
        ...

    async def delete(self, storage_id: str) -> None:
        """Remove a stored image. A missing file is not an error."""
        ...
