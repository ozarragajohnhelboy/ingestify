from __future__ import annotations

import logging
import os

from google.api_core.client_options import ClientOptions
from google.api_core.exceptions import NotFound
from google.auth.credentials import AnonymousCredentials
from google.cloud import storage
from google.oauth2 import service_account
from requests.adapters import HTTPAdapter

from app.config import get_settings
from app import ingest_config

settings = get_settings()
logger = logging.getLogger(__name__)
_ensured_buckets: set[tuple[str, bool]] = set()
_clients: dict[tuple, storage.Client] = {}


def _configure_connection_pool(client: storage.Client) -> storage.Client:
    """Size the client's HTTP connection pool to match download concurrency.

    google-cloud-storage shares a single ``requests`` session whose urllib3
    pool defaults to 10 connections. When many threads download blobs at once
    (see ``INGEST_CONCURRENCY``), the surplus threads block waiting for a
    free connection, silently capping real parallelism at ~10. We mount an
    adapter sized to the configured concurrency so the threads run in parallel.
    """
    try:
        pool_size = max(int(ingest_config.INGEST_CONCURRENCY), 16) + 8
        adapter = HTTPAdapter(pool_connections=pool_size, pool_maxsize=pool_size)
        http = client._http  # lazily builds the AuthorizedSession
        http.mount("https://", adapter)
        http.mount("http://", adapter)
    except Exception:
        logger.debug("Could not size GCS connection pool", exc_info=True)
    return client


def _normalize_emulator_host(host: str) -> str:
    host = host.strip()
    return host if host.startswith(("http://", "https://")) else f"http://{host}"


def bt_upload_uses_emulator() -> bool:
    """True when BT upload should route to fake GCS regardless of GCS_ENV."""
    return bool(settings.bt_upload_gcs_emulator_enabled)


def _emulator_host() -> str:
    return _normalize_emulator_host(settings.gcs_emulator_host)


def _bt_upload_emulator_host() -> str:
    host = (settings.bt_upload_gcs_emulator_host or settings.gcs_emulator_host or "").strip()
    return _normalize_emulator_host(host)


def get_gcs_client(*, for_bt_upload: bool = False) -> storage.Client:
    """Return a process-wide client so upload sessions reuse one HTTP pool."""
    if for_bt_upload and bt_upload_uses_emulator():
        endpoint = _bt_upload_emulator_host()
        key = ("bt-emulator", endpoint)
        cached = _clients.get(key)
        if cached is not None:
            return cached
        logger.debug("BT upload GCS client -> emulator at %s", endpoint)
        client = _configure_connection_pool(
            storage.Client(
                project="local-project",
                credentials=AnonymousCredentials(),
                client_options=ClientOptions(api_endpoint=endpoint),
            )
        )
        _clients[key] = client
        return client

    if settings.gcs_env.strip().lower() == "production":
        key_file = settings.gcs_key_file.strip()
        key = ("production", key_file, settings.gcs_project_id or "")
        cached = _clients.get(key)
        if cached is not None:
            return cached
        try:
            if key_file and os.path.isfile(key_file):
                creds = service_account.Credentials.from_service_account_file(
                    key_file,
                    scopes=["https://www.googleapis.com/auth/cloud-platform"],
                )
                project = settings.gcs_project_id or creds.project_id
                client = _configure_connection_pool(storage.Client(project=project, credentials=creds))
            else:
                client = _configure_connection_pool(storage.Client(project=settings.gcs_project_id or None))
        except Exception as exc:
            raise RuntimeError(f"GCS authentication failed: {exc}") from exc
        _clients[key] = client
        return client

    endpoint = _emulator_host()
    key = ("emulator", endpoint)
    cached = _clients.get(key)
    if cached is not None:
        return cached
    client = storage.Client(
        project="local-project",
        credentials=AnonymousCredentials(),
        client_options=ClientOptions(api_endpoint=endpoint),
    )
    _clients[key] = client
    return client


def ensure_bucket_exists(bucket_name: str, *, for_bt_upload: bool = False) -> None:
    """Create the bucket if it doesn't exist (emulator only). Cached per process."""
    key = (bucket_name, bool(for_bt_upload))
    if key in _ensured_buckets:
        return
    if not for_bt_upload and settings.gcs_env.strip().lower() == "production":
        _ensured_buckets.add(key)
        return
    if for_bt_upload and not bt_upload_uses_emulator() and settings.gcs_env.strip().lower() == "production":
        _ensured_buckets.add(key)
        return

    client = get_gcs_client(for_bt_upload=for_bt_upload)
    try:
        client.get_bucket(bucket_name)
        _ensured_buckets.add(key)
        return
    except Exception:
        pass
    try:
        client.create_bucket(bucket_name)
        logger.info("Created bucket: %s", bucket_name)
        _ensured_buckets.add(key)
    except Exception as exc:
        logger.warning("Could not create bucket '%s': %s", bucket_name, exc)


def upload_blob(
    bucket_name: str,
    blob_name: str,
    data: bytes,
    content_type: str = "application/octet-stream",
    *,
    for_bt_upload: bool = False,
) -> str:
    """Upload bytes to GCS and return the gs:// URI."""
    client = get_gcs_client(for_bt_upload=for_bt_upload)
    bucket = client.bucket(bucket_name)
    blob = bucket.blob(blob_name)
    blob.upload_from_string(data, content_type=content_type)
    return f"gs://{bucket_name}/{blob_name}"


def download_blob_bytes(bucket_name: str, blob_name: str, *, for_bt_upload: bool = False) -> bytes:
    """Download a GCS object and return its raw bytes (streamed read, single buffer)."""
    client = get_gcs_client(for_bt_upload=for_bt_upload)
    bucket = client.bucket(bucket_name)
    blob = bucket.blob(blob_name)
    try:
        chunks: list[bytes] = []
        with blob.open("rb") as stream:
            while True:
                block = stream.read(1024 * 1024)
                if not block:
                    break
                chunks.append(block)
        return b"".join(chunks)
    except Exception:
        return blob.download_as_bytes()


def delete_blob(bucket_name: str, blob_name: str, *, for_bt_upload: bool = False) -> None:
    """Delete a GCS object (no-op if already missing)."""
    client = get_gcs_client(for_bt_upload=for_bt_upload)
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
    for_bt_upload: bool = False,
) -> str:
    """
    Return a resumable upload URL the browser can PUT to in chunks (Content-Range).

    For browser uploads, the bucket must allow CORS from your web origin for PUT.
    """
    client = get_gcs_client(for_bt_upload=for_bt_upload)
    bucket = client.bucket(bucket_name)
    blob = bucket.blob(blob_name)
    kwargs = {"content_type": content_type, "size": size}
    if origin:
        kwargs["origin"] = origin
    return blob.create_resumable_upload_session(**kwargs)
