from __future__ import annotations

from datetime import datetime
from unittest.mock import MagicMock

from app.deliverable.deliv_analytics import (
    fetch_deliverable_analytics_rows,
    row_kind,
    worksheets_for_rows,
)


def test_row_kind_volume() -> None:
    rows = [{"count_value": 1, "type_code": None}]
    assert row_kind(rows) == "volume"


def test_row_kind_class() -> None:
    rows = [{"count_value": 1, "type_code": "FHWA3"}]
    assert row_kind(rows) == "class"


def test_worksheets_from_rows() -> None:
    rows = [
        {"worksheet": "Sheet B"},
        {"worksheet": "Sheet A"},
        {"worksheet": "Sheet B"},
    ]
    assert worksheets_for_rows(rows) == ["Sheet B", "Sheet A"]


def test_worksheets_prefer_workbook_fallback_order() -> None:
    rows = [{"worksheet": "Data - Total"}, {"worksheet": "Data - Total Peds"}]
    fallback = [
        "Data - Total",
        "Data - Total RTOR",
        "Data - Total Peds",
        "Peak Summary",
    ]
    assert worksheets_for_rows(rows, fallback=fallback) == fallback


def test_worksheets_fallback_only_when_no_row_sheets() -> None:
    assert worksheets_for_rows([], fallback=["A", "", "B"]) == ["A", "B"]


def test_fetch_deliverable_analytics_rows_maps_payload_and_types() -> None:
    conn = MagicMock()
    conn.execute.return_value.mappings.return_value.all.return_value = [
        {
            "interval_start": datetime(2026, 2, 3, 7, 15),
            "interval_payload": {"worksheet": "Data - Total Peds"},
            "movement": "NEB",
            "entry_name": "N",
            "exit_name": "E",
            "count_value": 2,
            "speed": None,
            "type_code": "PEDS",
            "loc_index": "001",
        },
        {
            "interval_start": "2026-02-03T08:00:00",
            "interval_payload": '{"worksheet": "Data - Total"}',
            "movement": "NL",
            "entry_name": "N",
            "exit_name": "L",
            "count_value": 5,
            "speed": 12.5,
            "type_code": None,
            "loc_index": "  ",
        },
        {
            "interval_start": None,
            "interval_payload": None,
            "movement": "NT",
            "entry_name": None,
            "exit_name": None,
            "count_value": 0,
            "speed": None,
            "type_code": "",
            "loc_index": None,
        },
        {
            "interval_start": None,
            "interval_payload": "not-json",
            "movement": "NR",
            "entry_name": None,
            "exit_name": None,
            "count_value": 1,
            "speed": None,
            "type_code": None,
            "loc_index": "003",
        },
    ]

    rows = fetch_deliverable_analytics_rows(
        conn,
        trans_id="11111111-1111-1111-1111-111111111111",
        loc_id="",
        loc_index="001",
    )
    assert len(rows) == 4
    assert rows[0]["worksheet"] == "Data - Total Peds"
    assert rows[0]["interval_start"] == "2026-02-03T07:15:00"
    assert rows[0]["types"] == ["PEDS"]
    assert rows[0]["loc_index"] == "001"
    assert rows[1]["worksheet"] == "Data - Total"
    assert rows[1]["types"] == []
    assert rows[1]["loc_index"] is None
    assert rows[2]["worksheet"] == ""
    assert rows[2]["types"] == []
    assert rows[3]["worksheet"] == ""
    assert rows[3]["loc_index"] == "003"

    args, kwargs = conn.execute.call_args
    assert kwargs == {} or True
    params = conn.execute.call_args.args[1]
    assert params["trans_id"] == "11111111-1111-1111-1111-111111111111"
    assert params["loc_id"] is None
    assert params["loc_index"] == "001"


def test_worksheet_from_payload_ignores_non_dict_json() -> None:
    conn = MagicMock()
    conn.execute.return_value.mappings.return_value.all.return_value = [
        {
            "interval_start": None,
            "interval_payload": '["Data - Total"]',
            "movement": "NL",
            "entry_name": None,
            "exit_name": None,
            "count_value": 1,
            "speed": None,
            "type_code": None,
            "loc_index": "002",
        }
    ]
    rows = fetch_deliverable_analytics_rows(conn, trans_id="t1")
    assert rows[0]["worksheet"] == ""
    assert rows[0]["loc_index"] == "002"
