"""Parse final-deliverable files and map extracted fields to tbl_deliverable."""

from __future__ import annotations

import csv
import io
import re
import tempfile
from collections import defaultdict
from dataclasses import dataclass, field
from datetime import date, datetime, time, timedelta
from pathlib import Path
from typing import Any

from app.bt.bt_parse import (
    infer_interval_minutes_from_csv_bytes,
    parse_csv_header_from_bytes,
    parse_csv_transactions,
    parse_manual_count_location_index,
)
from app.metrocount.mc_parse import parse_mc_txt_file
from app.deliverable.deliverable_direction import classify_intersection_layout
from app.services.project_identity import parse_project_code

_SYNCHRO_MOVEMENTS = (
    "NBL", "NBT", "NBR", "NUL", "SBL", "SBT", "SBR", "SUL",
    "EBL", "EBT", "EBR", "EUL", "WBL", "WBT", "WBR", "WUL",
)
_INTERVAL_TYPE_BY_MINUTES = {
    15: "15-minute",
    60: "Hourly",
    1440: "Daily",
}
_MAX_APPENDIX_ROWS = 2000
_PRN_DATA_ROW_RE = re.compile(r"^\d{2}\s+\d{2}\s+\d\s+\d{4}(?:\s+-?\d{4})+\s*$")


def decode_deliverable_text(payload: bytes) -> str:
    """Decode deliverable text payloads (UTF-16 LE/BE, UTF-8 BOM, UTF-8)."""
    if payload.startswith(b"\xff\xfe"):
        return payload.decode("utf-16-le")
    if payload.startswith(b"\xfe\xff"):
        return payload.decode("utf-16-be")
    if payload.startswith(b"\xef\xbb\xbf"):
        return payload.decode("utf-8-sig")
    if len(payload) >= 2 and payload[1:2] == b"\x00":
        try:
            return payload.decode("utf-16-le")
        except UnicodeDecodeError:
            pass
    try:
        return payload.decode("utf-8")
    except UnicodeDecodeError:
        pass
    return payload.decode("latin-1")


@dataclass
class ParsedDeliverable:
    deliv_type_name: str
    project_code: str | None
    study_date: datetime | None = None
    interval: datetime | None = None
    interval_minutes: int | None = None
    direction_name: str | None = None
    bin_category: str | None = None
    bin_name: str | None = None
    location_index: str | None = None
    direction_json: dict[str, Any] = field(default_factory=dict)
    parse_summary: dict[str, Any] = field(default_factory=dict)


def _norm_study_date(value: datetime | None) -> datetime | None:
    return value


def _interval_type_name(minutes: int | None) -> str | None:
    if minutes is None:
        return None
    if minutes in _INTERVAL_TYPE_BY_MINUTES:
        return _INTERVAL_TYPE_BY_MINUTES[minutes]
    return "Timestamp"


def _serialize_json_value(value: Any) -> Any:
    if isinstance(value, datetime):
        return value.replace(microsecond=0).isoformat()
    if isinstance(value, (date, time)):
        return value.isoformat()
    return value


def _truncate_appendix_rows(rows: list[dict[str, Any]]) -> tuple[list[dict[str, Any]], bool]:
    if len(rows) <= _MAX_APPENDIX_ROWS:
        return rows, False
    return rows[:_MAX_APPENDIX_ROWS], True


_APPROACH_PREFIXES = ("NB", "SB", "EB", "WB")
_APPROACH_FROM_MOVEMENT_LETTER = {"N": "NB", "S": "SB", "E": "EB", "W": "WB"}


def _approach_from_movement(code: str) -> str | None:
    letter = str(code or "").strip().upper()[:1]
    return _APPROACH_FROM_MOVEMENT_LETTER.get(letter)


def _primary_direction(movement_totals: dict[str, int]) -> str | None:
    if not movement_totals:
        return None
    approach_totals: dict[str, int] = {prefix: 0 for prefix in _APPROACH_PREFIXES}
    for code, count in movement_totals.items():
        approach = _approach_from_movement(code)
        if approach:
            approach_totals[approach] += int(count or 0)
    ranked = [(name, total) for name, total in approach_totals.items() if total > 0]
    if ranked:
        return max(ranked, key=lambda item: item[1])[0]
    code, _ = max(movement_totals.items(), key=lambda item: item[1])
    if len(movement_totals) == 1:
        return _approach_from_movement(code) or (code[:2] if len(code) >= 2 else code)
    return None


