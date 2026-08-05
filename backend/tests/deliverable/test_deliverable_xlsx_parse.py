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


def test_parse_nds_class_xlsx_uses_15_minute_breakdown():
    def row(*pairs):
        values = [None] * 44
        for idx, value in pairs:
            values[idx] = value
        return values

    def build(wb):
        ws = wb.active
        ws.title = "CLS Tue May-05-2026"
        ws.append(row((0, "Prepared by National Data & Surveying Services")))
        ws.append(row((0, "CLASSIFICATION")))
        ws.append(row((0, "Mary L Ct E/O 2nd St")))
        ws.append(row((1, "Day:"), (2, "Tuesday"), (40, "City:"), (41, "Biggs")))
        ws.append(row((1, "Date:"), (2, datetime(2026, 5, 5)), (40, "Project #:"), (41, "CA26_100004_001")))
        ws.append(row())
        ws.append(row((0, "Time"), (2, "EASTBOUND"), (15, "Total"), (16, "WESTBOUND"), (29, "Total"), (30, "TOTALS"), (43, "Total")))
        class_labels = []
        for offset in range(13):
            label = f"#{offset + 1}"
            class_labels.extend([(2 + offset, label), (16 + offset, label), (30 + offset, label)])
        ws.append(row(*class_labels))
        ws.append(row((0, "HOURLY BREAKDOWN"), (1, "00:00:00"), (2, 99)))
        ws.append(row((1, "Totals"), (2, 99)))
        ws.append(row())
        ws.append(row((0, "15-MINUTE BREAKDOWN"), (1, "08:00:00"), (2, 1), (3, 2), (16, 3), (17, 4)))
        ws.append(row((1, "08:15:00"), (4, 5)))
        ws.append(row((1, "Totals"), (2, 1), (3, 2), (4, 5), (16, 3), (17, 4)))

    parsed = parse_deliverable_file(
        filename="26-100004-001_Class_Mary L Ct EO 2nd St.xlsx",
        payload=_workbook_bytes(build),
    )
    assert parsed.deliv_type_name == "ATR Volume"
    assert parsed.parse_summary["format"] == "xlsx_nds_class"
    assert parsed.parse_summary["row_count"] == 3
    assert parsed.parse_summary["class_totals"]["FHWA1"] == 4
    assert parsed.parse_summary["class_totals"]["FHWA2"] == 6
    assert parsed.parse_summary["class_totals"]["FHWA3"] == 5
    assert parsed.direction_json["total_volume"] == 15
    assert parsed.parse_summary["rows"][0]["interval"] == "2026-05-05T08:00:00"
    assert parsed.parse_summary["rows"][0]["movement"] == "EB"
    assert parsed.parse_summary["rows"][0]["class_counts"]["FHWA1"] == 1


def test_parse_nyc_vehicle_class_xlsx():
    def build(wb):
        ws = wb.active
        ws.title = "WB"
        ws.append(["COUNT TYPE:", "VEHICLE CLASSIFICATION"])
        ws.append(["SEGMENT ID:", "190799"])
        ws.append(["STATION ID:", None])
        ws.append(["LOCATION1 (ON):", "New England Thruway WB"])
        ws.append(["LOCATION2 (FROM):", "Bet Edgemere St"])
        ws.append(["LOCATION3 (TO):", "Oak Ln"])
        ws.append(["DIRECTION:", "WB"])
        ws.append(["FHWA CODE:", 7])
        ws.append(["BOROUGH CODE:", 2])
        ws.append(["START DATE:", datetime(2026, 3, 3)])
        ws.append(["START TIME:", "00:00:00"])
        ws.append(["END DATE:", datetime(2026, 3, 3)])
        ws.append(["END TIME:", "23:59:59"])
        ws.append(["INTERVAL (Min):", "15 MIN"])
        ws.append([])
        ws.append([None, None, "VEHICLE CLASSIFICATION COUNTS"])
        ws.append([])
        ws.append(["Date", "Start Time", "Class"])
        ws.append([None, None, "Autos", "Taxi", "Commercial Vehicle"])
        ws.append([datetime(2026, 3, 3), "08:00:00", 2, 1, 3])

    parsed = parse_deliverable_file(
        filename="26-360032-163993 Day 1.xlsx",
        payload=_workbook_bytes(build),
    )
    assert parsed.deliv_type_name == "ATR Volume"
    assert parsed.parse_summary["format"] == "xlsx_nyc_vehicle_class"
    assert parsed.parse_summary["row_count"] == 1
    assert parsed.parse_summary["class_totals"]["Autos"] == 2
    assert parsed.parse_summary["rows"][0]["movement"] == "WB"
    assert parsed.parse_summary["rows"][0]["direction"] == "WB"
    assert parsed.parse_summary["rows"][0]["class_counts"]["Commercial Vehicle"] == 3
    assert parsed.bin_category == "class"
    sheet_meta = (parsed.parse_summary.get("metadata") or {}).get("sheets", {}).get("WB", {})
    assert sheet_meta.get("direction") == "WB"
    assert sheet_meta.get("start time") != "Class"


