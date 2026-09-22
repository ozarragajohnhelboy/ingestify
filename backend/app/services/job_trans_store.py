from __future__ import annotations

from collections.abc import Collection
from typing import Any

import csv
import hashlib
import io
import json
import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import Any
from uuid import UUID

from sqlalchemy import func, or_, select, text
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.orm import Session

from app.db import json_dumps_db
from app.models.db import DimJobTrans, DimLoc, DimProj, DimZone, JobTrans
from app.services.project_identity import parse_project_code
from app.metrocount.mc_trans_object import insert_metrocount_trans_objects
from app.services.trans_object_store import (
    _dialect_name,
    _raw_connection,
    insert_trans_object_mappings,
    type_tokens,
)
from app.services.pg_copy_buffer import build_pg_copy_csv_buffer
from app.services.vehicle_type_lookup import VehicleTypeResolver


def _now() -> datetime:
    return datetime.now(timezone.utc)


def _match_dim_source(source: str | Collection[str]):
    if isinstance(source, str):
        return DimJobTrans.source == source
    values = tuple(source)
    if not values:
        raise ValueError("source must not be empty")
    if len(values) == 1:
        return DimJobTrans.source == values[0]
    return DimJobTrans.source.in_(values)


def _ingest_downloaded_filter():
    # MetroCount async jobs mark payload.status as "completed" after ingest; sync
    # paths use "downloaded". Treat both (and "reused") as successfully stored sources.
    successful = ("downloaded", "completed", "reused")
    return or_(
        DimJobTrans.payload["status"].astext.in_(successful),
        DimJobTrans.payload["ingest_status"].astext.in_(successful),
    )


_JOB_TRANS_COLUMN_PAYLOAD_KEYS = {
    "loc_id",
    "zone_id",
    "proj_id",
    "source_type",
    "zone_index",
    "trajectory_index",
    "sequence_index",
    "start_frame",
    "end_frame",
    "entry_name",
    "exit_name",
    "types",
    "speed",
    "lane",
    "lane_idx",
    "track_points_count",
    "wheel_records_count",
    "confidence_values",
    "confs",
    "interval_start",
    "movement",
    "count_value",
}
_TRJ_BULK_INSERT_CHUNK_SIZE = 1000
_TRJ_COPY_INSERT_CHUNK_SIZE = 5000
_MC_COPY_INSERT_CHUNK_SIZE = 5000

#BT COPY INSERT CHUNK SIZE
_BT_COPY_INSERT_CHUNK_SIZE = 5000

_TRJ_TRANS_OBJECT_FIELDS = {
    "entry_name",
    "exit_name",
    "types",
    "movement",
    "count_value",
    "vehicle_type_id",
    "vehicle_type_ids_by_type",
    "speed",
    "confidence_values",
    "confidence_value",
}
_MC_TRANS_OBJECT_FIELDS = _TRJ_TRANS_OBJECT_FIELDS

# ── Manual-count CSV: movement → compass entry/exit (db_plotter via apply_csv_entry_exit_for_row) ──
#
# CSV headers are turn codes (NT, ST, …). Stored tbl_job_trans rows use compass legs (S/N for NT),
# not the letter-split from the header. Peds columns (NEB, …) are excluded.

TMC_MOVEMENT_TO_ENTRY_EXIT = {
    "NT": {"entry_name": "S", "exit_name": "N"},
    "ST": {"entry_name": "N", "exit_name": "S"},
    "ET": {"entry_name": "W", "exit_name": "E"},
    "WT": {"entry_name": "E", "exit_name": "W"},
    "NL": {"entry_name": "S", "exit_name": "W"},
    "NR": {"entry_name": "S", "exit_name": "E"},
    "SL": {"entry_name": "N", "exit_name": "E"},
    "SR": {"entry_name": "N", "exit_name": "W"},
    "EL": {"entry_name": "W", "exit_name": "N"},
    "ER": {"entry_name": "W", "exit_name": "S"},
    "WL": {"entry_name": "E", "exit_name": "S"},
    "WR": {"entry_name": "E", "exit_name": "N"},
    # U-turns (raw_ingest._movement parity: same approach and departure leg).
    "NU": {"entry_name": "N", "exit_name": "N"},
    "SU": {"entry_name": "S", "exit_name": "S"},
    "EU": {"entry_name": "E", "exit_name": "E"},
    "WU": {"entry_name": "W", "exit_name": "W"},
}

# Back-compat alias (ALG job_trans_store name).
BIKES_MOVEMENT_TO_ENTRY_EXIT = TMC_MOVEMENT_TO_ENTRY_EXIT


def _type_values(row: dict) -> list[str]:
    return [
        str(value or "").strip().upper()
        for value in (row.get("types") or [])
    ]


def _is_bikes_row(row: dict) -> bool:
    """ALG parity: BIKES in types; also BT-BIKES / legacy codes from dim_vehicle_type."""
    for token in _type_values(row):
        if "BIKE" in token:
            return True
    folder = str(row.get("manual_count_folder") or "").strip().upper()
    return folder in ("BIKES", "BIKE")


def _tmc_entry_exit_from_movement(movement: str | None) -> dict[str, str] | None:
    from app.bt.bt_movement_columns import tmc_base_movement

    movement = str(movement or "").strip().upper()
    base = tmc_base_movement(movement) or movement
    return TMC_MOVEMENT_TO_ENTRY_EXIT.get(base)


def _bike_entry_exit_from_movement(movement: str | None) -> dict[str, str] | None:
    return _tmc_entry_exit_from_movement(movement)


def _is_peds_movement_row(row: dict) -> bool:
    from app.bt.bt_movement_columns import is_peds_movement

    movement = str(row.get("movement") or "").strip().upper()
    if is_peds_movement(movement):
        return True
    return any("PED" in token for token in _type_values(row))


