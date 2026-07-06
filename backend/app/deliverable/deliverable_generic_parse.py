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
        rows: list[dict[str, Any]] = []
        for row in reader:
            cleaned = {str(k).strip(): (v.strip() if isinstance(v, str) else v) for k, v in row.items() if k}
            if any(v not in (None, "") for v in cleaned.values()):
                rows.append(cleaned)
        if rows:
            return _build_generic_result(
                filename=filename,
                project_hint=project_hint,
                format_name="generic_csv",
                rows=rows,
                headers=[h for h in reader.fieldnames if h],
                note="Auto-detected CSV; columns stored as-is in appendix_json.rows.",
            )

    # No header row — store positional columns.
    raw_reader = csv.reader(io.StringIO(text), dialect=dialect)
    positional: list[dict[str, Any]] = []
    for row in raw_reader:
        if not row or all(not str(c).strip() for c in row):
            continue
        positional.append({f"col_{i}": cell for i, cell in enumerate(row)})
    if positional:
        return _build_generic_result(
            filename=filename,
            project_hint=project_hint,
            format_name="generic_csv_positional",
            rows=positional,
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
        lines = [line for line in text.splitlines() if line.strip()]
        if len(lines) < 2:
            continue
        headers = [h.strip() or f"col_{i}" for i, h in enumerate(lines[0].split(delimiter))]
        rows: list[dict[str, Any]] = []
        for line in lines[1:]:
            cells = line.split(delimiter)
            row = {
                headers[i]: cells[i].strip() if i < len(cells) else ""
                for i in range(len(headers))
            }
            if any(v not in (None, "") for v in row.values()):
                rows.append(row)
        if rows:
            return _build_generic_result(
                filename=filename,
                project_hint=project_hint,
                format_name=f"generic_{label}",
                rows=rows,
                headers=headers,
                note=f"Auto-detected {label}-delimited text.",
            )
    return None


def parse_generic_text_lines(payload: bytes, filename: str, project_hint: str | None) -> ParsedDeliverable | None:
    text = payload.decode("utf-8-sig", errors="replace")
    lines = [line.rstrip("\r\n") for line in text.splitlines()]
    non_empty = [line for line in lines if line.strip()]
    if not non_empty:
        return None
    rows = [{"line": idx + 1, "text": line} for idx, line in enumerate(non_empty)]
    return _build_generic_result(
        filename=filename,
        project_hint=project_hint,
        format_name="generic_text_lines",
        rows=rows,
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
