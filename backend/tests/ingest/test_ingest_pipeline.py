from __future__ import annotations

import io

from app.ingest.extractors.registry import ExtractorRegistry
from app.ingest.pipeline import IngestPipeline
from app.ingest.readers import ReaderRegistry


def test_manual_template_config_extractor() -> None:
    csv = (
        "Project ID:,PRJ-9,,,,,\n"
        "Location ID:,42,,,,,\n"
        "Location:,Main,,,,,\n"
        ",,,,,,\n"
        "date,time,direction,class,count,speed\n"
        "6/10/2025,7:00,NBL,2,8,\n"
        "6/10/2025,7:15,NBT,2,6,\n"
    ).encode("utf-8")

    pipeline = IngestPipeline(readers=ReaderRegistry(), extractors=ExtractorRegistry())
    workbook = pipeline.read("manual.csv", csv)
    detected = pipeline.detect(workbook)
    assert detected["ok"] is True
    assert detected["extractor_id"] == "manual_template"

    dataset, confidence, extractor_id = pipeline.extract(workbook, project_hint="PRJ-9")
    assert extractor_id == "manual_template"
    assert confidence >= 0.55
    assert dataset.row_count == 2
    assert dataset.metadata.deliverable_type == "Other Final Deliverable"
    assert dataset.observations[0].movement == "NBL"
    assert float(dataset.observations[1].value) == 6.0


def test_tmc_wide_config_extractor() -> None:
    csv = (
        "INTID,Date,TIME,NBL,NBT,NBR\n"
        "42,2024-06-01,08:00,1,2,3\n"
    ).encode("utf-8")
    # Combine date+time is not automatic in config extractor — use ISO interval column instead
    csv = (
        "INTID,interval,NBL,NBT,NBR\n"
        "42,2024-06-01T08:00:00,1,2,3\n"
    ).encode("utf-8")

    pipeline = IngestPipeline()
    workbook = pipeline.read("tmc.csv", csv)
    dataset, _, extractor_id = pipeline.extract(workbook, project_hint="PRJ-1")
    assert extractor_id in {"tmc_long", "manual_template"} or dataset.row_count >= 3
    assert dataset.row_count == 3
    movements = {o.movement for o in dataset.observations}
    assert "NBL" in movements
    assert "NBT" in movements


def test_registry_lists_config_plugins() -> None:
    ids = ExtractorRegistry().list_ids()
    assert "manual_template" in ids
    assert "tmc_long" in ids
    assert "legacy_parse_adapter" in ids
    # LLM-authored configs
    for expected in (
        "atr_volume_channel",
        "class_channel_wide",
        "nds_class_bin_15min",
        "nds_speed_bin_15min",
        "nds_weekday_class_report",
        "parking_occupancy_zone",
        "prn_atr_15min",
        "prn_class_fhwa13",
        "prn_lane_volume",
        "synchro_tmc",
        "traffix_tmc",
    ):
        assert expected in ids, f"missing extractor config: {expected}"


def test_reader_skips_metadata_rows_for_headers() -> None:
    from app.ingest.readers import ReaderRegistry

    csv = (
        "Project Report\n"
        "Site Name,Highway 9\n"
        "\n"
        "Date,Time,Channel,Volume\n"
        "2024-06-01,08:00,1,10\n"
    ).encode("utf-8")
    wb = ReaderRegistry().read("atr.csv", csv)
    headers = {h.lower() for h in (wb.primary.headers if wb.primary else [])}
    assert "date" in headers
    assert "volume" in headers
    pipeline = IngestPipeline()
    dataset, _, extractor_id = pipeline.extract(wb, project_hint="PRJ-1")
    assert extractor_id == "atr_volume_channel"
    assert dataset.row_count == 1


def test_extract_prefers_config_over_legacy() -> None:
    """Legacy ranks last; a matching config should win over Other Final Deliverable."""
    csv = (
        "station_id,time,count,direction\n"
        "STN1,2024-06-01T08:00:00,5,NB\n"
    ).encode("utf-8")
    pipeline = IngestPipeline()
    wb = pipeline.read("prn.csv", csv)
    detected = pipeline.detect(wb)
    assert detected["ok"] is True
    assert detected["extractor_id"] == "prn_atr_15min"
    assert detected["deliv_type_name"] == "PRN"
    dataset, _, extractor_id = pipeline.extract(wb, project_hint="PRJ-1")
    assert extractor_id == "prn_atr_15min"
    assert dataset.row_count == 1


