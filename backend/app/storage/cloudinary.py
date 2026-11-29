import asyncio
from io import BytesIO
from typing import Any

import cloudinary.uploader

from app.config import StorageName
from app.storage.base import StoredImage


class CloudinaryStorage:
    """Images on Cloudinary. The SDK is blocking, so each call runs in a worker thread."""

    name = StorageName.CLOUDINARY

    def __init__(self, cloud_name: str, api_key: str, api_secret: str, folder: str) -> None:
        # Passed on every call instead of through the SDK's global config.
        self._credentials = {
            "cloud_name": cloud_name,
            "api_key": api_key,
            "api_secret": api_secret,
        }
        self.folder = folder

    async def save(self, data: bytes, key: str) -> StoredImage:
        result: dict[str, Any] = await asyncio.to_thread(
            cloudinary.uploader.upload,
            BytesIO(data),
            public_id=key,
            folder=self.folder,
            resource_type="image",
            overwrite=False,
            **self._credentials,
        )
        return StoredImage(url=result["secure_url"], storage_id=result["public_id"])

    async def delete(self, storage_id: str) -> None:
        # "not found" comes back as a result, not an exception, so a missing file is fine.
        await asyncio.to_thread(
            cloudinary.uploader.destroy,
            storage_id,
            resource_type="image",
            invalidate=True,
            **self._credentials,
        )