def apply_csv_entry_exit_for_row(
    row: dict,
    *,
    object_name: str = "",
) -> tuple[str | None, str | None, str]:
    """
    Manual-count CSV insert:
    - Standard TMC movements (NT, ST, …) use compass legs.
    - Extra-leg movements (E2L2, S2T2, …) keep explicit entry/exit from the column name.

    Peds columns (NEB, ESB, …) keep parse-time entry/exit.
    """
    del object_name  # reserved for future path-specific rules
    movement = str(row.get("movement") or "").strip().upper()
    entry_name = row.get("entry_name")
    exit_name = row.get("exit_name")
    if not _is_peds_movement_row(row):
        from app.bt.bt_movement_columns import parse_manual_count_movement

        parsed = parse_manual_count_movement(movement) or {}
        # Extra-leg columns already encode explicit approach/turn legs.
        if parsed.get("approach_leg") is not None or parsed.get("turn_leg") is not None:
            entry_name = parsed.get("entry_name") or entry_name
            if parsed.get("turn") == "U":
                # U-turn semantics: departure returns to the same approach leg.
                exit_name = entry_name
            else:
                exit_name = parsed.get("exit_name") or exit_name
        else:
            tmc_mapping = _tmc_entry_exit_from_movement(movement)
            if tmc_mapping:
                entry_name = tmc_mapping["entry_name"]
                exit_name = tmc_mapping["exit_name"]
    return entry_name, exit_name, movement

def _clean_payload(payload: Any | None, duplicate_keys: set[str]) -> Any | None:
    if isinstance(payload, str):
        raw = payload.strip()
        if not raw:
            return None
        try:
            decoded = json.loads(raw)
        except (TypeError, ValueError, json.JSONDecodeError):
            return payload
        if not isinstance(decoded, dict):
            return payload
        payload = decoded

    if not isinstance(payload, dict):
        return payload
    cleaned = {key: value for key, value in payload.items() if key not in duplicate_keys}
    return cleaned or None


def _clean_dim_payload(payload: dict | None) -> Any | None:
    return _clean_payload(
        payload,
        {
            "source",
            "capture_date",
            "file_name",
            "parsing_method",
            "parse_date",
            "proj_id",
            "trans_id",
            "parent_trans_id",
            "trans_type",
        },
    )


def _clean_job_payload(payload: Any | None) -> Any | None:
    return _clean_payload(payload, _JOB_TRANS_COLUMN_PAYLOAD_KEYS)


def _text_storage_value(value) -> str | None:
    if value is None:
        return None
    if isinstance(value, str):
        return value
    if isinstance(value, (dict, list)):
        return json_dumps_db(value)
    return str(value)


def _text_copy_value(value) -> str:
    return _text_storage_value(value) or ""


def ensure_project(
    db: Session,
    project_ref: str | UUID | None,
    project_name: str | None = None,
    *,
    created_by: str | None = None,
    parse_project_ref: bool = True,
) -> DimProj | None:
    if not project_ref:
        return None
    if isinstance(project_ref, UUID):
        return db.get(DimProj, project_ref)

    raw_project_ref = str(project_ref).strip()
    project_code = (parse_project_code(raw_project_ref) if parse_project_ref else raw_project_ref) or raw_project_ref
    existing = db.scalars(select(DimProj).where(DimProj.project_code == project_code)).first()
    if existing:
        return existing

    values: dict[str, Any] = {
        "project_code": project_code,
        "status": "active",
        "active_flag": True,
    }
    if created_by:
        values["created_by"] = created_by

    db.execute(
        insert(DimProj)
        .values(**values)
        .on_conflict_do_nothing(index_elements=["project_code"])
    )
    db.flush()
    return db.scalars(select(DimProj).where(DimProj.project_code == project_code)).first()


def sync_project_identity_from_source(db: Session, run: DimJobTrans, object_name: str | None) -> None:
    project_code = parse_project_code(object_name)
    if not project_code or not run.proj_id:
        return

    with db.no_autoflush:
        project = db.scalars(
            select(DimProj)
            .where(DimProj.proj_id == run.proj_id)
        ).first()
    if not project:
        return

    if project.project_code == project_code:
        if run._payload_get("project_code") != project.project_code:
            run._payload_set("project_code", project.project_code)
            db.flush()
        return

    with db.no_autoflush:
        project = db.scalars(
            select(DimProj)
            .where(DimProj.proj_id == run.proj_id)
            .with_for_update()
        ).first()
    if not project:
        return

    changed = False
    if project.project_code == project_code:
        if run._payload_get("project_code") != project.project_code:
            run._payload_set("project_code", project.project_code)
            changed = True
    else:
        existing = db.scalars(
            select(DimProj)
            .where(DimProj.project_code == project_code)
            .with_for_update()
        ).first()
        if existing and existing.proj_id != project.proj_id:
            run.proj_id = existing.proj_id
            project = existing
            changed = True
        else:
            project.project_code = project_code
            changed = True

    if run._payload_get("project_code") != project.project_code:
        run._payload_set("project_code", project.project_code)
        changed = True

    if changed:
        db.flush()


def _zone_code(zone_name: str | None, zone_index: int | None) -> str | None:
    if zone_name is None and zone_index is None:
        return None
    return str(zone_name if zone_name is not None else zone_index)


def ensure_zone(
    db: Session,
    *,
    zone_name: str | None,
    zone_index: int | None,
    zone_type: str = "trj",
) -> DimZone | None:
    zone_code = _zone_code(zone_name, zone_index)
    if not zone_code:
        return None
    existing = db.scalars(
        select(DimZone).where(DimZone.zone_type == zone_type).where(DimZone.zone_code == zone_code)
    ).first()
    if existing:
        return existing
    db.execute(
        insert(DimZone)
        .values(
            zone_code=zone_code,
            zone_name=zone_name,
            zone_type=zone_type,
        )
        .on_conflict_do_nothing(index_elements=["zone_type", "zone_code"])
    )
    db.flush()
    return db.scalars(
        select(DimZone).where(DimZone.zone_type == zone_type).where(DimZone.zone_code == zone_code)
    ).first()


