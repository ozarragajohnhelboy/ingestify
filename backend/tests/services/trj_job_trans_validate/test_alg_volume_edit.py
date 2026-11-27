from datetime import datetime
from io import BytesIO
import json
from unittest.mock import MagicMock

import openpyxl
import pytest

from app.trj.alg_volume_edit import apply_volume_edits, validate_volume_edits


def move(**changes):
    return {"mode": "move", "direction": "NT", "target": "ST", "percentage": 50, **changes}


def test_move_adjust_rounding_conservation_and_zero_floor():
    assert apply_volume_edits({"NT": 31, "ST": 9}, [move()]) == {"NT": 15, "ST": 25}
    assert apply_volume_edits({"NT": 31, "ST": 9}, [move(mode="adjust", target=None, percentage=-50)]) == {"NT": 15, "ST": 9}
    assert apply_volume_edits({"NT": 31, "ST": 9}, [move(), move(mode="adjust", target=None, percentage=-200)]) == {"NT": 0, "ST": 25}


@pytest.mark.parametrize("changes", [
    {"percentage": -1}, {"percentage": 101}, {"percentage": True}, {"percentage": ""},
    {"percentage": float("nan")}, {"percentage": float("inf")}, {"target": "NT"},
    {"direction": "ET"}, {"mode": "bad"}, {"mode": "adjust", "target": None, "percentage": 1e20},
])
def test_invalid_edits_are_rejected(changes):
    with pytest.raises(ValueError):
        apply_volume_edits({"NT": 31, "ST": 9}, [move(**changes)])


def test_edit_uses_accepted_class_totals_and_rejects_tampered_result():
    slot = datetime(2026, 10, 14, 7)
    row = {"interval_start": slot, "original_algorithm_counts": {"NT": 20, "ST": 9},
           "movement_counts": {"NT": 15, "ST": 25}, "applied_volume_edits": [move()]}
    classes = [{"interval_start": slot, "movement": "NT", "review_decision": "accepted", "class_counts": {"FHWA2": 31}}]
    before = validate_volume_edits([row], classes, True)
    assert before[0]["movement_counts"] == {"NT": 31, "ST": 9}
    with pytest.raises(ValueError, match="do not match"):
        validate_volume_edits([{**row, "movement_counts": {"NT": 16, "ST": 25}}], classes, True)


def test_accepted_manual_counts_replace_edited_algorithm_counts():
    slot = datetime(2026, 10, 14, 7)
    row = {"interval_start": slot, "original_algorithm_counts": {"NT": 20, "ST": 9},
           "manual_counts": {"NT": 31, "ST": None}, "review_decision": "accepted",
           "movement_counts": {"NT": 31, "ST": 19}, "applied_volume_edits": [move()]}
    validate_volume_edits([row], [], False)
    # A rejected row keeps the edited Algorithm Counts (20/9 -> move 10 -> 10/19).
    validate_volume_edits([{**row, "review_decision": "rejected", "movement_counts": {"NT": 10, "ST": 19}}], [], False)
    with pytest.raises(ValueError, match="do not match"):
        # Editing the manual count instead of the Algorithm Count is rejected.
        validate_volume_edits([{**row, "movement_counts": {"NT": 15, "ST": 25}}], [], False)


def test_save_read_edit_again_flow_and_export_use_saved_counts(monkeypatch):
    """Exercise the production SQL write/read boundary with an in-memory connection double."""
    from app.trj import trj_validate as service, alg_export
    from app.trj.alg_saved_report import build_project_alg_report
    from app.trj.trj_atr_flow import atr_flow_file

    run = "11111111-1111-1111-1111-111111111111"
    loc = "22222222-2222-2222-2222-222222222222"
    stored = {"parents": [], "objects": []}
    conn = MagicMock()
    def execute(sql, params):
        statement = str(sql)
        result = MagicMock()
        result.fetchall.return_value = []
        if "INSERT INTO tbl_deliv_job_trans" in statement:
            stored["parents"] = params
        elif "INSERT INTO tbl_deliv_object" in statement:
            stored["objects"] = params
        elif "SELECT j.trans_id::text" in statement:
            result.fetchone.return_value = (run, loc)
        elif "SELECT j.interval_start, j.payload, o.movement" in statement:
            parents = {row["job_txn_id"]: row for row in stored["parents"]}
            result.fetchall.return_value = [(parents[row["job_txn_id"]]["interval_start"], parents[row["job_txn_id"]]["payload"], row["movement"], row["count_value"]) for row in stored["objects"]]
        return result
    conn.execute.side_effect = execute
    engine = MagicMock()
    engine.begin.return_value.__enter__.return_value = conn
    engine.connect.return_value.__enter__.return_value = conn
    monkeypatch.setattr(service, "get_engine", lambda: engine)
    monkeypatch.setattr(service, "_alg_report_save_target", lambda *args, **kwargs: (run, loc))
    row = {"interval_start": "2026-10-14T07:00:00", "original_algorithm_counts": {"NT": 20, "ST": 9},
           "manual_counts": {"NT": 31}, "review_decision": "rejected", "movement_counts": {"NT": 10, "ST": 19}, "applied_volume_edits": [move()]}
    args = dict(project_code="26-770145", location_id="001", run_trans_id=run)
    service.save_alg_report_intervals(**args, intervals=[row], created_by="test")
    saved = service.fetch_saved_alg_report_intervals(**args)
    assert saved["intervals"][0]["movement_counts"] == {"NT": 10, "ST": 19}
    assert saved["intervals"][0]["applied_volume_edits"] == [move()]
    # Reopen, adjust again, and replace the saved rows without a new upload.
    saved_row = saved["intervals"][0]
    saved_row["applied_volume_edits"].append(move(mode="adjust", target=None, percentage=100))
    saved_row["movement_counts"]["NT"] = 20
    service.save_alg_report_intervals(**args, intervals=[saved_row], created_by="test")
    saved = service.fetch_saved_alg_report_intervals(**args)
    parent = stored["parents"][0]
    details = [("001", run, datetime.now(), parent["interval_start"], parent["payload"], row["movement"], row["count_value"]) for row in stored["objects"]]
    project = build_project_alg_report(details)
    assert len(project["locations"][0]["intervals"][0]["applied_volume_edits"]) == 2
    assert json.loads(parent["payload"])["original_algorithm_counts"] == {"NT": 20, "ST": 9}
    flow = atr_flow_file(project_code=args["project_code"], loc_index="001", rows=[{"interval_start": parent["interval_start"], **row} for row in stored["objects"]])
    assert flow["series"]["NT"]["values"] == [20]
    assert flow["series"]["ST"]["values"] == [19]
    monkeypatch.setattr(alg_export, "fetch_saved_alg_report_intervals", lambda **kwargs: saved)
    _, content, _ = alg_export.build_alg_volume_report(project_code=args["project_code"], location_id="001")
    sheet = openpyxl.load_workbook(BytesIO(content))["Totals"]
    assert sheet["B3"].value == 20
    assert sheet["C3"].value == 19

