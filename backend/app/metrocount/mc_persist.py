"""MetroCount persistence — DB writes only (no file parsing)."""
from __future__ import annotations

from datetime import datetime, timezone
from pathlib import Path

from sqlalchemy.orm import Session

from app.metrocount.mc_parse import normalize_mc_transactions
from app.metrocount.mc_records import upload_to_mc_row
from app.models.db import DimJobTrans
from app.services import job_trans_store


def ingest_mc_txt_rows(
    db: Session,
    *,
    dim: DimJobTrans,
    source: dict,
    parsed: dict,
    movement_override: str | None = None,
) -> int:
    """Persist parsed MetroCount volume rows (normalize -> ensure loc -> insert)."""
    object_name = source.get("object_name") or parsed.get("source_file")
    dim.file_name = Path(object_name).name if object_name else dim.file_name
    dim.object_name = object_name
    dim.object_etag = source.get("object_etag")
    dim.file_size_bytes = source.get("file_size_bytes")
    dim.capture_date = parsed.get("filter_start")
    dim.parsing_method = "metrocount_txt_volume"
    dim.status = "downloaded"
    dim.parse_date = datetime.now(timezone.utc)

    normalized = normalize_mc_transactions(
        {**parsed, "kind": "volume", "source_file": object_name},
        class_movement_override=movement_override,
    )

    site_name = parsed.get("site_name") or Path(object_name or "").stem
    loc_id, _ = job_trans_store.ensure_mc_loc_id_for_file(
        db, dim=dim, filename=object_name or "", site_name=site_name
    )
    if loc_id:
        dim._payload_set("loc_id", str(loc_id))
    return job_trans_store.insert_mc_txt_transactions(
        db,
        dim=dim,
        rows=[upload_to_mc_row(txn) for txn in normalized],
        loc_id=loc_id,
    )


def ingest_mc_class_txt_rows(
    db: Session,
    *,
    dim: DimJobTrans,
    source: dict,
    parsed: dict,
    class_movement_pair: str | None = None,
    class_movement_override: str | None = None,
) -> int:
    """Persist parsed MetroCount class rows (normalize -> ensure loc -> insert)."""
    object_name = source.get("object_name") or parsed.get("source_file")
    site_name = parsed.get("site_name") or Path(object_name).stem
    capture_date = parsed.get("rows", [{}])[0].get("interval_start") if parsed.get("rows") else None
    dim.file_name = Path(object_name).name if object_name else dim.file_name
    dim.object_name = object_name
    dim.object_etag = source.get("object_etag")
    dim.file_size_bytes = source.get("file_size_bytes")
    dim.capture_date = capture_date
    dim.parsing_method = "metrocount_txt_class"
    dim.status = "downloaded"
    dim.parse_date = datetime.now(timezone.utc)

    normalized = normalize_mc_transactions(
        {**parsed, "kind": "class", "site_name": site_name, "source_file": object_name},
        class_movement_pair=class_movement_pair,
        class_movement_override=class_movement_override,
    )

    loc_id, _ = job_trans_store.ensure_mc_loc_id_for_file(
        db, dim=dim, filename=object_name or "", site_name=site_name
    )
    if loc_id:
        dim._payload_set("loc_id", str(loc_id))
    return job_trans_store.insert_mc_txt_transactions(
        db,
        dim=dim,
        rows=[upload_to_mc_row(txn) for txn in normalized],
        loc_id=loc_id,
    )