def _approach_totals(
    movement_totals: dict[str, int],
    *,
    known_approaches: tuple[str, ...] | None = None,
) -> dict[str, int]:
    scope = known_approaches or _APPROACH_PREFIXES
    totals: dict[str, int] = {prefix: 0 for prefix in scope}
    for code, count in movement_totals.items():
        approach = _approach_from_movement(code)
        if approach and approach in totals:
            totals[approach] += int(count or 0)
    if known_approaches:
        return totals
    return {name: total for name, total in totals.items() if total > 0}


def _movement_payload(
    movement_totals: dict[str, int],
    *,
    known_approaches: tuple[str, ...] | None = None,
) -> dict[str, Any]:
    rows = [
        {"movement": code, "total_count": total}
        for code, total in sorted(movement_totals.items())
    ]
    approaches = _approach_totals(movement_totals, known_approaches=known_approaches)
    layout = classify_intersection_layout(movement_totals.keys())
    payload: dict[str, Any] = {
        "movements": rows,
        "approaches": [
            {"direction": code, "total_count": total}
            for code, total in sorted(approaches.items())
        ],
        "primary_direction": _primary_direction(movement_totals),
        "approach_count": len(approaches),
        "movement_count": len(rows),
        "total_volume": sum(movement_totals.values()),
    }
    if layout:
        payload["intersection_layout"] = layout
    return payload


def _layout_direction_name(movement_totals: dict[str, int]) -> str | None:
    return classify_intersection_layout(movement_totals.keys())


def _find_synchro_header_line(text: str) -> str | None:
    for line in text.splitlines()[:25]:
        upper = line.upper()
        if "INTID" in upper and any(token in upper for token in ("NBL", "SBT", "EBT", "WBT")):
            return line
    return None


def _infer_synchro_interval_minutes(text: str) -> int:
    sample = text[:2048].lower()
    if "60 minute" in sample or "hourly" in sample:
        return 60
    if "15 minute" in sample:
        return 15
    return 15


def _parse_synchro_datetime(date_text: str, time_text: str) -> datetime | None:
    date_text = str(date_text or "").strip()
    time_text = str(time_text or "").strip()
    if not date_text or not time_text:
        return None
    if time_text.isdigit() and len(time_text) <= 4:
        padded = time_text.zfill(4)
        time_text = f"{padded[:-2]}:{padded[-2:]}"
    for fmt in ("%m/%d/%Y %H:%M", "%m/%d/%Y %H:%M:%S", "%Y-%m-%d %H:%M"):
        try:
            return datetime.strptime(f"{date_text} {time_text}", fmt)
        except ValueError:
            continue
    return None


def _parse_synchro_csv(filename: str, payload: bytes, project_hint: str | None) -> ParsedDeliverable:
    text = decode_deliverable_text(payload)
    header_line = _find_synchro_header_line(text)
    if not header_line:
        raise ValueError("Synchro CSV is missing INTID header row.")

    lines = text.splitlines()
    start_idx = next(i for i, line in enumerate(lines) if line == header_line)
    reader = csv.DictReader(io.StringIO("\n".join(lines[start_idx:])))
    if not reader.fieldnames:
        raise ValueError("Synchro CSV has no header row.")
    columns = {str(name or "").strip().upper() for name in reader.fieldnames}
    if "INTID" not in columns:
        raise ValueError("Synchro CSV is missing INTID column.")

    movement_cols = [name for name in reader.fieldnames if str(name).strip().upper() in _SYNCHRO_MOVEMENTS]
    if not movement_cols:
        raise ValueError("Synchro CSV has no turning-movement columns.")

    interval_minutes = _infer_synchro_interval_minutes(text)
    movement_totals: dict[str, int] = defaultdict(int)
    first_interval: datetime | None = None
    study_date: datetime | None = None
    intid_values: set[str] = set()
    interval_rows: list[dict[str, Any]] = []

    for source_row, row in enumerate(reader, start=start_idx + 2):
        intid = str(row.get("INTID") or row.get("intid") or "").strip()
        if intid:
            intid_values.add(intid)
        date_text = str(row.get("Date") or row.get("DATE") or "").strip()
        time_text = str(row.get("TIME") or row.get("Time") or "").strip()
        row_interval = _parse_synchro_datetime(date_text, time_text)
        if row_interval and first_interval is None:
            first_interval = row_interval
            study_date = row_interval
        counts: dict[str, int] = {}
        for col in movement_cols:
            raw = str(row.get(col) or "").strip()
            if not raw:
                continue
            try:
                value = int(float(raw))
                code = str(col).strip().upper()
                counts[code] = value
                movement_totals[code] += value
            except ValueError:
                continue
        if row_interval is not None or counts:
            interval_rows.append(
                {
                    "source_row": source_row,
                    "intid": intid or None,
                    "interval": row_interval.isoformat() if row_interval else None,
                    "counts": counts,
                    "row_total": sum(counts.values()),
                }
            )

    deliv_type_name = "Synchro" if "synchro" in filename.lower() else "Turning Movement Count"
    rows_out, truncated = _truncate_appendix_rows(interval_rows)
    return ParsedDeliverable(
        deliv_type_name=deliv_type_name,
        project_code=parse_project_code(project_hint or filename),
        study_date=_norm_study_date(study_date),
        interval=_norm_study_date(first_interval),
        interval_minutes=interval_minutes,
        direction_name=_layout_direction_name(movement_totals),
        location_index=next(iter(intid_values), None),
        direction_json=_movement_payload(movement_totals),
        parse_summary={
            "format": "synchro_csv",
            "intid_values": sorted(intid_values),
            "interval_type_name": _interval_type_name(interval_minutes),
            "intersection_layout": _layout_direction_name(movement_totals),
            "row_count": len(interval_rows),
            "rows": rows_out,
            "rows_truncated": truncated,
            "row_schema": {
                "source_row": "1-based CSV row number from the source file",
                "intid": "Intersection/location id from the source row",
                "interval": "ISO timestamp for the interval start",
                "counts": "Synchro movement count map",
                "row_total": "Sum of row count fields",
            },
        },
    )


