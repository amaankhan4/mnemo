from functools import lru_cache
from typing import Self

from pydantic import model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", env_file_encoding="utf-8", extra="ignore")

    app_env: str = "development"
    deployment_mode: str = "self_hosted"  # "cloud" | "self_hosted"

    secret_key: str = "dev-secret-change-me"
    access_token_expire_minutes: int = 15
    refresh_token_expire_days: int = 30
    refresh_family_max_days: int = 90

    database_url: str = "postgresql+psycopg://mnemo:mnemo@localhost:5432/mnemo"
    redis_url: str = "redis://localhost:6379/1"
    job_lease_minutes: int = 5

    object_storage_endpoint: str = "http://localhost:9000"
    object_storage_access_key: str = "mnemo"
    object_storage_secret_key: str = "mnemo-secret"
    object_storage_bucket: str = "knowledge-vault"
    object_storage_region: str = "us-east-1"  # Cloudflare R2 expects "auto"

    max_upload_mb: int = 50

    embedding_model: str = "BAAI/bge-small-en-v1.5"
    embedding_dimensions: int = 384

    @property
    def max_upload_bytes(self) -> int:
        return self.max_upload_mb * 1024 * 1024

    cors_origins: str = "http://localhost:5173"

    @property
    def cors_origin_list(self) -> list[str]:
        return [origin.strip() for origin in self.cors_origins.split(",") if origin.strip()]

    @model_validator(mode="after")
    def _require_production_secret(self) -> Self:
        """Refuse to start a production stack with the checked-in development secret."""
        if self.app_env.strip().lower() == "production" and (
            self.secret_key == "dev-secret-change-me" or len(self.secret_key) < 32
        ):
            raise ValueError("SECRET_KEY must be set to at least 32 random characters when APP_ENV=production")
        return self


@lru_cache
def get_settings() -> Settings:
    return Settings()
