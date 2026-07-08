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


def test_generic_csv_rows_are_standardized():
    payload = b"Alpha,Beta\n1, two\n"
    parsed = parse_deliverable_file(
        filename="26-123123 appendix.csv",
        payload=payload,
        project_code_hint="26-123123",
    )

    assert parsed.parse_summary["format"] == "generic_csv"
    assert parsed.parse_summary["row_schema"]["values"]
    assert parsed.parse_summary["rows"][0]["source_row"] == 2
    assert parsed.parse_summary["rows"][0]["cells"] == ["1", "two"]
    assert parsed.parse_summary["rows"][0]["values"] == {"Alpha": "1", "Beta": "two"}


def test_generic_text_rows_keep_source_lines():
    payload = b"first line\n\nsecond line\n"
    parsed = parse_deliverable_file(
        filename="26-123123 notes.txt",
        payload=payload,
        project_code_hint="26-123123",
    )

    assert parsed.parse_summary["format"] == "generic_text_lines"
    assert parsed.parse_summary["row_schema"]["source_line"]
    assert parsed.parse_summary["rows"][0]["source_line"] == 1
    assert parsed.parse_summary["rows"][0]["raw_text"] == "first line"
    assert parsed.parse_summary["rows"][1]["source_line"] == 3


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


def test_parse_prn_volume_rows_are_structured():
    payload = "\n".join(
        [
            "311000099    311000099    01 0000 081225 2345 081325 0015 00 1 100    192  000",
            "0000 0000 0000 0000 0000 0000 0000 0000 0000 10000000",
            "'Sample PRN Site     '                    '",
            "01 01        0001",
            "00 00",
            "00 00",
            "01 01 0 2400 0001",
            "01 01 0 0015 0000",
        ]
    ).encode()

    parsed = parse_deliverable_file(
        filename="311000099.PRN",
        payload=payload,
        project_code_hint="26-123123",
    )
    assert parsed.deliv_type_name == "PRN"
    assert parsed.parse_summary["format"] == "metrocount_prn"
    assert parsed.parse_summary["row_count"] == 2
    assert parsed.parse_summary["rows"][0]["counts"]["lane_1"] == 1
    assert parsed.parse_summary["rows"][0]["row_total"] == 1
    assert parsed.direction_json["total_volume"] == 1


def test_parse_fixed_width_prn_class_rows_are_structured():
    payload = "\n".join(
        [
            "000000011394 000000011394 01 0100 111925 2400 111925 0060 02 1 100    24   200",
            "0000 0000 0000 0000 0000 0000 0000 0000 0000 10000000",
            "'                    '                    '",
            "02 13        0001 0002 0003 0004 0005 0006 0007 0008 0009 0010 0011 0012 0013",
            "01 01        0001",
            "00 00",
            "01 01 1 0100 0000 0024 0002 0000 0001 0000 0000 0000 0001 0000 0000 0000 0000",
            "01 01 1 0200 0001 0023 0002 0000 0000 0001 0000 0000 0000 0000 0000 0000 0000",
        ]
    ).encode()

    parsed = parse_deliverable_file(
        filename="11394E1.PRN",
        payload=payload,
        project_code_hint="26-123123",
    )
    assert parsed.deliv_type_name == "PRN"
    assert parsed.parse_summary["format"] == "prn_fixed_width_class"
    assert parsed.parse_summary["row_count"] == 2
    assert parsed.parse_summary["rows"][0]["interval"] == "2025-11-19T00:00:00"
    assert parsed.parse_summary["rows"][0]["class_counts"]["FHWA2"] == 24
    assert parsed.parse_summary["rows"][1]["class_counts"]["FHWA1"] == 1
    assert parsed.bin_category == "fhwa"
    assert parsed.bin_name == "FHWA 2"
