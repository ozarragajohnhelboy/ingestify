from __future__ import annotations

import asyncio
import uuid

from app.bt.ingestify import plot_jobs
from app.services.rust_row_copy import _parent_payload
from app.trj.ingestify.copy_models import TblJobTransCopy, TblTransObject


def test_plot_bulk_copies_each_csv_as_soon_as_it_is_parsed(monkeypatch) -> None:
    monkeypatch.setattr(plot_jobs, "get_engine", lambda: object())
    monkeypatch.setattr(plot_jobs, "get_ingestify_runtime", lambda: type("R", (), {"pubsub": None})())
    monkeypatch.setattr(plot_jobs, "classify_bt_plot_path", lambda *_args, **_kwargs: "csv")
    monkeypatch.setattr(
        plot_jobs,
        "_resolve_file_bytes",
        lambda **_kwargs: (b"TIME,NT\n08:00,1", None),
    )

    published: list[list[dict]] = []

    def _iter(csv_tasks, **_kwargs):
        for _bytes, name in csv_tasks:
            yield (
                {"object_name": name, "plot_type": "csv", "plotted": True, "rows_inserted": 1},
                [{"id": str(uuid.uuid4()), "trans_id": str(uuid.uuid4()), "object_name": name}],
            )

    async def _publish(_pubsub, batch):
        published.append(list(batch))
        return len(batch)

    monkeypatch.setattr(plot_jobs, "_iter_persisted_csv_files", _iter)
    monkeypatch.setattr(plot_jobs, "publish_bt_csv_batch_async", _publish)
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
    assert len(published) == 2
    assert {row["object_name"] for batch in published for row in batch} == {"Cars/a.csv", "Cars/b.csv"}


def test_plot_bulk_kmz_passes_atr_study(monkeypatch) -> None:
    monkeypatch.setattr(plot_jobs, "get_engine", lambda: object())
    monkeypatch.setattr(plot_jobs, "get_ingestify_runtime", lambda: type("R", (), {"pubsub": None})())
    monkeypatch.setattr(plot_jobs, "classify_bt_plot_path", lambda *_args, **_kwargs: "kmz")
    monkeypatch.setattr(plot_jobs, "_resolve_file_bytes", lambda **_kwargs: (b"PK", None))
    monkeypatch.setattr(plot_jobs, "run_bt_loc_id_backfill_silent", lambda **_kwargs: None)
    seen: dict[str, str | None] = {}

    def _plot(*_args, **kwargs):
        seen["kmz_study"] = kwargs.get("kmz_study")
        return {"plotted": True, "table": "dim_loc", "rows_inserted": 1, "skipped_reason": None}

    monkeypatch.setattr(plot_jobs, "plot_kmz_locations", _plot)

    outcome = asyncio.run(
        plot_jobs.execute_bt_plot_bulk_async(
            items=[
                {
                    "object_name": "26-450017 ATR Google Map.kmz",
                    "gcs_uri": "gs://bucket/26-450017 ATR Google Map.kmz",
                    "kmz_study": "ATR",
                }
            ],
            destination_prefix="proj",
        )
    )

    assert outcome["plotted"] == 1
    assert seen["kmz_study"] == "ATR"


def test_parent_payload_includes_row_trans_id() -> None:
    trans_id = uuid.UUID("11111111-1111-1111-1111-111111111111")
    job_id = uuid.UUID("33333333-3333-3333-3333-333333333333")
    parent = TblJobTransCopy(trans_id=trans_id, job_txn_id=job_id)
    child = TblTransObject(job_txn_id=job_id, movement="NT", count_value=1)
    payload = _parent_payload(parent, [child])
    assert payload["trans_id"] == str(trans_id)
    assert payload["id"] == str(job_id)
