from __future__ import annotations

from app.deliverable.deliverable_direction import (
    LAYOUT_4_ENTRIES,
    LAYOUT_4_WITH_EXTRA,
    LAYOUT_EXTRA_LEGS,
    classify_intersection_layout,
)
from app.deliverable.deliverable_parse import parse_deliverable_file


def test_classify_standard_tmc_layout():
    assert classify_intersection_layout(["NL", "NT", "ET", "WT"]) == LAYOUT_4_ENTRIES


def test_classify_extra_legs_only():
    assert classify_intersection_layout(["E2L", "NL2", "S2T2"]) == LAYOUT_EXTRA_LEGS


def test_classify_four_entries_with_extra_legs():
    codes = ["NL", "NT", "E2L", "WT"]
    assert classify_intersection_layout(codes) == LAYOUT_4_WITH_EXTRA


def test_classify_synchro_movements_as_four_entries():
    assert classify_intersection_layout(["NBL", "NBT", "EBT", "WBT"]) == LAYOUT_4_ENTRIES


def test_parse_traffix_lisp_txt():
    payload = b"""!
(node 1
(volume (nb 28 7 6)(eb 39 224 25)(sb 19 15 69)(wb 12 284 4))
)
(node 2
(volume (nb 0 0 0)(eb 24 316 0)(sb 90 0 27)(wb 0 496 43))
)
"""
    parsed = parse_deliverable_file(
        filename="26-780108Traffix_AM.txt",
        payload=payload,
        project_code_hint="26-780108",
    )
    assert parsed.deliv_type_name == "Traffix"
    assert parsed.parse_summary["format"] == "traffix_lisp"
    assert parsed.parse_summary["period"] == "AM"
    assert parsed.direction_name == LAYOUT_4_ENTRIES
    assert parsed.parse_summary["row_count"] == 2
    assert parsed.direction_json["total_volume"] > 0
    assert len(parsed.direction_json["approaches"]) == 4


def test_parse_synchro_csv_with_preamble():
    payload = b"""Turning Movement Count,,,NDS Job #26-780108
60 Minute Counts
Date,TIME,INTID,NBL,NBT,NBR,SBL,SBT,SBR,EBL,EBT,EBR,WBL,WBT,WBR
6/25/2026,800,1,28,7,6,19,15,69,39,224,25,12,284,4
"""
    parsed = parse_deliverable_file(
        filename="26-780108Synchro_AM.csv",
        payload=payload,
        project_code_hint="26-780108",
    )
    assert parsed.deliv_type_name == "Synchro"
    assert parsed.parse_summary["format"] == "synchro_csv"
    assert parsed.direction_name == LAYOUT_4_ENTRIES
    assert parsed.interval_minutes == 60
    assert parsed.parse_summary["row_count"] == 1


def test_parse_traffix_utf16_txt():
    payload = "!\r\n(node 1\r\n(volume (nb 1 2 3)(eb 4 5 6)(sb 7 8 9)(wb 1 2 3))\r\n)\r\n".encode("utf-16-le")
    parsed = parse_deliverable_file(
        filename="26-780108Traffix_AM.txt",
        payload=payload,
        project_code_hint="26-780108",
    )
    assert parsed.deliv_type_name == "Traffix"
    assert parsed.parse_summary["format"] == "traffix_lisp"
    assert parsed.direction_name == LAYOUT_4_ENTRIES


def test_parse_traffix_alt_rows_txt():
    payload = b"""  1    28     7     6    19    15    69    39   224    25    12   284     4
  2     0     0     0    90     0    27    24   316     0     0   496    43
"""
    parsed = parse_deliverable_file(
        filename="26-780108Alt_Traffix_AM.txt",
        payload=payload,
        project_code_hint="26-780108",
    )
    assert parsed.deliv_type_name == "Traffix"
    assert parsed.parse_summary["format"] == "traffix_alt_rows"
    assert parsed.direction_name == LAYOUT_4_ENTRIES
    assert parsed.parse_summary["row_count"] == 2
