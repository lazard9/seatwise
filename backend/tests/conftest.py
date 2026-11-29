import os
import tempfile
from collections.abc import AsyncGenerator
from typing import Any

import pytest
from fastapi import FastAPI
from httpx import ASGITransport, AsyncClient
from pymongo.asynchronous.database import AsyncDatabase

from app.config import Settings
from app.database.indexes import ensure_indexes
from app.main import create_app

TEST_DATABASE = "seatwise_test"
TEST_SECRET = "test-secret-that-is-long-enough-for-hs256-signing"
DEFAULT_TEST_MONGODB_URL = "mongodb://localhost:27017/?replicaSet=rs0"
# Uploads made by tests land here, never in backend/media.
TEST_MEDIA_DIR = tempfile.mkdtemp(prefix="seatwise-test-media-")


def make_settings(**overrides: Any) -> Settings:
    """Settings for tests. Never reads `.env`, never touches the dev database."""
    values: dict[str, Any] = {
        "mongodb_url": os.environ.get("MONGODB_URL", DEFAULT_TEST_MONGODB_URL),
        "database_name": TEST_DATABASE,
        "jwt_secret": TEST_SECRET,
        "image_storage": "local",
        "media_dir": TEST_MEDIA_DIR,
        "api_public_url": "http://test",
        # Tests call the cleanup directly.
        "upload_cleanup_interval_hours": 0,
    }
    values.update(overrides)
    return Settings(_env_file=None, **values)


@pytest.fixture(scope="session")
def settings() -> Settings:
    return make_settings()


@pytest.fixture(scope="session")
async def app(settings: Settings) -> AsyncGenerator[FastAPI]:
    application = create_app(settings)
    async with application.router.lifespan_context(application):
        # Start from an empty test database with every index in place.
        await application.state.mongo_client.drop_database(TEST_DATABASE)
        await ensure_indexes(application.state.db)
        yield application
        await application.state.mongo_client.drop_database(TEST_DATABASE)


@pytest.fixture
async def client(app: FastAPI) -> AsyncGenerator[AsyncClient]:
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as c:
        yield c


@pytest.fixture
def db(app: FastAPI) -> AsyncDatabase[dict[str, Any]]:
    return app.state.db
