"""BT plot dual-write: trans_object + tbl_job_trans linked by row id."""

from unittest.mock import MagicMock

from app.bt.bt_persist import (
    _ensure_row_ids,
    _insert_tbl_job_trans_batch,
    _insert_trans_object_batch,
)


def test_ensure_row_ids_assigns_tbl_job_trans_id_only() -> None:
    batch = [{"trans_id": "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa"}]
    _ensure_row_ids(batch)
    assert batch[0]["id"]
    assert "job_txn_id" not in batch[0]


def test_insert_trans_object_batch_delegates_to_trans_object_store(monkeypatch) -> None:
    calls: list[list] = []

    def fake_insert(_conn, batch):
        calls.append(batch)
        return len(batch)

    monkeypatch.setattr(
        "app.services.trans_object_store.insert_trans_object_mappings",
        fake_insert,
    )
    batch = [
        {
            "id": "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb",
            "trans_id": "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa",
            "entry_name": "N",
            "exit_name": "T",
            "movement": "NT",
            "types": '["BT-CARS"]',
            "count_value": 3,
        }
    ]
    _insert_trans_object_batch(MagicMock(), batch)
    assert len(calls) == 1
    assert calls[0][0]["id"] == "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb"


def test_insert_tbl_job_trans_batch_inserts_job_trans_before_trans_object(monkeypatch) -> None:
    calls: list[str] = []

    def _mark_trans_object(conn, batch):
        calls.append("trans_object")

    def _mark_tbl_copy(conn, batch):
        calls.append("tbl_job_trans")
        return len(batch)

    monkeypatch.setattr("app.services.job_trans_store._insert_bt_with_copy", _mark_tbl_copy)
    monkeypatch.setattr("app.services.job_trans_store.insert_trans_object_mappings", _mark_trans_object)

    batch = [
        {
            "trans_id": "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa",
            "movement": "NT",
            "count_value": 1,
        }
    ]
    _insert_tbl_job_trans_batch(MagicMock(), batch)
    assert calls == ["tbl_job_trans", "trans_object"]
