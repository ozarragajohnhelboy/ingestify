"""TRJ parse + TrjUploadForm (ingestify_v2 parity)."""
from __future__ import annotations

import hashlib
import json
from dataclasses import dataclass, field
from datetime import datetime
from pathlib import Path
from typing import Any

from app.db import json_dumps_db
from app.trj.trj_parse import (
    _as_float,
    _as_int,
    _interval_start,
    _movement,
    _parse_start_datetime_from_object_name,
    _text_storage_value,
    load_trj_payload_bytes,
    validate_trj_payload_schema,
)

_MARKER_ECONFS = b"econfs"
_MARKER_END_FRAME = b"iend_frame"
_MARKER_START_FRAME = b"kstart_frame"
_MARKER_LANE = b"hlane_idx"
_MARKER_SPEED = b"espeed"
_MARKER_ENTRY = b"jentry_name"
_MARKER_EXIT = b"iexit_name"
_MARKER_ENTRY_IDX = b"ientry_idx"
_MARKER_EXIT_IDX = b"hexit_idx"
_MARKER_TYPES = b"etypes"
_MARKER_TRACKLETS = b"itracklets"
_MARKER_WHEELS = b"fwheels"
_MARKER_HAS_REF_SPEED = b"shas_reference_speed"
_MARKER_HAS_REF_WHEELBASE = b"whas_reference_wheelbase"
_MARKER_HAS_WRONG_BBOX = b"nhas_wrong_bbox"


def _decode_value(buf: bytes, pos: int) -> tuple[Any, int]:
    if pos >= len(buf):
        return None, 0
    b0 = buf[pos]
    if b0 == 0x20:
        return 0, 1
    major = b0 >> 5
    addl = b0 & 0x1F

    def _read_ai(start: int) -> tuple[int, int]:
        if addl < 24:
            return addl, 1
        if addl == 24 and start + 1 < len(buf):
            return buf[start + 1], 2
        if addl == 25 and start + 2 < len(buf):
            return int.from_bytes(buf[start + 1 : start + 3], "big"), 3
        if addl == 26 and start + 4 < len(buf):
            return int.from_bytes(buf[start + 1 : start + 5], "big"), 5
        if addl == 27 and start + 8 < len(buf):
            return int.from_bytes(buf[start + 1 : start + 9], "big"), 9
        return 0, 1

    if major == 0:
        n, used = _read_ai(pos)
        return n, used
    if major == 1:
        n, used = _read_ai(pos)
        return -1 - n, used
    if major in (2, 3):
        n, head = _read_ai(pos)
        start = pos + head
        end = start + n
        if end > len(buf):
            return None, head
        raw = buf[start:end]
        if major == 2:
            return raw, head + n
        return raw.decode("latin-1", errors="replace"), head + n
    if major == 4:
        n, head = _read_ai(pos)
        items: list[Any] = []
        used = head
        cur = pos + head
        for _ in range(n):
            v, u = _decode_value(buf, cur)
            if u <= 0:
                break
            items.append(v)
            cur += u
            used += u
        return items, used
    if major == 5:
        n, head = _read_ai(pos)
        mapping: dict[str, Any] = {}
        used = head
        cur = pos + head
        for _ in range(n):
            k, ku = _decode_value(buf, cur)
            if ku <= 0:
                break
            cur += ku
            used += ku
            v, vu = _decode_value(buf, cur)
            if vu <= 0:
                break
            cur += vu
            used += vu
            mapping[str(k)] = v
        return mapping, used
    if major == 7:
        if b0 == 0xF4:
            return False, 1
        if b0 == 0xF5:
            return True, 1
        if b0 in (0xF6, 0xF7):
            return None, 1
        if b0 == 0xFA and pos + 4 < len(buf):
            import struct
            return float(struct.unpack(">f", buf[pos + 1 : pos + 5])[0]), 5
        if b0 == 0xFB and pos + 8 < len(buf):
            import struct
            return float(struct.unpack(">d", buf[pos + 1 : pos + 9])[0]), 9
        n, used = _read_ai(pos)
        return n, used
    return None, 1


def _extract_field(segment: bytes, marker: bytes | int) -> Any:
    marker_bytes = bytes([marker]) if isinstance(marker, int) else marker
    idx = segment.find(marker_bytes)
    if idx < 0:
        return None
    pos = idx + len(marker_bytes)
    if pos >= len(segment):
        return None
    value, _ = _decode_value(segment, pos)
    return value


def _as_type_string(value: Any) -> str | None:
    if value is None:
        return None
    if isinstance(value, str):
        return value
    if isinstance(value, list):
        return ",".join(str(v) for v in value)
    if isinstance(value, dict):
        return json_dumps_db(value, separators=(",", ":"))
    return str(value)


def _count_like(value: Any) -> int | None:
    if isinstance(value, list):
        return len(value)
    return _as_int(value)


EMPTY_TRJ_REASON = "empty TRJ file"
CORRUPT_TRJ_REASON = "corrupted TRJ file"


def _looks_like_structured_trj_bytes(raw: bytes) -> bool:
    stripped = raw[:64].lstrip()
    if not stripped:
        return False
    if stripped.startswith((b"{", b"[")):
        return True
    return (stripped[0] >> 5) == 5