def find_reusable_dim_for_run(
    db: Session,
    *,
    proj_id: UUID,
    source: str,
    object_name: str,
    object_etag: str | None,
    exclude_run_trans_id: UUID | None,
) -> DimJobTrans | None:
    stmt = (
        select(DimJobTrans)
        .where(DimJobTrans.proj_id == proj_id)
        .where(DimJobTrans.source == source)
        .where(DimJobTrans.trans_type == "source_file")
        .where(DimJobTrans.file_name == object_name)
        .where(_ingest_downloaded_filter())
    )
    if object_etag is not None:
        stmt = stmt.where(DimJobTrans.payload["object_etag"].astext == object_etag)
    if exclude_run_trans_id is not None:
        stmt = stmt.where(DimJobTrans.parent_trans_id != exclude_run_trans_id)
    stmt = stmt.order_by(DimJobTrans.created_at.desc()).limit(1)
    return db.scalars(stmt).first()


def find_reusable_dim_for_run_by_etag(
    db: Session,
    *,
    proj_id: UUID,
    source: str,
    object_etag: str,
    exclude_run_trans_id: UUID | None,
) -> DimJobTrans | None:
    stmt = (
        select(DimJobTrans)
        .where(DimJobTrans.proj_id == proj_id)
        .where(DimJobTrans.source == source)
        .where(DimJobTrans.trans_type == "source_file")
        .where(_ingest_downloaded_filter())
        .where(DimJobTrans.payload["object_etag"].astext == object_etag)
    )
    if exclude_run_trans_id is not None:
        stmt = stmt.where(DimJobTrans.parent_trans_id != exclude_run_trans_id)
    stmt = stmt.order_by(DimJobTrans.created_at.desc()).limit(1)
    return db.scalars(stmt).first()


def create_mc_dim_job_trans(
    db: Session,
    *,
    project_ref: str | UUID | None,
    trans_id: UUID | None = None,
    file_name: str | None = None,
    object_etag: str | None = None,
    file_size_bytes: int | None = None,
    capture_date: datetime | None = None,
    parsing_method: str | None = None,
    status: str = "pending",
    error_message: str | None = None,
    payload: dict | None = None,
    created_by: str | None = None,
) -> DimJobTrans:
    """One dim_job_trans row per MetroCount file (source=mc, trans_type=source_file)."""
    from app.metrocount.mc_parse import MC_DIM_JOB_TRANS_SOURCE, MC_DIM_JOB_TRANS_TYPE

    project = ensure_project(db, project_ref, created_by=created_by)
    row = DimJobTrans(
        trans_id=trans_id or uuid.uuid4(),
        parent_trans_id=None,
        trans_type=MC_DIM_JOB_TRANS_TYPE,
        proj_id=project.proj_id if project else None,
        source=MC_DIM_JOB_TRANS_SOURCE,
        capture_date=capture_date,
        file_name=Path(file_name).name if file_name else None,
        parsing_method=parsing_method,
        parse_date=_now() if status in {"downloaded", "reused"} else None,
    )
    row.status = status
    row.error_message = error_message
    row.object_name = file_name
    row.object_etag = object_etag
    row.file_size_bytes = file_size_bytes
    row.created_by = created_by
    if project:
        row._payload_set("project_code", project.project_code)
        row._payload_set("project_name", project.project_code)
    row.payload = {**(row.payload or {}), **(_clean_dim_payload(payload) or {})}
    if status in {"downloaded", "reused"}:
        row._payload_set("ingest_status", status)
    db.add(row)
    db.flush()
    return row


def ensure_mc_loc_id_for_file(
    db: Session,
    *,
    dim: DimJobTrans,
    filename: str | None,
    site_name: str | None = None,
) -> tuple[UUID | None, str | None]:
    """Ensure dim_loc for MetroCount site prefix; return (loc_id, loc_index)."""
    if not dim.proj_id or not filename:
        return None, None
    from app.metrocount.mc_parse import extract_mc_loc_index_from_filename
    from app.bt.bt_persist import ensure_dim_loc_for_metrocount

    loc_index = extract_mc_loc_index_from_filename(filename)
    if not loc_index:
        return None, None
    loc_id_text = ensure_dim_loc_for_metrocount(
        db.connection(),
        proj_id=str(dim.proj_id),
        location_index=loc_index,
        source_file=Path(filename).name if filename else None,
        site_name=site_name,
    )
    if not loc_id_text:
        return None, loc_index
    try:
        return UUID(str(loc_id_text)), loc_index
    except ValueError:
        return None, loc_index


def _dim_loc_index_lock_keys(proj_id: UUID | str, location_index: str) -> tuple[int, int]:
    digest = hashlib.sha256(f"{proj_id}:{location_index}".encode("utf-8")).digest()

    def _signed_int32(raw: bytes) -> int:
        value = int.from_bytes(raw, byteorder="big", signed=False)
        return value - 2**32 if value >= 2**31 else value

    return _signed_int32(digest[:4]), _signed_int32(digest[4:8])


def _acquire_trj_dim_loc_lock(db: Session, *, proj_id: UUID | str, location_index: str) -> None:
    if _dialect_name(db) != "postgresql":
        return
    key1, key2 = _dim_loc_index_lock_keys(proj_id, location_index)
    db.execute(
        text("SELECT pg_advisory_xact_lock(:key1, :key2)"),
        {"key1": key1, "key2": key2},
    )


def ensure_trj_loc_id(
    db: Session,
    *,
    project_ref: str | UUID | None,
    location_index: str,
) -> UUID | None:
    """Ensure the TRJ location index exists in dim_loc and return its loc_id."""
    project = ensure_project(db, project_ref)
    location_index = str(location_index or "").strip()
    if not project or not location_index:
        return None

    _acquire_trj_dim_loc_lock(db, proj_id=project.proj_id, location_index=location_index)

    stmt = (
        select(DimLoc)
        .where(DimLoc.proj_id == project.proj_id)
        .where(func.lower(DimLoc.loc_index) == location_index.lower())
        .order_by(DimLoc.created_at.asc())
        .limit(1)
    )
    existing = db.scalars(stmt).first()
    if existing:
        return existing.loc_id

    row = DimLoc(
        proj_id=project.proj_id,
        loc_index=location_index,
        loc_city=None,
        loc_county=None,
        loc_street_ns=None,
        loc_street_ew=None,
        payload=None,
    )
    db.add(row)
    db.flush()
    return row.loc_id