def test_date_time_columns_combined() -> None:
    csv = (
        "Date,Time,Channel,Volume\n"
        "2024-06-01,08:15,1,12\n"
        "2024-06-01,08:30,1,9\n"
    ).encode("utf-8")
    pipeline = IngestPipeline()
    workbook = pipeline.read("atr_channel.csv", csv)
    dataset, _, extractor_id = pipeline.extract(workbook, project_hint="PRJ-1")
    assert extractor_id == "atr_volume_channel"
    assert dataset.row_count == 2
    assert dataset.observations[0].obs_timestamp.hour == 8
    assert dataset.observations[0].obs_timestamp.minute == 15
    assert dataset.observations[0].lane == "1"
    assert float(dataset.observations[0].value) == 12.0


def test_synchro_tmc_wide_with_date_time() -> None:
    csv = (
        "Date,Time,INTID,NBL,NBT,NBR,SBL,SBT,SBR,EBL,EBT,EBR,WBL,WBT,WBR\n"
        "06/01/2024,08:00,42,1,2,3,0,0,0,0,0,0,0,0,0\n"
    ).encode("utf-8")
    pipeline = IngestPipeline()
    workbook = pipeline.read("synchro.csv", csv)
    dataset, _, extractor_id = pipeline.extract(workbook, project_hint="PRJ-1")
    assert extractor_id == "synchro_tmc"
    non_zero = [o for o in dataset.observations if float(o.value) > 0]
    assert len(non_zero) == 3
    assert {o.movement for o in non_zero} == {"NBL", "NBT", "NBR"}
    assert non_zero[0].obs_timestamp.hour == 8


def test_atr_volume_wide_channels_accepted() -> None:
    """atr_volume must accept channel_a/channel_b (forbidden 'channel' used to substring-block them)."""
    csv = (
        "interval,channel_a,channel_b\n"
        "2024-06-01T08:00:00,10,12\n"
    ).encode("utf-8")
    pipeline = IngestPipeline()
    workbook = pipeline.read("atr_wide.csv", csv)
    detected = pipeline.detect(workbook)
    assert detected["ok"] is True
    assert detected["extractor_id"] == "atr_volume"
    dataset, _, extractor_id = pipeline.extract(workbook, project_hint="PRJ-1")
    assert extractor_id == "atr_volume"
    assert dataset.row_count == 2
    assert {o.lane for o in dataset.observations} == {"CHANNEL_A", "CHANNEL_B"}


def test_traffix_tmc_accepts_date_time() -> None:
    """traffix_tmc previously forbade date/time and had no timestamp columns — uploads failed."""
    csv = (
        "Date,Time,INTID,NBL,NBT,NBR,SBL,SBT,SBR,EBL,EBT,EBR,WBL,WBT,WBR\n"
        "06/01/2024,08:00,99,1,2,3,0,0,0,0,0,0,0,0,0\n"
    ).encode("utf-8")
    pipeline = IngestPipeline()
    workbook = pipeline.read("traffix.csv", csv)
    dataset, _, extractor_id = pipeline.extract(workbook, project_hint="PRJ-1")
    # synchro_tmc also matches; either is fine as long as extraction succeeds
    assert extractor_id in {"traffix_tmc", "synchro_tmc"}
    non_zero = [o for o in dataset.observations if float(o.value) > 0]
    assert len(non_zero) == 3
    assert non_zero[0].obs_timestamp.hour == 8


