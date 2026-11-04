"""Finished ALG reports save to tbl_deliv_* using dim_loc, not TRJ event rows."""

from unittest.mock import MagicMock

import pytest

from app.trj.trj_validate import _alg_report_save_target


def test_alg_report_save_uses_dim_loc_when_the_location_has_no_trj_rows() -> None:
    conn = MagicMock()
    conn.execute.return_value.fetchone.return_value = ("run-1", "proj-1")
    conn.execute.return_value.fetchall.return_value = [("loc-006",)]

    run_id, loc_id = _alg_report_save_target(
        conn,
        project_code="26-770145",
        location_id="006",
        run_trans_id="run-1",
    )

    assert run_id == "run-1"
    assert loc_id == "loc-006"
    loc_sql = str(conn.execute.call_args_list[1].args[0])
    assert "tbl_job_trans" not in loc_sql
    assert "dim_loc" in loc_sql


def test_alg_report_save_rejects_a_run_from_another_project() -> None:
    conn = MagicMock()
    conn.execute.return_value.fetchone.return_value = None

    with pytest.raises(ValueError, match="does not contain this project"):
        _alg_report_save_target(
            conn,
            project_code="26-770145",
            location_id="001",
            run_trans_id="run-1",
        )


def test_alg_report_save_rejects_a_location_missing_from_dim_loc() -> None:
    conn = MagicMock()
    conn.execute.return_value.fetchone.return_value = ("run-1", "proj-1")
    conn.execute.return_value.fetchall.return_value = []

    with pytest.raises(ValueError, match="Location 006 is not in this project"):
        _alg_report_save_target(
            conn,
            project_code="26-770145",
            location_id="006",
            run_trans_id="run-1",
        )
