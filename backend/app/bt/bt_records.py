"""BT-specific adapters between row dicts and the shared upload records."""
from __future__ import annotations

from typing import Any

from app.models.upload.records import UploadJobTrans, UploadTransObject


def bt_row_to_upload(row: dict[str, Any]) -> UploadJobTrans:
    """Build an ``UploadJobTrans`` from a BT parser row dict."""
    return UploadJobTrans(
        interval_start=row.get("interval_start"),
        sequence_index=(
            row.get("seq_idx") if row.get("seq_idx") is not None else row.get("sequence_index")
        ),
        start_frame=row.get("start_frame"),
        end_frame=row.get("end_frame"),
        payload=row.get("payload"),
        trans_objects=[
            UploadTransObject(
                entry_name=row.get("entry_name"),
                exit_name=row.get("exit_name"),
                movement=row.get("movement"),
                types=row.get("types"),
                count_value=row.get("count_value"),
            )
        ],
    )


def upload_to_bt_row(txn: UploadJobTrans) -> dict[str, Any]:
    """Serialize an ``UploadJobTrans`` back to a BT persistence row dict."""
    primary = txn.trans_objects[0] if txn.trans_objects else None
    return {
        "interval_start": txn.interval_start,
        "sequence_index": txn.sequence_index,
        "start_frame": txn.start_frame,
        "end_frame": txn.end_frame,
        "payload": txn.payload,
        "entry_name": primary.entry_name if primary else txn.entry_name,
        "exit_name": primary.exit_name if primary else txn.exit_name,
        "movement": primary.movement if primary else txn.movement,
        "types": primary.types if primary else txn.types,
        "count_value": primary.count_value if primary else txn.count_value,
    }
