from __future__ import annotations

from datetime import datetime, timezone

from app.models.upload.orm_bridge import job_trans_from_upload, trans_objects_from_upload
from app.models.upload.records import UploadJobTrans, UploadTransObject
from app.trj.trj_parse import build_trj_transactions_from_payload


def test_trj_parse_returns_upload_job_trans() -> None:
    transactions = build_trj_transactions_from_payload(
        "20240101_080000.trj",
        {
            "zones": [
                {
                    "name": "main",
                    "trajectories": [
                        {
                            "start_frame": 0,
                            "end_frame": 25,
                            "entry_name": "N",
                            "exit_name": "S",
                            "types": ["BIKE"],
                            "lane_idx": 1,
                        }
                    ],
                }
            ]
        },
    )
    assert len(transactions) == 1
    assert isinstance(transactions[0], UploadJobTrans)
    assert transactions[0].trans_objects[0].movement == "ST"


def test_upload_job_trans_maps_to_orm_instances() -> None:
    txn = UploadJobTrans(
        interval_start=datetime(2026, 1, 1, tzinfo=timezone.utc),
        trans_objects=[
            UploadTransObject(
                entry_name="N",
                exit_name="S",
                movement="ST",
                types='["BIKE"]',
                count_value=1,
                speed=12.5,
            )
        ],
    )
    import uuid

    trans_id = uuid.uuid4()
    job = job_trans_from_upload(txn, trans_id=trans_id)
    assert job.trans_id == trans_id
    children = trans_objects_from_upload(txn, job_txn_id=job.id)
    assert len(children) == 1
    assert children[0].movement == "ST"
    assert children[0].job_txn_id == job.id