def _parse_bt_manual_csv(filename: str, payload: bytes, project_hint: str | None) -> ParsedDeliverable:
    header, transactions = parse_csv_transactions(payload, filename=filename)
    movement_totals: dict[str, int] = defaultdict(int)
    first_interval: datetime | None = None
    interval_rows: list[dict[str, Any]] = []
    for source_row, txn in enumerate(transactions, start=1):
        if txn.interval_start and first_interval is None:
            first_interval = txn.interval_start
        movement = None
        if txn.trans_objects:
            movement = txn.trans_objects[0].movement
        count_val = 0
        if movement:
            if isinstance(txn.payload, dict):
                raw = txn.payload.get("count")
                try:
                    count_val = int(float(raw)) if raw is not None and str(raw).strip() != "" else 0
                except (TypeError, ValueError):
                    count_val = 0
            movement_totals[str(movement).upper()] += count_val
        interval_rows.append(
            {
                "source_row": source_row,
                "interval": txn.interval_start.isoformat() if txn.interval_start else None,
                "movement": str(movement).upper() if movement else None,
                "count": count_val,
                "row_total": count_val,
            }
        )

    interval_minutes = int(header.get("interval_minutes") or infer_interval_minutes_from_csv_bytes(payload) or 0) or None
    deliv_type_name = "ATR Volume"
    lowered = filename.lower()
    if "speed" in lowered:
        deliv_type_name = "ATR Speed"
    elif any(token in lowered for token in ("bike", "ped", "scooter")):
        deliv_type_name = "Bikes and Peds"

    rows_out, truncated = _truncate_appendix_rows(interval_rows)
    return ParsedDeliverable(
        deliv_type_name=deliv_type_name,
        project_code=parse_project_code(project_hint or filename),
        study_date=_norm_study_date(first_interval),
        interval=_norm_study_date(first_interval),
        interval_minutes=interval_minutes,
        direction_name=_layout_direction_name(movement_totals),
        location_index=parse_manual_count_location_index(filename, header),
        direction_json=_movement_payload(movement_totals),
        parse_summary={
            "format": "bt_manual_csv",
            "interval_type_name": _interval_type_name(interval_minutes),
            "intersection_layout": _layout_direction_name(movement_totals),
            "header": header,
            "row_count": len(interval_rows),
            "rows": rows_out,
            "rows_truncated": truncated,
            "row_schema": {
                "source_row": "1-based parsed transaction row number",
                "interval": "ISO timestamp for the interval start",
                "movement": "Movement code from the source row",
                "count": "Count value for the movement",
                "row_total": "Sum of row count fields",
            },
        },
    )


