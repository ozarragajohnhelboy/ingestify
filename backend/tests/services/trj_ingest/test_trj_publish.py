from __future__ import annotations

import json
import uuid
from concurrent.futures import Future
from datetime import datetime

from app.trj.ingestify.upload_mappers import _type_code_tokens, map_trj_parsed_rows
from app.trj.ingestify.trj_parser import TrjUploadForm
from app.trj.ingestify.trj_publish import publish_trj_upload_form
from app.trj.trj_jobs import _is_ingestible_trj_object_name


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


def test_trj_discovery_excludes_trajectories_fixed_folder_only() -> None:
    assert not _is_ingestible_trj_object_name(
        "project/001/archive/trajectories_fixed/20261014_070835B.mp4.trj"
    )
    assert not _is_ingestible_trj_object_name(
        r"project\001\TRAJECTORIES_FIXED\20261014_070835B.mp4.TRJ"
    )
    assert _is_ingestible_trj_object_name(
        "project/001/archive/trajectories/20261014_070835B.mp4.trj"
    )
    assert _is_ingestible_trj_object_name(
        "project/001/archive/my_trajectories_fixed/20261014_070835B.mp4.trj"
    )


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


def test_map_trj_rows_breaks_equal_confidence_ties_by_larger_fhwa_class() -> None:
    rows = map_trj_parsed_rows(
        [
            {
                "confidence_values": [0.9, 0.9],
                "trans_objects": [
                    {
                        "types": ["FHWA8", "FHWA9"],
                        "count_value": 1,
                    }
                ],
            }
        ]
    )

    assert len(rows[0].trans_objects) == 1
    assert rows[0].trans_objects[0].types == "FHWA9"
    assert rows[0].trans_objects[0].confidence_value == 0.9


def test_publish_trj_upload_form_writes_dim_then_rust_fact_rows(monkeypatch) -> None:
    pubsub = _FakePubSub()
    captured: dict[str, object] = {}

    def _fake_rust_row_copy(*, parents, children):
        captured["parents"] = parents
        captured["children"] = children
        return len(parents)

    monkeypatch.setattr("app.trj.ingestify.trj_publish.rust_row_copy.rust_row_copy", _fake_rust_row_copy)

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

    assert pubsub.events == ["publish:dim_job_trans", "wait:dim_job_trans"]
    assert "publish_many:tbl_job_trans:1" not in pubsub.events
    assert len(captured["parents"]) == 1
    assert len(captured["children"]) == 1
    assert captured["children"][0].types == "FHWA1"


def test_publish_trj_upload_form_keeps_highest_confidence_class_for_multi_type_transaction(monkeypatch) -> None:
    pubsub = _FakePubSub()
    captured: dict[str, object] = {}

    def _fake_rust_row_copy(*, parents, children):
        captured["parents"] = parents
        captured["children"] = children
        return len(parents)

    monkeypatch.setattr("app.trj.ingestify.trj_publish.rust_row_copy.rust_row_copy", _fake_rust_row_copy)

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

    parents = captured["parents"]
    children = captured["children"]
    assert len(parents) == 1
    assert len(children) == 1
    assert [child.types for child in children] == ["FHWA1"]
    assert [child.confidence_value for child in children] == [0.91]
    assert [child.count_value for child in children] == [1]
    assert [child.vehicle_type_id for child in children] == [None]
    assert [child.job_txn_id for child in children] == [parents[0].job_txn_id]
    assert [child.trans_id for child in children] == [parents[0].job_txn_id]
    assert json.loads(parents[0].payload) == {
        "tracklets": [[1, 2, 3, 4, 5]],
        "wheelbase": 0,
        "wheels": [[1, 2, 3, 4, 5]],
    }
    # dim still via pubsub; fact rows only via Rust
    assert [r.TABLE for r in pubsub.records] == ["dim_job_trans"]
