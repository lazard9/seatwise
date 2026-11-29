from typing import Annotated

from fastapi import Depends, Request

from app.config import StorageName
from app.storage.base import ImageStorage


def get_storages(request: Request) -> dict[StorageName, ImageStorage]:
    return request.app.state.storages


def get_upload_storage(request: Request) -> ImageStorage:
    """Where new uploads go, as IMAGE_STORAGE says."""
    return request.app.state.storages[request.app.state.settings.image_storage]


Storages = Annotated[dict[StorageName, ImageStorage], Depends(get_storages)]
UploadStorage = Annotated[ImageStorage, Depends(get_upload_storage)]
