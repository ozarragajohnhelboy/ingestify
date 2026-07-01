"""BT CSV insert via job_trans_store (same pattern as TRJ / MetroCount)."""

from unittest.mock import MagicMock

from app.services import job_trans_store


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
