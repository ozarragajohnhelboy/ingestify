from __future__ import annotations

import csv
import io
import json
import uuid
from datetime import datetime
from types import SimpleNamespace

from app.models.db import DimLoc, JobTrans
from app.services import job_trans_store
from app.services.trans_object_store import trans_object_mappings_from_rows, type_tokens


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

    @property
    def cursor_obj(self) -> _Cursor:
        return self.cursors[0]


class _CopyDb:
    def __init__(self) -> None:
        self.raw_conn = _RawConnection()

    def get_bind(self):
        return SimpleNamespace(dialect=SimpleNamespace(name="postgresql"))

    def connection(self):
        return SimpleNamespace(connection=self.raw_conn)


class _BulkDb:
    def __init__(self) -> None:
        self.bulk_calls: list[tuple[object, list[dict]]] = []
        self.execute_calls: list[tuple[str, object]] = []

    def get_bind(self):
        return SimpleNamespace(dialect=SimpleNamespace(name="sqlite"))

    def bulk_insert_mappings(self, model, mappings) -> None:
        self.bulk_calls.append((model, mappings))

    def execute(self, statement, params=None) -> None:
        self.execute_calls.append((str(statement), params))


def test_trj_dim_loc_payload_uses_sql_null_for_missing_payload() -> None:
    assert DimLoc.__table__.c.payload.type.none_as_null is True


def test_ensure_trj_loc_id_leaves_dim_loc_payload_unset(monkeypatch) -> None:
    project_id = uuid.uuid4()

    class _ScalarResult:
        def first(self):
            return None

    class _FakeDb:
        def __init__(self) -> None:
            self.added = None

        def scalars(self, _stmt):
            return _ScalarResult()

        def add(self, row) -> None:
            self.added = row

        def flush(self) -> None:
            if self.added is not None and self.added.loc_id is None:
                self.added.loc_id = uuid.uuid4()

    monkeypatch.setattr(
        job_trans_store,
        "ensure_project",
        lambda *_args, **_kwargs: SimpleNamespace(proj_id=project_id),
    )
    db = _FakeDb()

    loc_id = job_trans_store.ensure_trj_loc_id(db, project_ref="26-430064", location_index="160208")

    assert loc_id == db.added.loc_id
    assert db.added.proj_id == project_id
    assert db.added.loc_index == "160208"
    assert db.added.payload is None


def test_ensure_trj_loc_id_locks_project_location_on_postgres(monkeypatch) -> None:
    project_id = uuid.uuid4()
    existing_loc_id = uuid.uuid4()
    existing = SimpleNamespace(loc_id=existing_loc_id)

    class _ScalarResult:
        def first(self):
            return existing

    class _FakeDb:
        def __init__(self) -> None:
            self.calls = []

        def get_bind(self):
            return SimpleNamespace(dialect=SimpleNamespace(name="postgresql"))

        def execute(self, statement, params=None) -> None:
            self.calls.append(("execute", str(statement), params))

        def scalars(self, statement):
            self.calls.append(("scalars", str(statement), None))
            return _ScalarResult()

        def add(self, _row) -> None:
            raise AssertionError("existing dim_loc should be reused")

    monkeypatch.setattr(
        job_trans_store,
        "ensure_project",
        lambda *_args, **_kwargs: SimpleNamespace(proj_id=project_id),
    )
    db = _FakeDb()

    loc_id = job_trans_store.ensure_trj_loc_id(db, project_ref="25-360104", location_index="333")

    assert loc_id == existing_loc_id
    assert db.calls[0][0] == "execute"
    assert "pg_advisory_xact_lock" in db.calls[0][1]
    assert db.calls[0][2] == dict(
        zip(("key1", "key2"), job_trans_store._dim_loc_index_lock_keys(project_id, "333"))
    )
    assert db.calls[1][0] == "scalars"


