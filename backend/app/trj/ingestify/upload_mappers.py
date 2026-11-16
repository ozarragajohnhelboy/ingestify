"""TRJ upload mappers — parsed form rows to staging records."""
from __future__ import annotations

import ast
import json
import re
import uuid
from typing import Any

from app.trj.ingestify.upload_record import UploadJobTransRecord, UploadTransObjectRecord


def map_trj_parsed_rows(
    parsed_rows: list[dict[str, Any]],
    *,
    loc_id: uuid.UUID | None = None,
    loc_ids_by_zone: dict[int, uuid.UUID | None] | None = None,
    vehicle_type_ids: dict[str, uuid.UUID] | None = None,
) -> list[UploadJobTransRecord]:
    vehicle_type_ids = vehicle_type_ids or {}
    records: list[UploadJobTransRecord] = []

    for row in parsed_rows:
        zone_index = row.get("zone_index")
        zone_loc_id = loc_id
        if loc_ids_by_zone is not None and zone_index is not None:
            try:
                zone_loc_id = loc_ids_by_zone.get(int(zone_index), loc_id)
            except (TypeError, ValueError):
                zone_loc_id = loc_id
        trans_objects: list[UploadTransObjectRecord] = []
        for child in row.get("trans_objects") or []:
            type_values: list[str | None] = _unique_type_code_tokens(child.get("types")) or [None]
            for index, type_value in enumerate(type_values):
                trans_objects.append(
                    UploadTransObjectRecord(
                        entry_name=child.get("entry_name"),
                        exit_name=child.get("exit_name"),
                        movement=child.get("movement"),
                        confidence_value=_confidence_value_for_type(
                            row,
                            child,
                            index=index,
                            split_count=len(type_values),
                        ),
                        types=type_value,
                        vehicle_type_id=vehicle_type_ids.get(str(type_value).upper()) if type_value else None,
                        count_value=child.get("count_value"),
                        speed=child.get("speed"),
                    )
                )
        if trans_objects:
            # A trajectory represents one vehicle. Keep the class with the
            # highest confidence. If confidence is tied, keep the higher FHWA
            # class number. Keep the first class if both values are tied.
            best_object = max(
                trans_objects,
                key=lambda item: (
                    item.confidence_value is not None,
                    item.confidence_value if item.confidence_value is not None else float("-inf"),
                    _fhwa_class_number(item.types) if item.confidence_value is not None else -1,
                ),
            )
            trans_objects = [best_object]

        records.append(
            UploadJobTransRecord(
                loc_id=zone_loc_id or row.get("loc_id"),
                zone_index=zone_index,
                trajectory_index=row.get("trajectory_index"),
                sequence_index=row.get("sequence_index"),
                start_frame=row.get("start_frame"),
                end_frame=row.get("end_frame"),
                lane=row.get("lane"),
                track_points_count=row.get("track_points_count"),
                wheel_records_count=row.get("wheel_records_count"),
                confidence_values=row.get("confidence_values"),
                interval_start=row.get("interval_start"),
                payload=row.get("payload"),
                trans_objects=trans_objects,
            )
        )

    return records


def _split_type_string(value: str) -> list[str]:
    text = value.strip()
    if not text:
        return []
    if "," in text:
        return [part.strip() for part in text.split(",") if part.strip()]
    return [text]


def _type_code_tokens(types: Any) -> list[str]:
    if types is None:
        return []
    if isinstance(types, (list, tuple, set)):
        tokens: list[str] = []
        for item in types:
            tokens.extend(_type_code_tokens(item))
        return tokens
    if not isinstance(types, str):
        return _split_type_string(str(types))

    text = types.strip()
    if not text:
        return []

    for parser in (json.loads, ast.literal_eval):
        try:
            parsed = parser(text)
        except (TypeError, ValueError, SyntaxError):
            continue
        if parsed == types:
            continue
        tokens = _type_code_tokens(parsed)
        if tokens or parsed in ([], (), set(), None):
            return tokens

    return _split_type_string(text)


def _unique_type_code_tokens(types: Any) -> list[str]:
    tokens: list[str] = []
    for token in _type_code_tokens(types):
        if token not in tokens:
            tokens.append(token)
    return tokens


def _fhwa_class_number(type_code: str | None) -> int:
    match = re.fullmatch(r"FHWA\s*(\d+)", str(type_code or "").strip(), re.IGNORECASE)
    if not match:
        return -1
    number = int(match.group(1))
    return number if 1 <= number <= 13 else -1


def _confidence_values(value: Any) -> list[float]:
    if value is None:
        return []
    if isinstance(value, (list, tuple)):
        raw_values = list(value)
    elif isinstance(value, str):
        raw = value.strip()
        if not raw:
            return []
        parsed: Any
        try:
            parsed = json.loads(raw)
        except (TypeError, ValueError, json.JSONDecodeError):
            try:
                parsed = ast.literal_eval(raw)
            except (SyntaxError, ValueError):
                parsed = raw
        if isinstance(parsed, (list, tuple)):
            raw_values = list(parsed)
        else:
            raw_values = [parsed]
    else:
        raw_values = [value]

    values: list[float] = []
    for raw_value in raw_values:
        if raw_value is None:
            continue
        try:
            values.append(float(raw_value))
        except (TypeError, ValueError):
            continue
    return values


def _confidence_value_for_type(
    row: dict[str, Any],
    child: dict[str, Any],
    *,
    index: int,
    split_count: int,
) -> float | None:
    values = _confidence_values(child.get("confidence_values"))
    if not values:
        values = _confidence_values(child.get("confidence_value"))
    if not values:
        values = _confidence_values(row.get("confidence_values"))
    if not values:
        values = _confidence_values(row.get("confidence_value"))
    if not values:
        return None
    if split_count == 1:
        return values[0]
    if index < len(values):
        return values[index]
    if len(values) == 1:
        return values[0]
    return None