def test_config_extractor_parses_all_worksheets() -> None:
    from openpyxl import Workbook

    wb = Workbook()
    ws1 = wb.active
    ws1.title = "Day1"
    ws1.append(["Project ID:", "PRJ-9", "", "", "", ""])
    ws1.append(["Location ID:", "42", "", "", "", ""])
    ws1.append(["Location:", "Main", "", "", "", ""])
    ws1.append(["", "", "", "", "", ""])
    ws1.append(["date", "time", "direction", "class", "count", "speed"])
    ws1.append(["6/10/2025", "7:00", "NBL", "2", "8", ""])
    ws2 = wb.create_sheet("Day2")
    ws2.append(["Project ID:", "PRJ-9", "", "", "", ""])
    ws2.append(["Location ID:", "42", "", "", "", ""])
    ws2.append(["Location:", "Main", "", "", "", ""])
    ws2.append(["", "", "", "", "", ""])
    ws2.append(["date", "time", "direction", "class", "count", "speed"])
    ws2.append(["6/10/2025", "7:15", "NBT", "2", "6", ""])
    ws3 = wb.create_sheet("Totals")
    ws3.append(["total", "value"])
    ws3.append(["all", 10])

    buf = io.BytesIO()
    wb.save(buf)
    payload = buf.getvalue()

    pipeline = IngestPipeline()
    workbook = pipeline.read("multi.xlsx", payload)
    dataset, _, extractor_id = pipeline.extract(workbook, project_hint="PRJ-9")
    assert extractor_id == "manual_template"
    assert dataset.row_count == 2
    worksheets = {o.worksheet for o in dataset.observations}
    assert worksheets == {"Day1", "Day2"}
    assert all(o.source_file == "multi.xlsx" for o in dataset.observations)
    assert dataset.metadata.extras.get("worksheets") == ["Day1", "Day2"]


def test_parking_occupancy_zone_time_only_interval() -> None:
    """Parking PKG workbooks often store study date above the table and time-only intervals."""
    import io
    from datetime import datetime, time

    from openpyxl import Workbook

    wb = Workbook()
    ws = wb.active
    ws.append(["Project ID", "25-510072"])
    ws.append(["Date", datetime(2025, 6, 1)])
    ws.append(["Interval", "Zone 1", "Zone 2", "Overall", "Inventory"])
    ws.append([time(8, 0), 12, 8, 20, 50])
    ws.append(["08:15:00", 10, 9, 19, 50])

    buf = io.BytesIO()
    wb.save(buf)

    pipeline = IngestPipeline()
    workbook = pipeline.read("25-510072 PKG.xlsx", buf.getvalue())
    dataset, _, extractor_id = pipeline.extract(workbook, project_hint="25-510072")
    assert extractor_id == "parking_occupancy_zone"
    assert dataset.row_count == 8
    assert dataset.metadata.deliverable_type == "Parking"
    assert dataset.metadata.project_id == "25-510072"
    lanes = {o.lane for o in dataset.observations}
    assert lanes == {"ZONE 1", "ZONE 2", "OVERALL", "INVENTORY"}
    assert dataset.observations[0].obs_timestamp.date().isoformat() == "2025-06-01"


def test_transform_preserves_worksheet() -> None:
    from app.count_data.transformers import transform_parsed_deliverable
    from app.deliverable.deliverable_parse import ParsedDeliverable

    parsed = ParsedDeliverable(
        deliv_type_name="ATR Volume",
        project_code="PRJ-1",
        parse_summary={
            "format": "xlsx_alg_channel_volume",
            "sheets": ["Lane1", "Lane2"],
            "rows": [
                {
                    "sheet": "Lane1",
                    "interval": "2024-06-01T08:00:00",
                    "channel": "1",
                    "values": {"VOLUME": 5},
                },
                {
                    "sheet": "Lane2",
                    "interval": "2024-06-01T08:00:00",
                    "channel": "2",
                    "values": {"VOLUME": 7},
                },
            ],
        },
    )
    observations = transform_parsed_deliverable(parsed)
    assert len(observations) == 2
    assert {o.worksheet for o in observations} == {"Lane1", "Lane2"}
    assert {float(o.value) for o in observations} == {5.0, 7.0}


def test_nycdot_peds_grid_parses_all_worksheets() -> None:
    from datetime import datetime, time

    from openpyxl import Workbook

    from app.ingest.extractors.adapters.nycdot_grid import NycdotPedsGridAdapter
    from app.ingest.readers import ExcelReader

    wb = Workbook()
    ws1 = wb.active
    ws1.title = "Day1"
    ws1.append(["Date", datetime(2025, 6, 10)])
    ws1.append(["Start Time", "1", "2", "3"])
    ws1.append([time(7, 0), 4, 5, 6])
    ws2 = wb.create_sheet("Day2")
    ws2.append(["Date", datetime(2025, 6, 11)])
    ws2.append(["Start Time", "1", "2", "3"])
    ws2.append([time(8, 0), 7, 8, 9])
    ws3 = wb.create_sheet("Cover")
    ws3.append(["Notes", "ignore"])

    buf = io.BytesIO()
    wb.save(buf)
    workbook = ExcelReader().read("nycdot-peds.xlsx", buf.getvalue())
    dataset = NycdotPedsGridAdapter().extract(workbook, project_hint="PRJ-1")
    assert dataset.row_count == 6
    assert {o.worksheet for o in dataset.observations} == {"Day1", "Day2"}
    assert dataset.metadata.extras.get("worksheets") == ["Day1", "Day2"]


