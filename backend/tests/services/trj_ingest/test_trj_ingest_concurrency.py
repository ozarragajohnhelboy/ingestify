from __future__ import annotations

import threading
import time

from app.services.trj_ingest import (
    _TrjFileIngestResult,
    _ingest_trj_blobs_concurrently,
)


class _Blob:
    def __init__(self, name: str) -> None:
        self.name = name


def test_trj_ingest_pool_limits_active_workers_and_refills_queue() -> None:
    blobs = [_Blob(f"file-{index}.trj") for index in range(10)]
    lock = threading.Lock()
    active = 0
    max_active = 0
    started: list[int] = []
    progress: list[dict[str, int]] = []

    def fake_ingest_blob(*, index, blob, run_trans_id, loc_id=None, cancel_check):
        del run_trans_id, loc_id, cancel_check
        nonlocal active, max_active
        with lock:
            active += 1
            max_active = max(max_active, active)
            started.append(index)
        time.sleep(0.02)
        with lock:
            active -= 1
        return _TrjFileIngestResult(
            index=index,
            object_name=blob.name,
            file_name=blob.name,
            success=True,
            trajectory_count=10,
        )

    def on_file_complete(summary, result, active_files, queued_files):
        del result
        progress.append(
            {
                "processed": summary.processed_files,
                "active": active_files,
                "queued": queued_files,
            }
        )

    summary = _ingest_trj_blobs_concurrently(
        blobs=blobs,
        run_trans_id="run-id",
        max_concurrent_files=3,
        on_file_complete=on_file_complete,
        ingest_blob=fake_ingest_blob,
    )

    assert summary.ingested_files == 10
    assert summary.total_rows == 100
    assert sorted(started) == list(range(1, 11))
    assert 1 < max_active <= 3
    assert progress[0] == {"processed": 1, "active": 3, "queued": 6}
    assert progress[-1] == {"processed": 10, "active": 0, "queued": 0}


def test_trj_ingest_pool_records_failed_files_as_skipped() -> None:
    blobs = [_Blob("ok-1.trj"), _Blob("bad.trj"), _Blob("ok-2.trj")]

    def fake_ingest_blob(*, index, blob, run_trans_id, loc_id=None, cancel_check):
        del run_trans_id, loc_id, cancel_check
        if blob.name == "bad.trj":
            raise ValueError("cannot decode")
        return _TrjFileIngestResult(
            index=index,
            object_name=blob.name,
            file_name=blob.name,
            success=True,
            trajectory_count=2,
        )

    summary = _ingest_trj_blobs_concurrently(
        blobs=blobs,
        run_trans_id="run-id",
        max_concurrent_files=2,
        ingest_blob=fake_ingest_blob,
    )

    assert summary.ingested_files == 2
    assert summary.total_rows == 4
    assert summary.skipped_messages() == ["bad.trj: cannot decode"]
