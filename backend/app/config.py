from __future__ import annotations

import logging
import os
from functools import lru_cache
from pathlib import Path

from pydantic import model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

logger = logging.getLogger(__name__)


def resolve_gcp_credentials_path(
    *,
    gcs_key_file: str = "",
    gcs_key_file_host_path: str = "",
) -> str:
    """
  Return the first existing service-account JSON path.

  Docker uses GCS_KEY_FILE=/run/secrets/gcs-key.json (mounted from GCS_KEY_FILE_HOST_PATH).
  Local/WSL runs should set GCS_KEY_FILE_HOST_PATH or GOOGLE_APPLICATION_CREDENTIALS.
  """
    candidates = [
        (gcs_key_file or "").strip(),
        (gcs_key_file_host_path or "").strip(),
        (os.environ.get("GOOGLE_APPLICATION_CREDENTIALS") or "").strip(),
        (os.environ.get("GCS_KEY_FILE_HOST_PATH") or "").strip(),
    ]
    seen: set[str] = set()
    for path in candidates:
        if not path or path in seen:
            continue
        seen.add(path)
        if Path(path).is_file():
            return path
    return ""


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
    variable is not set - they are not meant to pin team-specific hosts or buckets.
    """

    model_config = SettingsConfigDict(
        # Local runs from backend/ use repo-root `.env` (docker-compose injects env directly).
        env_file=(".env", "../.env"),
        env_file_encoding="utf-8",
        extra="ignore",
    )

    gcs_env: str = "emulator"
    gcs_emulator_host: str = ""
    # When true, BT upload (/api/upload/*) uses fake GCS even if GCS_ENV=production (UAT hybrid).
    bt_upload_gcs_emulator_enabled: bool = True
    bt_upload_gcs_emulator_host: str = "192.168.10.3:4444"
    gcs_bucket_name: str = ""
    gcs_moved_from_prefix: str = "moved-from-storage/"
    gcs_key_file: str = ""
    # Host path to SA JSON (docker-compose mounts this into gcs_key_file inside the container).
    gcs_key_file_host_path: str = ""
    gcs_project_id: str = ""
    # GCS Pub/Sub push worker (optional — disabled by default; used only by pubsub-worker).
    gcs_pubsub_enabled: bool = False
    gcp_project_id: str = ""
    gcs_pubsub_subscription: str = "trj-ingest-sub"
    gcs_pubsub_push_port: int = 8001
    gcs_pubsub_push_audience: str = ""
    gcs_pubsub_verify_jwt: bool = False
    gcs_pubsub_created_by: str = "gcs_pubsub_ingest"
    # When false, re-ingest same transaction_id as a new dim_job_trans row (append).
    gcs_pubsub_json_idempotency: bool = True
    # Concept B: full JSON export in Pub/Sub message.data (no GCS download).
    gcs_pubsub_direct_json_enabled: bool = True
    # Recommended safe limit; Pub/Sub hard cap is 10 MB per message.
    gcs_pubsub_direct_json_max_mb: int = 7
    # Multi-message chunk assembly for large inline exports.
    gcs_pubsub_chunk_enabled: bool = True
    cors_origins: str = "http://localhost:5173,http://localhost:3000"
    upload_max_file_mb: int = 256
    upload_max_total_mb: int = 4096
    # Unknown-template notice. The on/off switch and the mailbox choice
    # (gmail or outlook, only one) live in frontend/src/lib/featureFlags.js.
    # GMAIL_SMTP_APP_PASSWORD is a Google App Password, not the account password.
    # OUTLOOK_SMTP_PASSWORD is the Microsoft 365 mailbox password or an app password.
    # Outlook mail is sent through smtp.office365.com port 587.
    # Each *_NOTIFY_TO may list several addresses, separated by commas.
    # It defaults to that provider's sender when left empty.
    gmail_smtp_user: str = ""
    gmail_smtp_app_password: str = ""
    gmail_notify_to: str = ""
    outlook_smtp_user: str = ""
    outlook_smtp_password: str = ""
    outlook_notify_to: str = ""
    # When false, unmatched deliverables are rejected instead of stored as supporting files.
    deliverable_fallback_as_supporting_file: bool = False
    deliverable_save_worksheet_embedded_images: bool = True
    upload_max_concurrent_resumable: int = 32
    plot_bulk_max_items: int = 100

    # Per-IP requests per minute (SlowAPI). Override via env e.g. RATE_LIMIT_RESUMABLE_INIT_PER_MIN=2000
    rate_limit_resumable_init_per_min: int = 1500
    rate_limit_limits_per_min: int = 300
    rate_limit_multipart_per_min: int = 300
    rate_limit_metrocount_existing_per_min: int = 300
    rate_limit_gcs_browse_per_min: int = 60
    rate_limit_gcs_search_per_min: int = 300
    rate_limit_gcs_resolve_per_min: int = 40
    rate_limit_plot_per_min: int = 600
    # Set RATE_LIMIT_DISABLED=true to disable SlowAPI (stress testing). Default false = limits on.
    rate_limit_disabled: bool = False

    # Database (optional - only needed for DB plotting).
    # Set DATABASE_URL directly OR set DB_SECRET_NAME to a Google Secret Manager resource name.
    db_secret_name: str = ""
    database_url: str = ""
    database_environment: str = ""
    db_schema: str = "public"
    deliverables_schema: str = ""  # unused; deliverables live in db_schema
    database_pool_size: int = 100
    database_max_overflow: int = 20
    database_pool_timeout_sec: int = 60

    # Auth method:
    #   "jwt"   = Express auth-server issues JWT; FastAPI verifies it (recommended).
    #   "ntlm"  = pure-Python NTLM handshake (legacy, no keytab).
    #   "proxy" = Apache GSSAPI X-Remote-User (requires keytab).
    auth_method: str = "proxy"

    # Shared secret with the Express auth-server. Required when AUTH_METHOD=jwt.
    jwt_secret: str = ""

    # Local dev only: sAMAccountName when Apache X-Remote-User is absent. Leave empty in prod.
    windows_user: str = ""
    ad_dc: str = "samba-ad.ad.one-nds.net"
    ad_base_dn: str = "DC=ad,DC=one-nds,DC=net"
    ad_bind_user: str = ""       # Optional service account DN for LDAP bind
    ad_bind_password: str = ""   # Optional service account password

    @property
    def cors_origins_list(self) -> list[str]:
        return [o.strip() for o in self.cors_origins.split(",") if o.strip()]

    @model_validator(mode="after")
    def require_gcs_config(self) -> "Settings":
        if not (self.gcs_bucket_name or "").strip():
            raise ValueError("Set GCS_BUCKET_NAME in the environment or backend `.env`.")
        if self.gcs_env.strip().lower() == "emulator" and not (self.gcs_emulator_host or "").strip():
            raise ValueError("Set GCS_EMULATOR_HOST when GCS_ENV=emulator (see `.env`).")

        if (self.database_url or "").strip():
            return self

        secret_ref = (self.db_secret_name or "").strip()
        if not secret_ref:
            return self

        if secret_ref.startswith(("postgresql://", "postgres://")):
            self.database_url = secret_ref
            return self

        key_file = resolve_gcp_credentials_path(
            gcs_key_file=self.gcs_key_file,
            gcs_key_file_host_path=self.gcs_key_file_host_path,
        )
        if not key_file:
            raise ValueError(
                "DB_SECRET_NAME is set but no service account JSON was found. "
                "For local runs set GCS_KEY_FILE_HOST_PATH (or GOOGLE_APPLICATION_CREDENTIALS) "
                "to your .json key file, or set DATABASE_URL directly in .env."
            )
        try:
            self.database_url = _fetch_secret(secret_ref, key_file)
        except Exception as exc:
            raise ValueError(f"Could not resolve DATABASE_URL from DB_SECRET_NAME: {exc}") from exc

        return self


@lru_cache
def get_settings() -> Settings:
    return Settings()