def _parse_metrocount(filename: str, payload: bytes, project_hint: str | None) -> ParsedDeliverable:
    suffix = Path(filename).suffix.lower() or ".txt"
    with tempfile.NamedTemporaryFile(delete=False, suffix=suffix) as tmp:
        tmp.write(payload)
        tmp_path = Path(tmp.name)
    try:
        parsed = parse_mc_txt_file(tmp_path)
        if parsed and str(parsed.get("format") or "").lower() == "class_prn":
            # Peek 13-bin class PRN stays on the deliverable fixed-width parser.
            raise ValueError("Class PRN uses fixed-width deliverable parser.")
    finally:
        tmp_path.unlink(missing_ok=True)

    if not parsed:
        raise ValueError("Could not parse MetroCount/PRN file.")

    kind = str(parsed.get("kind") or "volume").lower()
    movement_totals: dict[str, int] = defaultdict(int)
    first_interval: datetime | None = None
    interval_rows: list[dict[str, Any]] = []
    class_totals: dict[str, int] = defaultdict(int)
    class_column_labels = parsed.get("class_column_labels")
    for row in parsed.get("rows") or []:
        ts = row.get("interval_start")
        if isinstance(ts, datetime) and first_interval is None:
            first_interval = ts
        if kind == "class":
            direction = str(row.get("direction") or "").strip()
            # Prefer FHWA numbers from the *CLASS header columns (raw MC parity).
            class_counts: dict[str, int] = {}
            for idx, count in enumerate(row.get("class_counts") or [], start=1):
                if (
                    isinstance(class_column_labels, list)
                    and len(class_column_labels) >= idx
                ):
                    try:
                        fhwa_num = int(class_column_labels[idx - 1])
                    except (TypeError, ValueError):
                        fhwa_num = idx
                else:
                    fhwa_num = idx
                if fhwa_num < 1 or fhwa_num > 13:
                    fhwa_num = idx
                class_counts[f"FHWA{fhwa_num}"] = int(count or 0)
            for class_name, count in class_counts.items():
                class_totals[class_name] += count
            if direction:
                movement_totals[f"DIR_{direction}"] += sum(class_counts.values())
            interval_rows.append(
                {
                    "interval": _serialize_json_value(ts),
                    "direction": direction or None,
                    "class_counts": class_counts,
                    "row_total": sum(class_counts.values()),
                }
            )
        else:
            counts: dict[str, int] = {}
            for source_key, output_key in (
                ("channel_a", "channel_a"),
                ("channel_b", "channel_b"),
                ("lane_1", "lane_1"),
                ("lane_2", "lane_2"),
            ):
                if source_key not in row:
                    continue
                count = int(row.get(source_key) or 0)
                counts[output_key] = count
                movement_totals[output_key.upper()] += count
            interval_rows.append(
                {
                    "interval": _serialize_json_value(ts),
                    "time_token": row.get("time_str"),
                    "counts": counts,
                    "row_total": sum(counts.values()),
                }
            )

    rows_out, truncated = _truncate_appendix_rows(interval_rows)
    interval_minutes = int(parsed.get("interval_minutes") or 15)

    return ParsedDeliverable(
        deliv_type_name="PRN",
        project_code=parse_project_code(project_hint or filename),
        study_date=first_interval,
        interval=first_interval,
        interval_minutes=interval_minutes,
        bin_category="fhwa" if kind == "class" else None,
        bin_name=_top_prn_class_bin(class_totals),
        direction_name=None,
        direction_json=_movement_payload(movement_totals),
        parse_summary={
            "format": "metrocount_prn",
            "kind": kind,
            "meta": {
                key: parsed.get(key)
                for key in ("site_id", "site_name", "source_file")
                if parsed.get(key) is not None
            },
            "interval_type_name": _interval_type_name(interval_minutes),
            "row_count": len(interval_rows),
            "rows": rows_out,
            "rows_truncated": truncated,
            "class_totals": dict(sorted(class_totals.items())) if class_totals else None,
            "class_column_labels": class_column_labels,
            "row_schema": _prn_row_schema(kind),
        },
    )


def _top_prn_class_bin(class_totals: dict[str, int]) -> str | None:
    if not class_totals:
        return None
    top = max(class_totals.items(), key=lambda item: int(item[1] or 0))[0]
    match = re.fullmatch(r"FHWA(\d{1,2})", top.upper())
    if match:
        return f"FHWA {int(match.group(1))}"
    return top


