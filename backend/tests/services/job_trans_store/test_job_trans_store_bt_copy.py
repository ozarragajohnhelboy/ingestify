"""BT CSV insert via job_trans_store (same pattern as TRJ / MetroCount)."""

import csv
import io
import uuid
from datetime import datetime
from types import SimpleNamespace
from unittest.mock import MagicMock

from app.services import job_trans_store


class _Cursor:
    def __init__(self) -> None:
        self.sql = ""
        self.data = ""
        self.closed = False

    def copy_expert(self, sql: str, buffer: io.BytesIO | io.StringIO) -> None:
        self.sql = sql
        data = buffer.getvalue()
        self.data = data.decode("utf-8") if isinstance(data, bytes) else data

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


def test_insert_bt_with_copy_preserves_unicode_created_by() -> None:
    batch = [
        {
            "id": uuid.uuid4(),
            "trans_id": uuid.uuid4(),
            "loc_id": None,
            "created_by": "José Niño",
            "seq_idx": 0,
            "start_frame": None,
            "end_frame": None,
            "interval_start": datetime(2026, 1, 2, 3, 4, 5),
            "payload": '{"site":"Cañada"}',
        }
    ]
    db = _CopyDb()
    inserted = job_trans_store._insert_bt_with_copy(db, batch)
    row = next(csv.reader(io.StringIO(db.raw_conn.cursor_obj.data)))
    assert inserted == 1
    assert row[3] == "José Niño"
    assert "Cañada" in row[8]


def test_insert_bt_csv_transactions_batch_inserts_job_trans_before_trans_object(monkeypatch) -> None:
    calls: list[str] = []

    def _mark_copy(_target, batch):
        calls.append("tbl_job_trans")
        return len(batch)

    def _mark_trans_object(_target, batch):
        calls.append("trans_object")
        return len(batch)

    monkeypatch.setattr(job_trans_store, "_insert_bt_with_copy", _mark_copy)
    monkeypatch.setattr(job_trans_store, "insert_trans_object_mappings", _mark_trans_object)

    batch = [
        {
            "trans_id": "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa",
            "movement": "NT",
            "count_value": 1,
        }
    ]
    job_trans_store.insert_bt_csv_transactions_batch(MagicMock(), batch)
    assert calls == ["tbl_job_trans", "trans_object"]


def test_insert_bt_csv_transactions_batch_partial_copy_inserts_remainder_only(monkeypatch) -> None:
    copy_calls: list[int] = []
    execute_calls: list[int] = []

    def _partial_copy(_target, batch):
        copy_calls.append(len(batch))
        return 1

    def _execute(_target, batch):
        execute_calls.append(len(batch))
        return len(batch)

    monkeypatch.setattr(job_trans_store, "_insert_bt_with_copy", _partial_copy)
    monkeypatch.setattr(job_trans_store, "_insert_bt_with_execute", _execute)
    monkeypatch.setattr(job_trans_store, "insert_trans_object_mappings", lambda *_a, **_k: None)

    batch = [{"trans_id": "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa"} for _ in range(3)]
    inserted = job_trans_store.insert_bt_csv_transactions_batch(MagicMock(), batch)

    assert inserted == 3
    assert copy_calls == [3]
    assert execute_calls == [2]
    assert batch[0]["id"]


def test_build_bt_csv_mappings_resolves_vehicle_types(monkeypatch) -> None:
    class _FakeResolver:
        def __init__(self, *_args, **_kwargs):
            pass

        def set_default_from_object_name(self, _name: str) -> None:
            return None

        def resolve(self, _row, *, object_name: str = ""):
            del object_name
            return (["BT-CARS"], "vt-1")

    monkeypatch.setattr(job_trans_store, "VehicleTypeResolver", _FakeResolver)
    monkeypatch.setattr(
        "app.bt.bt_parse.prepare_csv_row_for_insert",
        lambda row, **_: {**row, "movement": "NT", "entry_name": "S", "exit_name": "N"},
    )

    batch = job_trans_store.build_bt_csv_mappings(
        MagicMock(),
        trans_id="aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa",
        loc_id=None,
        rows=[{"count_value": 2, "interval_start": None}],
        object_name="gs://bucket/proj/Cars/file.csv",
        created_by="tester",
    )
    assert len(batch) == 1
    assert batch[0]["types"] == '["BT-CARS"]'
    assert batch[0]["vehicle_type_id"] == "vt-1"
    assert batch[0]["movement"] == "NT"
