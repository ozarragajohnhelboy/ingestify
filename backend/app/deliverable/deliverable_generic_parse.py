"""Format-agnostic capture: always try to store tabular or line data in appendix_json."""

from __future__ import annotations

import csv
import io
from typing import Any

from app.services.project_identity import parse_project_code

MAX_APPENDIX_ROWS = 2000


def truncate_rows(rows: list[dict[str, Any]]) -> tuple[list[dict[str, Any]], bool]:
    if len(rows) <= MAX_APPENDIX_ROWS:
        return rows, False
    return rows[:MAX_APPENDIX_ROWS], True


def _tabular_row_schema() -> dict[str, str]:
    return {
        "source_row": "1-based row number from the original file",
        "cells": "Cell values in original column order",
        "values": "Column-name to cell-value map; generated col_N names are used when headers are missing",
    }


def _text_line_row_schema() -> dict[str, str]:
    return {
        "source_line": "1-based line number from the original text file",
        "raw_text": "Original non-empty line text",
    }


def _deliv_type_from_filename(filename: str) -> str:
    lowered = filename.lower()
    if "speed" in lowered:
        return "ATR Speed"
    if any(token in lowered for token in ("bike", "ped", "scooter")):
        return "Bikes and Peds"
    if "class" in lowered:
        return "ATR Volume"
    if "volume" in lowered:
        return "ATR Volume"
    if "locations list" in lowered or "location list" in lowered:
        return "Turning Movement Count"
    if "synchro" in lowered:
        return "Synchro"
    return "Other Final Deliverable"


def _build_generic_result(
    *,
    filename: str,
    project_hint: str | None,
    format_name: str,
    rows: list[dict[str, Any]],
    headers: list[str] | None = None,
    row_schema: dict[str, Any] | None = None,
    note: str | None = None,
    extra: dict[str, Any] | None = None,
) -> "ParsedDeliverable":
    from app.deliverable.deliverable_parse import ParsedDeliverable, _interval_type_name

    rows_out, truncated = truncate_rows(rows)
    summary: dict[str, Any] = {
        "format": format_name,
        "row_count": len(rows),
        "rows": rows_out,
        "rows_truncated": truncated,
        "interval_type_name": _interval_type_name(None),
    }
    if row_schema:
        summary["row_schema"] = row_schema
    if headers:
        summary["headers"] = headers
    if note:
        summary["note"] = note
    if extra:
        summary.update(extra)
    return ParsedDeliverable(
        deliv_type_name=_deliv_type_from_filename(filename),
        project_code=parse_project_code(project_hint or filename),
        parse_summary=summary,
    )


def parse_generic_csv(payload: bytes, filename: str, project_hint: str | None) -> ParsedDeliverable | None:
    text = payload.decode("utf-8-sig", errors="replace")
    if not text.strip():
        return None

    sample = text[:4096]
    try:
        dialect = csv.Sniffer().sniff(sample, delimiters=",;\t|")
    except csv.Error:
        dialect = csv.excel

    reader = csv.DictReader(io.StringIO(text), dialect=dialect)
    if reader.fieldnames:
        raw_headers = list(reader.fieldnames)
        headers = [
            str(header).strip() if header is not None and str(header).strip() else f"col_{idx}"
            for idx, header in enumerate(raw_headers)
        ]
        rows: list[dict[str, Any]] = []
        for source_row, row in enumerate(reader, start=2):
            values: dict[str, Any] = {}
            cells: list[Any] = []
            for idx, raw_header in enumerate(raw_headers):
                value = row.get(raw_header)
                clean_value = value.strip() if isinstance(value, str) else value
                values[headers[idx]] = clean_value
                cells.append(clean_value)
            extra_cells = row.get(None)
            if isinstance(extra_cells, list):
                for offset, value in enumerate(extra_cells, start=len(headers)):
                    clean_value = value.strip() if isinstance(value, str) else value
                    values[f"col_{offset}"] = clean_value
                    cells.append(clean_value)
            if any(v not in (None, "") for v in values.values()):
                rows.append(
                    {
                        "source_row": source_row,
                        "cells": cells,
                        "values": values,
                    }
                )
        if rows:
            return _build_generic_result(
                filename=filename,
                project_hint=project_hint,
                format_name="generic_csv",
                rows=rows,
                headers=headers,
                row_schema=_tabular_row_schema(),
                note="Auto-detected CSV; each non-empty row stored in appendix_json.rows.",
            )

    # No header row - store positional columns.
    raw_reader = csv.reader(io.StringIO(text), dialect=dialect)
    positional: list[dict[str, Any]] = []
    for source_row, row in enumerate(raw_reader, start=1):
        if not row or all(not str(c).strip() for c in row):
            continue
        cells = [cell.strip() if isinstance(cell, str) else cell for cell in row]
        positional.append(
            {
                "source_row": source_row,
                "cells": cells,
                "values": {f"col_{i}": cell for i, cell in enumerate(cells)},
            }
        )
    if positional:
        return _build_generic_result(
            filename=filename,
            project_hint=project_hint,
            format_name="generic_csv_positional",
            rows=positional,
            row_schema=_tabular_row_schema(),
            note="CSV without a header row; columns named col_0, col_1, ...",
        )
    return None


