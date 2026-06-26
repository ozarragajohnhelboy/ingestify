from __future__ import annotations

import uuid
from concurrent.futures import Future
from datetime import datetime

from app.trj.ingestify.trj_parser import TrjUploadForm
from app.trj.ingestify.trj_publish import publish_trj_upload_form


class _ObservedFuture(Future):
    def __init__(self, label: str, events: list[str]) -> None:
        super().__init__()
        self._label = label
        self._events = events
        self.set_result(None)

    def result(self, timeout: float | None = None) -> None:
        self._events.append(f"wait:{self._label}")
        return super().result(timeout=timeout)


class _FakePubSub:
    def __init__(self) -> None:
        self.events: list[str] = []

    def publish(self, record, *, block: bool = False, with_ack: bool = False):
        del block
        self.events.append(f"publish:{record.TABLE}")
        return _ObservedFuture(record.TABLE, self.events) if with_ack else None

    def publish_many(self, records, *, block: bool = False, with_ack: bool = False):
        del block
        table = records[0].TABLE if records else "empty"
        self.events.append(f"publish_many:{table}:{len(records)}")
        if not with_ack:
            return None
        return [_ObservedFuture(table, self.events) for _record in records]


def test_publish_trj_upload_form_waits_for_parent_rows_before_child_rows() -> None:
    pubsub = _FakePubSub()
    form = TrjUploadForm(
        filename="20240101_080000.trj",
        file_hash="hash",
        file_size_bytes=1,
        validation_status=True,
        detected_format="structured_trj",
        parsed_rows=[
            {
                "zone_index": 0,
                "trajectory_index": 0,
                "sequence_index": 0,
                "start_frame": 1,
                "end_frame": 10,
                "lane": 1,
                "track_points_count": 3,
                "wheel_records_count": 0,
                "interval_start": datetime(2024, 1, 1, 8, 0),
                "payload": "{}",
                "trans_objects": [
                    {
                        "entry_name": "N",
                        "exit_name": "S",
                        "movement": "ST",
                        "types": "FHWA1",
                        "count_value": 1,
                        "speed": 35.0,
                    }
                ],
            }
        ],
    )

    publish_trj_upload_form(
        form=form,
        pubsub=pubsub,
        trans_id=uuid.UUID("aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa"),
        wait_for_ack=True,
    )

    assert pubsub.events.index("wait:dim_job_trans") < pubsub.events.index("publish_many:tbl_job_trans:1")
    assert pubsub.events.index("wait:tbl_job_trans") < pubsub.events.index("publish_many:tbl_trans_object:1")
    assert pubsub.events[-1] == "wait:tbl_trans_object"
