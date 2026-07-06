from __future__ import annotations

import io
from datetime import datetime

import openpyxl
import pytest

from app.deliverable.deliverable_parse import parse_deliverable_file


def _workbook_bytes(build) -> bytes:
    wb = openpyxl.Workbook()
    build(wb)
    bio = io.BytesIO()
    wb.save(bio)
    return bio.getvalue()


def test_parse_volume_totals_xlsx():
    def build(wb):
        ws = wb.active
        ws.title = "Totals"
        ws.append(["Project ID & Loc", "26-360050-001"])
        ws.append(["TIME", "NT", "ST", "Total"])
        ws.append([datetime(2025, 6, 1, 8, 0), 5, 7, 12])
        ws.append([datetime(2025, 6, 1, 8, 15), 3, 4, 7])
        ws.append(["Total", 8, 11, 19])

    parsed = parse_deliverable_file(
        filename="26-360050-001 Volume.xlsx",
        payload=_workbook_bytes(build),
        project_code_hint="26-360050",
    )
    assert parsed.deliv_type_name == "ATR Volume"
    assert parsed.parse_summary["format"] == "xlsx_totals"
    assert parsed.parse_summary["row_count"] == 2
    assert parsed.direction_json["total_volume"] == 19
    assert parsed.parse_summary["rows"][0]["counts"]["NT"] == 5


def test_parse_synchro_xlsx():
    def build(wb):
        ws = wb.active
        ws.append(["INTID", "Date", "TIME", "NBT", "SBT", "EBT"])
        ws.append(["1", "06/01/2025", "08:00", 2, 3, 4])
        ws.append(["1", "06/01/2025", "08:15", 1, 1, 2])

    parsed = parse_deliverable_file(
        filename="synchro_export.xlsx",
        payload=_workbook_bytes(build),
        project_code_hint="26-360050",
    )
    assert parsed.deliv_type_name == "Turning Movement Count"
    assert parsed.parse_summary["format"] == "xlsx_synchro"
    assert parsed.direction_json["total_volume"] == 13


def test_parse_class_xlsx():
    def build(wb):
        ws = wb.active
        ws.title = "NT"
        ws.append(["Project ID & Loc", "26-360050-001"])
        ws.append(["TIME", "FHWA1", "FHWA2", "Total"])
        ws.append([datetime(2025, 6, 1, 8, 0), 1, 2, 3])
        totals = wb.create_sheet("Totals")
        totals.append(["Project ID & Loc", "26-360050-001"])
        totals.append(["TIME", "NT", "Total"])
        totals.append([datetime(2025, 6, 1, 8, 0), 3, 3])

    parsed = parse_deliverable_file(
        filename="26-360050-001 Class.xlsx",
        payload=_workbook_bytes(build),
        project_code_hint="26-360050",
    )
    assert parsed.parse_summary["format"] == "xlsx_class"
    assert "NT" in parsed.parse_summary["sheets"]
    assert parsed.parse_summary["rows"][0]["class_counts"]["FHWA1"] == 1


def test_parse_speed_xlsx():
    def build(wb):
        ws = wb.active
        ws.title = "Speed"
        ws.append(["Object Class", " Entry", " Exit", " Lane", " Entry Time", " Exit Time", " Speed"])
        ws.append(["CAR", "NB", "SB", 1, datetime(2025, 6, 1, 8, 0, 5), datetime(2025, 6, 1, 8, 0, 10), 32.5])

    parsed = parse_deliverable_file(
        filename="26-360050-001 Speed.xlsx",
        payload=_workbook_bytes(build),
        project_code_hint="26-360050",
    )
    assert parsed.deliv_type_name == "ATR Speed"
    assert parsed.parse_summary["format"] == "xlsx_speed"
    assert parsed.parse_summary["row_count"] == 1


def test_parse_alg_channel_volume_xlsx():
    def build(wb):
        ws = wb.active
        ws.append(["Date", "Time", "Channel", "Volume"])
        ws.append(["01/06/2025", "08:00", 1, 12])
        ws.append(["01/06/2025", "08:15", 2, 7])

    parsed = parse_deliverable_file(
        filename="26-360050-001 Volume.xlsx",
        payload=_workbook_bytes(build),
        project_code_hint="26-360050",
    )
    assert parsed.parse_summary["format"] == "xlsx_alg_channel_volume"
    assert parsed.parse_summary["row_count"] == 2
    assert parsed.parse_summary["rows"][0]["values"]["VOLUME"] == 12