def create_dim_job_trans(
    db: Session,
    *,
    run: DimJobTrans,
    source: str,
    object_name: str,
    object_etag: str | None,
    file_size_bytes: int | None,
    capture_date: datetime | None,
    parsing_method: str,
    status: str = "pending",
    error_message: str | None = None,
    payload: dict | None = None,
    sync_project_from_source: bool = True,
) -> DimJobTrans:
    ensure_project(db, run.proj_id)
    if sync_project_from_source:
        sync_project_identity_from_source(db, run, object_name)
    row = DimJobTrans(
        trans_id=uuid.uuid4(),
        parent_trans_id=run.trans_id,
        trans_type="source_file",
        proj_id=run.proj_id,
        source=source,
        capture_date=capture_date,
        file_name=Path(object_name).name if object_name else None,
        parsing_method=parsing_method,
        parse_date=_now() if status in {"downloaded", "reused"} else None,
    )
    row.status = status
    row.error_message = error_message
    row.object_name = object_name
    row.object_etag = object_etag
    row.file_size_bytes = file_size_bytes
    row.created_by = run.created_by if run else None
    row._payload_set("project_code", run.project_code)
    row._payload_set("project_name", run.project_name)
    row.payload = {**(row.payload or {}), **(_clean_dim_payload(payload) or {})}
    db.add(row)
    db.flush()
    return row


def create_processing_run(
    db: Session,
    *,
    project_ref: str | UUID | None,
    source: str,
    payload: dict | None = None,
    created_by: str | None = None,
) -> DimJobTrans:
    project = ensure_project(db, project_ref, created_by=created_by)
    row = DimJobTrans(
        trans_id=uuid.uuid4(),
        parent_trans_id=None,
        trans_type="process_run",
        proj_id=project.proj_id if project else None,
        source=source,
        parse_date=_now(),
        payload=_clean_dim_payload(payload),
        created_by=created_by,
    )
    if project:
        row._payload_set("project_code", project.project_code)
        row._payload_set("project_name", project.project_code)
    db.add(row)
    db.flush()
    return row


def stored_metrocount_file_hash(row: Any) -> str:
    """Read MetroCount source-file hash from dim_job_trans payload (file_hash preferred)."""
    if hasattr(row, "_payload_get"):
        return str(
            row._payload_get("file_hash")
            or row._payload_get("content_hash")
            or row._payload_get("object_etag")
            or ""
        ).strip().lower()

    payload = getattr(row, "payload", None) or {}
    if isinstance(payload, str):
        try:
            payload = json.loads(payload)
        except json.JSONDecodeError:
            payload = {}
    if not isinstance(payload, dict):
        payload = {}

    return str(
        payload.get("file_hash")
        or payload.get("content_hash")
        or payload.get("object_etag")
        or ""
    ).strip().lower()


def get_dim_job_trans_by_trans_id(db: Session, trans_id: UUID | str) -> DimJobTrans | None:
    uid = trans_id if isinstance(trans_id, UUID) else UUID(str(trans_id))
    return db.scalars(
        select(DimJobTrans).where(DimJobTrans.trans_id == uid).limit(1)
    ).first()


def find_existing_source_by_hash(
    db: Session,
    *,
    proj_id: UUID | None,
    source: str | Collection[str],
    content_hash: str,
    exclude_trans_id: UUID | str | None = None,
) -> DimJobTrans | None:
    stmt = (
        select(DimJobTrans)
        .where(_match_dim_source(source))
        .where(DimJobTrans.trans_type == "source_file")
        .where(_ingest_downloaded_filter())
        .where(
            or_(
                func.lower(DimJobTrans.payload["file_hash"].astext) == content_hash.lower(),
                func.lower(DimJobTrans.payload["content_hash"].astext) == content_hash.lower(),
                func.lower(DimJobTrans.payload["object_etag"].astext) == content_hash.lower(),
            )
        )
        .order_by(DimJobTrans.created_at.desc())
        .limit(1)
    )
    if proj_id is not None:
        stmt = stmt.where(DimJobTrans.proj_id == proj_id)
    if exclude_trans_id is not None:
        exclude_uid = (
            exclude_trans_id
            if isinstance(exclude_trans_id, UUID)
            else UUID(str(exclude_trans_id))
        )
        stmt = stmt.where(DimJobTrans.trans_id != exclude_uid)
    return db.scalars(stmt).first()


def find_existing_sources_by_hashes(
    db: Session,
    *,
    source: str | Collection[str],
    content_hashes: list[str],
) -> list[DimJobTrans]:
    """Find prior downloaded source files by raw-content hash, across all projects.

    Matching on the file's sha256 content hash is independent of filename or
    project resolution, so a previously uploaded file is detected even when its
    name carries a movement/direction suffix or the project ID was typed
    differently. New rows store the hash as payload.content_hash; older rows may
    only have it as payload.object_etag. Returns newest-first; callers pick the
    latest per hash.
    """
    cleaned = [str(h).strip().lower() for h in (content_hashes or []) if str(h).strip()]
    if not cleaned:
        return []

    stmt = (
        select(DimJobTrans)
        .where(_match_dim_source(source))
        .where(DimJobTrans.trans_type == "source_file")
        .where(_ingest_downloaded_filter())
        .where(
            or_(
                func.lower(DimJobTrans.payload["file_hash"].astext).in_(cleaned),
                func.lower(DimJobTrans.payload["content_hash"].astext).in_(cleaned),
                func.lower(DimJobTrans.payload["object_etag"].astext).in_(cleaned),
            )
        )
        .order_by(DimJobTrans.created_at.desc())
    )
    return list(db.scalars(stmt).all())