def parse_generic_delimited(payload: bytes, filename: str, project_hint: str | None) -> ParsedDeliverable | None:
    text = payload.decode("utf-8-sig", errors="replace")
    if not text.strip():
        return None
    for delimiter, label in (("\t", "tsv"), ("|", "pipe"), (";", "semicolon")):
        if delimiter not in text:
            continue
        lines = [(idx + 1, line) for idx, line in enumerate(text.splitlines()) if line.strip()]
        if len(lines) < 2:
            continue
        headers = [h.strip() or f"col_{i}" for i, h in enumerate(lines[0][1].split(delimiter))]
        rows: list[dict[str, Any]] = []
        for source_row, line in lines[1:]:
            cells = line.split(delimiter)
            clean_cells = [cell.strip() for cell in cells]
            values = {
                headers[i]: cells[i].strip() if i < len(cells) else ""
                for i in range(len(headers))
            }
            if any(v not in (None, "") for v in values.values()):
                rows.append(
                    {
                        "source_row": source_row,
                        "cells": clean_cells,
                        "values": values,
                    }
                )
        if rows:
            return _build_generic_result(
                filename=filename,
                project_hint=project_hint,
                format_name=f"generic_{label}",
                rows=rows,
                headers=headers,
                row_schema=_tabular_row_schema(),
                note=f"Auto-detected {label}-delimited text.",
            )
    return None


def parse_generic_text_lines(payload: bytes, filename: str, project_hint: str | None) -> ParsedDeliverable | None:
    text = payload.decode("utf-8-sig", errors="replace")
    lines = [line.rstrip("\r\n") for line in text.splitlines()]
    rows = [
        {"source_line": idx + 1, "raw_text": line, "text": line}
        for idx, line in enumerate(lines)
        if line.strip()
    ]
    if not rows:
        return None
    return _build_generic_result(
        filename=filename,
        project_hint=project_hint,
        format_name="generic_text_lines",
        rows=rows,
        row_schema=_text_line_row_schema(),
        note="Unstructured text; each non-empty line stored in appendix_json.rows.",
    )


def try_generic_capture(
    *,
    filename: str,
    payload: bytes,
    project_code_hint: str | None = None,
) -> ParsedDeliverable | None:
    """Best-effort capture for any file type before falling back to metadata-only."""
    hint = (project_code_hint or "").strip() or None
    ext = filename.rsplit(".", 1)[-1].lower() if "." in filename else ""

    if ext == "csv" or ext == "txt" and "," in payload[:2048].decode("utf-8", errors="ignore"):
        parsed = parse_generic_csv(payload, filename, hint)
        if parsed:
            return parsed

    if ext in {"csv", "tsv", "txt", "dat", "prn"}:
        parsed = parse_generic_delimited(payload, filename, hint)
        if parsed:
            return parsed

    if ext in {"csv", "tsv", "txt", "dat", "prn", "log"}:
        parsed = parse_generic_text_lines(payload, filename, hint)
        if parsed:
            return parsed

    # Binary or unknown extension: try text decode anyway.
    try:
        sample = payload[:8192].decode("utf-8")
        if sample.strip() and not sample.count("\x00") > len(sample) * 0.1:
            if "," in sample or "\t" in sample:
                parsed = parse_generic_csv(payload, filename, hint)
                if parsed:
                    return parsed
            parsed = parse_generic_text_lines(payload, filename, hint)
            if parsed:
                return parsed
    except UnicodeDecodeError:
        pass

    return None
