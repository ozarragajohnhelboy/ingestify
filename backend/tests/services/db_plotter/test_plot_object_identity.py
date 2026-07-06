"""Plot identity: same filename in different folders ΓåÆ separate DB records."""

from unittest.mock import MagicMock

from app.bt.bt_persist import (
    _find_existing_trans_id_by_object,
    find_csv_trans_id_by_object_for_project,
)


def test_find_existing_trans_id_by_object_matches_path() -> None:
    conn = MagicMock()
    conn.execute.return_value.fetchone.return_value = ("trans-abc",)

    trans_id = _find_existing_trans_id_by_object(
        conn,
        "proj-uuid",
        "FolderA/26-120066 Bikes-001.csv",
    )

    assert trans_id == "trans-abc"
    sql = conn.execute.call_args[0][0].text
    assert "payload->>'object_name' = :obj" in sql
    params = conn.execute.call_args[0][1]
    assert params["obj"] == "FolderA/26-120066 Bikes-001.csv"
    assert params["logical"] == "FolderA/26-120066 Bikes-001.csv"


def test_find_existing_trans_id_by_object_returns_none_when_missing() -> None:
    conn = MagicMock()
    conn.execute.return_value.fetchone.return_value = None

    trans_id = _find_existing_trans_id_by_object(
        conn,
        "proj-uuid",
        "FolderB/26-120066 Bikes-001.csv",
    )

    assert trans_id is None


def test_find_csv_trans_id_by_object_for_project() -> None:
    conn = MagicMock()
    conn.execute.return_value.fetchone.return_value = ("trans-xyz",)

    trans_id = find_csv_trans_id_by_object_for_project(
        conn,
        project_code="26-120066",
        object_name="Data Archive BT/Export/Bikes/26-120066 Bikes-001.csv",
    )

    assert trans_id == "trans-xyz"
    params = conn.execute.call_args[0][1]
    assert params["code"] == "26-120066"
    assert params["obj"] == "Data Archive BT/Export/Bikes/26-120066 Bikes-001.csv"
