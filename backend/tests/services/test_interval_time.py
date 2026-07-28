"""Deliverable-only interval_start UTC tagging for DB writes."""

from __future__ import annotations

from datetime import datetime, timedelta, timezone

from app.services.interval_time import interval_start_for_db


def test_interval_start_for_db_tags_naive_wall_clock_as_utc() -> None:
    """File 07:00 → UTC-tagged 07:00 so GMT+8 sessions display 15:00 (7am+8h)."""
    wall = datetime(2026, 2, 25, 7, 0, 0)
    stored = interval_start_for_db(wall)
    assert stored == datetime(2026, 2, 25, 7, 0, 0, tzinfo=timezone.utc)
    assert stored.tzinfo is timezone.utc
    gmt8 = timezone(timedelta(hours=8))
    assert stored.astimezone(gmt8).strftime("%Y-%m-%d %H:%M %z") == "2026-02-25 15:00 +0800"


def test_interval_start_for_db_keeps_wall_clock_when_already_utc() -> None:
    already = datetime(2026, 2, 25, 7, 0, 0, tzinfo=timezone.utc)
    stored = interval_start_for_db(already)
    assert stored == already


def test_interval_start_for_db_strips_non_utc_tz_keeps_digits() -> None:
    localish = datetime(2026, 2, 25, 7, 0, 0, tzinfo=timezone(timedelta(hours=8)))
    stored = interval_start_for_db(localish)
    assert stored == datetime(2026, 2, 25, 7, 0, 0, tzinfo=timezone.utc)


def test_interval_start_for_db_none() -> None:
    assert interval_start_for_db(None) is None


def test_interval_start_for_db_passes_through_non_datetime() -> None:
    assert interval_start_for_db("2026-02-25 07:00:00") == "2026-02-25 07:00:00"


def test_deliverable_star_schema_stores_utc_interval_start(monkeypatch) -> None:
    """Deliverable DelivJobTrans.interval_start must use UTC tagging."""
    from decimal import Decimal

    from app.ingest.loaders import star_schema as star_mod
    from app.ingest.model.canonical import CanonicalDataset, Observation, StudyMetadata

    captured: list[datetime | None] = []

    class _FakeStudy:
        def __init__(self, **kwargs):
            captured.append(kwargs.get("interval_start"))
            self.job_txn_id = "00000000-0000-0000-0000-000000000001"
            for key, value in kwargs.items():
                setattr(self, key, value)

    class _FakeIngest:
        trans_id = "00000000-0000-0000-0000-000000000099"
        payload = {}

        def _payload_get(self, key, default=None):
            return (self.payload or {}).get(key, default)

        def _payload_set(self, key, value):
            self.payload[key] = value

    class _FakeDb:
        def get(self, *_a, **_k):
            return None

        def add(self, _obj):
            return None

        def flush(self):
            return None

        def scalars(self, *_a, **_k):
            class _Empty:
                def all(self):
                    return []

                def first(self):
                    return None

            return _Empty()

    monkeypatch.setattr(star_mod, "DelivJobTrans", _FakeStudy)
    monkeypatch.setattr(star_mod, "DimJobTrans", lambda **kwargs: _FakeIngest())
    monkeypatch.setattr(star_mod, "_find_by_file_hash", lambda *_a, **_k: None)
    monkeypatch.setattr(star_mod, "ensure_deliv_proj_id", lambda *_a, **_k: None)
    monkeypatch.setattr(star_mod, "ensure_deliv_loc_id", lambda *_a, **_k: None)
    monkeypatch.setattr(star_mod, "resolve_deliv_location_index", lambda **_k: None)
    monkeypatch.setattr(
        star_mod,
        "VehicleTypeResolver",
        lambda *_a, **_k: type("R", (), {"resolve": lambda *a, **k: None})(),
    )
    monkeypatch.setattr(
        star_mod,
        "fact_fields_from_observation",
        lambda *_a, **_k: {
            "entry_name": None,
            "exit_name": None,
            "movement": "EB",
            "vehicle_type_id": None,
            "count_value": 1,
            "speed": None,
        },
    )

    dataset = CanonicalDataset(
        metadata=StudyMetadata(deliverable_type="Gap Studies", source_file="gap.xls"),
        observations=[
            Observation(
                obs_timestamp=datetime(2026, 2, 25, 7, 0, 0),
                metric="Gap Bin Count",
                value=Decimal("1"),
                movement="EB",
                worksheet="EB",
            )
        ],
        extractor_id="cod_gap_study",
    )
    result = star_mod.load_canonical_dataset(
        _FakeDb(),
        dataset=dataset,
        filename="gap.xls",
        file_hash="abc",
        file_size=10,
        created_by="tester",
        project_code="26-000001",
    )
    assert result["ok"] is True
    assert captured
    assert captured[0] == datetime(2026, 2, 25, 7, 0, 0, tzinfo=timezone.utc)
