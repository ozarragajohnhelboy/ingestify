from __future__ import annotations

import codecs
import json
import re
from datetime import datetime, timedelta
from pathlib import Path
from typing import BinaryIO

import cbor2
from sqlalchemy.orm import Session

from app.models.generator import DimJobTrans
from app.services import job_trans_store

_FPS = 25.0
_MOVEMENT_BY_ENTRY_EXIT = {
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

"""
Description:Converts CBOR-decoded values into JSON-safe Python values.

    This handles bytes, lists, dictionaries, and CBOR tags so the TRJ payload
    can be safely stored or processed like normal JSON data.

Input: value: Any value decoded from a CBOR file.
Output: A JSON-safe Python value.
"""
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

def _clean_payload_empty_values(value):
    """
    Removes useless empty values from payload before saving to database.

    Removes:
    - []
    - {}
    - None
    - ""

    Keeps:
    - 0
    - False
    - valid lists with data
    - valid dictionaries with data
    """
    if isinstance(value, dict):
        cleaned = {}

        for key, item in value.items():
            cleaned_item = _clean_payload_empty_values(item)

            if cleaned_item in (None, [], {}, ""):
                continue

            cleaned[key] = cleaned_item

        return cleaned

    if isinstance(value, list):
        cleaned_list = []

        for item in value:
            cleaned_item = _clean_payload_empty_values(item)

            if cleaned_item in (None, [], {}, ""):
                continue

            cleaned_list.append(cleaned_item)

        return cleaned_list

    return value

"""
Description: Loads a TRJ payload from a local file.

    If the file is already JSON, it reads it as JSON.
    Otherwise, it reads the file as CBOR and converts it into JSON-safe values.

Input: path: Local file path of the TRJ or JSON file.
Output: A dictionary containing the decoded TRJ payload.
"""
def load_trj_payload(path: Path) -> dict:
    with path.open("rb") as stream:
        return load_trj_payload_stream(stream, suffix=path.suffix)


def load_trj_payload_bytes(raw: bytes, *, suffix: str = "") -> dict:
    return load_trj_payload_stream(_BytesReader(raw), suffix=suffix)


class _BytesReader:
    def __init__(self, raw: bytes) -> None:
        self._raw = raw
        self._position = 0

    def read(self, size: int = -1) -> bytes:
        if size is None or size < 0:
            size = len(self._raw) - self._position
        start = self._position
        end = min(len(self._raw), start + size)
        self._position = end
        return self._raw[start:end]

    def tell(self) -> int:
        return self._position

    def seek(self, offset: int, whence: int = 0) -> int:
        if whence == 0:
            position = offset
        elif whence == 1:
            position = self._position + offset
        elif whence == 2:
            position = len(self._raw) + offset
        else:
            raise ValueError(f"Unsupported seek mode: {whence}")
        self._position = max(0, min(len(self._raw), position))
        return self._position


def load_trj_payload_stream(stream: BinaryIO, *, suffix: str = "") -> dict:
    suffix_lower = suffix.lower()
    if suffix_lower == ".json":
        return json.load(codecs.getreader("utf-8")(stream))

    prefix = stream.read(4096)
    stripped = prefix.lstrip()
    replay_stream = _PrefixedReader(prefix, stream)

    if stripped.startswith((b"{", b"[")):
        return json.load(codecs.getreader("utf-8")(replay_stream))
    return _decode_cbor_value(cbor2.load(replay_stream))


class _PrefixedReader:
    def __init__(self, prefix: bytes, stream: BinaryIO) -> None:
        self._prefix = prefix
        self._position = 0
        self._stream = stream

    def read(self, size: int = -1) -> bytes:
        prefix_remaining = self._prefix[self._position :]
        if size is None or size < 0:
            self._position = len(self._prefix)
            return prefix_remaining + self._stream.read()

        if len(prefix_remaining) >= size:
            start = self._position
            self._position += size
            return self._prefix[start : self._position]

        self._position = len(self._prefix)
        return prefix_remaining + self._stream.read(size - len(prefix_remaining))


def validate_trj_payload_schema(payload: object) -> dict:
    if not isinstance(payload, dict):
        raise ValueError("Invalid TRJ schema: decoded payload must be an object.")

    zones = payload.get("zones")
    if not isinstance(zones, list):
        raise ValueError("Invalid TRJ schema: payload.zones must be an array.")

    for zone_index, zone in enumerate(zones):
        if not isinstance(zone, dict):
            raise ValueError(f"Invalid TRJ schema: zones[{zone_index}] must be an object.")

        trajectories = zone.get("trajectories")
        if not isinstance(trajectories, list):
            raise ValueError(
                f"Invalid TRJ schema: zones[{zone_index}].trajectories must be an array."
            )

        for trajectory_index, trajectory in enumerate(trajectories):
            if not isinstance(trajectory, dict):
                raise ValueError(
                    "Invalid TRJ schema: "
                    f"zones[{zone_index}].trajectories[{trajectory_index}] must be an object."
                )
            types = trajectory.get("types")
            if types is not None and not isinstance(types, list):
                raise ValueError(
                    "Invalid TRJ schema: "
                    f"zones[{zone_index}].trajectories[{trajectory_index}].types must be an array."
                )

    return payload


def _text_storage_value(value) -> str | None:
    if value is None:
        return None
    if isinstance(value, str):
        return value
    if isinstance(value, (dict, list)):
        return json.dumps(value, default=str)
    return str(value)


def build_trj_rows_from_payload(
    object_name: str | None,
    payload: dict,
    file_start: datetime | None = None,
) -> list[dict]:
    rows: list[dict] = []
    sequence_index = 0
    if file_start is None:
        file_start = _parse_start_datetime_from_object_name(object_name)

    payload = validate_trj_payload_schema(payload)
    zones = payload.get("zones", [])

    for zone_index, zone in enumerate(zones):
        trajectories = zone.get("trajectories", [])

        for trajectory_index, trajectory in enumerate(trajectories):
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
                    "track_points_count": _count_packed_track_points(trajectory.get("tracklets")),
                    "wheel_records_count": _count_wheel_records(trajectory.get("wheels")),
                    "confidence_values": _text_storage_value(trajectory.get("confs")),
                    "payload": _text_storage_value(trajectory),
                    "interval_start": _interval_start(file_start, start_frame, end_frame),
                    "movement": _movement(trajectory.get("entry_name"), trajectory.get("exit_name")),
                }
            )
            sequence_index += 1

    return rows

