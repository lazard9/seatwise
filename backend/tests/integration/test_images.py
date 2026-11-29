"""Image uploads: the endpoint, attaching images to events, release and cleanup.

Rules come from docs/patterns.md (image uploads) and brief section 8.
"""

from datetime import timedelta
from pathlib import Path
from typing import Any

import pytest
from fastapi import FastAPI
from httpx import AsyncClient
from pymongo.asynchronous.database import AsyncDatabase

from app.models.users import Role
from app.services.uploads import _delete_if_unused, claim_image, delete_orphans
from app.utils.time import utcnow
from tests.conftest import TEST_MEDIA_DIR
from tests.helpers import bearer
from tests.images import image_bytes, open_webp
from tests.integration.test_events import OWNER, caller, headers_for, payload

type Db = AsyncDatabase[dict[str, Any]]


async def upload(client: AsyncClient, headers: dict[str, str], data: bytes | None = None) -> str:
    """Upload an image and return its URL."""
    response = await client.post(
        "/images",
        files={"file": ("photo.jpg", data or image_bytes(), "image/jpeg")},
        headers=headers,
    )
    assert response.status_code == 201, response.text
    return response.json()["url"]


def stored_file(url: str) -> Path:
    return Path(TEST_MEDIA_DIR) / url.rsplit("/", 1)[1]


async def create(client: AsyncClient, headers: dict[str, str], **changes: Any) -> dict[str, Any]:
    response = await client.post("/events", json=payload(**changes), headers=headers)
    assert response.status_code == 201, response.text
    return response.json()


async def edit(
    client: AsyncClient, headers: dict[str, str], event_id: str, **changes: Any
) -> tuple[int, dict[str, Any]]:
    response = await client.put(f"/events/{event_id}", json=payload(**changes), headers=headers)
    return response.status_code, response.json()


# The endpoint


async def test_upload_stores_a_webp_and_records_the_uploader(client: AsyncClient, db: Db) -> None:
    headers = await headers_for(client, db, "owner")

    url = await upload(client, headers, image_bytes(size=(3200, 1600)))

    assert url.startswith("http://test/media/") and url.endswith(".webp")
    assert open_webp(stored_file(url).read_bytes()).size == (1600, 800)
    record = await db.uploads.find_one({"url": url})
    owner = await db.users.find_one({"email": OWNER})
    assert record is not None and owner is not None
    assert record["uploader_id"] == owner["_id"]
    assert record["storage"] == "local"
    # The app serves the file it stored.
    served = await client.get(url.removeprefix("http://test"))
    assert served.status_code == 200
    assert served.headers["content-type"] == "image/webp"


@pytest.mark.parametrize(
    ("who", "status"),
    [("admin", 201), ("owner", 201), ("attendee", 403), ("anonymous", 401)],
)
async def test_upload_permission_per_role(
    client: AsyncClient, db: Db, who: str, status: int
) -> None:
    response = await client.post(
        "/images",
        files={"file": ("a.jpg", image_bytes(), "image/jpeg")},
        headers=await headers_for(client, db, who),
    )
    assert response.status_code == status


async def test_upload_rejects_a_file_over_the_size_limit(
    client: AsyncClient, db: Db, app: FastAPI
) -> None:
    too_big = b"\xff\xd8\xff" + b"0" * app.state.settings.max_upload_bytes
    response = await client.post(
        "/images",
        files={"file": ("big.jpg", too_big, "image/jpeg")},
        headers=await headers_for(client, db, "owner"),
    )
    assert response.status_code == 413
    assert response.json()["code"] == "FILE_TOO_LARGE"
    assert await db.uploads.count_documents({}) == 0


async def test_upload_judges_the_content_not_the_declared_type(client: AsyncClient, db: Db) -> None:
    response = await client.post(
        "/images",
        files={"file": ("photo.jpg", b"<?php echo 'hi'; ?>", "image/jpeg")},
        headers=await headers_for(client, db, "owner"),
    )
    assert response.status_code == 415
    assert response.json()["code"] == "UNSUPPORTED_IMAGE_TYPE"


async def test_upload_rejects_an_empty_file(client: AsyncClient, db: Db) -> None:
    response = await client.post(
        "/images",
        files={"file": ("empty.jpg", b"", "image/jpeg")},
        headers=await headers_for(client, db, "owner"),
    )
    assert response.status_code == 400
    assert response.json()["code"] == "EMPTY_FILE"


# Attaching an image to an event


async def test_event_uses_its_organizers_upload(client: AsyncClient, db: Db) -> None:
    headers = await headers_for(client, db, "owner")
    url = await upload(client, headers)

    event = await create(client, headers, image=url)

    assert event["image"] == url
    assert "image_public_id" not in event
    stored = await db.events.find_one({"slug": event["slug"]})
    assert stored is not None and stored["image_public_id"] == stored_file(url).name


