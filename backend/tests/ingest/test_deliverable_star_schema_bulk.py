"""COPY / bulk_insert path for deliverable star-schema loads."""

from __future__ import annotations

import csv
import io
import uuid
from datetime import datetime, timezone
from decimal import Decimal
from types import SimpleNamespace
from unittest.mock import MagicMock

from app.ingest.loaders import star_schema as star_mod
from app.ingest.model.canonical import CanonicalDataset, Observation, StudyMetadata
from app.models.db import DelivJobTrans, DelivTransObject


def _copy_buffer_text(buffer: io.BytesIO | io.StringIO) -> str:
    data = buffer.getvalue()
    if isinstance(data, bytes):
        return data.decode("utf-8")
    return data


class _Cursor:
    def __init__(self) -> None:
        self.sql = ""
        self.data = ""
        self.closed = False

    def copy_expert(self, sql: str, buffer: io.BytesIO | io.StringIO) -> None:
        self.sql = sql
        self.data = _copy_buffer_text(buffer)

    def close(self) -> None:
        self.closed = True


class _RawConnection:
    def __init__(self) -> None:
        self.cursors: list[_Cursor] = []

    def cursor(self) -> _Cursor:
        cursor = _Cursor()
        self.cursors.append(cursor)
        return cursor


class _CopyDb:
    def __init__(self) -> None:
        self.raw_conn = _RawConnection()
        self.bulk_calls: list[tuple[object, list[dict]]] = []
        self.added: list[object] = []

    def get_bind(self):
        return SimpleNamespace(dialect=SimpleNamespace(name="postgresql"))

    def connection(self):
        return SimpleNamespace(connection=self.raw_conn)

    def add(self, obj) -> None:
        self.added.append(obj)

    def flush(self) -> None:
        return None

    def commit(self) -> None:
        return None

    def bulk_insert_mappings(self, model, mappings) -> None:
        self.bulk_calls.append((model, mappings))

    def scalars(self, *_a, **_k):
        class _Empty:
            def first(self):
                return None

            def all(self):
                return []

        return _Empty()


class _BulkDb:
    def __init__(self) -> None:
        self.bulk_calls: list[tuple[object, list[dict]]] = []
        self.added: list[object] = []

    def get_bind(self):
        return SimpleNamespace(dialect=SimpleNamespace(name="sqlite"))

    def add(self, obj) -> None:
        self.added.append(obj)

    def flush(self) -> None:
        return None

    def commit(self) -> None:
        return None

    def bulk_insert_mappings(self, model, mappings) -> None:
        self.bulk_calls.append((model, mappings))

    def scalars(self, *_a, **_k):
        class _Empty:
            def first(self):
                return None

            def all(self):
                return []

        return _Empty()


def _sample_dataset() -> CanonicalDataset:
    return CanonicalDataset(
        metadata=StudyMetadata(
            deliverable_type="ATR Speed",
            source_file="speed.xlsx",
            project_id="26-080199",
            extras={"workbook_sheets": ["SPD EB"], "source_mode": "summary_15min"},
            interval_min=15,
        ),
        observations=[
            Observation(
                obs_timestamp=datetime(2026, 2, 25, 7, 0, 0),
                metric="Speed Bin Count",
                value=Decimal("3"),
                direction="EB",
                movement="EB",
                vehicle_class="Auto",
                worksheet="SPD EB",
            ),
            Observation(
                obs_timestamp=datetime(2026, 2, 25, 7, 0, 0),
                metric="Speed Bin Count",
                value=Decimal("5"),
                direction="EB",
                movement="EB",
                vehicle_class="Auto",
                worksheet="SPD EB",
            ),
            Observation(
                obs_timestamp=datetime(2026, 2, 25, 7, 15, 0),
                metric="Speed Bin Count",
                value=Decimal("2"),
                direction="EB",
                movement="EB",
                vehicle_class="Auto",
                worksheet="SPD EB",
            ),
        ],
        extractor_id="nds_adt_speed",
        source_format="excel",
    )


