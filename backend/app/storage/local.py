import asyncio
from pathlib import Path

from app.config import StorageName
from app.storage.base import StoredImage

MEDIA_ROUTE = "/media"


class LocalStorage:
    """Files on disk under `root`, served by the app at /media."""

    name = StorageName.LOCAL

    def __init__(self, root: Path, public_url: str) -> None:
        self.root = root
        self.base_url = f"{public_url.rstrip('/')}{MEDIA_ROUTE}"

    def _path(self, storage_id: str) -> Path:
        path = (self.root / storage_id).resolve()
        # Ids come from our own records, but a path outside the folder is never touched.
        if not path.is_relative_to(self.root.resolve()):
            raise ValueError(f"Storage id outside the media folder: {storage_id}")
        return path

    async def save(self, data: bytes, key: str) -> StoredImage:
        storage_id = f"{key}.webp"
        path = self._path(storage_id)
        await asyncio.to_thread(self._write, path, data)
        return StoredImage(url=f"{self.base_url}/{storage_id}", storage_id=storage_id)

    async def delete(self, storage_id: str) -> None:
        await asyncio.to_thread(self._path(storage_id).unlink, missing_ok=True)

    @staticmethod
    def _write(path: Path, data: bytes) -> None:
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(data)