def find_existing_source_by_filename(
    db: Session,
    *,
    proj_id: UUID | None,
    source: str | Collection[str],
    file_name: str,
    exclude_trans_id: UUID | str | None = None,
) -> DimJobTrans | None:
    rows = find_existing_sources_by_filenames(
        db,
        proj_id=proj_id,
        source=source,
        file_names=[file_name],
    )
    if exclude_trans_id is not None:
        exclude_uid = (
            exclude_trans_id
            if isinstance(exclude_trans_id, UUID)
            else UUID(str(exclude_trans_id))
        )
        rows = [row for row in rows if row.trans_id != exclude_uid]
    return rows[0] if rows else None


def delete_tbl_job_trans_for_dim(db: Session, dim: DimJobTrans) -> int:
    """Delete fact rows for a dim header; tbl_trans_object cascades via job_txn_id FK."""
    deleted = (
        db.query(JobTrans)
        .filter(JobTrans.trans_id == dim.trans_id)
        .delete(synchronize_session=False)
    )
    return int(deleted or 0)


def find_existing_sources_by_filenames(
    db: Session,
    *,
    proj_id: UUID | None,
    source: str | Collection[str],
    file_names: list[str],
) -> list[DimJobTrans]:
    cleaned = [str(name).strip() for name in (file_names or []) if str(name).strip()]
    if proj_id is None or not cleaned:
        return []

    lowered = [name.lower() for name in cleaned]
    stmt = (
        select(DimJobTrans)
        .where(DimJobTrans.proj_id == proj_id)
        .where(_match_dim_source(source))
        .where(DimJobTrans.trans_type == "source_file")
        .where(_ingest_downloaded_filter())
        .where(func.lower(DimJobTrans.file_name).in_(lowered))
        .order_by(DimJobTrans.created_at.desc())
    )
    return list(db.scalars(stmt).all())


def find_existing_sources_by_filenames_global(
    db: Session,
    *,
    source: str | Collection[str],
    file_names: list[str],
) -> list[DimJobTrans]:
    """Find prior downloaded source files by filename across **all** projects.

    Used as a fallback when no project reference can be derived from the
    filename (e.g. the file has no numeric project-ID prefix). This ensures
    the "existing file" modal still fires for any previously uploaded file
    whose name matches, regardless of which project it was stored under.
    Returns newest-first; callers pick the latest per name.
    """
    cleaned = [str(name).strip() for name in (file_names or []) if str(name).strip()]
    if not cleaned:
        return []

    lowered = [name.lower() for name in cleaned]
    stmt = (
        select(DimJobTrans)
        .where(_match_dim_source(source))
        .where(DimJobTrans.trans_type == "source_file")
        .where(_ingest_downloaded_filter())
        .where(func.lower(DimJobTrans.file_name).in_(lowered))
        .order_by(DimJobTrans.created_at.desc())
    )
    return list(db.scalars(stmt).all())


def find_source_dim_for_run(db: Session, *, run_trans_id: UUID) -> DimJobTrans | None:
    stmt = (
        select(DimJobTrans)
        .where(DimJobTrans.parent_trans_id == run_trans_id)
        .where(DimJobTrans.trans_type == "source_file")
        .order_by(DimJobTrans.created_at.desc())
        .limit(1)
    )
    return db.scalars(stmt).first()


def _is_bike_type_token(token: str) -> bool:
    token = str(token or "").strip().upper()
    return token in {"BIKE", "BIKES", "BT-BIKES", "BICYCLE", "BICYCLES"} or "BIKE" in token


def _resolve_vehicle_type_fields(
    db: Session,
    row: dict,
    *,
    object_name: str | None,
    resolver: VehicleTypeResolver | None = None,
    include_vehicle_type_id: bool = True,
) -> tuple[str | None, str | None, dict[str, str]]:
    active = resolver
    if active is None:
        active = VehicleTypeResolver(db)
        active.set_default_from_object_name(object_name or "")

    raw_tokens = type_tokens(row.get("types"))
    if len(raw_tokens) > 1:
        canonical_tokens: list[str] = []
        vehicle_type_ids_by_type: dict[str, str] = {}

        tokens_to_resolve = ["BIKE"] if any(_is_bike_type_token(token) for token in raw_tokens) else raw_tokens
        for token in tokens_to_resolve:
            row_types, vehicle_type_id = active.resolve(
                {**row, "types": [token]},
                object_name=object_name,
            )
            resolved_tokens = type_tokens(row_types) or [str(token).strip().upper()]
            for resolved_token in resolved_tokens:
                if resolved_token not in canonical_tokens:
                    canonical_tokens.append(resolved_token)
                if include_vehicle_type_id and vehicle_type_id and len(resolved_tokens) == 1:
                    vehicle_type_ids_by_type[resolved_token.upper()] = str(vehicle_type_id)

        return _text_storage_value(canonical_tokens), None, vehicle_type_ids_by_type

    row_types, vehicle_type_id = active.resolve(row, object_name=object_name)
    types_value = _text_storage_value(row_types if row_types is not None else row.get("types"))
    return types_value, str(vehicle_type_id) if include_vehicle_type_id and vehicle_type_id else None, {}


def _trj_row_mapping(
    *,
    db: Session,
    dim: DimJobTrans,
    row: dict,
    loc_id: UUID | None = None,
    resolver: VehicleTypeResolver | None = None,
) -> dict:
    types_value, vehicle_type_id, vehicle_type_ids_by_type = _resolve_vehicle_type_fields(
        db,
        row,
        object_name=getattr(dim, "file_name", None),
        resolver=resolver,
        include_vehicle_type_id=False,
    )
    return {
        "id": uuid.uuid4(),
        "trans_id": dim.trans_id,
        "loc_id": loc_id,
        "created_by": dim.created_by,
        "zone_index": row.get("zone_index"),
        "trajectory_index": row.get("trajectory_index"),
        "sequence_index": row.get("sequence_index"),
        "start_frame": row.get("start_frame"),
        "end_frame": row.get("end_frame"),
        "entry_name": row.get("entry_name"),
        "exit_name": row.get("exit_name"),
        "types": types_value,
        "vehicle_type_id": vehicle_type_id,
        "vehicle_type_ids_by_type": vehicle_type_ids_by_type,
        "speed": row.get("speed"),
        "lane": row.get("lane"),
        "track_points_count": row.get("track_points_count"),
        "wheel_records_count": row.get("wheel_records_count"),
        "confidence_values": _text_storage_value(row.get("confidence_values")),
        "interval_start": row.get("interval_start"),
        "movement": row.get("movement"),
        "count_value": 1,
        "payload": _text_storage_value(_clean_job_payload(row.get("payload"))),
    }


