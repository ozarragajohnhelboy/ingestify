"""Unit tests for All Flow state helpers (no DB)."""

from app.bt.bt_all_flow_state import (
    ALL_FLOW_DETAIL_TYPE,
    ALL_FLOW_PAYLOAD_KEY,
    ALL_FLOW_STATE_VERSION,
    _as_dict,
    _norm_index,
    _pin_slice_from_payload,
)


def test_constants():
    assert ALL_FLOW_DETAIL_TYPE == "all_flow"
    assert ALL_FLOW_PAYLOAD_KEY == "all_flow"
    assert ALL_FLOW_STATE_VERSION == 1


def test_as_dict_parses_json_string():
    assert _as_dict('{"pins":[]}') == {"pins": []}
    assert _as_dict({"a": 1}) == {"a": 1}
    assert _as_dict("not-json") == {}
    assert _as_dict(None) == {}


def test_norm_index_zero_pads():
    assert _norm_index("1") == "001"
    assert _norm_index("001") == "001"
    assert _norm_index("TMC") == "TMC"
    assert _norm_index("") == ""


def test_pin_slice_reads_cells_from_payload_all_flow():
    sliced = _pin_slice_from_payload(
        loc_id="loc-1",
        loc_index="1",
        payload={
            "lat": 14.5,
            "lng": 121.0,
            "location_index": "001",
            "display_name": "Pin A",
            "all_flow": {
                "pin_key": "001",
                "code": "001",
                "cells": {"WT": "300"},
                "arrows": [{"id": "a1", "lat": 14.5, "lng": 121.0}],
                "project": {"ui": {"from_min": 0}},
            },
        },
    )
    assert sliced is not None
    assert sliced["pin"]["pin_key"] == "001"
    assert sliced["pin"]["loc_id"] == "loc-1"
    assert sliced["cells"]["WT"] == "300"
    assert sliced["project"]["ui"]["from_min"] == 0