"""
Description: Counts the number of track points inside the trajectory tracklets data.

    Some tracklets are packed in groups of 5 values, so this function estimates
    how many track points are stored.

Input: tracklets: The tracklets value from a trajectory payload.
Output: The total number of detected track points.
"""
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

"""
Description: Counts the number of wheel records inside the trajectory wheel data.

    If wheels are already stored as a list of lists, each item is counted as one record.
    Otherwise, the function assumes the data is packed in groups of 5 values.

Input: wheels: The wheels value from a trajectory payload.
Output: The total number of detected wheel records.
"""
def _count_wheel_records(wheels) -> int:
    if not isinstance(wheels, list):
        return 0
    if wheels and isinstance(wheels[0], list):
        return len(wheels)
    return len(wheels) // 5

"""
Description: Safely converts a value into an integer.

    If the value is missing or cannot be converted, it returns None instead
    of raising an error.

Input: value: Any value that should be converted into an integer.
Output: An integer value, or None if conversion fails.
"""
def _as_int(value) -> int | None:
    if value is None:
        return None
    try:
        return int(value)
    except (TypeError, ValueError):
        return None

"""
Description: Safely converts a value into a float.

    If the value is missing or cannot be converted, it returns None instead
    of raising an error.

Input: value: Any value that should be converted into a float.
Output: A float value, or None if conversion fails.
"""
def _as_float(value) -> float | None:
    if value is None:
        return None
    try:
        return float(value)
    except (TypeError, ValueError):
        return None

"""
Description: Extracts the TRJ file start datetime from the object/file name.

    It looks for a filename pattern like:
        YYYYMMDD_HHMMSS
    Example:
        20260508_111400.trj

Input: object_name: The GCS object name or file name.
Output: A datetime value if the date/time pattern is found and valid.
        Otherwise, None.
"""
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

