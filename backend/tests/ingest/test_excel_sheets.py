"""Tests for Excel worksheet unhide helpers."""

from __future__ import annotations

import io

from openpyxl import Workbook

from app.ingest.readers.excel_sheets import load_workbook_all_sheets, unhide_all_worksheets


def test_unhide_all_worksheets_makes_hidden_visible() -> None:
    wb = Workbook()
    wb.active.title = "Visible"
    hidden = wb.create_sheet("Hidden Tab")
    hidden.sheet_state = "hidden"
    very = wb.create_sheet("Very Hidden")
    very.sheet_state = "veryHidden"

    changed = unhide_all_worksheets(wb)
    assert changed == 2
    assert hidden.sheet_state == "visible"
    assert very.sheet_state == "visible"
    assert unhide_all_worksheets(wb) == 0


def test_load_workbook_all_sheets_unhides_before_iterating() -> None:
    wb = Workbook()
    wb.active.title = "Data - Total"
    ped = wb.create_sheet("Data - Total Peds")
    ped.sheet_state = "hidden"
    ped["A1"] = "ok"

    buf = io.BytesIO()
    wb.save(buf)
    loaded = load_workbook_all_sheets(buf.getvalue(), data_only=True)
    try:
        assert "Data - Total Peds" in loaded.sheetnames
        assert loaded["Data - Total Peds"].sheet_state == "visible"
        assert loaded["Data - Total Peds"]["A1"].value == "ok"
    finally:
        loaded.close()


def test_unhide_all_worksheets_swallows_sheet_state_errors() -> None:
    class BoomSheet:
        sheet_state = "hidden"

        def __setattr__(self, name, value):
            if name == "sheet_state":
                raise RuntimeError("read_only")
            super().__setattr__(name, value)

    class FakeWb:
        worksheets = [BoomSheet()]

    assert unhide_all_worksheets(FakeWb()) == 0
