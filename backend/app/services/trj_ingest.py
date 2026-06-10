from __future__ import annotations

import logging
import os
import time
import tempfile
from concurrent.futures import FIRST_COMPLETED, CancelledError, Future, ProcessPoolExecutor, ThreadPoolExecutor, wait
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Callable

from google.api_core.exceptions import NotFound
from sqlalchemy.orm import Session

from app.config import get_settings
from app.db import get_session_factory
from app.models.generator import DimJobTrans
from app.services import job_trans_store
from app.services.gcs_client import get_gcs_client
from app.services.raw_ingest import (
    _parse_start_datetime_from_object_name,
    build_trj_rows,
    build_trj_rows_from_payload,
    load_trj_payload_bytes,
)

logger = logging.getLogger(__name__)


@dataclass(frozen=True)
class _TrjFileIngestResult:
    index: int
    object_name: str
    file_name: str
    success: bool
    trajectory_count: int = 0
    skipped_reason: str | None = None
    read_duration_ms: int = 0
    parse_duration_ms: int = 0
    write_duration_ms: int = 0


@dataclass(frozen=True)
class _TrjDownloadedFile:
    index: int
    object_name: str
    file_name: str
    source: dict[str, Any]
    content: bytes
    read_duration_ms: int = 0


@dataclass(frozen=True)
class _TrjParsedFileResult:
    index: int
    object_name: str
    file_name: str
    source: dict[str, Any]
    rows: list[dict[str, Any]] = field(default_factory=list)
    skipped_reason: str | None = None
    read_duration_ms: int = 0
    parse_duration_ms: int = 0

    @property
    def success(self) -> bool:
        return self.skipped_reason is None

    @property
    def trajectory_count(self) -> int:
        return len(self.rows)


@dataclass
class _TrjBatchIngestSummary:
    started_at: float = field(default_factory=time.perf_counter)
    total_rows: int = 0
    ingested_files: int = 0
    processed_files: int = 0
    ingested_objects: list[tuple[int, str]] = field(default_factory=list)
    skipped_objects: list[tuple[int, str]] = field(default_factory=list)
    read_duration_ms: int = 0
    parse_duration_ms: int = 0
    write_duration_ms: int = 0

    @property
    def skipped_file_count(self) -> int:
        return len(self.skipped_objects)

    def record(self, result: _TrjFileIngestResult) -> None:
        self.processed_files += 1
        self.read_duration_ms += max(0, int(result.read_duration_ms or 0))
        self.parse_duration_ms += max(0, int(result.parse_duration_ms or 0))
        self.write_duration_ms += max(0, int(result.write_duration_ms or 0))
        if result.success:
            self.total_rows += result.trajectory_count
            self.ingested_files += 1
            self.ingested_objects.append((result.index, result.object_name))
            return
        reason = result.skipped_reason or "Unknown TRJ ingest error"
        self.skipped_objects.append((result.index, f"{result.object_name}: {reason}"))

    def ingested_object_names(self) -> list[str]:
        return [name for _, name in sorted(self.ingested_objects, key=lambda item: item[0])]

    def skipped_messages(self) -> list[str]:
        return [message for _, message in sorted(self.skipped_objects, key=lambda item: item[0])]

    def timing_summary(self) -> dict[str, int]:
        wall_ms = int((time.perf_counter() - self.started_at) * 1000)
        work_ms = {
            "read_ms": self.read_duration_ms,
            "parse_ms": self.parse_duration_ms,
            "write_db_ms": self.write_duration_ms,
        }
        total_work_ms = sum(max(0, int(value or 0)) for value in work_ms.values())
        if wall_ms > 0 and total_work_ms > 0:
            scaled_ms = {
                key: int((max(0, int(value or 0)) / total_work_ms) * wall_ms)
                for key, value in work_ms.items()
            }
            remainder_ms = max(0, wall_ms - sum(scaled_ms.values()))
            if remainder_ms:
                largest_key = max(scaled_ms, key=scaled_ms.get)
                scaled_ms[largest_key] += remainder_ms
        else:
            scaled_ms = {"read_ms": 0, "parse_ms": 0, "write_db_ms": 0}

        return {
            "wall_ms": wall_ms,
            **scaled_ms,
            "raw_read_work_ms": self.read_duration_ms,
            "raw_parse_work_ms": self.parse_duration_ms,
            "raw_write_db_work_ms": self.write_duration_ms,
            "processed_files": self.processed_files,
        }