def _prn_row_schema(kind: str) -> dict[str, Any]:
    common = {
        "source_line": "1-based source line number when captured",
        "raw_text": "Original PRN source row text when captured",
        "interval": "ISO timestamp for the normalized interval start",
        "interval_end": "ISO timestamp for the normalized interval end when captured",
        "time_token": "Original PRN HHMM token when captured",
        "channel": "PRN channel token when captured",
        "direction": "PRN direction code when captured",
        "lane_code": "PRN lane code when captured",
        "row_total": "Sum of row count fields",
    }
    if kind == "class":
        return {**common, "class_counts": "FHWA class count map"}
    return {**common, "counts": "PRN lane/channel count map"}


def _parse_prn_date_token(token: str) -> date | None:
    text = str(token or "").strip()
    if not re.fullmatch(r"\d{6}", text):
        return None
    try:
        return datetime.strptime(text, "%m%d%y").date()
    except ValueError:
        return None


def _parse_prn_hhmm_on_date(base_date: date, hhmm: str) -> datetime | None:
    text = str(hhmm or "").strip()
    if not re.fullmatch(r"\d{4}", text):
        return None
    if text == "2400":
        return datetime.combine(base_date + timedelta(days=1), time.min)
    hour = int(text[:2])
    minute = int(text[2:])
    if hour > 23 or minute > 59:
        return None
    return datetime.combine(base_date, time(hour, minute))


def _extract_prn_class_labels(lines: list[str]) -> list[str] | None:
    for line in lines[:10]:
        tokens = line.split()
        if len(tokens) < 5:
            continue
        if not all(token.lstrip("-").isdigit() for token in tokens):
            continue
        try:
            count = int(tokens[1])
            labels = [f"FHWA{int(token)}" for token in tokens[2:]]
        except ValueError:
            continue
        if count >= 3 and len(labels) == count:
            return labels
    return None


def _parse_fixed_width_prn(filename: str, payload: bytes, project_hint: str | None) -> ParsedDeliverable | None:
    text = decode_deliverable_text(payload)
    lines = [line.rstrip("\r\n") for line in text.splitlines() if line.strip()]
    if len(lines) < 2:
        return None

    header_tokens = lines[0].split()
    if len(header_tokens) < 8:
        return None
    start_date = _parse_prn_date_token(header_tokens[4])
    if start_date is None:
        return None
    try:
        interval_minutes = int(header_tokens[7])
    except ValueError:
        interval_minutes = 15
    if interval_minutes <= 0:
        interval_minutes = 15

    class_labels = _extract_prn_class_labels(lines)
    interval_rows: list[dict[str, Any]] = []
    movement_totals: dict[str, int] = defaultdict(int)
    class_totals: dict[str, int] = defaultdict(int)
    first_interval: datetime | None = None
    current_date = start_date
    previous_end: datetime | None = None

    for source_line, line in enumerate(lines, start=1):
        stripped = line.strip()
        if not _PRN_DATA_ROW_RE.match(stripped):
            continue
        tokens = stripped.split()
        if len(tokens) < 5:
            continue
        values = [int(token) for token in tokens[4:]]
        interval_end = _parse_prn_hhmm_on_date(current_date, tokens[3])
        if interval_end is None:
            continue
        if previous_end is not None and interval_end <= previous_end:
            current_date = current_date + timedelta(days=1)
            interval_end = _parse_prn_hhmm_on_date(current_date, tokens[3])
            if interval_end is None:
                continue
        previous_end = interval_end
        interval_start = interval_end - timedelta(minutes=interval_minutes)
        if first_interval is None:
            first_interval = interval_start

        if class_labels and len(values) == len(class_labels):
            class_counts = {
                class_name: count
                for class_name, count in zip(class_labels, values)
            }
            for class_name, count in class_counts.items():
                class_totals[class_name] += count
            direction = tokens[1]
            row_total = sum(class_counts.values())
            movement_totals[f"DIR_{direction}"] += row_total
            interval_rows.append(
                {
                    "source_line": source_line,
                    "raw_text": stripped,
                    "interval": _serialize_json_value(interval_start),
                    "interval_end": _serialize_json_value(interval_end),
                    "time_token": tokens[3],
                    "channel": tokens[0],
                    "direction": direction,
                    "lane_code": tokens[2],
                    "class_counts": class_counts,
                    "row_total": row_total,
                }
            )
        elif len(values) in {1, 2}:
            counts = {f"lane_{idx}": count for idx, count in enumerate(values, start=1)}
            row_total = sum(counts.values())
            for key, count in counts.items():
                movement_totals[key.upper()] += count
            interval_rows.append(
                {
                    "source_line": source_line,
                    "raw_text": stripped,
                    "interval": _serialize_json_value(interval_start),
                    "interval_end": _serialize_json_value(interval_end),
                    "time_token": tokens[3],
                    "channel": tokens[0],
                    "direction": tokens[1],
                    "lane_code": tokens[2],
                    "counts": counts,
                    "row_total": row_total,
                }
            )

    if not interval_rows:
        return None

    kind = "class" if class_totals else "volume"
    rows_out, truncated = _truncate_appendix_rows(interval_rows)
    return ParsedDeliverable(
        deliv_type_name="PRN",
        project_code=parse_project_code(project_hint or filename),
        study_date=first_interval,
        interval=first_interval,
        interval_minutes=interval_minutes,
        bin_category="fhwa" if class_totals else None,
        bin_name=_top_prn_class_bin(class_totals),
        direction_json=_movement_payload(movement_totals),
        parse_summary={
            "format": f"prn_fixed_width_{kind}",
            "kind": kind,
            "meta": {
                "source_file": filename,
                "site_id": header_tokens[0],
                "site_name": header_tokens[1] if len(header_tokens) > 1 else None,
                "header": header_tokens,
            },
            "interval_type_name": _interval_type_name(interval_minutes),
            "row_count": len(interval_rows),
            "rows": rows_out,
            "rows_truncated": truncated,
            "class_totals": dict(sorted(class_totals.items())) if class_totals else None,
            "class_column_labels": class_labels,
            "row_schema": _prn_row_schema(kind),
        },
    )


