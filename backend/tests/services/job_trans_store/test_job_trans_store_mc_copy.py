from __future__ import annotations

import csv
import io
import uuid
from datetime import datetime
from types import SimpleNamespace

from app.models.db import JobTrans
from app.services import job_trans_store
from app.metrocount.mc_trans_object import metrocount_trans_object_mappings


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


def test_insert_mc_with_copy_streams_postgres_csv_without_trans_object_columns() -> None:
    dim_trans_id = uuid.uuid4()
    loc_id = uuid.uuid4()
    mapping = {
        "id": uuid.uuid4(),
        "trans_id": dim_trans_id,
        "loc_id": loc_id,
        "created_by": "José Niño",
        "sequence_index": 0,
        "interval_start": datetime(2026, 1, 2, 3, 4, 5),
        "movement": "NT",
        "entry_name": "Cañada",
        "exit_name": "Cañada",
        "types": ["FHWA1"],
        "lane": 1,
        "count_value": 5,
        "payload": {"keep": "value"},
    }
    db = _CopyDb()

    inserted = job_trans_store._insert_mc_with_copy(db, [mapping])

    cursor = db.raw_conn.cursor_obj
    row = next(csv.reader(io.StringIO(cursor.data)))
    assert inserted == 1
    assert cursor.closed is True
    assert cursor.sql.startswith("COPY tbl_job_trans")
    assert "movement" not in cursor.sql
    assert "job_txn_id" in cursor.sql
    assert len(row) == 8
    assert row[1] == str(dim_trans_id)
    assert row[2] == str(loc_id)
    assert row[3] == "José Niño"
    assert row[4] == "0"


def test_insert_mc_txt_transactions_bulk_writes_trans_object_rows() -> None:
    dim = SimpleNamespace(trans_id=uuid.uuid4(), created_by="tester", file_name="00001234.txt", object_name="00001234.txt")
    db = _BulkDb()

    inserted = job_trans_store.insert_mc_txt_transactions_bulk(
        db,
        row_groups=[
            (
                dim,
                [
                    {
                        "interval_start": datetime(2026, 1, 2, 3, 4, 5),
                        "movement": "ST",
                        "entry_name": "N",
                        "exit_name": "S",
                        "types": ["FHWA2"],
                        "lane": 2,
                        "count_value": 3,
                        "payload": {"direction": 1},
                    }
                ],
                uuid.uuid4(),
            )
        ],
    )

    assert inserted == 1
    assert len(db.bulk_calls) == 1
    model, mappings = db.bulk_calls[0]
    assert model is JobTrans
    assert mappings[0]["trans_id"] == dim.trans_id
    assert "job_txn_id" not in mappings[0]
    trans_object_rows = db.execute_calls[0][1]
    assert len(trans_object_rows) == 1
    assert "trans_id" not in trans_object_rows[0]
    assert trans_object_rows[0]["job_txn_id"] == str(mappings[0]["id"])
    assert trans_object_rows[0]["id"]
    assert trans_object_rows[0]["movement"] == "ST"
    assert trans_object_rows[0]["types"] == "FHWA2"
    assert trans_object_rows[0]["count_value"] == 3


def test_trans_object_mappings_use_job_txn_id() -> None:
    dim_trans_id = uuid.uuid4()
    tbl_row_id = uuid.uuid4()
    rows = metrocount_trans_object_mappings(
        [
            {
                "id": tbl_row_id,
                "trans_id": dim_trans_id,
                "sequence_index": 4,
                "entry_name": "N",
                "exit_name": "S",
                "movement": "ST",
                "types": ["FHWA1", "FHWA2"],
                "count_value": 7,
            }
        ]
    )

    assert len(rows) == 2
    assert all("trans_id" not in row for row in rows)
    assert [row["job_txn_id"] for row in rows] == [str(tbl_row_id), str(tbl_row_id)]
    assert rows[0]["id"] != rows[1]["id"]
    assert [row["types"] for row in rows] == ["FHWA1", "FHWA2"]