def _patch_load_deps(monkeypatch, *, proj_id=None, loc_id=None) -> None:
    monkeypatch.setattr(star_mod, "_find_by_file_hash", lambda *_a, **_k: None)
    monkeypatch.setattr(
        star_mod,
        "ensure_deliv_proj_id",
        lambda *_a, **_k: proj_id or uuid.uuid4(),
    )
    monkeypatch.setattr(
        star_mod,
        "ensure_deliv_loc_id",
        lambda *_a, **_k: loc_id or uuid.uuid4(),
    )
    monkeypatch.setattr(star_mod, "resolve_deliv_location_index", lambda **_k: "004")
    monkeypatch.setattr(star_mod, "VehicleTypeResolver", lambda *_a, **_k: MagicMock())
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


def test_insert_deliv_job_trans_with_copy_streams_csv() -> None:
    job_txn_id = uuid.uuid4()
    trans_id = uuid.uuid4()
    loc_id = uuid.uuid4()
    mappings = [
        {
            "job_txn_id": job_txn_id,
            "trans_id": trans_id,
            "loc_id": loc_id,
            "interval_start": datetime(2026, 2, 25, 7, 0, 0, tzinfo=timezone.utc),
            "payload": '{"worksheet":"SPD EB"}',
            "created_by": "José Niño",
        }
    ]
    db = _CopyDb()

    inserted = star_mod._insert_deliv_job_trans_with_copy(db, mappings)

    assert inserted == 1
    cursor = db.raw_conn.cursors[0]
    assert cursor.closed is True
    assert cursor.sql.startswith("COPY tbl_deliv_job_trans")
    row = next(csv.reader(io.StringIO(cursor.data)))
    assert row[0] == str(job_txn_id)
    assert row[1] == str(trans_id)
    assert row[2] == str(loc_id)
    assert "2026-02-25T07:00:00" in row[3]
    assert "SPD EB" in row[4]
    assert row[5] == "José Niño"


def test_insert_deliv_objects_with_copy_streams_csv() -> None:
    trans_obj_id = uuid.uuid4()
    job_txn_id = uuid.uuid4()
    vehicle_type_id = uuid.uuid4()
    mappings = [
        {
            "trans_obj_id": trans_obj_id,
            "job_txn_id": job_txn_id,
            "entry_name": None,
            "exit_name": None,
            "movement": "EB",
            "vehicle_type_id": vehicle_type_id,
            "count_value": 3,
            "speed": None,
        }
    ]
    db = _CopyDb()

    inserted = star_mod._insert_deliv_objects_with_copy(db, mappings)

    assert inserted == 1
    cursor = db.raw_conn.cursors[0]
    assert cursor.sql.startswith("COPY tbl_deliv_object")
    row = next(csv.reader(io.StringIO(cursor.data)))
    assert row[0] == str(trans_obj_id)
    assert row[1] == str(job_txn_id)
    assert row[2] == ""
    assert row[4] == "EB"
    assert row[5] == str(vehicle_type_id)
    assert row[6] == "3"
    assert row[7] == ""


def test_load_canonical_dataset_uses_copy_when_postgres(monkeypatch) -> None:
    proj_id = uuid.uuid4()
    loc_id = uuid.uuid4()
    _patch_load_deps(monkeypatch, proj_id=proj_id, loc_id=loc_id)
    db = _CopyDb()

    result = star_mod.load_canonical_dataset(
        db,
        dataset=_sample_dataset(),
        filename="26-080199-004_Speed.xlsx",
        file_hash="abc123",
        file_size=99,
        created_by="tester",
        project_code="26-080199",
        location_index="004",
    )

    assert result["ok"] is True
    assert result["fact_count"] == 3
    assert result["status"] == "loaded"
    assert len(result["study_ids"]) == 2  # two interval timestamps
    assert db.bulk_calls == []
    assert len(db.raw_conn.cursors) == 2  # job_trans + objects
    assert db.raw_conn.cursors[0].sql.startswith("COPY tbl_deliv_job_trans")
    assert db.raw_conn.cursors[1].sql.startswith("COPY tbl_deliv_object")
    job_rows = list(csv.reader(io.StringIO(db.raw_conn.cursors[0].data)))
    obj_rows = list(csv.reader(io.StringIO(db.raw_conn.cursors[1].data)))
    assert len(job_rows) == 2
    assert len(obj_rows) == 3
    assert result["loc_id"] == str(loc_id)
    assert result["proj_id"] == str(proj_id)


