from __future__ import annotations

from datetime import datetime, timezone

from app.processors import metrocount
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


def test_ingest_mc_txt_rows_does_not_add_null_placeholder_rows(monkeypatch) -> None:
    captured_rows: list[dict] = []
    dim = _FakeDim()
    parsed = {
        "site_name": "Test site",
        "rows": [
            {"interval_start": datetime(2026, 1, 1, 0, 0, tzinfo=timezone.utc), "channel_a": 5, "channel_b": 2},
            {"interval_start": datetime(2026, 1, 1, 3, 0, tzinfo=timezone.utc), "channel_a": 7, "channel_b": 1},
        ],
    }

    monkeypatch.setattr(job_trans_store, "ensure_mc_loc_id_for_file", lambda *_args, **_kwargs: ("loc-id", None))

    def _fake_insert(*_args, **kwargs) -> int:
        nonlocal captured_rows
        captured_rows = list(kwargs.get("rows") or [])
        return len(captured_rows)

    monkeypatch.setattr(job_trans_store, "insert_mc_txt_transactions", _fake_insert)

    inserted = metrocount.ingest_mc_txt_rows(
        db=object(),
        dim=dim,
        source={"object_name": "000328386_N.txt", "object_etag": "hash", "file_size_bytes": 123},
        parsed=parsed,
        movement_override=None,
    )

    assert inserted == 2
    assert len(captured_rows) == 2
    assert all(row.get("count_value") is not None for row in captured_rows)


def test_ingest_mc_class_txt_rows_persists_zero_class_counts(monkeypatch) -> None:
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

    monkeypatch.setattr(job_trans_store, "ensure_mc_loc_id_for_file", lambda *_args, **_kwargs: ("loc-id", None))

    def _fake_insert(*_args, **kwargs) -> int:
        nonlocal captured_rows
        captured_rows = list(kwargs.get("rows") or [])
        return len(captured_rows)

    monkeypatch.setattr(job_trans_store, "insert_mc_txt_transactions", _fake_insert)

    inserted = metrocount.ingest_mc_class_txt_rows(
        db=object(),
        dim=dim,
        source={"object_name": "00004785.txt", "object_etag": "hash", "file_size_bytes": 456},
        parsed=parsed,
        class_movement_pair="NT/ST",
        class_movement_override=None,
    )

    assert inserted == 13
    assert len(captured_rows) == 13
    assert all(row.get("count_value") == 0 for row in captured_rows)
    assert {tuple(row.get("types") or []) for row in captured_rows} == {
        tuple([f"FHWA{idx}"]) for idx in range(1, 14)
    }


def test_ingest_mc_class_txt_rows_does_not_add_null_placeholder_rows(monkeypatch) -> None:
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

    monkeypatch.setattr(job_trans_store, "ensure_mc_loc_id_for_file", lambda *_args, **_kwargs: ("loc-id", None))

    def _fake_insert(*_args, **kwargs) -> int:
        nonlocal captured_rows
        captured_rows = list(kwargs.get("rows") or [])
        return len(captured_rows)

    monkeypatch.setattr(job_trans_store, "insert_mc_txt_transactions", _fake_insert)

    inserted = metrocount.ingest_mc_class_txt_rows(
        db=object(),
        dim=dim,
        source={"object_name": "00004785.txt", "object_etag": "hash", "file_size_bytes": 456},
        parsed=parsed,
        class_movement_pair="NT/ST",
        class_movement_override=None,
    )

    assert inserted == 26
    assert len(captured_rows) == 26
    assert all(row.get("count_value") is not None for row in captured_rows)
    assert sum(1 for row in captured_rows if row.get("count_value") == 0) == 24
    assert sum(1 for row in captured_rows if row.get("count_value") > 0) == 2
