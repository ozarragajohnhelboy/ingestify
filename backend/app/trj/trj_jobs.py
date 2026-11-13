"""TRJ GCS listing helpers and blob payload loading."""
from __future__ import annotations

import asyncio
import logging
import queue
import shutil
import tarfile
import tempfile
import threading
import time
from dataclasses import dataclass
from io import BytesIO
from pathlib import Path
from typing import Any, AsyncIterator, Iterable, Iterator

from google.api_core.exceptions import NotFound

from app.config import get_settings
from app.services.gcs_client import get_gcs_client
from app.trj.trj_identity import normalize_trj_identifier
from app.trj.trj_parse import load_trj_payload, load_trj_payload_stream

logger = logging.getLogger(__name__)


def _normalize_prefix(prefix: str | None) -> str:
    return str(prefix or "").strip().replace("\\", "/").strip("/")


def build_trj_source_prefix(*, project_id: str, location_id: str) -> str:
    settings = get_settings()
    base_prefix = str(settings.gcs_moved_from_prefix or "moved-from-storage/").strip()
    base_prefix = base_prefix.replace("\\", "/").strip("/")
    project_id = normalize_trj_identifier(project_id).strip("/")
    location_id = normalize_trj_identifier(location_id).strip("/")
    return f"{base_prefix}/{project_id}/{location_id}"


def no_trj_files_message(*, project_id: str, location_id: str, source_prefix: str) -> str:
    return (
        "No existing TRJ files found in GCS for "
        f"Project ID {project_id} and Location / Custom ID {location_id}. "
        f"Expected path: {source_prefix}"
    )


def _is_ingestible_trj_object_name(object_name: str) -> bool:
    normalized = str(object_name or "").replace("\\", "/")
    parts = [part for part in normalized.split("/") if part]
    if not normalized.lower().endswith(".trj") or not parts:
        return False
    return not any(part.casefold() == "trajectories_fixed" for part in parts[:-1])


def find_trj_blobs(*, source_prefix: str) -> list[Any]:
    settings = get_settings()
    bucket_name = settings.gcs_bucket_name
    prefix = _normalize_prefix(source_prefix)
    if prefix:
        prefix = f"{prefix}/"
    client = get_gcs_client()
    try:
        blobs = [
            blob
            for blob in client.list_blobs(bucket_name, prefix=prefix)
            if _is_ingestible_trj_object_name(str(blob.name))
        ]
    except NotFound:
        blobs = []
    blobs.sort(key=lambda blob: blob.name)
    return blobs


def find_trj_blobs_iter(*, source_prefix: str) -> Iterator[Any]:
    settings = get_settings()
    bucket_name = settings.gcs_bucket_name
    prefix = _normalize_prefix(source_prefix)
    if prefix:
        prefix = f"{prefix}/"
    client = get_gcs_client()
    try:
        for blob in client.list_blobs(bucket_name, prefix=prefix):
            if _is_ingestible_trj_object_name(str(blob.name)):
                yield blob
    except NotFound:
        return


def _matching_source_prefix(object_name: str, source_prefixes: list[str]) -> str | None:
    normalized_name = str(object_name or "").replace("\\", "/")
    for prefix in source_prefixes:
        normalized_prefix = _normalize_prefix(prefix)
        if not normalized_prefix:
            continue
        if normalized_name == normalized_prefix or normalized_name.startswith(f"{normalized_prefix}/"):
            return normalized_prefix
    return None


def _tar_arcname_for_blob(object_name: str, source_prefix: str) -> str:
    normalized_name = str(object_name or "").replace("\\", "/")
    normalized_prefix = _normalize_prefix(source_prefix)
    if normalized_prefix and normalized_name.startswith(f"{normalized_prefix}/"):
        relative_name = normalized_name[len(normalized_prefix) + 1 :]
    else:
        relative_name = Path(normalized_name).name
    return relative_name or Path(normalized_name).name


def _disambiguate_tar_member_name(arcname: str, seen_names: dict[str, int]) -> str:
    occurrence = seen_names.get(arcname, 0) + 1
    seen_names[arcname] = occurrence
    if occurrence == 1:
        return arcname
    return f"{occurrence:05d}-{arcname}"