def _looks_like_synchro_csv(payload: bytes) -> bool:
    try:
        text = decode_deliverable_text(payload)
    except Exception:
        return False
    return _find_synchro_header_line(text) is not None


def _looks_like_bt_csv(payload: bytes) -> bool:
    try:
        header = parse_csv_header_from_bytes(payload)
    except Exception:
        return False
    return bool(header)


def parse_deliverable_file(
    *,
    filename: str,
    payload: bytes,
    project_code_hint: str | None = None,
) -> ParsedDeliverable:
    name = Path(filename).name
    ext = Path(name).suffix.lower()
    hint = (project_code_hint or "").strip() or None

    if ext in {".csv"}:
        from app.deliverable.manual_template_parse import looks_like_manual_template, parse_manual_template_file

        if looks_like_manual_template(payload, filename=name):
            return parse_manual_template_file(name, payload, hint)
        if _looks_like_synchro_csv(payload):
            return _parse_synchro_csv(name, payload, hint)
        if _looks_like_bt_csv(payload):
            return _parse_bt_manual_csv(name, payload, hint)
        from app.deliverable.deliverable_generic_parse import parse_generic_csv

        generic_csv = parse_generic_csv(payload, name, hint)
        if generic_csv:
            return generic_csv
    if ext in {".txt", ".prn"}:
        from app.deliverable.deliverable_txt_parse import parse_deliverable_txt

        parsed_txt = parse_deliverable_txt(
            filename=name,
            payload=payload,
            project_code_hint=hint,
        )
        if parsed_txt:
            return parsed_txt
        try:
            return _parse_metrocount(name, payload, hint)
        except ValueError:
            pass
        if ext == ".prn":
            parsed_prn = _parse_fixed_width_prn(name, payload, hint)
            if parsed_prn:
                return parsed_prn

    if ext in {".xlsx", ".xls", ".xlsm"}:
        from app.deliverable.deliverable_xlsx_parse import parse_deliverable_xlsx

        parsed_xlsx = parse_deliverable_xlsx(
            filename=name,
            payload=payload,
            project_code_hint=hint,
        )
        if parsed_xlsx:
            return parsed_xlsx

    from app.deliverable.deliverable_generic_parse import try_generic_capture

    generic = try_generic_capture(
        filename=name,
        payload=payload,
        project_code_hint=hint,
    )
    if generic:
        return generic

    return ParsedDeliverable(
        deliv_type_name="Other Final Deliverable",
        project_code=parse_project_code(hint or name),
        direction_json={},
        parse_summary={
            "format": "unknown",
            "extension": ext or None,
            "note": "Could not extract rows from this file (binary, encrypted, or empty).",
        },
    )
