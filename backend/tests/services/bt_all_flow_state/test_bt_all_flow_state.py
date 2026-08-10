"""Unit tests for All Flow state helpers (no DB)."""

from app.bt.bt_all_flow_state import ALL_FLOW_DETAIL_TYPE, ALL_FLOW_STATE_VERSION, _as_dict


def test_detail_type_constant():
    assert ALL_FLOW_DETAIL_TYPE == "all_flow"
    assert ALL_FLOW_STATE_VERSION == 1


def test_as_dict_parses_json_string():
    assert _as_dict('{"pins":[]}') == {"pins": []}
    assert _as_dict({"a": 1}) == {"a": 1}
    assert _as_dict("not-json") == {}
    assert _as_dict(None) == {}
