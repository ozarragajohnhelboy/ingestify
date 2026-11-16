from __future__ import annotations

from datetime import datetime
from io import BytesIO

import openpyxl
import pytest

from app.trj import alg_export as export

REVIEW_HEADERS = {"algorithm counts", "manual counts", "difference", "percentage"}


def _headers(sheet) -> list[str]:
    values = []
    for row in sheet.iter_rows(min_row=1, max_row=4, values_only=True):
        for cell in row:
            text = str(cell or "").strip().lower()
            if text:
                values.append(text)
    return values


def _assert_no_review_columns(workbook) -> None:
    for sheet in workbook.worksheets:
        assert REVIEW_HEADERS.isdisjoint(_headers(sheet)), sheet.title


def _volume_saved(movements: dict[str, int], original: dict[str, int] | None = None) -> dict:
    return {
        "found": True,
        "intervals": [
            {
                "interval_start": datetime(2026, 10, 15, 0, 0),
                "movement_counts": movements,
                "original_algorithm_counts": original or movements,
                "manual_counts": {"NT": 99, "ST": 99, "ET": 99, "WT": 99},
                "review_decision": "accepted",
            },
            {
                "interval_start": datetime(2026, 10, 15, 0, 15),
                "movement_counts": {key: value + 1 for key, value in movements.items()},
                "original_algorithm_counts": original or movements,
                "manual_counts": {},
                "review_decision": "rejected",
            },
        ],
        "class_intervals": [],
    }


def _class_saved() -> dict:
    volume = _volume_saved({"ET": 1, "WT": 2}, {"ET": 4, "WT": 8})
    volume["class_intervals"] = [
        {
            "interval_start": datetime(2026, 10, 15, 0, 0),
            "movement": "ET",
            "class_counts": {"FHWA2": 1},
            "original_class_counts": {"FHWA2": 4},
            "manual_class_counts": {"FHWA2": 1},
            "review_decision": "accepted",
        },
        {
            "interval_start": datetime(2026, 10, 15, 0, 0),
            "movement": "WT",
            "class_counts": {"FHWA2": 2},
            "original_class_counts": {"FHWA2": 8},
            "manual_class_counts": {},
            "review_decision": "rejected",
        },
        {
            "interval_start": datetime(2026, 10, 15, 0, 15),
            "movement": "ET",
            "class_counts": {"FHWA2": 2},
            "original_class_counts": {"FHWA2": 2},
            "manual_class_counts": {},
            "review_decision": "rejected",
        },
        {
            "interval_start": datetime(2026, 10, 15, 0, 15),
            "movement": "WT",
            "class_counts": {"FHWA2": 3},
            "original_class_counts": {"FHWA2": 3},
            "manual_class_counts": {},
            "review_decision": "rejected",
        },
    ]
    return volume


def test_volume_export_uses_matched_combined_counts_on_two_loc_sets(monkeypatch) -> None:
    saved = {
        "26-770145|001": _volume_saved({"NT": 5, "ST": 7}, {"NT": 1, "ST": 2}),
        "26-430015|004": _volume_saved({"ET": 3, "WT": 4}, {"ET": 9, "WT": 9}),
    }

    def load(*, project_code, location_id, run_trans_id=None):
        return saved[f"{project_code}|{location_id}"]

    monkeypatch.setattr(export, "fetch_saved_alg_report_intervals", load)

    filename, content, _media = export.build_alg_volume_report(
        project_code="26-770145", location_id="001"
    )
    sheet = openpyxl.load_workbook(BytesIO(content))["Totals"]
    assert filename == "26-770145-001 Volume.xlsx"
    assert [cell.value for cell in sheet[2]][:3] == ["TIME", "NT", "ST"]
    assert "NL" not in [cell.value for cell in sheet[2]]
    assert sheet["B3"].value == 5
    assert sheet["C3"].value == 7
    assert sheet["B4"].value == 6
    assert sheet["C4"].value == 8
    assert sheet["A5"].value == "Total"
    assert sheet["B5"].value == 11
    assert sheet["C5"].value == 15
    _assert_no_review_columns(sheet.parent)

    filename_b, content_b, _media = export.build_alg_volume_report(
        project_code="26-430015", location_id="004"
    )
    sheet_b = openpyxl.load_workbook(BytesIO(content_b))["Totals"]
    assert filename_b == "26-430015-004 Volume.xlsx"
    assert [cell.value for cell in sheet_b[2]][:3] == ["TIME", "ET", "WT"]
    assert sheet_b["B3"].value == 3
    assert sheet_b["C3"].value == 4
    _assert_no_review_columns(sheet_b.parent)


def test_class_export_writes_direction_sheets_and_totals(monkeypatch) -> None:
    monkeypatch.setattr(export, "fetch_saved_alg_report_intervals", lambda **kwargs: _class_saved())

    filename, content, _media = export.build_alg_class_report(
        project_code="26-430015", location_id="001"
    )
    workbook = openpyxl.load_workbook(BytesIO(content))
    assert filename == "26-430015-001 Class.xlsx"
    assert workbook.sheetnames == ["ET", "WT", "Totals"]
    et = workbook["ET"]
    assert [cell.value for cell in et[2]][:3] == ["TIME", "FHWA1", "FHWA2"]
    assert et[2][-1].value == "Total"
    assert et["C3"].value == 1
    assert et["O3"].value == 1
    wt = workbook["WT"]
    assert wt["C3"].value == 2
    totals = workbook["Totals"]
    assert [cell.value for cell in totals[2]][:3] == ["TIME", "ET", "WT"]
    assert totals["B3"].value == 1
    assert totals["C3"].value == 2
    assert totals["A5"].value == "Total"
    _assert_no_review_columns(workbook)


