from __future__ import annotations

import io
from datetime import datetime

import openpyxl

from app.deliverable.deliverable_row_capture import capture_appendix_rows


def _workbook_bytes(build) -> bytes:
    wb = openpyxl.Workbook()
    build(wb)
    bio = io.BytesIO()
    wb.save(bio)
    return bio.getvalue()


def test_capture_appendix_rows_covers_all_workbook_sheets():
    def build(wb):
        ws = wb.active
        ws.title = "Day 1"
        ws.append(["Time", "Count"])
        ws.append([datetime(2026, 1, 2, 8, 0), 12])
        ws2 = wb.create_sheet("Day 2")
        ws2.append(["Time", "Count"])
        ws2.append([datetime(2026, 1, 3, 8, 0), 14])

    captured = capture_appendix_rows(
        filename="26-123123 multi.xlsx",
        payload=_workbook_bytes(build),
    )

    assert captured["format"] == "workbook_rows"
    assert captured["sheet_count"] == 2
    assert [sheet["name"] for sheet in captured["sheets"]] == ["Day 1", "Day 2"]
    assert captured["row_count"] == 4
    assert {row["sheet"] for row in captured["rows"]} == {"Day 1", "Day 2"}
    assert all(set(row) == {"source_kind", "sheet", "source_row", "cells", "values", "raw_text"} for row in captured["rows"])
    assert captured["rows"][1]["cells"] == ["2026-01-02T08:00:00", 12]
    assert captured["rows"][3]["values"] == {"col_1": "2026-01-03T08:00:00", "col_2": 14}


def test_capture_appendix_rows_csv_uses_universal_row_shape():
    captured = capture_appendix_rows(
        filename="26-123123 appendix.csv",
        payload=b"Alpha,Beta\n1, two\n",
    )

    assert captured["format"] == "delimited_text_rows"
    assert captured["row_count"] == 2
    assert captured["rows"][0] == {
        "source_kind": "delimited_text",
        "sheet": None,
        "source_row": 1,
        "cells": ["Alpha", "Beta"],
        "values": {"col_1": "Alpha", "col_2": "Beta"},
        "raw_text": None,
    }
    assert captured["rows"][1]["cells"] == ["1", "two"]


def test_capture_appendix_rows_prn_uses_universal_text_line_shape():
    captured = capture_appendix_rows(
        filename="11394E1.PRN",
        payload=b"header line\n\n01 01 1 0100 0000 0024\n",
    )

    assert captured["format"] == "text_line_rows"
    assert captured["row_count"] == 2
    assert captured["rows"][1] == {
        "source_kind": "text_line",
        "sheet": None,
        "source_row": 3,
        "cells": ["01 01 1 0100 0000 0024"],
        "values": {"col_1": "01 01 1 0100 0000 0024"},
        "raw_text": "01 01 1 0100 0000 0024",
    }
