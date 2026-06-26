"""TRJ upload mappers — parsed form rows to staging records."""
from __future__ import annotations

import uuid
from typing import Any

from app.trj.ingestify.upload_record import UploadJobTransRecord, UploadTransObjectRecord


def map_trj_parsed_rows(
    parsed_rows: list[dict[str, Any]],
    *,
    loc_id: uuid.UUID | None = None,
    vehicle_type_ids: dict[str, uuid.UUID] | None = None,
) -> list[UploadJobTransRecord]:
    vehicle_type_ids = vehicle_type_ids or {}
    records: list[UploadJobTransRecord] = []

    for row in parsed_rows:
        trans_objects: list[UploadTransObjectRecord] = []
        for child in row.get("trans_objects") or []:
            type_code = _canonical_type_code(child.get("types"))
            trans_objects.append(
                UploadTransObjectRecord(
                    entry_name=child.get("entry_name"),
                    exit_name=child.get("exit_name"),
                    movement=child.get("movement"),
                    types=child.get("types"),
                    count_value=child.get("count_value"),
                    speed=child.get("speed"),
                    vehicle_type_id=vehicle_type_ids.get(type_code) if type_code else child.get("vehicle_type_id"),
                )
            )

        records.append(
            UploadJobTransRecord(
                loc_id=loc_id or row.get("loc_id"),
                zone_index=row.get("zone_index"),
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


def _canonical_type_code(types: Any) -> str | None:
    if types is None:
        return None
    text = str(types).strip()
    return text.split(",")[0].strip() or None if text else None
