from __future__ import annotations

import json
import uuid
from concurrent.futures import Future
from datetime import datetime

from app.trj.ingestify.upload_mappers import _type_code_tokens, map_trj_parsed_rows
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
        self.records: list[object] = []

    def publish(self, record, *, block: bool = False, with_ack: bool = False):
        del block
        self.records.append(record)
        self.events.append(f"publish:{record.TABLE}")
        return _ObservedFuture(record.TABLE, self.events) if with_ack else None

    def publish_many(self, records, *, block: bool = False, with_ack: bool = False):
        del block
        self.records.extend(records)
        table = records[0].TABLE if records else "empty"
        self.events.append(f"publish_many:{table}:{len(records)}")
        if not with_ack:
            return None
        return [_ObservedFuture(table, self.events) for _record in records]


def test_trj_type_code_tokens_accepts_list_storage_formats() -> None:
    assert _type_code_tokens(["FHWA1", "FHWA2"]) == ["FHWA1", "FHWA2"]
    assert _type_code_tokens('["FHWA1", "FHWA2"]') == ["FHWA1", "FHWA2"]
    assert _type_code_tokens("['FHWA1', 'FHWA2']") == ["FHWA1", "FHWA2"]
    assert _type_code_tokens("FHWA1,FHWA2") == ["FHWA1", "FHWA2"]


def test_map_trj_rows_assigns_location_by_zero_based_zone_index() -> None:
    zone_zero_loc = uuid.UUID("aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa")
    zone_one_loc = uuid.UUID("bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb")
    rows = map_trj_parsed_rows(
        [
            {"zone_index": 0, "trans_objects": []},
            {"zone_index": 1, "trans_objects": []},
        ],
        loc_id=zone_zero_loc,
        loc_ids_by_zone={0: zone_zero_loc, 1: zone_one_loc},
    )

    assert [row.loc_id for row in rows] == [zone_zero_loc, zone_one_loc]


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


def test_publish_trj_upload_form_splits_multi_type_trans_objects_by_job_txn_id_only() -> None:
    pubsub = _FakePubSub()
    raw_payload = {
        "confs": [0.91, 0.82],
        "end_frame": 10,
        "entry_name": "N",
        "exit_name": "S",
        "lane_idx": 1,
        "speed": 35.0,
        "start_frame": 1,
        "tracklets": [[1, 2, 3, 4, 5]],
        "types": ["FHWA1", "FHWA2"],
        "wheelbase": 0,
        "wheels": [[1, 2, 3, 4, 5]],
    }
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
                "confidence_values": "[0.91, 0.82]",
                "interval_start": datetime(2024, 1, 1, 8, 0),
                "payload": json.dumps(raw_payload),
                "trans_objects": [
                    {
                        "entry_name": "N",
                        "exit_name": "S",
                        "movement": "ST",
                        "types": '["FHWA1", "FHWA2"]',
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
    )

    parents = [record for record in pubsub.records if record.TABLE == "tbl_job_trans"]
    children = [record for record in pubsub.records if record.TABLE == "tbl_trans_object"]
    assert len(parents) == 1
    assert len(children) == 2
    assert [child.types for child in children] == ["FHWA1", "FHWA2"]
    assert [child.confidence_value for child in children] == [0.91, 0.82]
    assert [child.vehicle_type_id for child in children] == [None, None]
    assert [child.job_txn_id for child in children] == [parents[0].job_txn_id, parents[0].job_txn_id]
    assert [child.trans_id for child in children] == [parents[0].job_txn_id, parents[0].job_txn_id]
    assert json.loads(parents[0].payload) == {
        "tracklets": [[1, 2, 3, 4, 5]],
        "wheelbase": 0,
        "wheels": [[1, 2, 3, 4, 5]],
    }
    assert "publish_many:tbl_trans_object:2" in pubsub.events