def inspect_trj_file_bytes(raw: bytes, *, filename: str = "file.trj") -> str | None:
    """Return a skip reason for empty/corrupt TRJ bytes, or None when parseable."""
    if not raw:
        return EMPTY_TRJ_REASON
    looks_structured = _looks_like_structured_trj_bytes(raw)
    try:
        payload = load_trj_payload_bytes(raw, suffix=Path(filename).suffix)
        if isinstance(payload, dict):
            validate_trj_payload_schema(payload)
            return None
    except Exception:
        payload = None
    if looks_structured:
        return CORRUPT_TRJ_REASON
    if _parse_marker_row_dicts(raw, filename=filename or "file.trj"):
        return None
    return CORRUPT_TRJ_REASON


def _build_structured_row_dicts(object_name: str | None, payload: dict, file_start: datetime | None) -> list[dict[str, Any]]:
    rows: list[dict[str, Any]] = []
    sequence_index = 0
    if file_start is None:
        file_start = _parse_start_datetime_from_object_name(object_name)
    payload = validate_trj_payload_schema(payload)
    for zone_index, zone in enumerate(payload.get("zones", [])):
        for trajectory_index, trajectory in enumerate(zone.get("trajectories", [])):
            start_frame = _as_int(trajectory.get("start_frame"))
            end_frame = _as_int(trajectory.get("end_frame"))
            rows.append(
                {
                    "zone_name": str(zone.get("name")) if zone.get("name") is not None else None,
                    "zone_index": zone_index,
                    "trajectory_index": trajectory_index,
                    "sequence_index": sequence_index,
                    "start_frame": start_frame,
                    "end_frame": end_frame,
                    "entry_name": trajectory.get("entry_name"),
                    "exit_name": trajectory.get("exit_name"),
                    "types": _text_storage_value(trajectory.get("types")),
                    "speed": _as_float(trajectory.get("speed")),
                    "lane": _as_int(trajectory.get("lane_idx")),
                    "track_points_count": _count_like(trajectory.get("tracklets")),
                    "wheel_records_count": _count_like(trajectory.get("wheels")),
                    "confidence_values": _text_storage_value(trajectory.get("confs")),
                    "payload": _text_storage_value(trajectory),
                    "interval_start": _interval_start(file_start, start_frame, end_frame),
                    "movement": _movement(trajectory.get("entry_name"), trajectory.get("exit_name")),
                }
            )
            sequence_index += 1
    return rows


def _parse_marker_row_dicts(
    raw: bytes,
    *,
    filename: str,
    file_start: datetime | None = None,
) -> list[dict[str, Any]]:
    starts: list[int] = []
    cursor = 0
    while True:
        hit = raw.find(_MARKER_ECONFS, cursor)
        if hit < 0:
            break
        starts.append(hit)
        cursor = hit + len(_MARKER_ECONFS)

    if file_start is None:
        file_start = _parse_start_datetime_from_object_name(filename)

    rows: list[dict[str, Any]] = []
    for idx, start in enumerate(starts):
        end = starts[idx + 1] if idx + 1 < len(starts) else len(raw)
        segment = raw[start:end]
        start_frame = _as_int(_extract_field(segment, _MARKER_START_FRAME))
        end_frame = _as_int(_extract_field(segment, _MARKER_END_FRAME))
        entry_name = _extract_field(segment, _MARKER_ENTRY)
        exit_name = _extract_field(segment, _MARKER_EXIT)
        entry_text = str(entry_name).strip() if entry_name is not None else None
        exit_text = str(exit_name).strip() if exit_name is not None else None
        types_value = _extract_field(segment, _MARKER_TYPES)
        speed = _extract_field(segment, _MARKER_SPEED)
        tracklets_value = _extract_field(segment, _MARKER_TRACKLETS)
        wheels_value = _extract_field(segment, _MARKER_WHEELS)
        confidence_values = {
            "has_reference_speed": _extract_field(segment, _MARKER_HAS_REF_SPEED),
            "has_reference_wheelbase": _extract_field(segment, _MARKER_HAS_REF_WHEELBASE),
            "has_wrong_bbox": _extract_field(segment, _MARKER_HAS_WRONG_BBOX),
            "entry_idx": _as_int(_extract_field(segment, _MARKER_ENTRY_IDX)),
            "exit_idx": _as_int(_extract_field(segment, _MARKER_EXIT_IDX)),
        }
        rows.append(
            {
                "zone_index": None,
                "trajectory_index": idx,
                "sequence_index": idx,
                "start_frame": start_frame,
                "end_frame": end_frame,
                "entry_name": entry_text,
                "exit_name": exit_text,
                "types": _as_type_string(types_value),
                "speed": _as_float(speed),
                "lane": _as_int(_extract_field(segment, _MARKER_LANE)),
                "track_points_count": _count_like(tracklets_value),
                "wheel_records_count": _count_like(wheels_value),
                "confidence_values": _text_storage_value(confidence_values),
                "interval_start": _interval_start(file_start, start_frame, end_frame),
                "movement": _movement(entry_text, exit_text),
                "payload": _text_storage_value(
                    {
                        "source_file": filename,
                        "parser": "marker_based_v2",
                        "segment_index": idx,
                    }
                ),
            }
        )
    return rows