"""
Description:
    Rounds a datetime down to the nearest 15-minute interval.

    Example:
        10:07 becomes 10:00
        10:22 becomes 10:15
        10:44 becomes 10:30

Input:dt: The datetime value to round down.
Output: A datetime value floored to the nearest 15-minute interval.
"""
def _floor_to_15_min(dt: datetime) -> datetime:
    return dt.replace(minute=(dt.minute // 15) * 15, second=0, microsecond=0)

"""
Description: Converts entry and exit directions into a standard movement code.
    Example:
    entry N, exit S = ST
    entry S, exit N = NT
    entry N, exit E = NL

Input:
    entry_name: The entry direction from the trajectory.
    exit_name: The exit direction from the trajectory.
Output:
    A movement code such as NT, ST, EL, WR, NU, etc.
    Returns None if the entry/exit pair is not recognized.
"""
def _movement(entry_name: str | None, exit_name: str | None) -> str | None:
    entry = str(entry_name or "").strip().upper()
    exit_ = str(exit_name or "").strip().upper()
    return _MOVEMENT_BY_ENTRY_EXIT.get((entry, exit_))

"""
Description:
    Calculates the 15-minute interval start time for a trajectory.

    It uses the TRJ file start datetime and the trajectory frame number.
    The end_frame is preferred because it represents when the movement finishes.
    If end_frame is missing, start_frame is used instead.

Input:
    file_start: The start datetime parsed from the TRJ file name.
    start_frame: The trajectory start frame.
    end_frame: The trajectory end frame.
Output:
    A datetime value floored to the nearest 15-minute interval.
    Returns None if the required datetime or frame value is missing.
"""
def _interval_start(file_start: datetime | None, start_frame: int | None, end_frame: int | None) -> datetime | None:
    if file_start is None:
        return None
    frame = end_frame if end_frame is not None else start_frame
    if frame is None:
        return None
    return _floor_to_15_min(file_start + timedelta(seconds=float(frame) / _FPS))

"""
Description: Builds database-ready transaction rows from a TRJ file.

    This function:
    1. Loads the TRJ payload.
    2. Parses the file start datetime from the object name.
    3. Loops through zones and trajectories.
    4. Extracts trajectory details such as frames, entry/exit, movement, speed, lane, and counts.
    5. Calculates interval_start for each trajectory.
    6. Returns the rows that will be inserted into tbl_job_trans.

Input:
    object_name: The GCS object name or file name of the TRJ file.
    local_path: The local path of the downloaded TRJ file.
Output:
    A list of dictionaries, where each dictionary represents one trajectory row.
"""
def build_trj_rows(object_name: str | None, local_path: Path, file_start: datetime | None = None) -> list[dict]:
    payload = load_trj_payload(local_path)
    return build_trj_rows_from_payload(object_name, payload, file_start=file_start)

"""
Description: Ingests one TRJ file into the database.
    This function:
    1. Gets the GCS object name from the source metadata.
    2. Parses the capture date from the object name.
    3. Builds transaction rows from the TRJ file.
    4. Creates a dim_job_trans record for the TRJ file.
    5. Inserts the parsed trajectory rows into tbl_job_trans.
    6. Returns the created dim_job_trans file record.

Input:
    db: Active database session.
    run: The parent trj_ingest_run record in dim_job_trans.
    source: Metadata about the source TRJ file, such as object name, etag, and file size.
    local_path: Local path of the downloaded TRJ file.

Output:
    The created DimJobTrans record for the ingested TRJ file.
"""
def ingest_trj_file(
    db: Session,
    *,
    run: DimJobTrans,
    source: dict,
    local_path: str | Path,
    loc_id=None,
) -> DimJobTrans:
    object_name = source.get("object_name")
    capture_date = _parse_start_datetime_from_object_name(object_name)
    rows = build_trj_rows(object_name, Path(local_path), file_start=capture_date)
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
        sync_project_from_source=False,
    )
    job_trans_store.insert_trj_transactions(db, dim=dim, rows=rows, loc_id=loc_id)
    return dim


def ingest_trj_bytes(
    db: Session,
    *,
    run: DimJobTrans,
    source: dict,
    content: bytes,
    loc_id=None,
) -> DimJobTrans:
    object_name = source.get("object_name")
    capture_date = _parse_start_datetime_from_object_name(object_name)
    payload = load_trj_payload_bytes(content, suffix=Path(str(object_name or "")).suffix)
    rows = build_trj_rows_from_payload(object_name, payload, file_start=capture_date)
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
        sync_project_from_source=False,
    )
    job_trans_store.insert_trj_transactions(db, dim=dim, rows=rows, loc_id=loc_id)
    return dim
