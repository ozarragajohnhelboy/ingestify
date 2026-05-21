from __future__ import annotations

import logging
import os

from google.api_core.client_options import ClientOptions
from google.api_core.exceptions import NotFound
from google.auth.credentials import AnonymousCredentials
from google.cloud import storage
from google.oauth2 import service_account

from app.config import get_settings

settings = get_settings()
logger = logging.getLogger(__name__)


def _emulator_host() -> str:
    host = settings.gcs_emulator_host.strip()
    return host if host.startswith(("http://", "https://")) else f"http://{host}"


def get_gcs_client() -> storage.Client:
    if settings.gcs_env.strip().lower() == "production":
        try:
            key_file = settings.gcs_key_file.strip()
            if key_file and os.path.isfile(key_file):
                creds = service_account.Credentials.from_service_account_file(
                    key_file,
                    scopes=["https://www.googleapis.com/auth/cloud-platform"],
                )
                project = settings.gcs_project_id or creds.project_id
                return storage.Client(project=project, credentials=creds)
            else:
                return storage.Client(project=settings.gcs_project_id or None)
        except Exception as exc:
            raise RuntimeError(f"GCS authentication failed: {exc}") from exc

    return storage.Client(
        project="local-project",
        credentials=AnonymousCredentials(),
        client_options=ClientOptions(api_endpoint=_emulator_host()),
    )


def ensure_bucket_exists(bucket_name: str) -> None:
    """Create the bucket if it doesn't exist (emulator only)."""
    client = get_gcs_client()
    try:
        client.get_bucket(bucket_name)
    except Exception:
        try:
            client.create_bucket(bucket_name)
            logger.info("Created bucket: %s", bucket_name)
        except Exception as exc:
            logger.warning("Could not create bucket '%s': %s", bucket_name, exc)


def upload_blob(bucket_name: str, blob_name: str, data: bytes, content_type: str = "application/octet-stream") -> str:
    """Upload bytes to GCS and return the gs:// URI."""
    client = get_gcs_client()
    bucket = client.bucket(bucket_name)
    blob = bucket.blob(blob_name)
    blob.upload_from_string(data, content_type=content_type)
    return f"gs://{bucket_name}/{blob_name}"


def download_blob_bytes(bucket_name: str, blob_name: str) -> bytes:
    """Download a GCS object and return its raw bytes."""
    client = get_gcs_client()
    bucket = client.bucket(bucket_name)
    blob = bucket.blob(blob_name)
    return blob.download_as_bytes()


def delete_blob(bucket_name: str, blob_name: str) -> None:
    """Delete a GCS object (no-op if already missing)."""
    client = get_gcs_client()
    bucket = client.bucket(bucket_name)
    blob = bucket.blob(blob_name)
    try:
        blob.delete()
    except NotFound:
        return
    except Exception as exc:
        if getattr(exc, "code", None) == 404:
            return
        raise


def create_resumable_upload_session_url(
    bucket_name: str,
    blob_name: str,
    *,
    content_type: str,
    size: int | None,
    origin: str | None = None,
) -> str:
    """
    Return a resumable upload URL the browser can PUT to in chunks (Content-Range).

    For browser uploads, the bucket must allow CORS from your web origin for PUT.
    """
    client = get_gcs_client()
    bucket = client.bucket(bucket_name)
    blob = bucket.blob(blob_name)
    kwargs = {"content_type": content_type, "size": size}
    if origin:
        kwargs["origin"] = origin
    return blob.create_resumable_upload_session(**kwargs)