from unittest.mock import MagicMock, patch

from app.bt.bt_persist import (
    _resolve_backfill_project_code,
    backfill_bt_csv_loc_ids,
    run_bt_loc_id_backfill_silent,
)


def test_resolve_backfill_project_code_prefers_plot_project_code() -> None:
    code = _resolve_backfill_project_code(
        plot_project_code="26-450017-001",
        destination_prefix="moved-from-storage/25-140415",
    )
    assert code == "26-450017"


def test_resolve_backfill_project_code_from_destination_prefix() -> None:
    code = _resolve_backfill_project_code(
        plot_project_code=None,
        destination_prefix="moved-from-storage/26-450017",
    )
    assert code == "26-450017"


def test_backfill_bt_csv_loc_ids_links_rows() -> None:
    conn = MagicMock()
    select_result = MagicMock()
    select_result.fetchall.return_value = [
        (
            "trans-1",
            "proj-1",
            "26-450017 Cars-001.csv",
            {"header": {"location_code": "1"}},
        )
    ]
    update_result = MagicMock()
    update_result.rowcount = 12
    conn.execute.side_effect = [select_result, update_result]

    with patch("app.bt.bt_persist._resolve_loc_id", return_value="loc-abc"):
        stats = backfill_bt_csv_loc_ids(conn, project_code="26-450017")

    assert stats == {
        "linked_trans_ids": 1,
        "linked_rows": 12,
        "unresolved_trans_ids": 0,
    }


def test_backfill_bt_csv_loc_ids_counts_unresolved_when_no_location_index() -> None:
    conn = MagicMock()
    select_result = MagicMock()
    select_result.fetchall.return_value = [
        ("trans-1", "proj-1", "counts.csv", {}),
    ]
    conn.execute.return_value = select_result

    stats = backfill_bt_csv_loc_ids(conn, project_code="26-450017")

    assert stats["linked_trans_ids"] == 0
    assert stats["linked_rows"] == 0
    assert stats["unresolved_trans_ids"] == 1


def test_run_bt_loc_id_backfill_silent_swallows_errors() -> None:
    with patch("app.bt.bt_persist.get_engine", return_value=MagicMock()):
        with patch("app.bt.bt_persist.backfill_bt_csv_loc_ids", side_effect=RuntimeError("boom")):
            run_bt_loc_id_backfill_silent(
                plot_project_code="26-450017",
                destination_prefix="moved-from-storage/26-450017",
            )