"""
Description: Normalizes a GCS prefix/path so it uses forward slashes and has no leading/trailing slashes.
Input: prefix: The raw source prefix/path. Can be None.
Output: A cleaned prefix string.
"""
def _normalize_prefix(prefix: str | None) -> str:
    return str(prefix or "").strip().replace("\\", "/").strip("/")


"""
Description: Builds the GCS source prefix where TRJ files are expected to be stored.
    Example output: moved-from-storage/26-360050/001
Input:
    project_id: The project ID entered by the user.
    location_id: The location/custom ID entered by the user.
Output:
    The final GCS prefix used to search for TRJ files.
"""
def build_trj_source_prefix(
    *,
    project_id: str,
    location_id: str,
) -> str:
    settings = get_settings()

    base_prefix = str(settings.gcs_moved_from_prefix or "moved-from-storage/").strip()
    base_prefix = base_prefix.replace("\\", "/").strip("/")

    project_id = str(project_id or "").strip().strip("/")
    location_id = str(location_id or "").strip().strip("/")

    return f"{base_prefix}/{project_id}/{location_id}"


def no_trj_files_message(*, project_id: str, location_id: str, source_prefix: str) -> str:
    return (
        "No existing TRJ files found in GCS for "
        f"Project ID {project_id} and Location / Custom ID {location_id}. "
        f"Expected path: {source_prefix}"
    )

"""
Description: Finds all TRJ files in the configured GCS bucket under the given source prefix.
Input: source_prefix: The GCS prefix/folder where TRJ files should be searched.
Output: A sorted list of GCS blob objects ending in .trj.
"""
def find_trj_blobs(
    *,
    source_prefix: str,
) -> list[Any]:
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
            if str(blob.name).lower().endswith(".trj")
        ]
    except NotFound:
        blobs = []

    blobs.sort(key=lambda blob: blob.name)
    return blobs


def _blob_source(blob: Any) -> tuple[str, str, dict[str, Any]]:
    object_name = str(getattr(blob, "name", "") or "")
    file_name = Path(object_name).name
    source = {
        "file_name": file_name,
        "object_name": object_name,
        "object_etag": getattr(blob, "etag", None),
        "file_size_bytes": getattr(blob, "size", None),
    }
    return object_name, file_name, source


def _download_trj_blob(index: int, blob: Any) -> _TrjDownloadedFile:
    object_name, file_name, source = _blob_source(blob)
    logger.info("Downloading TRJ from GCS: %s", object_name)
    t0 = time.perf_counter()
    content = blob.download_as_bytes()
    read_duration_ms = int((time.perf_counter() - t0) * 1000)
    return _TrjDownloadedFile(
        index=index,
        object_name=object_name,
        file_name=file_name,
        source=source,
        content=content,
        read_duration_ms=read_duration_ms,
    )


def _parse_trj_content_for_database(downloaded: _TrjDownloadedFile) -> _TrjParsedFileResult:
    t0 = time.perf_counter()
    try:
        object_name = downloaded.object_name
        payload = load_trj_payload_bytes(
            downloaded.content,
            suffix=Path(str(object_name or "")).suffix,
        )
        rows = build_trj_rows_from_payload(
            object_name,
            payload,
            file_start=None,
        )
        parse_duration_ms = int((time.perf_counter() - t0) * 1000)
        return _TrjParsedFileResult(
            index=downloaded.index,
            object_name=downloaded.object_name,
            file_name=downloaded.file_name,
            source=downloaded.source,
            rows=rows,
            read_duration_ms=downloaded.read_duration_ms,
            parse_duration_ms=parse_duration_ms,
        )
    except Exception as exc:
        parse_duration_ms = int((time.perf_counter() - t0) * 1000)
        return _TrjParsedFileResult(
            index=downloaded.index,
            object_name=downloaded.object_name,
            file_name=downloaded.file_name,
            source=downloaded.source,
            skipped_reason=str(exc),
            read_duration_ms=downloaded.read_duration_ms,
            parse_duration_ms=parse_duration_ms,
        )


