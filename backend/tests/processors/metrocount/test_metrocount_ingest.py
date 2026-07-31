from __future__ import annotations

from datetime import datetime, timezone

from app.metrocount import mc_jobs
from app.metrocount.mc_parse import normalize_mc_transactions
from app.services import job_trans_store


class _FakeDim:
    def __init__(self) -> None:
        self.file_name = ""
        self.object_name = ""
        self.object_etag = ""
        self.file_size_bytes = 0
        self.capture_date = None
        self.parsing_method = ""
        self.status = ""
        self.parse_date = None
        self.payload: dict[str, str] = {}

    def _payload_set(self, key: str, value: str) -> None:
        self.payload[key] = value


class _FakeDb:
    def flush(self) -> None:
        return None

    def commit(self) -> None:
        return None


def test_publish_mc_volume_rows_no_null_placeholder_rows(monkeypatch) -> None:
    captured_rows: list[dict] = []
    dim = _FakeDim()
    parsed = {
        "site_name": "Test site",
        "rows": [
            {"interval_start": datetime(2026, 1, 1, 0, 0, tzinfo=timezone.utc), "channel_a": 5, "channel_b": 2},
            {"interval_start": datetime(2026, 1, 1, 3, 0, tzinfo=timezone.utc), "channel_a": 7, "channel_b": 1},
        ],
    }
    normalized = normalize_mc_transactions(
        {**parsed, "kind": "volume", "source_file": "000328386_N.txt"},
        class_movement_override=None,
    )

    monkeypatch.setattr(job_trans_store, "ensure_mc_loc_id_for_file", lambda *_args, **_kwargs: ("loc-id", None))

    def _fake_bulk_mappings(_db, tuples) -> list[dict]:
        nonlocal captured_rows
        captured_rows = list(tuples[0][1])
        return [{}] * len(captured_rows)

    monkeypatch.setattr(job_trans_store, "_mc_bulk_mappings", _fake_bulk_mappings)
    monkeypatch.setattr(mc_jobs, "publish_mc_batch", lambda _pubsub, batch: len(batch))

    inserted = mc_jobs._publish_mc_normalized_rows(
        db=_FakeDb(),
        dim=dim,
        normalized_rows=normalized,
        loc_id="loc-id",
        pubsub=object(),
    )

    assert inserted == 2
    assert len(captured_rows) == 2
    assert all(row.get("count_value") is not None for row in captured_rows)


def test_publish_mc_class_rows_persists_zero_class_counts(monkeypatch) -> None:
    captured_rows: list[dict] = []
    dim = _FakeDim()
    parsed = {
        "site_name": "Test class site",
        "rows": [
            {
                "interval_start": datetime(2026, 1, 1, 1, 0, tzinfo=timezone.utc),
                "direction": 1,
                "class_counts": [0] * 13,
            },
        ],
    }
    normalized = normalize_mc_transactions(
        {**parsed, "kind": "class", "site_name": "Test class site", "source_file": "00004785.txt"},
        class_movement_pair="NT/ST",
        class_movement_override=None,
    )

    monkeypatch.setattr(job_trans_store, "ensure_mc_loc_id_for_file", lambda *_args, **_kwargs: ("loc-id", None))

    def _fake_bulk_mappings(_db, tuples) -> list[dict]:
        nonlocal captured_rows
        captured_rows = list(tuples[0][1])
        return [{}] * len(captured_rows)

    monkeypatch.setattr(job_trans_store, "_mc_bulk_mappings", _fake_bulk_mappings)
    monkeypatch.setattr(mc_jobs, "publish_mc_batch", lambda _pubsub, batch: len(batch))

    inserted = mc_jobs._publish_mc_normalized_rows(
        db=_FakeDb(),
        dim=dim,
        normalized_rows=normalized,
        loc_id="loc-id",
        pubsub=object(),
    )

    assert inserted == 13
    assert len(captured_rows) == 13
    assert all(row.get("count_value") == 0 for row in captured_rows)
    assert {tuple(row.get("types") or []) for row in captured_rows} == {
        tuple([f"FHWA{idx}"]) for idx in range(1, 14)
    }


def test_publish_mc_class_rows_no_null_placeholder_rows(monkeypatch) -> None:
    captured_rows: list[dict] = []
    dim = _FakeDim()
    parsed = {
        "site_name": "Test class site",
        "rows": [
            {
                "interval_start": datetime(2026, 1, 1, 1, 0, tzinfo=timezone.utc),
                "direction": 1,
                "class_counts": [5] + [0] * 12,
            },
            {
                "interval_start": datetime(2026, 1, 1, 8, 0, tzinfo=timezone.utc),
                "direction": 2,
                "class_counts": [7] + [0] * 12,
            },
        ],
    }
    normalized = normalize_mc_transactions(
        {**parsed, "kind": "class", "site_name": "Test class site", "source_file": "00004785.txt"},
        class_movement_pair="NT/ST",
        class_movement_override=None,
    )

    monkeypatch.setattr(job_trans_store, "ensure_mc_loc_id_for_file", lambda *_args, **_kwargs: ("loc-id", None))

    def _fake_bulk_mappings(_db, tuples) -> list[dict]:
        nonlocal captured_rows
        captured_rows = list(tuples[0][1])
        return [{}] * len(captured_rows)

    monkeypatch.setattr(job_trans_store, "_mc_bulk_mappings", _fake_bulk_mappings)
    monkeypatch.setattr(mc_jobs, "publish_mc_batch", lambda _pubsub, batch: len(batch))

    inserted = mc_jobs._publish_mc_normalized_rows(
        db=_FakeDb(),
        dim=dim,
        normalized_rows=normalized,
        loc_id="loc-id",
        pubsub=object(),
    )

    assert inserted == 26
    assert len(captured_rows) == 26
    assert all(row.get("count_value") is not None for row in captured_rows)
    assert sum(1 for row in captured_rows if row.get("count_value") == 0) == 24
    assert sum(1 for row in captured_rows if row.get("count_value") > 0) == 2
