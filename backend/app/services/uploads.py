"""Uploaded images: store, attach to an event, release, clean up.

Each upload is a row in `uploads` with its URL, storage, storage id, uploader and
`touched_at`. Attaching an image to an event refreshes `touched_at`. Every delete
filters on the `touched_at` it read, so an image attached by someone at the same
moment is never deleted under them: their write changed the value and the delete
matches nothing.
"""

import asyncio
import logging
import uuid
from datetime import datetime, timedelta
from typing import Any

from bson import ObjectId
from pymongo.asynchronous.collection import AsyncCollection
from pymongo.asynchronous.database import AsyncDatabase

from app.config import StorageName
from app.errors import Forbidden, Unprocessable
from app.models.users import Role
from app.services.users import UserDoc
from app.storage import ImageStorage
from app.utils.images import process_image
from app.utils.time import utcnow

logger = logging.getLogger(__name__)

type UploadDoc = dict[str, Any]
type Uploads = AsyncCollection[UploadDoc]
type Db = AsyncDatabase[dict[str, Any]]
type Storages = dict[StorageName, ImageStorage]


async def store_upload(
    uploads: Uploads, storage: ImageStorage, data: bytes, uploader: UserDoc
) -> UploadDoc:
    """Process the file, store it and record who uploaded it."""
    processed = await asyncio.to_thread(process_image, data)
    stored = await storage.save(processed, uuid.uuid4().hex)
    now = utcnow()
    doc: UploadDoc = {
        "url": stored.url,
        "storage": storage.name.value,
        "storage_id": stored.storage_id,
        "uploader_id": uploader["_id"],
        "created_at": now,
        "touched_at": now,
    }
    try:
        result = await uploads.insert_one(doc)
    except Exception:
        # Without a record nothing would ever delete the file.
        await storage.delete(stored.storage_id)
        raise
    doc["_id"] = result.inserted_id
    return doc


async def claim_image(uploads: Uploads, url: str, owner_id: ObjectId, actor: UserDoc) -> UploadDoc:
    """The upload behind `url`, when an event owned by `owner_id` may use it.

    An event may use only images its organizer uploaded, unless an admin sets it.
    Claiming refreshes `touched_at`, which keeps the cleanup away from the file.
    """
    upload = await uploads.find_one({"url": url})
    if upload is None:
        raise Unprocessable("The image must be uploaded first", code="UNKNOWN_IMAGE")
    if actor["role"] != Role.ADMIN.value and upload["uploader_id"] != owner_id:
        raise Forbidden("This image was uploaded by someone else", code="IMAGE_NOT_OWNED")
    touched = await uploads.find_one_and_update(
        {"_id": upload["_id"]}, {"$set": {"touched_at": utcnow()}}
    )
    if touched is None:
        # Deleted by the cleanup between the two reads.
        raise Unprocessable("The image must be uploaded first", code="UNKNOWN_IMAGE")
    return upload


async def _delete_if_unused(db: Db, storages: Storages, upload: UploadDoc) -> bool:
    """Delete the upload and its file when no event uses it and nobody claimed it since."""
    if await db.events.find_one({"image": upload["url"]}, {"_id": 1}) is not None:
        return False
    storage = storages.get(StorageName(upload["storage"]))
    if storage is None:
        # Its storage is not configured any more; keep the record so a later run can.
        logger.warning(
            "Upload %s is in %s, which is not configured", upload["_id"], upload["storage"]
        )
        return False
    result = await db.uploads.delete_one({"_id": upload["_id"], "touched_at": upload["touched_at"]})
    if result.deleted_count == 0:
        return False
    try:
        await storage.delete(upload["storage_id"])
    except Exception:
        # The record is gone, so the file is only wasted space. The request still succeeds.
        logger.exception("Could not delete stored image %s", upload["storage_id"])
    return True


async def release_image(db: Db, storages: Storages, url: str | None) -> None:
    """Called after an event stops using `url`. Deletes it unless another event uses it."""
    if url is None:
        return
    upload = await db.uploads.find_one({"url": url})
    if upload is not None:
        await _delete_if_unused(db, storages, upload)


async def delete_orphans(
    db: Db, storages: Storages, max_age: timedelta, now: datetime | None = None
) -> int:
    """Delete uploads that no event has used for `max_age`. Returns how many went."""
    cutoff = (now or utcnow()) - max_age
    deleted = 0
    async for upload in db.uploads.find({"touched_at": {"$lt": cutoff}}):
        if await _delete_if_unused(db, storages, upload):
            deleted += 1
    return deleted


async def run_cleanup_forever(
    db: Db, storages: Storages, max_age: timedelta, interval: timedelta
) -> None:
    """Background task: clean up orphans every `interval`. The first run waits one interval,
    so a restart loop does not hammer the storage."""
    while True:
        await asyncio.sleep(interval.total_seconds())
        try:
            count = await delete_orphans(db, storages, max_age)
            if count:
                logger.info("Deleted %d unused uploads", count)
        except Exception:
            # One failed run must not stop the next ones.
            logger.exception("Upload cleanup failed")