def _ingest_trj_blob_to_database(
    *,
    index: int,
    blob: Any,
    run_trans_id: Any,
    cancel_check: Callable[[], bool] | None = None,
) -> _TrjFileIngestResult:
    object_name, file_name, source = _blob_source(blob)
    session = get_session_factory()()
    try:
        if cancel_check and cancel_check():
            raise InterruptedError("TRJ ingest canceled by user.")

        run = job_trans_store.get_dim_job_trans_by_trans_id(session, run_trans_id)
        if run is None:
            raise ValueError(f"TRJ ingest run {run_trans_id} was not found.")

        read_duration_ms = 0
        parse_duration_ms = 0
        write_duration_ms = 0
        logger.info("Downloading TRJ from GCS: %s", object_name)
        try:
            t0 = time.perf_counter()
            content = blob.download_as_bytes()
            read_duration_ms = int((time.perf_counter() - t0) * 1000)
            if cancel_check and cancel_check():
                raise InterruptedError("TRJ ingest canceled by user.")
            capture_date = _parse_start_datetime_from_object_name(object_name)
            t0 = time.perf_counter()
            payload = load_trj_payload_bytes(content, suffix=Path(str(object_name or "")).suffix)
            rows = build_trj_rows_from_payload(object_name, payload, file_start=capture_date)
            parse_duration_ms = int((time.perf_counter() - t0) * 1000)
            t0 = time.perf_counter()
            dim_file = job_trans_store.create_dim_job_trans(
                session,
                run=run,
                source="trj",
                object_name=object_name,
                object_etag=source.get("object_etag"),
                file_size_bytes=source.get("file_size_bytes"),
                capture_date=capture_date,
                parsing_method="trj_cbor_json_parser",
                status="downloaded",
                payload={"trajectory_count": len(rows)},
                sync_project_from_source=False,
            )
            job_trans_store.insert_trj_transactions(session, dim=dim_file, rows=rows)
            write_duration_ms = int((time.perf_counter() - t0) * 1000)
        except AttributeError:
            with tempfile.TemporaryDirectory() as tmpdir:
                local_path = Path(tmpdir) / file_name
                t0 = time.perf_counter()
                blob.download_to_filename(str(local_path))
                read_duration_ms = int((time.perf_counter() - t0) * 1000)
                if cancel_check and cancel_check():
                    raise InterruptedError("TRJ ingest canceled by user.")
                capture_date = _parse_start_datetime_from_object_name(object_name)
                t0 = time.perf_counter()
                rows = build_trj_rows(object_name, local_path, file_start=capture_date)
                parse_duration_ms = int((time.perf_counter() - t0) * 1000)
                t0 = time.perf_counter()
                dim_file = job_trans_store.create_dim_job_trans(
                    session,
                    run=run,
                    source="trj",
                    object_name=object_name,
                    object_etag=source.get("object_etag"),
                    file_size_bytes=source.get("file_size_bytes"),
                    capture_date=capture_date,
                    parsing_method="trj_cbor_json_parser",
                    status="downloaded",
                    payload={"trajectory_count": len(rows)},
                    sync_project_from_source=False,
                )
                job_trans_store.insert_trj_transactions(session, dim=dim_file, rows=rows)
                write_duration_ms = int((time.perf_counter() - t0) * 1000)

        trajectory_count = 0
        if getattr(dim_file, "payload", None):
            trajectory_count = int(dim_file.payload.get("trajectory_count") or 0)

        session.commit()
        return _TrjFileIngestResult(
            index=index,
            object_name=object_name,
            file_name=file_name,
            success=True,
            trajectory_count=trajectory_count,
            read_duration_ms=read_duration_ms,
            parse_duration_ms=parse_duration_ms,
            write_duration_ms=write_duration_ms,
        )
    except InterruptedError:
        session.rollback()
        raise
    except Exception as exc:
        session.rollback()
        logger.warning("Skipping invalid TRJ file %s: %s", object_name, exc)
        return _TrjFileIngestResult(
            index=index,
            object_name=object_name,
            file_name=file_name,
            success=False,
            skipped_reason=str(exc),
        )
    finally:
        session.close()


