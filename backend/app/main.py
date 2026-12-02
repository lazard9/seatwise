import asyncio
import contextlib
from collections.abc import AsyncGenerator
from contextlib import asynccontextmanager
from datetime import timedelta
from pathlib import Path

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles

from app.config import Settings, get_settings
from app.database.client import create_client
from app.database.indexes import ensure_indexes
from app.errors import register_error_handlers
from app.routes import (
    auth,
    comments,
    events,
    favorites,
    health,
    images,
    reservations,
    reviews,
    users,
)
from app.services.uploads import run_cleanup_forever
from app.storage import MEDIA_ROUTE, build_storages


def create_app(settings: Settings | None = None) -> FastAPI:
    """Build the app. Run it with `uvicorn app.main:create_app --factory`."""
    settings = settings or get_settings()

    @asynccontextmanager
    async def lifespan(app: FastAPI) -> AsyncGenerator[None]:
        client = create_client(settings.mongodb_url, settings.mongodb_timeout_ms)
        app.state.mongo_client = client
        app.state.db = client[settings.database_name]
        try:
            # Fails fast when MongoDB is unreachable, so a broken deploy does not start.
            await ensure_indexes(app.state.db)
            cleanup = _start_cleanup(app, settings)
            try:
                yield
            finally:
                if cleanup is not None:
                    cleanup.cancel()
                    with contextlib.suppress(asyncio.CancelledError):
                        await cleanup
        finally:
            await client.close()

    app = FastAPI(title="Seatwise API", version="0.1.0", lifespan=lifespan)
    app.state.settings = settings
    app.state.storages = build_storages(settings)

    app.add_middleware(
        CORSMiddleware,
        allow_origins=settings.cors_origins,
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
    )

    register_error_handlers(app)
    app.include_router(health.router)
    app.include_router(auth.router)
    app.include_router(users.router)
    app.include_router(events.router)
    app.include_router(images.router)
    app.include_router(reservations.router)
    app.include_router(favorites.router)
    app.include_router(reviews.router)
    app.include_router(comments.router)

    # Locally stored uploads. With Cloudinary the folder simply stays empty.
    media_dir = Path(settings.media_dir)
    media_dir.mkdir(parents=True, exist_ok=True)
    app.mount(MEDIA_ROUTE, StaticFiles(directory=media_dir), name="media")
    return app


def _start_cleanup(app: FastAPI, settings: Settings) -> asyncio.Task[None] | None:
    """Delete unused uploads in the background. Runs inside the API process, so with
    several API replicas each runs its own; the conditional deletes keep that safe."""
    if settings.upload_cleanup_interval_hours <= 0:
        return None
    return asyncio.create_task(
        run_cleanup_forever(
            app.state.db,
            app.state.storages,
            max_age=timedelta(hours=settings.orphan_upload_max_age_hours),
            interval=timedelta(hours=settings.upload_cleanup_interval_hours),
        )
    )