def _trj_bulk_mappings(
    *,
    db: Session,
    dim: DimJobTrans,
    rows: list[dict],
    loc_id: UUID | None = None,
) -> list[dict]:
    resolver = VehicleTypeResolver(db)
    resolver.set_default_from_object_name(getattr(dim, "file_name", None) or "")
    return [
        _trj_row_mapping(db=db, dim=dim, row=row, loc_id=loc_id, resolver=resolver)
        for row in rows
    ]


def _trj_tbl_job_trans_mappings(mappings: list[dict]) -> list[dict]:
    strip_keys = _TRJ_TRANS_OBJECT_FIELDS | {"job_txn_id"}
    return [
        {key: value for key, value in row.items() if key not in strip_keys}
        for row in mappings
    ]


def _datetime_copy_value(value) -> str:
    return value.isoformat() if value else ""


def _insert_trj_with_copy(db: Session, mappings: list[dict]) -> int:
    if not mappings:
        return 0
    bind = db.get_bind()
    if bind.dialect.name != "postgresql":
        return 0

    raw_conn = db.connection().connection
    if not hasattr(raw_conn, "cursor"):
        return 0

    inserted = 0
    copy_sql = (
        "COPY tbl_job_trans "
        "(job_txn_id, trans_id, loc_id, created_by, zone_index, trajectory_index, sequence_index, start_frame, end_frame, "
        "lane, track_points_count, wheel_records_count, interval_start, payload) "
        "FROM STDIN WITH (FORMAT csv, NULL '', QUOTE '\"', ESCAPE '\"')"
    )

    for start in range(0, len(mappings), _TRJ_COPY_INSERT_CHUNK_SIZE):
        chunk = mappings[start : start + _TRJ_COPY_INSERT_CHUNK_SIZE]
        buffer = build_pg_copy_csv_buffer(
            [
                [
                    str(row["id"]),
                    str(row["trans_id"]),
                    str(row["loc_id"]) if row.get("loc_id") else "",
                    row.get("created_by") or "",
                    row.get("zone_index") if row.get("zone_index") is not None else "",
                    row.get("trajectory_index") if row.get("trajectory_index") is not None else "",
                    row.get("sequence_index") if row.get("sequence_index") is not None else "",
                    row.get("start_frame") if row.get("start_frame") is not None else "",
                    row.get("end_frame") if row.get("end_frame") is not None else "",
                    row.get("lane") if row.get("lane") is not None else "",
                    row.get("track_points_count") if row.get("track_points_count") is not None else "",
                    row.get("wheel_records_count") if row.get("wheel_records_count") is not None else "",
                    _datetime_copy_value(row.get("interval_start")),
                    _text_copy_value(row.get("payload")),
                ]
                for row in chunk
            ]
        )

        cursor = raw_conn.cursor()
        try:
            if not hasattr(cursor, "copy_expert"):
                return 0
            cursor.copy_expert(copy_sql, buffer)
        finally:
            cursor.close()
        inserted += len(chunk)
    return inserted


def _insert_trj_with_bulk_mappings(db: Session, mappings: list[dict]) -> int:
    if not mappings:
        return 0
    tbl_mappings = _trj_tbl_job_trans_mappings(mappings)
    for start in range(0, len(mappings), _TRJ_BULK_INSERT_CHUNK_SIZE):
        chunk = tbl_mappings[start : start + _TRJ_BULK_INSERT_CHUNK_SIZE]
        db.bulk_insert_mappings(JobTrans, chunk)
    return len(mappings)


def insert_trj_transactions(
    db: Session,
    *,
    dim: DimJobTrans,
    rows: list[dict],
    loc_id: UUID | None = None,
) -> int:
    if not rows:
        return 0
    mappings = _trj_bulk_mappings(db=db, dim=dim, rows=rows, loc_id=loc_id)
    inserted = _insert_trj_with_copy(db, mappings)
    if inserted == len(mappings):
        insert_trans_object_mappings(db, mappings)
        return inserted

    inserted = _insert_trj_with_bulk_mappings(db, mappings)
    insert_trans_object_mappings(db, mappings)
    return inserted


def insert_trj_transaction_groups(
    db: Session,
    *,
    row_groups: list[tuple[DimJobTrans, list[dict], UUID | None]],
) -> int:
    mappings: list[dict] = []
    for dim, rows, loc_id in row_groups:
        if rows:
            mappings.extend(_trj_bulk_mappings(db=db, dim=dim, rows=rows, loc_id=loc_id))
    if not mappings:
        return 0

    inserted = _insert_trj_with_copy(db, mappings)
    if inserted == len(mappings):
        insert_trans_object_mappings(db, mappings)
        return inserted

    inserted = _insert_trj_with_bulk_mappings(db, mappings)
    insert_trans_object_mappings(db, mappings)
    return inserted


def insert_mc_txt_transactions(
    db: Session,
    *,
    dim: DimJobTrans,
    rows: list[dict],
    loc_id: UUID | None = None,
) -> int:
    return insert_mc_txt_transactions_bulk(db, row_groups=[(dim, rows, loc_id)])


