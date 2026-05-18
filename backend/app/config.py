from __future__ import annotations

import logging
import os
from functools import lru_cache

from pydantic import model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

logger = logging.getLogger(__name__)


def _fetch_secret(secret_name: str, key_file: str) -> str:
    """Fetch a secret value from Google Secret Manager."""
    from google.cloud import secretmanager
    from google.oauth2 import service_account

    if key_file:
        creds = service_account.Credentials.from_service_account_file(
            key_file,
            scopes=["https://www.googleapis.com/auth/cloud-platform"],
        )
        client = secretmanager.SecretManagerServiceClient(credentials=creds)
    else:
        client = secretmanager.SecretManagerServiceClient()

    response = client.access_secret_version(name=secret_name)
    return response.payload.data.decode("utf-8").strip()


class Settings(BaseSettings):
    """
    Values are read from the process environment and from a `.env` file next to the
    working directory (pydantic-settings). Python field defaults apply only when a
    variable is not set — they are not meant to pin team-specific hosts or buckets.
    """

    model_config = SettingsConfigDict(env_file=".env", env_file_encoding="utf-8", extra="ignore")

    gcs_env: str = "emulator"
    gcs_emulator_host: str = ""
    gcs_bucket_name: str = ""
    gcs_moved_from_prefix: str = "moved-from-storage/"
    gcs_key_file: str = ""
    gcs_project_id: str = ""
    database_url: str = ""
    db_secret_name: str = ""
    cors_origins: str = "http://localhost:5173,http://localhost:3000"
    upload_max_file_mb: int = 100
    upload_max_total_mb: int = 500
    upload_max_concurrent_resumable: int = 4

    # Per-IP requests per minute (SlowAPI). Override via env e.g. RATE_LIMIT_RESUMABLE_INIT_PER_MIN=400
    rate_limit_resumable_init_per_min: int = 300
    rate_limit_limits_per_min: int = 120
    rate_limit_multipart_per_min: int = 30
    rate_limit_gcs_browse_per_min: int = 60
    rate_limit_gcs_resolve_per_min: int = 40
    rate_limit_plot_per_min: int = 300

    # Database (optional — only needed for DB plotting).
    # Set DATABASE_URL directly OR set DB_SECRET_NAME to a Google Secret Manager resource name.
    db_secret_name: str = ""
    database_url: str = ""

    @property
    def cors_origins_list(self) -> list[str]:
        return [o.strip() for o in self.cors_origins.split(",") if o.strip()]

    @model_validator(mode="after")
    def require_gcs_config(self) -> "Settings":
        if not (self.database_url or "").strip() and (self.db_secret_name or "").strip():
            secret_ref = self.db_secret_name.strip()
            if secret_ref.startswith(("postgresql://", "postgres://")):
                self.database_url = secret_ref
            else:
                try:
                    from google.cloud import secretmanager

                    client = secretmanager.SecretManagerServiceClient()
                    response = client.access_secret_version(name=secret_ref)
                    secret_value = response.payload.data.decode("utf-8").strip()
                    if secret_value:
                        self.database_url = secret_value
                except Exception as exc:
                    raise ValueError(f"Could not resolve DATABASE_URL from DB_SECRET_NAME: {exc}") from exc

        if not (self.database_url or "").strip():
            raise ValueError("Set DATABASE_URL or DB_SECRET_NAME in the environment or backend `.env`.")

        if not (self.gcs_bucket_name or "").strip():
            raise ValueError("Set GCS_BUCKET_NAME in the environment or backend `.env`.")
        if self.gcs_env.strip().lower() == "emulator" and not (self.gcs_emulator_host or "").strip():
            raise ValueError("Set GCS_EMULATOR_HOST when GCS_ENV=emulator (see `.env`).")

        # Resolve DATABASE_URL from Secret Manager when not set directly.
        # DB is optional — a warning is logged if the fetch fails; plotting is disabled.
        if not self.database_url and self.db_secret_name:
            key_file = (self.gcs_key_file or "").strip() or (os.environ.get("GOOGLE_APPLICATION_CREDENTIALS") or "").strip()
            try:
                self.database_url = _fetch_secret(self.db_secret_name, key_file)
            except Exception as exc:
                logger.warning(
                    "DB_SECRET_NAME set but Secret Manager fetch failed — "
                    "database plotting will be disabled. Error: %s",
                    exc,
                )

        return self


@lru_cache
def get_settings() -> Settings:
    return Settings()
