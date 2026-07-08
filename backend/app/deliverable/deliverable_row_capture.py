"""Universal raw row capture for deliverable appendix_json.rows.

This is intentionally separate from the semantic deliverable parsers. The
semantic parsers infer deliverable type, movements, bins, dates, and summaries;
this module preserves source rows in one simple shape across file types.
"""

from __future__ import annotations

import csv
import io
from datetime import date, datetime, time
from pathlib import Path
from typing import Any

from app.deliverable.deliverable_parse import decode_deliverable_text

_EXCEL_EXTENSIONS = {".xlsx", ".xls", ".xlsm"}
_DELIMITED_TEXT_EXTENSIONS = {".csv", ".tsv"}
_TEXT_EXTENSIONS = {".txt", ".prn", ".dat", ".log"}
_CSV_SNIFF_DELIMITERS = ",;\t|"


def _serialize_cell(value: Any) -> Any:
    if isinstance(value, datetime):
        return value.replace(microsecond=0).isoformat()
    if isinstance(value, (date, time)):
        return value.isoformat()
    if isinstance(value, float) and value.is_integer():
        return int(value)
    return value


def _is_empty(value: Any) -> bool:
    return value is None or value == ""


def _trim_trailing_empty(cells: list[Any]) -> list[Any]:
    end = len(cells)
    while end > 0 and _is_empty(cells[end - 1]):
        end -= 1
    return cells[:end]


def _row_values(cells: list[Any]) -> dict[str, Any]:
    return {f"col_{idx}": value for idx, value in enumerate(cells, start=1)}


def _append_row(
    rows: list[dict[str, Any]],
    *,
    source_kind: str,
    source_row: int,
    cells: list[Any],
    sheet: str | None = None,
    raw_text: str | None = None,
) -> None:
    clean_cells = [_serialize_cell(value) for value in _trim_trailing_empty(cells)]
    if not clean_cells and (raw_text is None or raw_text == ""):
        return
    rows.append(
        {
            "source_kind": source_kind,
            "sheet": sheet,
            "source_row": source_row,
            "cells": clean_cells,
            "values": _row_values(clean_cells),
            "raw_text": raw_text,
        }
    )


def _empty_capture(format_name: str, *, note: str | None = None) -> dict[str, Any]:
    result: dict[str, Any] = {
        "format": format_name,
        "row_count": 0,
        "rows": [],
        "sheets": [],
        "sheet_count": 0,
        "row_schema": row_schema(),
    }
    if note:
        result["note"] = note
    return result


def _capture_openpyxl_workbook(payload: bytes) -> dict[str, Any] | None:
    try:
        import openpyxl
    except Exception:
        return None

    try:
        wb = openpyxl.load_workbook(io.BytesIO(payload), data_only=True, read_only=True)
    except Exception:
        return None

    rows: list[dict[str, Any]] = []
    sheet_summaries: list[dict[str, Any]] = []
    try:
        for sheet_name in wb.sheetnames:
            row_start = len(rows)
            ws = wb[sheet_name]
            for source_row, row in enumerate(ws.iter_rows(values_only=True), start=1):
                cells = list(row)
                if all(_is_empty(value) for value in cells):
                    continue
                _append_row(
                    rows,
                    source_kind="worksheet",
                    sheet=sheet_name,
                    source_row=source_row,
                    cells=cells,
                )
            sheet_summaries.append(
                {
                    "name": sheet_name,
                    "row_count": len(rows) - row_start,
                }
            )
    finally:
        wb.close()

    return {
        "format": "workbook_rows",
        "row_count": len(rows),
        "rows": rows,
        "sheets": sheet_summaries,
        "sheet_count": len(sheet_summaries),
        "row_schema": row_schema(),
        "note": "Raw workbook row capture; embedded images/media are ignored.",
    }


def _xlrd_cell_value(cell: Any, *, datemode: int) -> Any:
    import xlrd

    if cell.ctype in {xlrd.XL_CELL_EMPTY, xlrd.XL_CELL_BLANK}:
        return None
    if cell.ctype == xlrd.XL_CELL_DATE:
        try:
            year, month, day, hour, minute, second = xlrd.xldate_as_tuple(cell.value, datemode)
        except Exception:
            return cell.value
        if year == 0 and month == 0 and day == 0:
            return time(hour, minute, second)
        return datetime(year, month, day, hour, minute, second)
    if cell.ctype == xlrd.XL_CELL_NUMBER and float(cell.value).is_integer():
        return int(cell.value)
    return cell.value


