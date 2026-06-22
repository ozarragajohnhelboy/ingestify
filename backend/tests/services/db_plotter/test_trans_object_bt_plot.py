"""BT plot dual-write: trans_object + tbl_job_trans.trans_object_id."""

from unittest.mock import MagicMock

from app.services.db_plotter import (
    _ensure_trans_object_ids,
    _insert_tbl_job_trans_batch,
    _insert_trans_object_batch,
)


def test_ensure_trans_object_ids_assigns_uuid() -> None:
    batch = [{"trans_id": "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa"}]
    _ensure_trans_object_ids(batch)
    assert batch[0]["trans_object_id"]
    assert batch[0]["trans_object_id"] != "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa"


def test_insert_trans_object_batch_uses_sql_fallback(monkeypatch) -> None:
    monkeypatch.setattr(
        "app.services.db_plotter._copy_trans_object_csv_batch",
        lambda *_a, **_k: 0,
    )
    conn = MagicMock()
    batch = [
        {
            "trans_object_id": "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb",
            "trans_id": "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa",
            "entry_name": "N",
            "exit_name": "T",
            "movement": "NT",
            "types": '["BT-CARS"]',
            "count_value": 3,
        }
    ]
    _insert_trans_object_batch(conn, batch)
    conn.execute.assert_called_once()


def test_insert_tbl_job_trans_batch_inserts_trans_object_first(monkeypatch) -> None:
    calls: list[str] = []

    def _mark_trans_object(conn, batch):
        calls.append("trans_object")
        for row in batch:
            row["trans_object_id"] = "cccccccc-cccc-cccc-cccc-cccccccccccc"

    def _mark_tbl_copy(conn, batch):
        calls.append("tbl_job_trans")
        return len(batch)

    monkeypatch.setattr("app.services.db_plotter._insert_trans_object_batch", _mark_trans_object)
    monkeypatch.setattr("app.services.db_plotter._copy_tbl_job_trans_csv_batch", _mark_tbl_copy)

    batch = [
        {
            "trans_id": "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa",
            "movement": "NT",
            "count_value": 1,
        }
    ]
    _insert_tbl_job_trans_batch(MagicMock(), batch)
    assert calls == ["trans_object", "tbl_job_trans"]