def _mc_row_mapping(
    *,
    db: Session,
    dim: DimJobTrans,
    row: dict,
    sequence_index: int,
    loc_id: UUID | None = None,
    resolver: VehicleTypeResolver | None = None,
) -> dict:
    types_value, vehicle_type_id, vehicle_type_ids_by_type = _resolve_vehicle_type_fields(
        db,
        row,
        object_name=getattr(dim, "file_name", None),
        resolver=resolver,
    )
    return {
        "id": uuid.uuid4(),
        "trans_id": dim.trans_id,
        "loc_id": loc_id,
        "created_by": dim.created_by,
        "sequence_index": sequence_index,
        "interval_start": row.get("interval_start"),
        "movement": row.get("movement"),
        "entry_name": row.get("entry_name"),
        "exit_name": row.get("exit_name"),
        "types": types_value,
        "vehicle_type_id": vehicle_type_id,
        "vehicle_type_ids_by_type": vehicle_type_ids_by_type,
        "lane": row.get("lane"),
        "count_value": row.get("count_value"),
        "payload": _text_storage_value(_clean_job_payload(row.get("payload"))),
    }


def _mc_bulk_mappings(
    db: Session,
    row_groups: list[tuple[DimJobTrans, list[dict], UUID | None]],
) -> list[dict]:
    mappings: list[dict] = []
    for dim, rows, loc_id in row_groups:
        resolver = VehicleTypeResolver(db)
        resolver.set_default_from_object_name(getattr(dim, "file_name", None) or "")
        for idx, row in enumerate(rows):
            mappings.append(
                _mc_row_mapping(
                    db=db,
                    dim=dim,
                    row=row,
                    sequence_index=idx,
                    loc_id=loc_id,
                    resolver=resolver,
                )
            )
    return mappings


def _mc_tbl_job_trans_mappings(mappings: list[dict]) -> list[dict]:
    strip_keys = _MC_TRANS_OBJECT_FIELDS | {"job_txn_id"}
    return [
        {key: value for key, value in row.items() if key not in strip_keys}
        for row in mappings
    ]


def _insert_mc_with_copy(db: Session, mappings: list[dict]) -> int:
    if not mappings:
        return 0
    bind = db.get_bind()
    if bind.dialect.name != "postgresql":
        return 0

    raw_conn = db.connection().connection
    if not hasattr(raw_conn, "cursor"):
        return 0

    inserted = 0
    copy_sql = (
        "COPY tbl_job_trans "
        "(job_txn_id, trans_id, loc_id, created_by, sequence_index, interval_start, lane, payload) "
        "FROM STDIN WITH (FORMAT csv, NULL '', QUOTE '\"', ESCAPE '\"')"
    )

    tbl_mappings = _mc_tbl_job_trans_mappings(mappings)
    for start in range(0, len(tbl_mappings), _MC_COPY_INSERT_CHUNK_SIZE):
        chunk = tbl_mappings[start : start + _MC_COPY_INSERT_CHUNK_SIZE]
        buffer = build_pg_copy_csv_buffer(
            [
                [
                    str(row["id"]),
                    str(row["trans_id"]),
                    str(row["loc_id"]) if row.get("loc_id") else "",
                    row.get("created_by") or "",
                    row.get("sequence_index"),
                    interval_start.isoformat() if interval_start else "",
                    row.get("lane") if row.get("lane") is not None else "",
                    _text_copy_value(row.get("payload")),
                ]
                for row in chunk
                for interval_start in [row.get("interval_start")]
            ]
        )

        cursor = raw_conn.cursor()
        try:
            cursor.copy_expert(copy_sql, buffer)
        finally:
            cursor.close()
        inserted += len(chunk)
    return inserted


def _insert_mc_with_bulk_mappings(db: Session, mappings: list[dict]) -> int:
    if not mappings:
        return 0
    tbl_mappings = _mc_tbl_job_trans_mappings(mappings)
    for start in range(0, len(tbl_mappings), _MC_COPY_INSERT_CHUNK_SIZE):
        chunk = tbl_mappings[start : start + _MC_COPY_INSERT_CHUNK_SIZE]
        db.bulk_insert_mappings(JobTrans, chunk)
    return len(mappings)


def insert_mc_txt_transactions_bulk(
    db: Session,
    *,
    row_groups: list[tuple[DimJobTrans, list[dict], UUID | None] | tuple[DimJobTrans, list[dict]]],
) -> int:
    normalized_groups: list[tuple[DimJobTrans, list[dict], UUID | None]] = []
    for group in row_groups:
        if len(group) == 3:
            normalized_groups.append(group)
        else:
            dim, rows = group
            loc_id, _ = ensure_mc_loc_id_for_file(db, dim=dim, filename=dim.file_name or dim.object_name)
            normalized_groups.append((dim, rows, loc_id))
    mappings = _mc_bulk_mappings(db, normalized_groups)
    if not mappings:
        return 0

    inserted = _insert_mc_with_copy(db, mappings)
    if inserted == len(mappings):
        insert_metrocount_trans_objects(db, mappings)
        return inserted

    inserted = _insert_mc_with_bulk_mappings(db, mappings)
    insert_metrocount_trans_objects(db, mappings)
    return inserted


# ── BT manual-count CSV (same pattern as TRJ / MetroCount) ───────────────────

_BT_TRANS_OBJECT_FIELDS = _TRJ_TRANS_OBJECT_FIELDS


def _bt_movement_fallback(entry_name: str | None, exit_name: str | None) -> str | None:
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


def _ensure_bt_row_ids(batch: list[dict[str, Any]]) -> None:
    for row in batch:
        if not row.get("id"):
            row["id"] = str(uuid.uuid4())


