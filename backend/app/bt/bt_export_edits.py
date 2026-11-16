"""Lay All Flow hand-edited counts over a raw manual-count CSV.

The export keeps the uploaded template. Only the edited count cells change.
Every other line, quote, and line ending stays byte for byte.
"""

from __future__ import annotations

import csv
import io
from datetime import datetime
from typing import Any

from app.bt.bt_parse import normalize_interval_datetime, parse_raw_datetime

_BOM = b"\xef\xbb\xbf"

IntervalKey = tuple[int, int, int, int, int]


def _interval_key(moment: datetime | None) -> IntervalKey | None:
    if moment is None:
        return None
    ts = normalize_interval_datetime(moment)
    return (ts.year, ts.month, ts.day, ts.hour, ts.minute)


def _wanted_cells(edits: list[dict[str, Any]]) -> dict[IntervalKey, dict[str, int]]:
    """interval → movement → value, from edits written as an interval label."""
    wanted: dict[IntervalKey, dict[str, int]] = {}
    for edit in edits or []:
        key = _interval_key(parse_raw_datetime(str(edit.get("interval") or "")))
        movement = str(edit.get("movement") or "").strip().upper()
        if key is None or not movement:
            continue
        try:
            value = int(edit.get("value"))
        except (TypeError, ValueError):
            continue
        if value < 0:
            continue
        wanted.setdefault(key, {})[movement] = value
    return wanted


def _split_ending(line: str) -> tuple[str, str]:
    body = line.rstrip("\r\n")
    return body, line[len(body):]


def _parse_line(body: str) -> list[str] | None:
    try:
        rows = list(csv.reader([body]))
    except csv.Error:
        return None
    return rows[0] if len(rows) == 1 else None


def _format_row(cells: list[str]) -> str:
    buffer = io.StringIO()
    csv.writer(buffer, lineterminator="").writerow(cells)
    return buffer.getvalue()


def _unique_columns(headers: list[str]) -> dict[str, int]:
    """Movement → column. A header that repeats is merged on read, so it is left alone."""
    seen: dict[str, int] = {}
    repeated: set[str] = set()
    for index, header in enumerate(headers):
        if index == 0 or not header:
            continue
        if header in seen:
            repeated.add(header)
        seen.setdefault(header, index)
    return {header: index for header, index in seen.items() if header not in repeated}


def _patched_row(
    cells: list[str],
    columns: dict[str, int],
    values: dict[str, int],
    done: set[tuple[IntervalKey, str]],
    key: IntervalKey,
) -> list[str] | None:
    """The row with edited cells replaced, or None when no cell changed."""
    next_cells = list(cells)
    changed = False
    for movement, value in values.items():
        column = columns.get(movement)
        if column is None or (key, movement) in done:
            continue
        next_cells.extend([""] * (column + 1 - len(next_cells)))
        next_cells[column] = str(value)
        done.add((key, movement))
        changed = True
    return next_cells if changed else None


def apply_count_edits_to_csv(file_bytes: bytes, edits: list[dict[str, Any]]) -> bytes:
    """Return the CSV with each edited interval and movement set to its saved count."""
    wanted = _wanted_cells(edits)
    if not wanted:
        return file_bytes
    has_bom = file_bytes.startswith(_BOM)
    try:
        text = file_bytes.decode("utf-8-sig")
    except UnicodeDecodeError:
        return file_bytes

    columns: dict[str, int] | None = None
    done: set[tuple[IntervalKey, str]] = set()
    out: list[str] = []
    for line in text.splitlines(keepends=True):
        body, ending = _split_ending(line)
        cells = _parse_line(body)
        if cells is None or not cells:
            out.append(line)
            continue
        if columns is None:
            if (cells[0] or "").strip().upper() == "TIME":
                columns = _unique_columns([(cell or "").strip().upper() for cell in cells])
            out.append(line)
            continue
        key = _interval_key(parse_raw_datetime(cells[0]))
        patched = _patched_row(cells, columns, wanted.get(key, {}), done, key) if key else None
        out.append(line if patched is None else _format_row(patched) + ending)

    data = "".join(out).encode("utf-8")
    return _BOM + data if has_bom else data
