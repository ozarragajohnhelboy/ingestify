from functools import lru_cache

from pydantic import model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict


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
    gcs_key_file_host_path: str = ""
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
        return self


@lru_cache
def get_settings() -> Settings:
    return Settings()