async def test_event_rejects_an_image_that_was_never_uploaded(client: AsyncClient, db: Db) -> None:
    response = await client.post(
        "/events",
        json=payload(image="https://elsewhere.example/cat.jpg"),
        headers=await headers_for(client, db, "owner"),
    )
    assert response.status_code == 422
    assert response.json()["code"] == "UNKNOWN_IMAGE"


async def test_organizer_cannot_use_another_organizers_upload(client: AsyncClient, db: Db) -> None:
    url = await upload(client, await headers_for(client, db, "other"))

    response = await client.post(
        "/events", json=payload(image=url), headers=await headers_for(client, db, "owner")
    )

    assert response.status_code == 403
    assert response.json()["code"] == "IMAGE_NOT_OWNED"


async def test_admin_may_set_any_upload_on_an_event(client: AsyncClient, db: Db) -> None:
    owner = await headers_for(client, db, "owner")
    admin = await headers_for(client, db, "admin")
    event = await create(client, owner)
    admin_url = await upload(client, admin)

    status, body = await edit(client, admin, event["id"], image=admin_url)
    assert status == 200 and body["image"] == admin_url

    # The organizer may keep editing: an unchanged image is not checked again.
    status, body = await edit(client, owner, event["id"], image=admin_url, title="Renamed")
    assert status == 200 and body["image"] == admin_url


async def test_replacing_an_image_deletes_the_old_one(client: AsyncClient, db: Db) -> None:
    headers = await headers_for(client, db, "owner")
    first = await upload(client, headers)
    second = await upload(client, headers)
    event = await create(client, headers, image=first)

    status, body = await edit(client, headers, event["id"], image=second)

    assert status == 200 and body["image"] == second
    assert await db.uploads.find_one({"url": first}) is None
    assert not stored_file(first).exists()
    assert stored_file(second).exists()


async def test_removing_an_image_deletes_it_and_shows_the_motif(
    client: AsyncClient, db: Db
) -> None:
    headers = await headers_for(client, db, "owner")
    url = await upload(client, headers)
    event = await create(client, headers, image=url)

    status, body = await edit(client, headers, event["id"], image=None)

    assert status == 200 and body["image"] is None
    assert not stored_file(url).exists()


async def test_an_image_another_event_uses_is_kept(client: AsyncClient, db: Db) -> None:
    headers = await headers_for(client, db, "owner")
    url = await upload(client, headers)
    first = await create(client, headers, image=url)
    await create(client, headers, image=url, title="Second night")

    status, _ = await edit(client, headers, first["id"], image=None)

    assert status == 200
    assert await db.uploads.find_one({"url": url}) is not None
    assert stored_file(url).exists()


async def test_deleting_an_event_deletes_its_image(client: AsyncClient, db: Db) -> None:
    owner = await headers_for(client, db, "owner")
    url = await upload(client, owner)
    event = await create(client, owner, image=url)

    response = await client.delete(
        f"/events/{event['id']}", headers=await headers_for(client, db, "admin")
    )

    assert response.status_code == 204
    assert await db.uploads.find_one({"url": url}) is None
    assert not stored_file(url).exists()


# Cleanup


async def test_cleanup_deletes_only_old_unused_uploads(
    client: AsyncClient, db: Db, app: FastAPI
) -> None:
    headers = await headers_for(client, db, "owner")
    old_unused = await upload(client, headers)
    old_used = await upload(client, headers)
    fresh = await upload(client, headers)
    await create(client, headers, image=old_used)
    long_ago = utcnow() - timedelta(days=2)
    await db.uploads.update_many(
        {"url": {"$in": [old_unused, old_used]}}, {"$set": {"touched_at": long_ago}}
    )

    deleted = await delete_orphans(db, app.state.storages, max_age=timedelta(hours=24))

    assert deleted == 1
    assert not stored_file(old_unused).exists()
    assert stored_file(old_used).exists()
    assert stored_file(fresh).exists()


async def test_cleanup_spares_an_image_claimed_while_it_runs(
    client: AsyncClient, db: Db, app: FastAPI
) -> None:
    """The cleanup read an old upload; before it deletes, an organizer attaches the image.
    The delete filters on the old `touched_at`, so it matches nothing."""
    token = await caller(client, db, Role.ORGANIZER, "racer@example.com")
    url = await upload(client, bearer(token))
    await db.uploads.update_one(
        {"url": url}, {"$set": {"touched_at": utcnow() - timedelta(days=2)}}
    )
    seen_by_cleanup = await db.uploads.find_one({"url": url})
    organizer = await db.users.find_one({"email": "racer@example.com"})
    assert seen_by_cleanup is not None and organizer is not None

    await claim_image(db.uploads, url, organizer["_id"], organizer)
    deleted = await _delete_if_unused(db, app.state.storages, seen_by_cleanup)

    assert deleted is False
    assert stored_file(url).exists()
