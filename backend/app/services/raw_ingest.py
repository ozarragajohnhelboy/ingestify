from __future__ import annotations

import json
import re
from datetime import datetime, timedelta
from pathlib import Path

import cbor2
from sqlalchemy.orm import Session

from app.models.generator import DimJobTrans
from app.services import job_trans_store

_FPS = 25.0


def _decode_cbor_value(value):
    if isinstance(value, bytes):
        try:
            return value.decode("utf-8")
        except UnicodeDecodeError:
            return f"<binary:{len(value)}bytes>"
    if isinstance(value, list):
        return [_decode_cbor_value(v) for v in value]
    if isinstance(value, dict):
        return {str(_decode_cbor_value(k)): _decode_cbor_value(v) for k, v in value.items()}
    if isinstance(value, cbor2.CBORTag):
        return {"__cbor_tag__": value.tag, "__value__": _decode_cbor_value(value.value)}
    return value


def load_trj_payload(path: Path) -> dict:
    raw = path.read_bytes()
    stripped = raw.lstrip()
    if path.suffix.lower() == ".json" or stripped.startswith((b"{", b"[")):
        return json.loads(raw.decode("utf-8"))
    return _decode_cbor_value(cbor2.loads(raw))


def _count_packed_track_points(tracklets) -> int:
    if not isinstance(tracklets, list):
        return 0
    total = 0
    for item in tracklets:
        if isinstance(item, list):
            total += max(1, len(item) // 5) if item else 0
        else:
            total += 1
    return total


def _count_wheel_records(wheels) -> int:
    if not isinstance(wheels, list):
        return 0
    if wheels and all(isinstance(item, list) for item in wheels):
        return len(wheels)
    return len(wheels) // 5


def _as_int(value) -> int | None:
    if value is None:
        return None
    try:
        return int(value)
    except (TypeError, ValueError):
        return None


def _as_float(value) -> float | None:
    if value is None:
        return None
    try:
        return float(value)
    except (TypeError, ValueError):
        return None


def _parse_start_datetime_from_object_name(object_name: str | None) -> datetime | None:
    if not object_name:
        return None
    match = re.search(r"(\d{8})_(\d{6})", Path(object_name).name)
    if not match:
        return None
    try:
        return datetime.strptime(f"{match.group(1)}_{match.group(2)}", "%Y%m%d_%H%M%S")
    except ValueError:
        return None


def _floor_to_15_min(dt: datetime) -> datetime:
    return dt.replace(minute=(dt.minute // 15) * 15, second=0, microsecond=0)


def _movement(entry_name: str | None, exit_name: str | None) -> str | None:
    entry = str(entry_name or "").strip().upper()
    exit_ = str(exit_name or "").strip().upper()
    mapping = {
        ("N", "S"): "ST",
        ("S", "N"): "NT",
        ("E", "W"): "WT",
        ("W", "E"): "ET",
        ("N", "E"): "NL",
        ("S", "W"): "SL",
        ("E", "S"): "EL",
        ("W", "N"): "WL",
        ("N", "W"): "NR",
        ("S", "E"): "SR",
        ("E", "N"): "ER",
        ("W", "S"): "WR",
        ("N", "N"): "NU",
        ("S", "S"): "SU",
        ("E", "E"): "EU",
        ("W", "W"): "WU",
    }
    return mapping.get((entry, exit_))


def _interval_start(file_start: datetime | None, start_frame: int | None, end_frame: int | None) -> datetime | None:
    if file_start is None:
        return None
    frame = end_frame if end_frame is not None else start_frame
    if frame is None:
        return None
    return _floor_to_15_min(file_start + timedelta(seconds=float(frame) / _FPS))


def build_trj_rows(object_name: str | None, local_path: Path) -> list[dict]:
    payload = load_trj_payload(local_path)
    rows: list[dict] = []
    sequence_index = 0
    file_start = _parse_start_datetime_from_object_name(object_name)

    zones = payload.get("zones", [])
    if not isinstance(zones, list):
        return rows

    for zone_index, zone in enumerate(zones):
        if not isinstance(zone, dict):
            continue
        trajectories = zone.get("trajectories", [])
        if not isinstance(trajectories, list):
            continue

        for trajectory_index, trajectory in enumerate(trajectories):
            if not isinstance(trajectory, dict):
                continue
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
                    "types": trajectory.get("types"),
                    "speed": _as_float(trajectory.get("speed")),
                    "lane": _as_int(trajectory.get("lane_idx")),
                    "track_points_count": _count_packed_track_points(trajectory.get("tracklets")),
                    "wheel_records_count": _count_wheel_records(trajectory.get("wheels")),
                    "confidence_values": trajectory.get("confs"),
                    "payload": trajectory,
                    "interval_start": _interval_start(file_start, start_frame, end_frame),
                    "movement": _movement(trajectory.get("entry_name"), trajectory.get("exit_name")),
                }
            )
            sequence_index += 1

    return rows


def ingest_trj_file(
    db: Session,
    *,
    run: DimJobTrans,
    source: dict,
    local_path: str | Path,
) -> DimJobTrans:
    object_name = source.get("object_name")
    capture_date = _parse_start_datetime_from_object_name(object_name)
    rows = build_trj_rows(object_name, Path(local_path))
    dim = job_trans_store.create_dim_job_trans(
        db,
        run=run,
        source="trj",
        object_name=object_name,
        object_etag=source.get("object_etag"),
        file_size_bytes=source.get("file_size_bytes"),
        capture_date=capture_date,
        parsing_method="trj_cbor_json_parser",
        status="downloaded",
        payload={"trajectory_count": len(rows)},
    )
    job_trans_store.insert_trj_transactions(db, dim=dim, rows=rows)
    return dim