def _row_dicts_to_form_rows(row_dicts: list[dict[str, Any]]) -> list[dict[str, Any]]:
    form_rows: list[dict[str, Any]] = []
    for row in row_dicts:
        trans_objects = [
            {
                "entry_name": row.get("entry_name"),
                "exit_name": row.get("exit_name"),
                "movement": row.get("movement"),
                "types": row.get("types"),
                "count_value": 1,
                "speed": row.get("speed"),
            }
        ]
        form_rows.append(
            {
                "loc_id": row.get("loc_id"),
                "zone_index": row.get("zone_index"),
                "trajectory_index": row.get("trajectory_index"),
                "sequence_index": row.get("sequence_index"),
                "start_frame": row.get("start_frame"),
                "end_frame": row.get("end_frame"),
                "lane": row.get("lane"),
                "track_points_count": row.get("track_points_count"),
                "wheel_records_count": row.get("wheel_records_count"),
                "confidence_values": row.get("confidence_values"),
                "interval_start": row.get("interval_start"),
                "payload": row.get("payload"),
                "zone_name": row.get("zone_name"),
                "trans_objects": trans_objects,
            }
        )
    return form_rows


def parse_trj_form_rows_from_bytes(
    raw: bytes,
    *,
    filename: str,
    include_raw_segment_b64: bool = False,
) -> tuple[list[dict[str, Any]], str | None]:
    suffix = Path(filename).suffix
    looks_structured = _looks_like_structured_trj_bytes(raw)
    structured_rows: list[dict[str, Any]] | None = None
    parse_error: Exception | None = None
    try:
        payload = load_trj_payload_bytes(raw, suffix=suffix)
        structured_rows = _build_structured_row_dicts(filename, payload, file_start=None)
    except Exception as exc:
        parse_error = exc
        structured_rows = None

    if looks_structured:
        if parse_error is not None:
            raise parse_error
        return _row_dicts_to_form_rows(structured_rows or []), "structured_trj"

    if structured_rows is not None:
        return _row_dicts_to_form_rows(structured_rows), "structured_trj"

    marker_rows = _parse_marker_row_dicts(raw, filename=filename)
    if marker_rows:
        return _row_dicts_to_form_rows(marker_rows), "marker_trj"

    if parse_error is not None:
        raise parse_error
    raise ValueError(CORRUPT_TRJ_REASON)


@dataclass
class TrjUploadForm:
    filename: str
    file_hash: str
    file_size_bytes: int
    detected_format: str | None = None
    validation_status: bool = False
    validation_errors: list[str] = field(default_factory=list)
    metadata: dict[str, Any] = field(default_factory=dict)
    parsed_rows: list[dict[str, Any]] = field(default_factory=list)
    created_by: str | None = None


def _preview_event_record(row: dict[str, Any]) -> dict[str, Any]:
    trans_objects = row.get("trans_objects") or [{}]
    first = trans_objects[0] if trans_objects else {}
    return {
        "zone_index": row.get("zone_index"),
        "trajectory_index": row.get("trajectory_index"),
        "start_frame": row.get("start_frame"),
        "end_frame": row.get("end_frame"),
        "entry_name": first.get("entry_name"),
        "exit_name": first.get("exit_name"),
        "movement": first.get("movement"),
        "types": first.get("types"),
        "speed": first.get("speed"),
        "track_points_count": row.get("track_points_count"),
        "wheel_records_count": row.get("wheel_records_count"),
    }


def build_trj_upload_form(
    *,
    filename: str,
    file_bytes: bytes,
    created_by: str | None = None,
    include_raw_segment_b64: bool = False,
) -> TrjUploadForm:
    form = TrjUploadForm(
        filename=filename,
        file_hash=hashlib.sha256(file_bytes).hexdigest(),
        file_size_bytes=len(file_bytes),
        created_by=created_by,
    )
    if not str(filename).lower().endswith(".trj"):
        form.validation_errors.append("Only .trj files are supported")
        return form
    inspect_reason = inspect_trj_file_bytes(file_bytes, filename=filename)
    if inspect_reason:
        form.validation_errors.append(inspect_reason)
        return form

    form.detected_format = "structured_trj" if _looks_like_structured_trj_bytes(file_bytes) else "marker_trj"
    try:
        parsed_rows, detected = parse_trj_form_rows_from_bytes(
            file_bytes,
            filename=filename,
            include_raw_segment_b64=include_raw_segment_b64,
        )
    except Exception:
        form.validation_errors.append(CORRUPT_TRJ_REASON)
        return form

    if detected:
        form.detected_format = detected
    form.parsed_rows = parsed_rows
    form.validation_status = True
    form.metadata = {
        "source_file": filename,
        "row_count": len(parsed_rows),
        "detected_format": form.detected_format,
        "empty_trajectories": len(parsed_rows) == 0,
        "first_event_record": _preview_event_record(parsed_rows[0]) if parsed_rows else None,
    }
    return form