def test_unknown_xlsx_uses_generic_capture():
    def build(wb):
        ws = wb.active
        ws.append(["Random", "Headers"])
        ws.append(["foo", "bar"])

    parsed = parse_deliverable_file(
        filename="notes.xlsx",
        payload=_workbook_bytes(build),
        project_code_hint="26-360050",
    )
    assert parsed.parse_summary["format"] == "xlsx_generic"
    assert parsed.parse_summary["row_count"] == 1


def test_parse_tmc_data_total_xlsx():
    """ALG TMC layout: metadata block + period sections with NL/NT/... columns."""

    def build(wb):
        ws = wb.active
        ws.title = "Data - Total"
        ws.append(["Location:", "Beech St & E Raab Rd", None, None, None, None, None, None, None, None, None, None, None, None, "Project ID:", "26-780108-001"])
        ws.append(["City:", "Normal", None, None, None, None, None, None, None, None, None, None, None, None, "Date:", datetime(2026, 6, 25)])
        ws.append([None, "Data - Total", None, None, None, None, None, None, None, None, None, None, None, None, "Control:", "2-Way Stop(NB/SB)"])
        ws.append(["NS/EW Streets:", "Beech St", None, None, "E Raab Rd", None, None, "E Raab Rd", None, None, None, None, None, None, None, "Beech St"])
        ws.append(["AM", "  NORTHBOUND", None, None, "  SOUTHBOUND", None, None, "  EASTBOUND", None, None, "  WESTBOUND"])
        movements = ["NL", "NT", "NR", "NU", "SL", "ST", "SR", "SU", "EL", "ET", "ER", "EU", "WL", "WT", "WR", "WU", "TOTAL"]
        ws.append([None] + movements)
        ws.append(["07:00:00", 5, 7, 1, 0, 3, 1, 8, 0, 6, 53, 2, 0, 2, 35, 3, 0, 126])
        ws.append(["07:15:00", 6, 2, 3, 0, 5, 1, 12, 0, 1, 49, 4, 0, 1, 51, 1, 0, 136])
        ws.append(["TOTAL VOLUMES :", 73, 27, 22, 1, 55, 29, 173, 0, 99, 709, 72, 0, 30, 718, 20, 0, 2028])

    parsed = parse_deliverable_file(
        filename="26-780108-001 Beech St & E Raab Rd.xlsx",
        payload=_workbook_bytes(build),
        project_code_hint="26-780108",
    )
    assert parsed.deliv_type_name == "Turning Movement Count"
    assert parsed.parse_summary["format"] == "xlsx_tmc_data_total"
    assert parsed.parse_summary["metadata"]["project_id"] == "26-780108-001"
    assert parsed.parse_summary["metadata"]["location"] == "Beech St & E Raab Rd"
    assert parsed.parse_summary["row_count"] == 2
    assert parsed.parse_summary["rows"][0]["period"] == "AM"
    assert parsed.parse_summary["rows"][0]["counts"]["NL"] == 5
    assert parsed.parse_summary["rows"][0]["counts"]["ET"] == 53
    assert parsed.direction_json["total_volume"] == 262
    assert parsed.direction_name == "4 Entries"
    assert parsed.direction_json["intersection_layout"] == "4 Entries"
    assert parsed.direction_json["primary_direction"] == "EB"
    assert parsed.direction_json["approach_count"] == 4
    assert [row["direction"] for row in parsed.direction_json["approaches"]] == ["EB", "NB", "SB", "WB"]
    assert parsed.parse_summary["approaches"] == ["NB", "SB", "EB", "WB"]
    assert parsed.bin_category == "aggregate"
    assert parsed.bin_name == "Total"
    assert parsed.interval_minutes == 15
    assert parsed.parse_summary["interval_type_name"] == "15-minute"
    assert parsed.location_index == "001"
