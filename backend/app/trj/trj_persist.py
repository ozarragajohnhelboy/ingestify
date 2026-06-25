"""TRJ persistence — DB writes only (no file parsing)."""
from __future__ import annotations

from typing import Any

from sqlalchemy.orm import Session

from app.models.db import DimJobTrans
from app.models.upload.records import UploadJobTrans
from app.services import job_trans_store
from app.trj.trj_parse import _parse_start_datetime_from_object_name as parse_start_datetime_from_object_name
from app.trj.trj_records import trj_row_to_upload, upload_to_trj_row


def persist_trj_file_rows(
    session: Any,
    *,
    run: Any,
    object_name: Any,
    source: dict,
    capture_date: Any,
    rows: list[UploadJobTrans],
    loc_id: Any = None,
) -> Any:
    """Create per-file dim_job_trans and bulk-insert parsed trajectory rows."""
    dim_file = job_trans_store.create_dim_job_trans(
        session,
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
    job_trans_store.insert_trj_transactions(
        session,
        dim=dim_file,
        rows=[upload_to_trj_row(txn) for txn in rows],
        loc_id=loc_id,
    )
    return dim_file


def write_parsed_trj_batch(
    db: Session,
    *,
    run: DimJobTrans,
    parsed_files: list[Any],
    loc_id: Any = None,
) -> int:
    """Bulk-persist a batch of already-parsed TRJ files (_TrjParsedFileResult)."""
    row_groups: list[tuple[DimJobTrans, list[dict], Any]] = []
    for parsed in parsed_files:
        transactions: list[UploadJobTrans] = list(getattr(parsed, "transactions", None) or [])
        if not transactions and getattr(parsed, "rows", None):
            transactions = [trj_row_to_upload(row) for row in parsed.rows]
        capture_date = parse_start_datetime_from_object_name(parsed.object_name)
        dim = job_trans_store.create_dim_job_trans(
            db,
            run=run,
            source="trj",
            object_name=parsed.object_name,
            object_etag=parsed.source.get("object_etag"),
            file_size_bytes=parsed.source.get("file_size_bytes"),
            capture_date=capture_date,
            parsing_method="trj_cbor_json_parser",
            status="downloaded",
            payload={"trajectory_count": len(transactions)},
            sync_project_from_source=False,
        )
        row_groups.append(
            (
                dim,
                [upload_to_trj_row(txn) for txn in transactions],
                loc_id,
            )
        )
    return job_trans_store.insert_trj_transaction_groups(db, row_groups=row_groups)