def _bt_row_mapping(
    *,
    target: Any,
    trans_id: str,
    loc_id: str | None,
    row: dict[str, Any],
    sequence_index: int,
    object_name: str,
    created_by: str | None,
    resolver: VehicleTypeResolver,
) -> dict[str, Any]:
    from app.bt.bt_parse import prepare_csv_row_for_insert

    row_types, vehicle_type_id = resolver.resolve(row, object_name=object_name)
    prepared = prepare_csv_row_for_insert(
        row,
        resolved_types=row_types,
        object_name=object_name,
    )
    return {
        "trans_id": trans_id,
        "loc_id": loc_id,
        "vehicle_type_id": vehicle_type_id,
        "seq_idx": sequence_index,
        "start_frame": prepared.get("start_frame"),
        "end_frame": prepared.get("end_frame"),
        "entry_name": prepared.get("entry_name"),
        "exit_name": prepared.get("exit_name"),
        "types": json_dumps_db(row_types) if row_types else None,
        "interval_start": prepared.get("interval_start"),
        "movement": prepared.get("movement")
        or _bt_movement_fallback(prepared.get("entry_name"), prepared.get("exit_name")),
        "count_value": prepared.get("count_value"),
        "payload": json_dumps_db(prepared.get("payload")) if prepared.get("payload") else None,
        "created_by": created_by,
    }


def build_bt_csv_mappings(
    target: Any,
    *,
    trans_id: str,
    loc_id: str | None,
    rows: list[dict[str, Any]],
    object_name: str,
    created_by: str | None = None,
    resolver: VehicleTypeResolver | None = None,
) -> list[dict[str, Any]]:
    """Build tbl_job_trans-ready rows for one parsed BT CSV file."""
    if resolver is None:
        resolver = VehicleTypeResolver(target, auto_register_bt_csv=True)
    resolver.set_default_from_object_name(object_name)
    return [
        _bt_row_mapping(
            target=target,
            trans_id=trans_id,
            loc_id=loc_id,
            row=row,
            sequence_index=idx,
            object_name=object_name,
            created_by=created_by,
            resolver=resolver,
        )
        for idx, row in enumerate(rows)
    ]


def _insert_bt_with_copy(target: Any, batch: list[dict[str, Any]]) -> int:
    if not batch or _dialect_name(target) != "postgresql":
        return 0
    raw_conn = _raw_connection(target)
    if raw_conn is None:
        return 0

    copy_sql = (
        "COPY tbl_job_trans "
        "(job_txn_id, trans_id, loc_id, created_by, sequence_index, "
        "start_frame, end_frame, interval_start, payload) "
        "FROM STDIN WITH (FORMAT csv, NULL '', QUOTE '\"', ESCAPE '\"')"
    )
    inserted = 0
    for start in range(0, len(batch), _BT_COPY_INSERT_CHUNK_SIZE):
        chunk = batch[start : start + _BT_COPY_INSERT_CHUNK_SIZE]
        buffer = build_pg_copy_csv_buffer(
            [
                [
                    str(row["id"]),
                    str(row["trans_id"]),
                    str(row["loc_id"]) if row.get("loc_id") else "",
                    row.get("created_by") or "",
                    row.get("seq_idx"),
                    row.get("start_frame") if row.get("start_frame") is not None else "",
                    row.get("end_frame") if row.get("end_frame") is not None else "",
                    interval_start.isoformat() if interval_start else "",
                    row.get("payload") or "",
                ]
                for row in chunk
                for interval_start in [row.get("interval_start")]
            ]
        )
        cursor = raw_conn.cursor()
        try:
            if not hasattr(cursor, "copy_expert"):
                return 0
            cursor.copy_expert(copy_sql, buffer)
        finally:
            cursor.close()
        inserted += len(chunk)
    return inserted


def _insert_bt_with_execute(target: Any, batch: list[dict[str, Any]]) -> int:
    if not batch or not hasattr(target, "execute"):
        return 0
    target.execute(
        text("""
            INSERT INTO tbl_job_trans (
                job_txn_id, trans_id, loc_id, sequence_index,
                start_frame, end_frame,
                interval_start, payload, created_by
            ) VALUES (
                CAST(:id AS uuid),
                CAST(:trans_id AS uuid),
                CAST(:loc_id AS uuid),
                :seq_idx,
                :start_frame,
                :end_frame,
                :interval_start,
                CAST(:payload AS jsonb),
                :created_by
            )
        """),
        batch,
    )
    return len(batch)


def insert_bt_csv_transactions_batch(target: Any, batch: list[dict[str, Any]]) -> int:
    """Insert pre-built BT CSV rows into tbl_job_trans + tbl_trans_object."""
    if not batch:
        return 0
    _ensure_bt_row_ids(batch)
    inserted = _insert_bt_with_copy(target, batch)
    if inserted == len(batch):
        insert_trans_object_mappings(target, batch)
        return inserted

    if inserted > 0:
        remainder = batch[inserted:]
        if remainder:
            _insert_bt_with_execute(target, remainder)
        insert_trans_object_mappings(target, batch)
        return len(batch)

    inserted = _insert_bt_with_execute(target, batch)
    insert_trans_object_mappings(target, batch)
    return inserted


def insert_bt_csv_transactions(
    target: Any,
    *,
    trans_id: str,
    loc_id: str | None,
    rows: list[dict[str, Any]],
    object_name: str,
    created_by: str | None = None,
) -> int:
    """Parse-ready BT row dicts → mappings → tbl_job_trans + trans_object (single file)."""
    batch = build_bt_csv_mappings(
        target,
        trans_id=trans_id,
        loc_id=loc_id,
        rows=rows,
        object_name=object_name,
        created_by=created_by,
    )
    return insert_bt_csv_transactions_batch(target, batch)


def insert_bt_csv_transactions_bulk(
    target: Any,
    *,
    groups: list[tuple[str, str | None, list[dict[str, Any]], str]],
    created_by: str | None = None,
) -> int:
    """Bulk BT CSV plot: merge many files into one COPY (MetroCount bulk pattern)."""
    batch: list[dict[str, Any]] = []
    for trans_id, loc_id, rows, object_name in groups:
        if rows:
            batch.extend(
                build_bt_csv_mappings(
                    target,
                    trans_id=trans_id,
                    loc_id=loc_id,
                    rows=rows,
                    object_name=object_name,
                    created_by=created_by,
                )
            )
    return insert_bt_csv_transactions_batch(target, batch)