def test_insert_trj_with_copy_streams_postgres_csv() -> None:
    trans_id = uuid.uuid4()
    mapping = {
        "id": uuid.uuid4(),
        "trans_id": trans_id,
        "loc_id": None,
        "created_by": "José Niño",
        "zone_index": 1,
        "trajectory_index": 2,
        "sequence_index": 3,
        "start_frame": 4,
        "end_frame": 5,
        "entry_name": "N",
        "exit_name": "S",
        "types": ["FHWA1"],
        "speed": 42.5,
        "lane": 2,
        "track_points_count": 10,
        "wheel_records_count": 0,
        "confidence_values": [0.9],
        "interval_start": datetime(2026, 1, 2, 3, 4, 5),
        "movement": "ST",
        "count_value": 1,
        "payload": {"keep": "value"},
    }
    db = _CopyDb()

    inserted = job_trans_store._insert_trj_with_copy(db, [mapping])

    cursor = db.raw_conn.cursor_obj
    row = next(csv.reader(io.StringIO(cursor.data)))
    assert inserted == 1
    assert cursor.closed is True
    assert cursor.sql.startswith("COPY tbl_job_trans")
    assert "entry_name" not in cursor.sql
    assert "exit_name" not in cursor.sql
    assert "types" not in cursor.sql
    assert "movement" not in cursor.sql
    assert "count_value" not in cursor.sql
    assert "speed" not in cursor.sql
    assert "job_txn_id" in cursor.sql
    assert "confidence_values" not in cursor.sql
    assert len(row) == 14
    assert row[1] == str(trans_id)
    assert row[2] == ""
    assert row[3] == "José Niño"
    assert row[9] == "2"
    assert row[12] == "2026-01-02T03:04:05"
    assert row[13] == '{"keep": "value"}'


def test_insert_trj_with_copy_writes_speed_to_trans_object() -> None:
    db = _BulkDb()
    dim = SimpleNamespace(trans_id=uuid.uuid4(), created_by="tester")
    job_trans_store.insert_trj_transactions(
        db,
        dim=dim,
        rows=[{"speed": 42.5, "types": ["FHWA1"], "movement": "ST", "confidence_values": [96.25]}],
    )
    statement = db.execute_calls[0][0]
    assert "speed" in statement
    assert "confidence_value" in statement
    trans_object_rows = db.execute_calls[0][1]
    assert trans_object_rows[0]["speed"] == 42.5
    assert trans_object_rows[0]["confidence_value"] == 96.25


def test_insert_trj_transactions_falls_back_to_bulk_mappings_for_non_postgres() -> None:
    dim = SimpleNamespace(trans_id=uuid.uuid4(), created_by="tester")
    loc_id = uuid.uuid4()
    db = _BulkDb()

    inserted = job_trans_store.insert_trj_transactions(
        db,
        dim=dim,
        loc_id=loc_id,
        rows=[
            {
                "zone_index": 1,
                "trajectory_index": 2,
                "sequence_index": 3,
                "types": ["FHWA1"],
                "payload": {"speed": 10, "custom": "kept"},
            }
        ],
    )

    assert inserted == 1
    assert len(db.bulk_calls) == 1
    model, mappings = db.bulk_calls[0]
    assert model is JobTrans
    assert mappings[0]["trans_id"] == dim.trans_id
    assert mappings[0]["loc_id"] == loc_id
    assert "count_value" not in mappings[0]
    assert "types" not in mappings[0]
    assert "confidence_values" not in mappings[0]
    assert "movement" not in mappings[0]
    assert "speed" not in mappings[0]
    assert "entry_name" not in mappings[0]
    assert "exit_name" not in mappings[0]
    assert mappings[0]["payload"] == '{"custom": "kept"}'
    trans_object_rows = db.execute_calls[0][1]
    assert len(trans_object_rows) == 1
    assert "trans_id" not in trans_object_rows[0]
    assert trans_object_rows[0]["job_txn_id"] == str(mappings[0]["id"])
    assert trans_object_rows[0]["id"]
    assert trans_object_rows[0]["types"] == "FHWA1"
    assert trans_object_rows[0]["speed"] is None
    assert trans_object_rows[0]["confidence_value"] is None


def test_insert_trj_transactions_cleans_json_string_payload_duplicates() -> None:
    dim = SimpleNamespace(trans_id=uuid.uuid4(), created_by="tester")
    db = _BulkDb()
    raw_payload = {
        "confs": [95.83984375],
        "end_frame": 19974,
        "entry_idx": 0,
        "entry_name": "N",
        "exit_idx": 1,
        "exit_name": "S",
        "has_wrong_bbox": False,
        "lane_idx": -1,
        "speed": 43.58142149833052,
        "start_frame": 19955,
        "tracklets": [[19955, 201, 232, 136, 81]],
        "types": ["FHWA2"],
        "wheelbase": 0,
        "wheels": [[19955, 257, 285, 20, 27]],
    }

    inserted = job_trans_store.insert_trj_transactions(
        db,
        dim=dim,
        rows=[
            {
                "start_frame": 19955,
                "end_frame": 19974,
                "entry_name": "N",
                "exit_name": "S",
                "types": '["FHWA2"]',
                "speed": 43.58142149833052,
                "lane": -1,
                "track_points_count": 1,
                "wheel_records_count": 1,
                "confidence_values": "[95.83984375]",
                "movement": "ST",
                "payload": json.dumps(raw_payload),
            }
        ],
    )

    assert inserted == 1
    stored_payload = json.loads(db.bulk_calls[0][1][0]["payload"])
    for key in (
        "confs",
        "end_frame",
        "entry_name",
        "exit_name",
        "lane_idx",
        "speed",
        "start_frame",
        "types",
    ):
        assert key not in stored_payload
    assert stored_payload == {
        "entry_idx": 0,
        "exit_idx": 1,
        "has_wrong_bbox": False,
        "tracklets": [[19955, 201, 232, 136, 81]],
        "wheelbase": 0,
        "wheels": [[19955, 257, 285, 20, 27]],
    }


