from pathlib import Path
from typing import Any

import cloudinary.uploader
import pytest

from app.config import StorageName
from app.storage import LocalStorage, build_storages
from app.storage.cloudinary import CloudinaryStorage
from tests.conftest import make_settings


async def test_local_storage_saves_and_deletes(tmp_path: Path) -> None:
    storage = LocalStorage(tmp_path, "http://api.example/")

    stored = await storage.save(b"webp bytes", "abc")

    assert stored.url == "http://api.example/media/abc.webp"
    assert (tmp_path / stored.storage_id).read_bytes() == b"webp bytes"
    await storage.delete(stored.storage_id)
    assert not (tmp_path / stored.storage_id).exists()


async def test_local_storage_ignores_a_missing_file(tmp_path: Path) -> None:
    await LocalStorage(tmp_path, "http://api").delete("gone.webp")


async def test_local_storage_never_leaves_its_folder(tmp_path: Path) -> None:
    storage = LocalStorage(tmp_path / "media", "http://api")
    with pytest.raises(ValueError, match="outside"):
        await storage.delete("../secret.txt")


async def test_cloudinary_storage_uploads_into_its_folder(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    calls: list[tuple[str, Any, dict[str, Any]]] = []

    def fake_upload(file: Any, **options: Any) -> dict[str, str]:
        calls.append(("upload", file.read(), options))
        return {"secure_url": "https://res.example/seatwise/abc.webp", "public_id": "seatwise/abc"}

    def fake_destroy(public_id: str, **options: Any) -> dict[str, str]:
        calls.append(("destroy", public_id, options))
        return {"result": "ok"}

    monkeypatch.setattr(cloudinary.uploader, "upload", fake_upload)
    monkeypatch.setattr(cloudinary.uploader, "destroy", fake_destroy)
    storage = CloudinaryStorage("cloud", "key", "secret", "seatwise")

    stored = await storage.save(b"webp bytes", "abc")
    await storage.delete(stored.storage_id)

    assert stored.url == "https://res.example/seatwise/abc.webp"
    assert stored.storage_id == "seatwise/abc"
    (_, data, upload_options), (_, public_id, destroy_options) = calls
    assert data == b"webp bytes"
    assert upload_options["public_id"] == "abc"
    assert upload_options["folder"] == "seatwise"
    assert upload_options["overwrite"] is False
    assert upload_options["api_secret"] == "secret"
    assert public_id == "seatwise/abc"
    assert destroy_options["invalidate"] is True


def test_cloudinary_is_available_only_when_configured() -> None:
    assert set(build_storages(make_settings())) == {StorageName.LOCAL}

    configured = make_settings(
        cloudinary_cloud_name="cloud", cloudinary_api_key="key", cloudinary_api_secret="secret"
    )
    assert set(build_storages(configured)) == {StorageName.LOCAL, StorageName.CLOUDINARY}
