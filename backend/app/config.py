from enum import StrEnum
from functools import lru_cache
from typing import Annotated, Self

from pydantic import Field, field_validator, model_validator
from pydantic_settings import BaseSettings, NoDecode, SettingsConfigDict

MIN_SECRET_BYTES = 32
PLACEHOLDER_MARKER = "change-me"


class StorageName(StrEnum):
    LOCAL = "local"
    CLOUDINARY = "cloudinary"


class Settings(BaseSettings):
    """Application settings, read from the environment and `backend/.env`.

    Construction fails on a missing or weak secret, so the app refuses to start.
    """

    model_config = SettingsConfigDict(env_file=".env", env_file_encoding="utf-8", extra="ignore")

    mongodb_url: str = "mongodb://localhost:27017/?replicaSet=rs0"
    database_name: str = "seatwise"
    mongodb_timeout_ms: int = Field(default=5000, ge=100)
    jwt_secret: str
    access_token_expire_minutes: int = Field(default=15, ge=1, le=60)
    refresh_token_expire_days: int = Field(default=7, ge=1, le=90)
    # A rotated refresh token is still accepted this long, so two tabs that
    # refresh at the same moment do not sign the user out.
    refresh_grace_seconds: int = Field(default=10, ge=0, le=60)
    # Off for local http; must be on in production (https).
    refresh_cookie_secure: bool = False
    # NoDecode: the env value is a comma-separated string, not JSON.
    cors_origins: Annotated[list[str], NoDecode] = ["http://localhost:5173"]

    # Where new uploads go. Each upload records its storage, so a switch later
    # still deletes older files from where they live.
    image_storage: StorageName = StorageName.LOCAL
    media_dir: str = "media"
    # Base for links to locally stored images.
    api_public_url: str = "http://localhost:8000"
    cloudinary_cloud_name: str = ""
    cloudinary_api_key: str = ""
    cloudinary_api_secret: str = ""
    cloudinary_folder: str = "seatwise"
    max_upload_bytes: int = Field(default=5 * 1024 * 1024, ge=1024)
    # Uploads not used by any event after this long are deleted.
    orphan_upload_max_age_hours: int = Field(default=24, ge=1)
    # How often that cleanup runs. 0 turns it off.
    upload_cleanup_interval_hours: float = Field(default=6, ge=0)

    @property
    def cloudinary_configured(self) -> bool:
        return all(
            (self.cloudinary_cloud_name, self.cloudinary_api_key, self.cloudinary_api_secret)
        )

    @model_validator(mode="after")
    def storage_must_be_configured(self) -> Self:
        if self.image_storage is StorageName.CLOUDINARY and not self.cloudinary_configured:
            raise ValueError(
                "IMAGE_STORAGE=cloudinary needs CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY "
                "and CLOUDINARY_API_SECRET"
            )
        return self

    @field_validator("jwt_secret")
    @classmethod
    def secret_must_be_strong(cls, value: str) -> str:
        if PLACEHOLDER_MARKER in value:
            raise ValueError("JWT_SECRET still has the placeholder value from .env.example")
        if len(value.encode()) < MIN_SECRET_BYTES:
            raise ValueError(f"JWT_SECRET must be at least {MIN_SECRET_BYTES} bytes")
        return value

    @field_validator("cors_origins", mode="before")
    @classmethod
    def split_origins(cls, value: object) -> object:
        if isinstance(value, str):
            return [origin.strip() for origin in value.split(",") if origin.strip()]
        return value


@lru_cache
def get_settings() -> Settings:
    # Required values come from the environment, not from arguments.
    return Settings()  # type: ignore[call-arg]