def test_parse_nyc_vehicle_class_includes_explicit_zero_counts():
    def build(wb):
        eb = wb.active
        eb.title = "EB"
        eb.append(["COUNT TYPE:", "VEHICLE CLASSIFICATION"])
        eb.append(["SEGMENT ID:", "190799"])
        eb.append(["DIRECTION:", "EB"])
        eb.append(["INTERVAL (Min):", "15 MIN"])
        eb.append([])
        eb.append(["Date", "Start Time", "Class"])
        eb.append([None, None, "Autos", "Taxi"])
        eb.append([datetime(2026, 3, 3), "08:00:00", 0, 0])

        wb2 = wb.create_sheet("WB")
        wb2.append(["COUNT TYPE:", "VEHICLE CLASSIFICATION"])
        wb2.append(["SEGMENT ID:", "190799"])
        wb2.append(["DIRECTION:", "WB"])
        wb2.append(["INTERVAL (Min):", "15 MIN"])
        wb2.append([])
        wb2.append(["Date", "Start Time", "Class"])
        wb2.append([None, None, "Autos", "Taxi"])
        wb2.append([datetime(2026, 3, 3), "08:00:00", 5, 1])

    parsed = parse_deliverable_file(
        filename="26-360032-163993 Day 1.xlsx",
        payload=_workbook_bytes(build),
    )
    assert parsed.parse_summary["format"] == "xlsx_nyc_vehicle_class"
    assert parsed.parse_summary["sheets"] == ["EB", "WB"]
    assert parsed.parse_summary["row_count"] == 2

    eb_row = next(row for row in parsed.parse_summary["rows"] if row["direction"] == "EB")
    assert eb_row["class_counts"] == {"Autos": 0, "Taxi": 0}

    from app.count_data.transformers import transform_parsed_deliverable

    observations = transform_parsed_deliverable(parsed)
    zero_obs = [o for o in observations if float(o.value) == 0.0]
    assert len(zero_obs) == 2
    assert all(o.movement_code == "EB" for o in zero_obs)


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


def test_parse_alg_channel_class_xlsx_uses_atr_volume_type():
    def build(wb):
        ws = wb.active
        ws.append(["Date", "Time", "Channel", "Class 1", "Class 2"])
        ws.append(["01/06/2025", "08:00", 1, 0, 12])

    parsed = parse_deliverable_file(
        filename="520041000000_E11.xlsx",
        payload=_workbook_bytes(build),
    )
    assert parsed.deliv_type_name == "ATR Volume"
    assert parsed.parse_summary["format"] == "xlsx_alg_channel_class"
    assert parsed.bin_category == "class"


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
    assert parsed.parse_summary["row_schema"]["source_row"]
    assert parsed.parse_summary["rows"][0]["sheet"] == "Sheet"
    assert parsed.parse_summary["rows"][0]["source_row"] == 2
    assert parsed.parse_summary["rows"][0]["cells"] == ["foo", "bar"]
    assert parsed.parse_summary["rows"][0]["values"]["Random"] == "foo"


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


def test_parse_nyc_peds_masterlist_workbook():
    def build(wb):
        ws = wb.active
        ws.title = "ANNUAL 2025-Spring"
        ws.append(["Loc", "", "", "", "", "", "", "", "", "", "START TIME**"])
        ws.append(
            [
                "ID",
                "Boro",
                "On",
                "From",
                "To",
                "MODE",
                "DATE",
                "DAY",
                "SIDE",
                "DIR",
                0.25,
                0.2604166666666667,
                0.2708333333333333,
            ]
        )
        ws.append(
            [
                96,
                "Staten Island",
                "Forest Avenue",
                "Regan Avenue",
                "Davis Avenue",
                "Ped",
                datetime(2025, 5, 6),
                "Tue",
                "N",
                "WB",
                2,
                0,
                None,
            ]
        )
        ws.append(["", "", "", "", "", "", "", "", "", "EB", 3, None, 4])

    parsed = parse_deliverable_file(
        filename="Master List 2025.xlsx",
        payload=_workbook_bytes(build),
    )
    assert parsed.deliv_type_name == "Bikes and Peds"
    assert parsed.parse_summary["format"] == "xlsx_nyc_peds_masterlist"
    assert parsed.parse_summary["row_count"] == 4
    rows = parsed.parse_summary["rows"]
    assert rows[0]["movement"] == "NWB"
    assert rows[0]["direction"] == "WB"
    assert rows[0]["count"] == 2
    assert rows[1]["movement"] == "NWB"
    assert rows[1]["count"] == 0
    assert rows[2]["movement"] == "NEB"
    assert rows[2]["side"] == "N"
    assert rows[2]["direction"] == "EB"
    assert rows[2]["count"] == 3
    assert rows[3]["movement"] == "NEB"
    assert rows[3]["count"] == 4

    from app.count_data.transformers import transform_parsed_deliverable

    observations = transform_parsed_deliverable(parsed)
    assert len(observations) == 4
    assert float(observations[1].value) == 0.0
    assert observations[1].class_code == "BT-PEDS"
    assert observations[1].metric_name == "Pedestrian Count"
    assert parsed.parse_summary["interval_type_name"] == "15-minute"
