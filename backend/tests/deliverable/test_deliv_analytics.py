from __future__ import annotations

from app.deliverable.deliv_analytics import row_kind, worksheets_for_rows


def test_row_kind_volume() -> None:
    rows = [{"count_value": 1, "type_code": None}]
    assert row_kind(rows) == "volume"


def test_row_kind_class() -> None:
    rows = [{"count_value": 1, "type_code": "FHWA3"}]
    assert row_kind(rows) == "class"


def test_worksheets_from_rows() -> None:
    rows = [
        {"worksheet": "Sheet B"},
        {"worksheet": "Sheet A"},
        {"worksheet": "Sheet B"},
    ]
    assert worksheets_for_rows(rows) == ["Sheet B", "Sheet A"]


def test_worksheets_prefer_workbook_fallback_order() -> None:
    rows = [{"worksheet": "Data - Total"}, {"worksheet": "Data - Total Peds"}]
    fallback = [
        "Data - Total",
        "Data - Total RTOR",
        "Data - Total Peds",
        "Peak Summary",
    ]
    assert worksheets_for_rows(rows, fallback=fallback) == fallback
