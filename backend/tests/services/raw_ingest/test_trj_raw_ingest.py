import json
from datetime import datetime

import pytest

from app.trj.trj_parse import build_trj_rows_from_payload


def test_trj_rows_store_hot_payload_fields_as_text() -> None:
    rows = build_trj_rows_from_payload(
        "20240101_080000.trj",
        {
            "zones": [
                {
                    "name": "main",
                    "trajectories": [
                        {
                            "start_frame": "bad-frame",
                            "end_frame": 25,
                            "entry_name": "N",
                            "exit_name": "S",
                            "types": ["BIKE", "FHWA1"],
                            "confs": [96.25],
                            "speed": "not-a-number",
                            "lane_idx": "2",
                        }
                    ],
                }
            ]
        },
    )

    assert len(rows) == 1
    assert rows[0]["types"] == '["BIKE", "FHWA1"]'
    assert rows[0]["confidence_values"] == "[96.25]"
    assert json.loads(rows[0]["payload"]) == {
        "start_frame": "bad-frame",
        "end_frame": 25,
        "entry_name": "N",
        "exit_name": "S",
        "types": ["BIKE", "FHWA1"],
        "confs": [96.25],
        "speed": "not-a-number",
        "lane_idx": "2",
    }
    assert rows[0]["start_frame"] is None
    assert rows[0]["speed"] is None
    assert rows[0]["lane"] == 2
    assert rows[0]["movement"] == "ST"
    assert rows[0]["interval_start"] == datetime(2024, 1, 1, 8, 0)


def test_trj_interval_start_uses_frame_time_to_the_minute() -> None:
    rows = build_trj_rows_from_payload(
        "20240101_080000.trj",
        {
            "zones": [
                {
                    "name": "main",
                    "trajectories": [
                        {
                            "start_frame": 0,
                            "end_frame": 1500,
                            "entry_name": "N",
                            "exit_name": "S",
                            "types": ["FHWA2"],
                            "speed": 30,
                        }
                    ],
                }
            ]
        },
    )

    assert rows[0]["interval_start"] == datetime(2024, 1, 1, 8, 1)


@pytest.mark.parametrize(
    ("payload", "message"),
    [
        ({}, "payload.zones must be an array"),
        ({"zones": [{}]}, "zones\\[0\\].trajectories must be an array"),
        (
            {"zones": [{"trajectories": [{"types": "FHWA1"}]}]},
            "types must be an array",
        ),
    ],
)
def test_trj_schema_rejects_malformed_payload(payload: object, message: str) -> None:
    with pytest.raises(ValueError, match=message):
        build_trj_rows_from_payload("20240101_080000.trj", payload)  # type: ignore[arg-type]