def test_nds_tmc_extracts_hidden_ped_crosswalk_sheets() -> None:
    """NDS ALG workbooks mix NL/NT tabs with NORTH LEG ped tabs (often hidden)."""
    from datetime import datetime, time

    from openpyxl import Workbook

    from app.ingest.readers import ExcelReader

    wb = Workbook()
    tmc = wb.active
    tmc.title = "Data - Total"
    tmc.sheet_state = "visible"
    tmc.append(["Location:", "Main & 1st"])
    tmc.append(["Date:", datetime(2026, 2, 3)])
    tmc.append(["AM", "NORTHBOUND", None, None, "SOUTHBOUND"])
    tmc.append([None, "NL", "NT", "NR", "SL", "ST", "SR"])
    tmc.append([time(7, 0), 1, 2, 3, 4, 5, 6])

    peds = wb.create_sheet("Data - Total Peds")
    peds.sheet_state = "hidden"
    peds.append(["Location:", "Main & 1st", None, None, None, None, "Project ID:", "26-120066-001"])
    peds.append(["City:", "Tampa", None, None, None, None, "Date:", datetime(2026, 2, 3)])
    peds.append([None, "Data - Total Peds"])
    peds.append(["NS/EW Streets:", "Main", None, "Main", None, "1st", None, "1st"])
    peds.append(["AM", "NORTH LEG", None, "SOUTH LEG", None, "EAST LEG", None, "WEST LEG"])
    peds.append([None, "EB", "WB", "EB", "WB", "NB", "SB", "NB", "SB", "TOTAL"])
    peds.append([time(7, 15), 1, 0, 0, 0, 2, 0, 0, 0, 3])
    peds.append(["TOTAL VOLUMES :", 1, 0, 0, 0, 2, 0, 0, 0, 3])

    cross = wb.create_sheet("Data - Pedestrians (Crosswalks)")
    cross.sheet_state = "visible"
    cross.append(["Location:", "Main & 1st", None, None, None, None, "Date:", datetime(2026, 2, 3)])
    cross.append(["AM", "NORTH LEG", None, "SOUTH LEG", None, "EAST LEG", None, "WEST LEG"])
    cross.append([None, "EB", "WB", "EB", "WB", "NB", "SB", "NB", "SB", "TOTAL"])
    cross.append([time(8, 0), 0, 1, 0, 0, 0, 0, 0, 0, 1])

    buf = io.BytesIO()
    wb.save(buf)
    pipeline = IngestPipeline(readers=ReaderRegistry(), extractors=ExtractorRegistry())
    workbook = pipeline.read("nds-mixed.xlsx", buf.getvalue())
    assert {s.name for s in workbook.sheets} >= {
        "Data - Total",
        "Data - Total Peds",
        "Data - Pedestrians (Crosswalks)",
    }

    dataset, _confidence, extractor_id = pipeline.extract(workbook, project_hint="26-120066")
    assert extractor_id == "nds_tmc"
    sheets = {o.worksheet for o in dataset.observations}
    assert "Data - Total" in sheets
    assert "Data - Total Peds" in sheets
    assert "Data - Pedestrians (Crosswalks)" in sheets
    assert dataset.metadata.extras.get("workbook_sheets") == [
        "Data - Total",
        "Data - Total Peds",
        "Data - Pedestrians (Crosswalks)",
    ]

    ped_obs = [o for o in dataset.observations if o.worksheet == "Data - Total Peds"]
    assert {o.movement for o in ped_obs} >= {"NEB", "ENB"}
    assert any(float(o.value) == 1.0 and o.movement == "NEB" for o in ped_obs)
    assert any(float(o.value) == 2.0 and o.movement == "ENB" for o in ped_obs)