def _ingest_trj_blobs_concurrently(
    *,
    blobs: list[Any],
    run_trans_id: Any,
    max_concurrent_files: int,
    cancel_check: Callable[[], bool] | None = None,
    on_file_complete: Callable[[_TrjBatchIngestSummary, _TrjFileIngestResult, int, int], None] | None = None,
    ingest_blob: Callable[..., _TrjFileIngestResult] = _ingest_trj_blob_to_database,
) -> _TrjBatchIngestSummary:
    summary = _TrjBatchIngestSummary()
    total_files = len(blobs)
    if total_files == 0:
        return summary
    if cancel_check and cancel_check():
        raise InterruptedError("TRJ ingest canceled by user.")

    worker_count = min(total_files, max(1, int(max_concurrent_files)))
    blob_iter = iter(enumerate(blobs, start=1))
    futures: dict[Future[_TrjFileIngestResult], tuple[int, Any]] = {}
    submitted_files = 0
    cancel_error: InterruptedError | None = None

    def _submit_next(executor: ThreadPoolExecutor) -> bool:
        nonlocal submitted_files
        if cancel_check and cancel_check():
            return False
        try:
            index, blob = next(blob_iter)
        except StopIteration:
            return False
        future = executor.submit(
            ingest_blob,
            index=index,
            blob=blob,
            run_trans_id=run_trans_id,
            cancel_check=cancel_check,
        )
        futures[future] = (index, blob)
        submitted_files += 1
        return True

    def _cancel_pending(message: str = "TRJ ingest canceled by user.") -> None:
        nonlocal cancel_error
        if cancel_error is None:
            cancel_error = InterruptedError(message)
        for pending in futures:
            pending.cancel()

    with ThreadPoolExecutor(max_workers=worker_count, thread_name_prefix="trj-file") as executor:
        for _ in range(worker_count):
            if not _submit_next(executor):
                break

        while futures:
            done, _pending = wait(tuple(futures), return_when=FIRST_COMPLETED)
            for future in done:
                index, blob = futures.pop(future)
                object_name, file_name, _source = _blob_source(blob)
                try:
                    result = future.result()
                except InterruptedError as exc:
                    _cancel_pending(str(exc) or "TRJ ingest canceled by user.")
                    continue
                except CancelledError:
                    continue
                except Exception as exc:
                    logger.warning("Skipping invalid TRJ file %s: %s", object_name, exc)
                    result = _TrjFileIngestResult(
                        index=index,
                        object_name=object_name,
                        file_name=file_name,
                        success=False,
                        skipped_reason=str(exc),
                    )

                summary.record(result)
                if cancel_error is None:
                    _submit_next(executor)
                active_files = len(futures)
                queued_files = max(0, total_files - submitted_files)

                if on_file_complete:
                    try:
                        on_file_complete(summary, result, active_files, queued_files)
                    except Exception:
                        for pending in futures:
                            pending.cancel()
                        raise

                if cancel_check and cancel_check():
                    _cancel_pending()

    if cancel_error is not None:
        raise cancel_error

    return summary


def _write_parsed_trj_batch(
    db: Session,
    *,
    run: DimJobTrans,
    parsed_files: list[_TrjParsedFileResult],
) -> int:
    row_groups: list[tuple[DimJobTrans, list[dict]]] = []
    for parsed in parsed_files:
        capture_date = _parse_start_datetime_from_object_name(parsed.object_name)
        dim = job_trans_store.create_dim_job_trans(
            db,
            run=run,
            source="trj",
            object_name=parsed.object_name,
            object_etag=parsed.source.get("object_etag"),
            file_size_bytes=parsed.source.get("file_size_bytes"),
            capture_date=capture_date,
            parsing_method="trj_cbor_json_parser",
            status="downloaded",
            payload={"trajectory_count": parsed.trajectory_count},
            sync_project_from_source=False,
        )
        row_groups.append((dim, parsed.rows))
    return job_trans_store.insert_trj_transaction_groups(db, row_groups=row_groups)


