from __future__ import annotations

import csv
import io
import uuid
from datetime import datetime
from types import SimpleNamespace

from app.models.generator import JobTrans
from app.services import job_trans_store


class _Cursor:
    def __init__(self) -> None:
        self.sql = ""
        self.data = ""
        self.closed = False

    def copy_expert(self, sql: str, buffer: io.StringIO) -> None:
        self.sql = sql
        self.data = buffer.getvalue()

    def close(self) -> None:
        self.closed = True


class _RawConnection:
    def __init__(self) -> None:
        self.cursor_obj = _Cursor()

    def cursor(self) -> _Cursor:
        return self.cursor_obj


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

    def get_bind(self):
        return SimpleNamespace(dialect=SimpleNamespace(name="sqlite"))

    def bulk_insert_mappings(self, model, mappings) -> None:
        self.bulk_calls.append((model, mappings))


def test_insert_trj_with_copy_streams_postgres_csv() -> None:
    trans_id = uuid.uuid4()
    mapping = {
        "id": uuid.uuid4(),
        "trans_id": trans_id,
        "loc_id": None,
        "created_by": "tester",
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
    assert row[1] == str(trans_id)
    assert row[3] == "tester"
    assert row[11] == "['FHWA1']"
    assert row[16] == "[0.9]"
    assert row[17] == "2026-01-02T03:04:05"
    assert row[20] == "{'keep': 'value'}"


def test_insert_trj_transactions_falls_back_to_bulk_mappings_for_non_postgres() -> None:
    dim = SimpleNamespace(trans_id=uuid.uuid4(), created_by="tester")
    db = _BulkDb()

    inserted = job_trans_store.insert_trj_transactions(
        db,
        dim=dim,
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
    assert mappings[0]["count_value"] == 1
    assert mappings[0]["types"] == "['FHWA1']"
    assert mappings[0]["payload"] == "{'custom': 'kept'}"


def test_insert_trj_transaction_groups_streams_multiple_files_in_one_copy() -> None:
    dim_one = SimpleNamespace(trans_id=uuid.uuid4(), created_by="tester")
    dim_two = SimpleNamespace(trans_id=uuid.uuid4(), created_by="tester")
    db = _CopyDb()

    inserted = job_trans_store.insert_trj_transaction_groups(
        db,
        row_groups=[
            (dim_one, [{"sequence_index": 0, "movement": "ST"}]),
            (dim_two, [{"sequence_index": 0, "movement": "NT"}]),
        ],
    )

    rows = list(csv.reader(io.StringIO(db.raw_conn.cursor_obj.data)))
    assert inserted == 2
    assert len(rows) == 2
    assert rows[0][1] == str(dim_one.trans_id)
    assert rows[1][1] == str(dim_two.trans_id)
    assert rows[0][18] == "ST"
    assert rows[1][18] == "NT"
