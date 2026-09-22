from __future__ import annotations

import asyncio
import uuid

from app.bt.ingestify import plot_jobs
from app.services.rust_row_copy import _parent_payload
from app.trj.ingestify.copy_models import TblJobTransCopy, TblTransObject


def test_plot_bulk_copies_all_csv_rows_in_one_rust_job(monkeypatch) -> None:
    monkeypatch.setattr(plot_jobs, "get_engine", lambda: object())
    monkeypatch.setattr(plot_jobs, "get_ingestify_runtime", lambda: type("R", (), {"pubsub": None})())
    monkeypatch.setattr(plot_jobs, "classify_bt_plot_path", lambda *_args, **_kwargs: "csv")
    monkeypatch.setattr(
        plot_jobs,
        "_resolve_file_bytes",
        lambda **_kwargs: (b"TIME,NT\n08:00,1", None),
    )

    published: list[list[dict]] = []

    def _persist_batch(csv_tasks, **_kwargs):
        out = []
        for _bytes, name in csv_tasks:
            out.append(
                (
                    {"object_name": name, "plot_type": "csv", "plotted": True, "rows_inserted": 1},
                    [{"id": str(uuid.uuid4()), "trans_id": str(uuid.uuid4()), "object_name": name}],
                )
            )
        return out

    monkeypatch.setattr(plot_jobs, "_persist_csv_files_batch", _persist_batch)
    monkeypatch.setattr(plot_jobs, "publish_bt_csv_batch", lambda _pubsub, batch: published.append(list(batch)) or len(batch))
    monkeypatch.setattr(plot_jobs, "run_bt_loc_id_backfill_silent", lambda **_kwargs: None)

    outcome = asyncio.run(
        plot_jobs.execute_bt_plot_bulk_async(
            items=[
                {"object_name": "Cars/a.csv", "gcs_uri": "gs://bucket/Cars/a.csv"},
                {"object_name": "Cars/b.csv", "gcs_uri": "gs://bucket/Cars/b.csv"},
            ],
            destination_prefix="proj",
        )
    )

    assert outcome["plotted"] == 2
    assert len(published) == 1
    assert len(published[0]) == 2


def test_parent_payload_includes_row_trans_id() -> None:
    trans_id = uuid.UUID("11111111-1111-1111-1111-111111111111")
    job_id = uuid.UUID("33333333-3333-3333-3333-333333333333")
    parent = TblJobTransCopy(trans_id=trans_id, job_txn_id=job_id)
    child = TblTransObject(job_txn_id=job_id, movement="NT", count_value=1)
    payload = _parent_payload(parent, [child])
    assert payload["trans_id"] == str(trans_id)
    assert payload["id"] == str(job_id)