def _ingest_trj_blobs_optimized(
    db: Session,
    *,
    blobs: list[Any],
    run: DimJobTrans,
    max_concurrent_files: int,
    parse_processes: int,
    copy_batch_files: int,
    progress_commit_every_files: int,
    cancel_check: Callable[[], bool] | None = None,
    on_file_complete: Callable[[_TrjBatchIngestSummary, _TrjFileIngestResult, int, int], None] | None = None,
) -> _TrjBatchIngestSummary:
    summary = _TrjBatchIngestSummary()
    total_files = len(blobs)
    if total_files == 0:
        return summary
    if cancel_check and cancel_check():
        raise InterruptedError("TRJ ingest canceled by user.")

    download_workers = min(total_files, max(1, int(max_concurrent_files)))
    if parse_processes:
        process_workers = max(1, int(parse_processes))
    else:
        process_workers = max(1, min(4, os.cpu_count() or 1))
    process_workers = min(total_files, process_workers)
    copy_batch_files = max(1, int(copy_batch_files))
    max_parse_backlog = max(process_workers * 2, process_workers)

    blob_iter = iter(enumerate(blobs, start=1))
    download_futures: dict[Future[_TrjDownloadedFile], tuple[int, Any]] = {}
    parse_futures: dict[Future[_TrjParsedFileResult], _TrjDownloadedFile] = {}
    parsed_batch: list[_TrjParsedFileResult] = []
    submitted_downloads = 0
    cancel_error: InterruptedError | None = None

    def _submit_download(executor: ThreadPoolExecutor) -> bool:
        nonlocal submitted_downloads
        if cancel_check and cancel_check():
            return False
        try:
            index, blob = next(blob_iter)
        except StopIteration:
            return False
        future = executor.submit(_download_trj_blob, index, blob)
        download_futures[future] = (index, blob)
        submitted_downloads += 1
        return True

    def _active_files() -> int:
        return len(download_futures) + len(parse_futures)

    def _queued_files() -> int:
        return max(0, total_files - submitted_downloads)

    def _cancel_pending(message: str = "TRJ ingest canceled by user.") -> None:
        nonlocal cancel_error
        if cancel_error is None:
            cancel_error = InterruptedError(message)
        for pending in list(download_futures):
            pending.cancel()
        for pending in list(parse_futures):
            pending.cancel()

    def _flush_parsed_batch() -> None:
        if not parsed_batch:
            return
        t0 = time.perf_counter()
        _write_parsed_trj_batch(db, run=run, parsed_files=parsed_batch)
        summary.write_duration_ms += int((time.perf_counter() - t0) * 1000)
        parsed_batch.clear()

    def _record_parsed_result(result: _TrjParsedFileResult) -> None:
        ingest_result = _TrjFileIngestResult(
            index=result.index,
            object_name=result.object_name,
            file_name=result.file_name,
            success=result.success,
            trajectory_count=result.trajectory_count,
            skipped_reason=result.skipped_reason,
            read_duration_ms=result.read_duration_ms,
            parse_duration_ms=result.parse_duration_ms,
        )
        if result.success:
            parsed_batch.append(result)
            if len(parsed_batch) >= copy_batch_files:
                _flush_parsed_batch()
        summary.record(ingest_result)
        if on_file_complete:
            # If the callback commits progress, make sure rows for this boundary
            # are already flushed into the transaction.
            if progress_commit_every_files and summary.processed_files % progress_commit_every_files == 0:
                _flush_parsed_batch()
            on_file_complete(summary, ingest_result, _active_files(), _queued_files())
        if cancel_check and cancel_check():
            _cancel_pending()

    def _drain_parse_futures(done: set[Future[_TrjParsedFileResult]]) -> None:
        for future in done:
            downloaded = parse_futures.pop(future)
            try:
                result = future.result()
            except InterruptedError as exc:
                _cancel_pending(str(exc) or "TRJ ingest canceled by user.")
                continue
            except CancelledError:
                continue
            except Exception as exc:
                logger.warning("Skipping invalid TRJ file %s: %s", downloaded.object_name, exc)
                result = _TrjParsedFileResult(
                    index=downloaded.index,
                    object_name=downloaded.object_name,
                    file_name=downloaded.file_name,
                    source=downloaded.source,
                    skipped_reason=str(exc),
                )
            _record_parsed_result(result)

    with ThreadPoolExecutor(max_workers=download_workers, thread_name_prefix="trj-download") as download_pool:
        with ProcessPoolExecutor(max_workers=process_workers) as parse_pool:
            for _ in range(download_workers):
                if not _submit_download(download_pool):
                    break

            while download_futures or parse_futures:
                if cancel_error is not None:
                    break

                if parse_futures and (len(parse_futures) >= max_parse_backlog or not download_futures):
                    done, _pending = wait(tuple(parse_futures), return_when=FIRST_COMPLETED)
                    _drain_parse_futures(done)
                    continue

                wait_for = tuple(download_futures) if download_futures else tuple(parse_futures)
                done, _pending = wait(wait_for, return_when=FIRST_COMPLETED)
                if wait_for and next(iter(wait_for)) in download_futures:
                    for future in done:
                        index, blob = download_futures.pop(future)
                        object_name, file_name, source = _blob_source(blob)
                        try:
                            downloaded = future.result()
                        except InterruptedError as exc:
                            _cancel_pending(str(exc) or "TRJ ingest canceled by user.")
                            continue
                        except CancelledError:
                            continue
                        except Exception as exc:
                            logger.warning("Skipping invalid TRJ file %s: %s", object_name, exc)
                            result = _TrjParsedFileResult(
                                index=index,
                                object_name=object_name,
                                file_name=file_name,
                                source=source,
                                skipped_reason=str(exc),
                            )
                            _record_parsed_result(result)
                            _submit_download(download_pool)
                            continue

                        parse_future = parse_pool.submit(_parse_trj_content_for_database, downloaded)
                        parse_futures[parse_future] = downloaded
                        _submit_download(download_pool)
                else:
                    _drain_parse_futures(done)

    if cancel_error is not None:
        raise cancel_error

    _flush_parsed_batch()
    return summary