def test_class_export_uses_matched_ns_pair_on_another_loc(monkeypatch) -> None:
    saved = _volume_saved({"NT": 4, "ST": 6})
    saved["class_intervals"] = [
        {
            "interval_start": datetime(2026, 10, 15, 0, 0),
            "movement": "NT",
            "class_counts": {"FHWA2": 4},
        },
        {
            "interval_start": datetime(2026, 10, 15, 0, 0),
            "movement": "ST",
            "class_counts": {"FHWA2": 6},
        },
    ]
    monkeypatch.setattr(export, "fetch_saved_alg_report_intervals", lambda **kwargs: saved)
    _filename, content, _media = export.build_alg_class_report(
        project_code="26-770145", location_id="002"
    )
    workbook = openpyxl.load_workbook(BytesIO(content))
    assert workbook.sheetnames == ["NT", "ST", "Totals"]
    assert workbook["Totals"]["B3"].value == 4
    assert workbook["Totals"]["C3"].value == 6
    _assert_no_review_columns(workbook)


@pytest.mark.parametrize("interval", ["10/15/2026 0:00", "10/15/2026 00:00", "10/15/2026 12:00 AM"])
def test_volume_export_lays_edits_over_two_loc_sets(monkeypatch, interval: str) -> None:
    saved = {
        "26-770145|001": _volume_saved({"NT": 5, "ST": 7}),
        "26-430015|004": _volume_saved({"ET": 3, "WT": 4}),
    }

    def load(*, project_code, location_id, run_trans_id=None):
        return saved[f"{project_code}|{location_id}"]

    monkeypatch.setattr(export, "fetch_saved_alg_report_intervals", load)

    _filename, content, _media = export.build_alg_volume_report(
        project_code="26-770145",
        location_id="001",
        edits=[
            {"interval": interval, "movement": "NT", "class_key": "", "value": 40},
            {"interval": interval, "movement": "ZZ", "class_key": "", "value": 99},
        ],
    )
    sheet = openpyxl.load_workbook(BytesIO(content))["Totals"]
    assert [cell.value for cell in sheet[2]][:3] == ["TIME", "NT", "ST"]
    assert "ZZ" not in [cell.value for cell in sheet[2]]
    assert sheet["B3"].value == 40
    assert sheet["C3"].value == 7
    assert sheet["B5"].value == 46
    assert sheet["C5"].value == 15
    _assert_no_review_columns(sheet.parent)

    _filename_b, content_b, _media = export.build_alg_volume_report(
        project_code="26-430015",
        location_id="004",
        edits=[{"interval": "10/15/2026 0:15", "movement": "et", "value": 11}],
    )
    sheet_b = openpyxl.load_workbook(BytesIO(content_b))["Totals"]
    assert [cell.value for cell in sheet_b[2]][:3] == ["TIME", "ET", "WT"]
    assert sheet_b["B3"].value == 3
    assert sheet_b["B4"].value == 11
    _assert_no_review_columns(sheet_b.parent)


def test_class_export_lays_class_and_volume_edits_on_two_loc_sets(monkeypatch) -> None:
    monkeypatch.setattr(export, "fetch_saved_alg_report_intervals", lambda **kwargs: _class_saved())
    _filename, content, _media = export.build_alg_class_report(
        project_code="26-430015",
        location_id="001",
        edits=[
            {"interval": "10/15/2026 0:00", "movement": "ET", "class_key": "FHWA2", "value": 9},
            {"interval": "10/15/2026 0:00", "movement": "ET", "class_key": "", "value": 20},
        ],
    )
    workbook = openpyxl.load_workbook(BytesIO(content))
    assert workbook.sheetnames == ["ET", "WT", "Totals"]
    assert workbook["ET"]["C3"].value == 9
    assert workbook["ET"]["O3"].value == 9
    assert workbook["WT"]["C3"].value == 2
    assert workbook["Totals"]["B3"].value == 20
    assert workbook["Totals"]["C3"].value == 2
    _assert_no_review_columns(workbook)

    saved = _volume_saved({"NT": 4, "ST": 6})
    saved["class_intervals"] = [
        {
            "interval_start": datetime(2026, 10, 15, 0, 0),
            "movement": "NT",
            "class_counts": {"FHWA2": 4},
        },
        {
            "interval_start": datetime(2026, 10, 15, 0, 0),
            "movement": "ST",
            "class_counts": {"FHWA2": 6},
        },
    ]
    monkeypatch.setattr(export, "fetch_saved_alg_report_intervals", lambda **kwargs: saved)
    _filename_b, content_b, _media = export.build_alg_class_report(
        project_code="26-770145",
        location_id="002",
        edits=[{"interval": "10/15/2026 0:00", "movement": "ST", "class_key": "FHWA2", "value": 15}],
    )
    workbook_b = openpyxl.load_workbook(BytesIO(content_b))
    assert workbook_b.sheetnames == ["NT", "ST", "Totals"]
    assert workbook_b["ST"]["C3"].value == 15
    assert workbook_b["NT"]["C3"].value == 4
    assert workbook_b["Totals"]["B3"].value == 4
    assert workbook_b["Totals"]["C3"].value == 6
    _assert_no_review_columns(workbook_b)


def test_class_export_requires_finished_class_rows(monkeypatch) -> None:
    monkeypatch.setattr(
        export,
        "fetch_saved_alg_report_intervals",
        lambda **kwargs: _volume_saved({"NT": 1, "ST": 1}),
    )
    with pytest.raises(LookupError, match="class"):
        export.build_alg_class_report(project_code="26-770145", location_id="001")
