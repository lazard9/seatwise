from pathlib import Path

from app.config import Settings, StorageName
from app.storage.base import ImageStorage, StoredImage
from app.storage.cloudinary import CloudinaryStorage
from app.storage.local import MEDIA_ROUTE, LocalStorage

__all__ = [
    "MEDIA_ROUTE",
    "ImageStorage",
    "LocalStorage",
    "StoredImage",
    "build_storages",
]


def build_storages(settings: Settings) -> dict[StorageName, ImageStorage]:
    """Every storage that can be reached. Local is always there, so its old files can
    still be deleted after a switch to Cloudinary."""
    storages: dict[StorageName, ImageStorage] = {
        StorageName.LOCAL: LocalStorage(Path(settings.media_dir), settings.api_public_url),
    }
    if settings.cloudinary_configured:
        storages[StorageName.CLOUDINARY] = CloudinaryStorage(
            settings.cloudinary_cloud_name,
            settings.cloudinary_api_key,
            settings.cloudinary_api_secret,
            settings.cloudinary_folder,
        )
    return storages