"""
    Description:
        Main TRJ ingestion function.

        This function:
        1. Validates project_id and location_id.
        2. Builds or normalizes the GCS source prefix.
        3. Finds TRJ files from GCS.
        4. Processes all detected TRJ files, even if the same file was already ingested before.
        5. Creates a trj_ingest_run record in dim_job_trans.
        6. Downloads new TRJ files to a temporary folder.
        7. Calls ingest_trj_file() to store TRJ data in the database.
        8. Updates the run status, counts, and metadata.
        9. Returns the ingestion summary.

    Input:
        db: Active database session.
        project_id: The project ID entered by the user.
        location_id: The location/custom ID entered by the user.
        source_prefix: Optional custom GCS prefix. If not provided, the prefix is built automatically.

    Output:
        A dictionary containing the ingestion result, including:
        - success status
        - project_id
        - location_id
        - bucket
        - source_prefix
        - number of ingested TRJ files
        - trajectory count
        - skipped duplicate files
        - run ID
        - message
"""

def ingest_trj_files_to_database(
    db: Session,
    *,
    project_id: str,
    location_id: str,
    source_prefix: str | None = None,
    source_prefixes: list[str] | None = None,
    progress_callback: Callable[[dict[str, Any]], None] | None = None,
    cancel_check: Callable[[], bool] | None = None,
    created_by: str | None = None,
) -> dict[str, Any]:
    settings = get_settings()
    bucket_name = settings.gcs_bucket_name
    commit_every_files = max(0, int(getattr(settings, "trj_commit_every_files", 25)))
    max_concurrent_files = max(1, int(getattr(settings, "trj_max_concurrent_files", 100)))
    optimized_pipeline_enabled = bool(getattr(settings, "trj_optimized_pipeline_enabled", True))
    parse_processes = max(0, int(getattr(settings, "trj_parse_processes", 0)))
    copy_batch_files = max(1, int(getattr(settings, "trj_copy_batch_files", 25)))
    if commit_every_files:
        copy_batch_files = min(copy_batch_files, commit_every_files)

    project_id = str(project_id or "").strip()
    location_id = str(location_id or "").strip()

    if not project_id:
        raise ValueError("Project ID is required.")

    if not location_id:
        raise ValueError("Location / Custom ID is required.")

    source_prefix_values = [
        _normalize_prefix(p)
        for p in (source_prefixes or ([source_prefix] if source_prefix else []))
        if _normalize_prefix(p)
    ]
    if not source_prefix_values:
        source_prefix_values = [
            _normalize_prefix(
                build_trj_source_prefix(
                    project_id=project_id,
                    location_id=location_id,
                )
            )
        ]
    source_prefix_values = list(dict.fromkeys(source_prefix_values))
    final_source_prefix = source_prefix_values[0] if len(source_prefix_values) == 1 else ";".join(source_prefix_values)

    blobs_by_name: dict[str, Any] = {}
    for prefix in source_prefix_values:
        for blob in find_trj_blobs(source_prefix=prefix):
            blobs_by_name[str(blob.name)] = blob
    blobs = sorted(blobs_by_name.values(), key=lambda blob: str(blob.name))

    if not blobs:
        raise FileNotFoundError(
            no_trj_files_message(
                project_id=project_id,
                location_id=location_id,
                source_prefix=final_source_prefix,
            )
        )

    project = job_trans_store.ensure_project(db, project_id)

    # Always process all detected TRJ files.
    # This allows the same file/project/location to be ingested again
    # and creates another set of tbl_job_trans rows.
    blobs_to_process = blobs

    total_files = len(blobs_to_process)
    summary = _TrjBatchIngestSummary()
    active_files = 0
    queued_files = total_files

    trj_ingest_job = DimJobTrans(
        trans_type="trj_ingest_run",
        proj_id=project.proj_id if project else None,
        source="trj_upload_app",
        created_by=created_by,
    )

    trj_ingest_job.status = "processing"
    trj_ingest_job.source_bucket = bucket_name
    trj_ingest_job.source_prefix = final_source_prefix
    trj_ingest_job.deliverable_type = "trj_ingest"
    trj_ingest_job.template_name = "database_only"
    if project:
        trj_ingest_job._payload_set("project_code", project.project_code)
        trj_ingest_job._payload_set("project_name", project.project_code)
    trj_ingest_job.extra_params = {
        "project_id": project_id,
        "location_id": location_id,
        "source_prefixes": source_prefix_values,
        "duplicate_check_basis": "disabled",
    }

    db.add(trj_ingest_job)
    db.flush()

    def _update_run_progress(status: str = "processing") -> None:
        trj_ingest_job.status = status
        trj_ingest_job.row_count = summary.total_rows
        trj_ingest_job.extra_params = {
            **(trj_ingest_job.extra_params or {}),
            "trj_file_count": summary.ingested_files,
            "trajectory_count": summary.total_rows,
            "skipped_file_count": summary.skipped_file_count,
            "skipped_objects": summary.skipped_messages(),
            "processed_file_count": summary.processed_files,
            "total_detected_trj_file_count": len(blobs),
            "commit_every_files": commit_every_files,
            "max_concurrent_files": max_concurrent_files,
            "optimized_pipeline_enabled": optimized_pipeline_enabled,
            "parse_processes": parse_processes or (os.cpu_count() or 1),
            "copy_batch_files": copy_batch_files,
            "active_file_count": active_files,
            "queued_file_count": queued_files,
        }

    def _on_file_complete(
        current_summary: _TrjBatchIngestSummary,
        result: _TrjFileIngestResult,
        current_active_files: int,
        current_queued_files: int,
    ) -> None:
        nonlocal active_files, queued_files, summary
        summary = current_summary
        active_files = current_active_files
        queued_files = current_queued_files
        if commit_every_files and current_summary.processed_files % commit_every_files == 0:
            _update_run_progress()
            db.commit()
            logger.info(
                "TRJ ingest committed progress: processed=%s/%s ingested=%s skipped=%s rows=%s prefix=%s active=%s queued=%s",
                current_summary.processed_files,
                total_files,
                current_summary.ingested_files,
                current_summary.skipped_file_count,
                current_summary.total_rows,
                final_source_prefix,
                active_files,
                queued_files,
            )
        if progress_callback:
            progress_callback(
                {
                    "stage": "processing",
                    "processed_files": current_summary.processed_files,
                    "total_files": total_files,
                    "current_file": result.file_name,
                    "trajectory_count": current_summary.total_rows,
                    "skipped_file_count": current_summary.skipped_file_count,
                    "active_files": active_files,
                    "queued_files": queued_files,
                    "max_concurrent_files": max_concurrent_files,
                    "percent": round((current_summary.processed_files / total_files) * 100, 2) if total_files else 100,
                }
            )

    try:
        _update_run_progress()
        db.commit()
        if progress_callback:
            progress_callback(
                {
                    "stage": "processing",
                    "processed_files": 0,
                    "total_files": total_files,
                    "trajectory_count": 0,
                    "active_files": 0,
                    "queued_files": total_files,
                    "max_concurrent_files": max_concurrent_files,
                    "percent": 0,
                }
            )

        if optimized_pipeline_enabled:
            summary = _ingest_trj_blobs_optimized(
                db,
                blobs=blobs_to_process,
                run=trj_ingest_job,
                max_concurrent_files=max_concurrent_files,
                parse_processes=parse_processes,
                copy_batch_files=copy_batch_files,
                progress_commit_every_files=commit_every_files,
                cancel_check=cancel_check,
                on_file_complete=_on_file_complete,
            )
        else:
            summary = _ingest_trj_blobs_concurrently(
                blobs=blobs_to_process,
                run_trans_id=trj_ingest_job.trans_id,
                max_concurrent_files=max_concurrent_files,
                cancel_check=cancel_check,
                on_file_complete=_on_file_complete,
            )
        active_files = 0
        queued_files = 0

        _update_run_progress("completed")

        db.flush()
        if progress_callback:
            progress_callback(
                {
                    "stage": "completed",
                    "processed_files": summary.processed_files,
                    "total_files": total_files,
                    "trajectory_count": summary.total_rows,
                    "skipped_file_count": summary.skipped_file_count,
                    "active_files": 0,
                    "queued_files": 0,
                    "max_concurrent_files": max_concurrent_files,
                    "percent": 100,
                }
            )

        skipped_objects = summary.skipped_messages()
        ingested_objects = summary.ingested_object_names()

        if summary.ingested_files == 0:
            message = "No TRJ files were ingested."
        elif skipped_objects:
            message = (
                f"TRJ ingest completed with {len(skipped_objects)} skipped file"
                f"{'s' if len(skipped_objects) != 1 else ''}. Good files were saved to the database."
            )
        else:
            message = "TRJ files uploaded to database successfully."

        return {
            "success": True,
            "project_id": project_id,
            "location_id": location_id,
            "bucket": bucket_name,
            "source_prefix": final_source_prefix,
            "trj_file_count": summary.ingested_files,
            "trajectory_count": summary.total_rows,
            "ingested_objects": ingested_objects,
            "skipped_file_count": len(skipped_objects),
            "skipped_objects": skipped_objects,
            "total_detected_trj_file_count": len(blobs),
            "run_id": str(trj_ingest_job.id),
            "run_trans_id": str(trj_ingest_job.trans_id),
            "timings": summary.timing_summary(),
            "message": message,
        }

    except InterruptedError:
        try:
            db.rollback()
            _update_run_progress("canceled")
            db.commit()
        except Exception:
            db.rollback()
            logger.exception("TRJ canceled status update failed")
        logger.info(
            "TRJ ingest canceled after %s/%s files and %s rows for prefix %s",
            summary.processed_files,
            len(blobs),
            summary.total_rows,
            final_source_prefix,
        )
        raise

    except Exception:
        # Batches may already be committed. Roll back the current partial batch,
        # then best-effort mark the run failed so it does not stay "processing".
        try:
            db.rollback()
            _update_run_progress("failed")
            db.commit()
        except Exception:
            db.rollback()
            logger.exception("TRJ failed status update failed")
        logger.exception(
            "TRJ ingest failed after %s/%s files and %s rows for prefix %s",
            summary.ingested_files,
            len(blobs),
            summary.total_rows,
            final_source_prefix,
        )
        raise
