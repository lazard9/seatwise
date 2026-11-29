from fastapi import APIRouter, UploadFile, status

from app.auth.dependencies import AppSettings, OrganizerUser
from app.database.dependencies import Database
from app.errors import PayloadTooLarge
from app.models.images import ImagePublic
from app.services import uploads as uploads_service
from app.storage.dependencies import UploadStorage

router = APIRouter(prefix="/images", tags=["images"])


@router.post("", status_code=status.HTTP_201_CREATED)
async def upload_image(
    file: UploadFile,
    user: OrganizerUser,
    db: Database,
    storage: UploadStorage,
    settings: AppSettings,
) -> ImagePublic:
    """Upload one JPEG, PNG or WebP image as the multipart field `file`.

    It is resized, saved as WebP and stripped of metadata. Organizer or admin.
    """
    limit = settings.max_upload_bytes
    # One byte more than the limit is enough to know the file is too big.
    data = await file.read(limit + 1)
    if len(data) > limit:
        raise PayloadTooLarge(
            f"The image is larger than {limit // (1024 * 1024)} MB", code="FILE_TOO_LARGE"
        )
    upload = await uploads_service.store_upload(db.uploads, storage, data, user)
    return ImagePublic(url=upload["url"])