def test_insert_trj_transaction_groups_streams_multiple_files_in_one_copy() -> None:
    dim_one = SimpleNamespace(trans_id=uuid.uuid4(), created_by="tester")
    dim_two = SimpleNamespace(trans_id=uuid.uuid4(), created_by="tester")
    loc_id = uuid.uuid4()
    db = _CopyDb()

    inserted = job_trans_store.insert_trj_transaction_groups(
        db,
        row_groups=[
            (dim_one, [{"sequence_index": 0, "movement": "ST"}], loc_id),
            (dim_two, [{"sequence_index": 0, "movement": "NT"}], loc_id),
        ],
    )

    rows = list(csv.reader(io.StringIO(db.raw_conn.cursors[0].data)))
    assert inserted == 2
    assert len(rows) == 2
    assert rows[0][1] == str(dim_one.trans_id)
    assert rows[1][1] == str(dim_two.trans_id)
    assert rows[0][2] == str(loc_id)
    assert rows[1][2] == str(loc_id)
    trans_object_rows = list(csv.reader(io.StringIO(db.raw_conn.cursors[1].data)))
    assert [row[1] for row in trans_object_rows] == [rows[0][0], rows[1][0]]
    assert [row[4] for row in trans_object_rows] == ["ST", "NT"]


def test_trans_object_mappings_split_types_by_job_txn_id() -> None:
    dim_trans_id = uuid.uuid4()
    tbl_job_trans_id = uuid.uuid4()

    rows = trans_object_mappings_from_rows(
        [
            {
                "id": tbl_job_trans_id,
                "trans_id": dim_trans_id,
                "entry_name": "N",
                "exit_name": "S",
                "movement": "ST",
                "types": '["FHWA1", "FHWA2"]',
                "confidence_values": "[0.91, 0.82]",
                "count_value": 7,
            }
        ]
    )

    assert len(rows) == 2
    assert all("trans_id" not in row for row in rows)
    assert [row["job_txn_id"] for row in rows] == [str(tbl_job_trans_id), str(tbl_job_trans_id)]
    assert rows[0]["id"] != rows[1]["id"]
    assert [row["types"] for row in rows] == ["FHWA1", "FHWA2"]
    assert [row["confidence_value"] for row in rows] == [0.91, 0.82]
    assert [row["entry_name"] for row in rows] == ["N", "N"]
    assert [row["count_value"] for row in rows] == [7, 7]


def test_trj_row_mapping_preserves_multi_type_tokens_for_trans_object_split() -> None:
    type_ids = {"FHWA3": str(uuid.uuid4()), "FHWA4": str(uuid.uuid4())}

    class _Resolver:
        def resolve(self, row, *, object_name=None):
            del object_name
            token = row["types"][0]
            return [token], type_ids[token]

    dim = SimpleNamespace(trans_id=uuid.uuid4(), created_by="tester", file_name="sample.trj")
    mapping = job_trans_store._trj_row_mapping(
        db=SimpleNamespace(),
        dim=dim,
        row={
            "entry_name": "E",
            "exit_name": "W",
            "movement": "WT",
            "types": ["FHWA3", "FHWA4"],
            "confidence_values": [0.93, 0.84],
        },
        resolver=_Resolver(),
    )

    rows = trans_object_mappings_from_rows([mapping])

    assert [row["job_txn_id"] for row in rows] == [str(mapping["id"]), str(mapping["id"])]
    assert [row["types"] for row in rows] == ["FHWA3", "FHWA4"]
    assert [row["confidence_value"] for row in rows] == [0.93, 0.84]
    assert [row["vehicle_type_id"] for row in rows] == [None, None]
    assert [row["movement"] for row in rows] == ["WT", "WT"]
    tbl_mapping = job_trans_store._trj_tbl_job_trans_mappings([mapping])[0]
    assert "vehicle_type_ids_by_type" not in tbl_mapping
    assert mapping["vehicle_type_id"] is None
    assert mapping["vehicle_type_ids_by_type"] == {}


def test_type_tokens_accepts_python_list_storage() -> None:
    assert type_tokens("['FHWA1', 'FHWA2']") == ["FHWA1", "FHWA2"]