def test_load_canonical_dataset_falls_back_to_bulk_insert(monkeypatch) -> None:
    _patch_load_deps(monkeypatch)
    db = _BulkDb()

    result = star_mod.load_canonical_dataset(
        db,
        dataset=_sample_dataset(),
        filename="26-080199-004_Speed.xlsx",
        file_hash="abc123",
        file_size=99,
        created_by="tester",
        project_code="26-080199",
    )

    assert result["ok"] is True
    assert result["fact_count"] == 3
    assert len(db.bulk_calls) == 2
    assert db.bulk_calls[0][0] is DelivJobTrans
    assert db.bulk_calls[1][0] is DelivTransObject
    assert len(db.bulk_calls[0][1]) == 2
    assert len(db.bulk_calls[1][1]) == 3
    assert db.bulk_calls[0][1][0]["interval_start"] == datetime(
        2026, 2, 25, 7, 0, 0, tzinfo=timezone.utc
    )
    # Objects for the first interval share the first job_txn_id.
    first_job_id = db.bulk_calls[0][1][0]["job_txn_id"]
    second_job_id = db.bulk_calls[0][1][1]["job_txn_id"]
    assert db.bulk_calls[1][1][0]["job_txn_id"] == first_job_id
    assert db.bulk_calls[1][1][1]["job_txn_id"] == first_job_id
    assert db.bulk_calls[1][1][2]["job_txn_id"] == second_job_id


def test_copy_helpers_handle_empty_and_nullish_values() -> None:
    assert star_mod._datetime_copy_value(None) == ""
    assert star_mod._text_copy_value(None) == ""
    assert star_mod._uuid_copy_value(None) == ""
    assert star_mod._insert_deliv_job_trans_with_copy(_BulkDb(), []) == 0
    assert star_mod._insert_deliv_objects_with_copy(_BulkDb(), []) == 0
    assert star_mod._insert_deliv_job_trans_with_bulk(_BulkDb(), []) == 0
    assert star_mod._insert_deliv_objects_with_bulk(_BulkDb(), []) == 0


def test_raw_pg_cursor_rejects_cursor_without_copy_expert() -> None:
    class _NoCopyCursor:
        def close(self) -> None:
            self.closed = True

    class _Conn:
        def cursor(self):
            return _NoCopyCursor()

    db = SimpleNamespace(
        get_bind=lambda: SimpleNamespace(dialect=SimpleNamespace(name="postgresql")),
        connection=lambda: SimpleNamespace(connection=_Conn()),
    )
    assert star_mod._raw_pg_cursor(db) is None


def test_payload_helpers_and_worksheet_key() -> None:
    row = MagicMock()
    row._payload_get.side_effect = lambda key, default=None: {
        "status": "loaded",
        "row_count": "12",
    }.get(key, default)
    assert star_mod._payload_status(row) == "LOADED"
    assert star_mod._payload_row_count(row) == 12

    bad = MagicMock()
    bad._payload_get.side_effect = lambda key, default=None: {"row_count": "x"}.get(key, default)
    assert star_mod._payload_row_count(bad) == 0

    empty = MagicMock()
    empty._payload_get.return_value = None
    assert star_mod._payload_status(empty) == "pending"

    meta = StudyMetadata(deliverable_type="Gap Studies", worksheet="  ")
    obs = Observation(
        obs_timestamp=datetime(2026, 1, 1, 0, 0, 0),
        metric="Count",
        value=Decimal("1"),
        worksheet=None,
    )
    assert star_mod._worksheet_key(obs, meta) is None
    meta.worksheet = None
    assert star_mod._worksheet_key(obs, meta) is None


def test_find_by_file_hash_queries_when_hash_present() -> None:
    found = object()

    class _Db:
        def scalars(self, *_a, **_k):
            return SimpleNamespace(first=lambda: found)

    assert star_mod._find_by_file_hash(_Db(), "AbC") is found
    assert star_mod._find_by_file_hash(_BulkDb(), "") is None
    assert star_mod._find_by_file_hash(_BulkDb(), "   ") is None


def test_raw_pg_cursor_rejects_connection_without_cursor() -> None:
    db = SimpleNamespace(
        get_bind=lambda: SimpleNamespace(dialect=SimpleNamespace(name="postgresql")),
        connection=lambda: SimpleNamespace(connection=object()),
    )
    assert star_mod._raw_pg_cursor(db) is None