async def stream_trj_blobs_as_tar(
    blobs: Iterable[Any],
    *,
    source_prefixes: list[str],
    chunk_size: int = 64 * 1024,
) -> AsyncIterator[bytes]:
    normalized_prefixes = [
        prefix for prefix in (_normalize_prefix(value) for value in source_prefixes) if prefix
    ]
    if not normalized_prefixes:
        return

    seen_names: dict[str, int] = {}
    buffer = BytesIO()
    with tarfile.open(fileobj=buffer, mode="w|") as archive:
        for blob in blobs:
            object_name = str(getattr(blob, "name", "") or "")
            if not _is_ingestible_trj_object_name(object_name):
                continue
            matched_prefix = _matching_source_prefix(object_name, normalized_prefixes)
            if matched_prefix is None:
                continue
            arcname = _disambiguate_tar_member_name(
                _tar_arcname_for_blob(object_name, matched_prefix),
                seen_names,
            )
            updated = getattr(blob, "updated", None)
            mtime = updated.timestamp() if updated is not None else time.time()
            size = int(getattr(blob, "size", 0) or 0)
            if hasattr(blob, "open"):
                with blob.open("rb") as stream:
                    payload = stream.read()
            else:
                payload = blob.download_as_bytes()
            info = tarfile.TarInfo(name=arcname)
            info.size = len(payload) if payload else size
            info.mtime = int(mtime)
            archive.addfile(info, fileobj=BytesIO(payload))
            await asyncio.sleep(0)

    buffer.seek(0)
    while True:
        chunk = buffer.read(max(1, int(chunk_size)))
        if not chunk:
            break
        yield chunk
        await asyncio.sleep(0)


def trj_blobs_exist(*, source_prefixes: list[str]) -> bool:
    for prefix in source_prefixes:
        for _blob in find_trj_blobs_iter(source_prefix=prefix):
            return True
    return False


@dataclass
class _BlobStreamCounts:
    discovered: int = 0
    total: int | None = None


class _BlobStream:
    _SENTINEL = object()

    def __init__(self, source_prefix_values: Iterable[str]) -> None:
        self.counts = _BlobStreamCounts()
        self._queue: queue.Queue[Any] = queue.Queue(maxsize=2000)
        self._error: BaseException | None = None
        self._stop = threading.Event()
        self._thread = threading.Thread(
            target=self._produce,
            args=(list(source_prefix_values),),
            name="trj-listing",
            daemon=True,
        )
        self._thread.start()

    def _produce(self, source_prefix_values: list[str]) -> None:
        seen: set[str] = set()
        try:
            for prefix in source_prefix_values:
                for blob in find_trj_blobs_iter(source_prefix=prefix):
                    if self._stop.is_set():
                        return
                    name = str(getattr(blob, "name", "") or "")
                    if name in seen:
                        continue
                    seen.add(name)
                    self.counts.discovered += 1
                    while not self._stop.is_set():
                        try:
                            self._queue.put(blob, timeout=0.5)
                            break
                        except queue.Full:
                            continue
                    else:
                        return
        except BaseException as exc:
            self._error = exc
        finally:
            self.counts.total = self.counts.discovered
            self._queue.put(self._SENTINEL)

    def __iter__(self) -> Iterator[Any]:
        while True:
            item = self._queue.get()
            if item is self._SENTINEL:
                if self._error is not None:
                    raise self._error
                return
            yield item

    def stop(self) -> None:
        self._stop.set()
        try:
            while True:
                self._queue.get_nowait()
        except queue.Empty:
            pass


def _remove_temp_file(path: str | Path | None) -> None:
    if not path:
        return
    try:
        Path(path).unlink(missing_ok=True)
    except Exception:
        logger.debug("Could not remove temporary TRJ file %s", path, exc_info=True)


def _stream_blob_to_temp_file(blob: Any, file_name: str) -> tuple[str, int]:
    suffix = Path(file_name).suffix or ".trj"
    handle = tempfile.NamedTemporaryFile(prefix="trj-", suffix=suffix, delete=False)
    local_path = Path(handle.name)
    handle.close()
    t0 = time.perf_counter()
    try:
        if hasattr(blob, "open"):
            with blob.open("rb") as source:
                with local_path.open("wb") as target:
                    shutil.copyfileobj(source, target, length=1024 * 1024)
        elif hasattr(blob, "download_to_filename"):
            blob.download_to_filename(str(local_path))
        else:
            raise AttributeError("GCS blob does not support streaming open or download_to_filename.")
        read_duration_ms = int((time.perf_counter() - t0) * 1000)
        return str(local_path), read_duration_ms
    except BaseException:
        _remove_temp_file(local_path)
        raise


def load_trj_payload_from_blob(blob: Any, object_name: str) -> dict:
    suffix = Path(str(object_name or "")).suffix
    if hasattr(blob, "open"):
        with blob.open("rb") as stream:
            return load_trj_payload_stream(stream, suffix=suffix)
    local_path, _read_duration_ms = _stream_blob_to_temp_file(blob, Path(str(object_name or "")).name)
    try:
        return load_trj_payload(Path(local_path))
    finally:
        _remove_temp_file(local_path)