def _capture_xlrd_workbook(payload: bytes) -> dict[str, Any] | None:
    try:
        import xlrd
    except Exception:
        return None

    try:
        wb = xlrd.open_workbook(file_contents=payload)
    except Exception:
        return None

    rows: list[dict[str, Any]] = []
    sheet_summaries: list[dict[str, Any]] = []
    for sheet in wb.sheets():
        row_start = len(rows)
        for row_idx in range(sheet.nrows):
            cells = [
                _xlrd_cell_value(sheet.cell(row_idx, col_idx), datemode=wb.datemode)
                for col_idx in range(sheet.ncols)
            ]
            if all(_is_empty(value) for value in cells):
                continue
            _append_row(
                rows,
                source_kind="worksheet",
                sheet=sheet.name,
                source_row=row_idx + 1,
                cells=cells,
            )
        sheet_summaries.append(
            {
                "name": sheet.name,
                "row_count": len(rows) - row_start,
            }
        )

    return {
        "format": "workbook_rows",
        "row_count": len(rows),
        "rows": rows,
        "sheets": sheet_summaries,
        "sheet_count": len(sheet_summaries),
        "row_schema": row_schema(),
        "note": "Raw workbook row capture; embedded images/media are ignored.",
    }


def _capture_workbook(filename: str, payload: bytes) -> dict[str, Any] | None:
    ext = Path(filename).suffix.lower()
    if ext == ".xls":
        return _capture_xlrd_workbook(payload) or _capture_openpyxl_workbook(payload)
    return _capture_openpyxl_workbook(payload)


def _sniff_csv_dialect(text: str, *, default_delimiter: str | None = None) -> csv.Dialect:
    if default_delimiter:
        class FixedDialect(csv.excel):
            delimiter = default_delimiter

        return FixedDialect

    try:
        return csv.Sniffer().sniff(text[:4096], delimiters=_CSV_SNIFF_DELIMITERS)
    except csv.Error:
        return csv.excel


def _capture_delimited_text(filename: str, payload: bytes) -> dict[str, Any] | None:
    try:
        text = decode_deliverable_text(payload)
    except Exception:
        return None
    if not text.strip():
        return _empty_capture("delimited_text_rows", note="Text file is empty.")

    ext = Path(filename).suffix.lower()
    default_delimiter = "\t" if ext == ".tsv" else None
    dialect = _sniff_csv_dialect(text, default_delimiter=default_delimiter)
    rows: list[dict[str, Any]] = []
    for source_row, cells in enumerate(csv.reader(io.StringIO(text), dialect=dialect), start=1):
        if not cells or all(str(value).strip() == "" for value in cells):
            continue
        clean_cells = [value.strip() if isinstance(value, str) else value for value in cells]
        _append_row(
            rows,
            source_kind="delimited_text",
            source_row=source_row,
            cells=clean_cells,
            raw_text=None,
        )

    return {
        "format": "delimited_text_rows",
        "row_count": len(rows),
        "rows": rows,
        "sheets": [],
        "sheet_count": 0,
        "row_schema": row_schema(),
    }


def _capture_text_lines(payload: bytes) -> dict[str, Any] | None:
    try:
        text = decode_deliverable_text(payload)
    except Exception:
        return None
    if not text.strip():
        return _empty_capture("text_line_rows", note="Text file is empty.")

    rows: list[dict[str, Any]] = []
    for source_row, line in enumerate(text.splitlines(), start=1):
        raw_text = line.rstrip("\r\n")
        if not raw_text.strip():
            continue
        _append_row(
            rows,
            source_kind="text_line",
            source_row=source_row,
            cells=[raw_text],
            raw_text=raw_text,
        )

    return {
        "format": "text_line_rows",
        "row_count": len(rows),
        "rows": rows,
        "sheets": [],
        "sheet_count": 0,
        "row_schema": row_schema(),
    }


def row_schema() -> dict[str, str]:
    return {
        "source_kind": "worksheet, delimited_text, or text_line",
        "sheet": "Worksheet name for workbook rows; otherwise null",
        "source_row": "1-based worksheet row, CSV record number, or text line number",
        "cells": "Ordered row values with trailing blank cells removed",
        "values": "col_1, col_2, ... map built from cells",
        "raw_text": "Original text line for text_line rows; otherwise null",
    }


def capture_appendix_rows(*, filename: str, payload: bytes) -> dict[str, Any]:
    """Capture source rows in one universal shape for appendix_json.rows."""
    ext = Path(filename).suffix.lower()

    if ext in _EXCEL_EXTENSIONS:
        captured = _capture_workbook(filename, payload)
        if captured:
            return captured
        return _empty_capture(
            "unknown",
            note="Could not read workbook rows; file may be encrypted, temporary, corrupt, or unsupported.",
        )

    if ext in _DELIMITED_TEXT_EXTENSIONS:
        captured = _capture_delimited_text(filename, payload)
        if captured:
            return captured

    if ext in _TEXT_EXTENSIONS:
        captured = _capture_text_lines(payload)
        if captured:
            return captured

    return _empty_capture(
        "unsupported_binary",
        note="No source rows captured for this file type; binary/media content is ignored.",
    )