def test_backfill_deliv_job_trans_loc_id_sets_missing_loc() -> None:
    trans_id = uuid.uuid4()
    loc_id = uuid.uuid4()
    row_missing = SimpleNamespace(loc_id=None)
    row_present = SimpleNamespace(loc_id=uuid.uuid4())
    flushed = {"n": 0}

    class _Db:
        def scalars(self, *_a, **_k):
            return SimpleNamespace(all=lambda: [row_missing, row_present])

        def flush(self):
            flushed["n"] += 1

    star_mod._backfill_deliv_job_trans_loc_id(_Db(), trans_id=trans_id, loc_id=loc_id)
    assert row_missing.loc_id == loc_id
    assert row_present.loc_id != loc_id
    assert flushed["n"] == 1


def test_load_canonical_dataset_duplicate_short_circuit(monkeypatch) -> None:
    existing_id = uuid.uuid4()
    study_id = uuid.uuid4()
    loc_id = uuid.uuid4()
    proj_id = uuid.uuid4()

    existing = MagicMock()
    existing.trans_id = existing_id
    existing._payload_get.side_effect = lambda key, default=None: {
        "status": "LOADED",
        "row_count": 7,
    }.get(key, default)
    sets: list[tuple[str, object]] = []
    existing._payload_set.side_effect = lambda key, value: sets.append((key, value))

    study = SimpleNamespace(job_txn_id=study_id)
    backfill_calls: list[tuple] = []

    monkeypatch.setattr(star_mod, "_find_by_file_hash", lambda *_a, **_k: existing)
    monkeypatch.setattr(star_mod, "ensure_deliv_proj_id", lambda *_a, **_k: proj_id)
    monkeypatch.setattr(star_mod, "ensure_deliv_loc_id", lambda *_a, **_k: loc_id)
    monkeypatch.setattr(star_mod, "resolve_deliv_location_index", lambda **_k: "004")
    monkeypatch.setattr(
        star_mod,
        "_backfill_deliv_job_trans_loc_id",
        lambda *_a, **_k: backfill_calls.append((_a, _k)),
    )

    db = _BulkDb()
    db.scalars = lambda *_a, **_k: SimpleNamespace(first=lambda: study)

    result = star_mod.load_canonical_dataset(
        db,
        dataset=_sample_dataset(),
        filename="speed.xlsx",
        file_hash="duphash",
        file_size=10,
        created_by="tester",
        project_code="26-080199",
        location_index="004",
        allow_duplicate_reingest=False,
    )

    assert result["status"] == "duplicate"
    assert result["fact_count"] == 7
    assert result["study_id"] == str(study_id)
    assert ("loc_index", "004") in sets
    assert backfill_calls


def test_load_canonical_dataset_skips_totals_and_stores_gap_extras(monkeypatch) -> None:
    _patch_load_deps(monkeypatch)
    db = _BulkDb()
    dataset = CanonicalDataset(
        metadata=StudyMetadata(
            deliverable_type="Gap Studies",
            source_file="gap.xls",
            extras={"safe_gap_time_seconds": 4.5},
            interval_min=15,
            worksheet="EB",
        ),
        observations=[
            Observation(
                obs_timestamp=datetime(2026, 2, 25, 7, 0, 0),
                metric="Gap Bin Count",
                value=Decimal("1"),
                movement="TOTAL",
                worksheet="EB",
            ),
            Observation(
                obs_timestamp=datetime(2026, 2, 25, 7, 0, 0),
                metric="Gap Bin Count",
                value=Decimal("2"),
                movement="EB",
                worksheet="EB",
            ),
            Observation(
                obs_timestamp=datetime(2026, 2, 25, 7, 15, 0),
                metric="Gap Bin Count",
                value=Decimal("3"),
                movement="EB",
                worksheet="   ",
            ),
        ],
        extractor_id="cod_gap_study",
        source_format="excel",
    )

    result = star_mod.load_canonical_dataset(
        db,
        dataset=dataset,
        filename="gap.xls",
        file_hash="gap1",
        file_size=20,
        created_by="tester",
        project_code="26-000001",
    )

    assert result["ok"] is True
    assert result["fact_count"] == 2  # TOTAL skipped
    assert len(db.bulk_calls[0][1]) == 2
    ingest = db.added[0]
    assert ingest.payload["safe_gap_time_seconds"] == 4.5
    assert "EB" in ingest.payload["worksheets"]
