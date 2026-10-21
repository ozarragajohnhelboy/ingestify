from __future__ import annotations

import io
import uuid
from unittest.mock import MagicMock

import pytest

from app.ingest.extractors.registry import ExtractorRegistry
from app.ingest.pipeline import IngestPipeline
from app.ingest.readers import ReaderRegistry


def test_pipeline_run_short_circuits_loaded_duplicate(monkeypatch) -> None:
    existing_trans_id = uuid.uuid4()
    existing = MagicMock()
    existing.trans_id = existing_trans_id

    def fail_read(*_args, **_kwargs):
        raise AssertionError("read() must not run for loaded duplicates")

    monkeypatch.setattr(
        "app.ingest.pipeline._find_by_file_hash",
        lambda _db, _file_hash: existing,
    )
    monkeypatch.setattr("app.ingest.pipeline._payload_status", lambda _row: "LOADED")
    monkeypatch.setattr("app.ingest.pipeline._payload_row_count", lambda _row: 42)

    pipeline = IngestPipeline(readers=ReaderRegistry(), extractors=ExtractorRegistry())
    pipeline.read = fail_read

    db = MagicMock()
    study = MagicMock()
    study.job_txn_id = uuid.uuid4()
    db.scalars.return_value.first.return_value = study

    result = pipeline.run(
        db,
        filename="manual.csv",
        payload=b"date,time,direction,class,count\n6/10/2025,7:00,NBL,2,8\n",
        project_code="PRJ-9",
        created_by="tester",
    )

    assert result.ok is True
    assert result.etl_status == "duplicate"
    assert result.ingest_id == str(existing_trans_id)
    assert result.fact_count == 42


def test_pipeline_run_can_reingest_when_duplicate_override_enabled(monkeypatch) -> None:
    existing = MagicMock()
    existing.trans_id = uuid.uuid4()

    monkeypatch.setattr(
        "app.ingest.pipeline._find_by_file_hash",
        lambda _db, _file_hash: existing,
    )
    monkeypatch.setattr("app.ingest.pipeline._payload_status", lambda _row: "LOADED")

    pipeline = IngestPipeline(readers=ReaderRegistry(), extractors=ExtractorRegistry())

    def fail_read(*_args, **_kwargs):
        raise ValueError("forced read path")

    pipeline.read = fail_read

    db = MagicMock()
    result = pipeline.run(
        db,
        filename="manual.csv",
        payload=b"date,time,direction,class,count\n6/10/2025,7:00,NBL,2,8\n",
        project_code="PRJ-9",
        created_by="tester",
        allow_duplicate_reingest=True,
    )

    assert result.ok is False
    assert "forced read path" in str(result.error)
    assert result.etl_status is None


def test_load_canonical_dataset_can_reingest_duplicate_hash(monkeypatch) -> None:
    from unittest.mock import MagicMock

    from app.ingest.loaders import star_schema as star_mod

    existing = MagicMock()
    existing.trans_id = uuid.uuid4()

    monkeypatch.setattr(star_mod, "_find_by_file_hash", lambda _db, _hash: existing)
    monkeypatch.setattr(star_mod, "_payload_status", lambda _row: "LOADED")
    monkeypatch.setattr(star_mod, "ensure_deliv_proj_id", lambda *_args, **_kwargs: uuid.uuid4())
    monkeypatch.setattr(star_mod, "ensure_deliv_loc_id", lambda *_args, **_kwargs: uuid.uuid4())
    monkeypatch.setattr(star_mod, "resolve_deliv_location_index", lambda **_kwargs: "001")
    monkeypatch.setattr(star_mod, "VehicleTypeResolver", lambda *_args, **_kwargs: MagicMock())

    db = MagicMock()
    dataset = MagicMock()
    dataset.metadata = MagicMock(
        project_id="26-360169",
        station_id=None,
        intersection_int_id=None,
        node_id=None,
        segment_id=None,
        location_on=None,
        city=None,
        location_from=None,
        location_to=None,
        borough_code=None,
        latitude=None,
        longitude=None,
        deliverable_type="Bikes and Peds",
        worksheet=None,
        extras={},
        interval_min=15,
    )
    dataset.extractor_id = "nycdot_bikes_ebikes_grid"
    dataset.source_format = "excel"
    dataset.observations = []

    result = star_mod.load_canonical_dataset(
        db,
        dataset=dataset,
        filename="sample.xlsx",
        file_hash="abc123",
        file_size=10,
        created_by="tester",
        allow_duplicate_reingest=True,
    )

    assert result["status"] == "loaded"
    assert result["status"] != "duplicate"
    db.add.assert_called()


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


def test_nycdot_volume_preamble_direction_and_fhwa() -> None:
    """NYCDOT Volume: Direction + FHWA code live in preamble; table is Date/Time/Count only."""
    csv = (
        "Version,1,,,,\n"
        "Count Type,ATR,,,,\n"
        "Segment ID,84372,,,,\n"
        "Station ID,,,,,\n"
        "Location1 (On),College Point Blvd,,,,\n"
        "Location2 (From),39th Ave,,,,\n"
        "Location3 (To),37th Ave,,,,\n"
        "Direction,NB,,,,\n"
        "FHWA code,1,,,,\n"
        "Borough Code,4,,,,\n"
        "Start Date,05/02/26,,,,\n"
        "Start Time,12:00 AM,,,,\n"
        "End Date,05/10/26,,,,\n"
        "End Time,11:45 PM,,,,\n"
        "Machine Number,,,,,\n"
        "Interval (min),15,,,,\n"
        ",,,,,\n"
        ",,,,,\n"
        "Date,Time,Count,,,\n"
        "5/2/2026,12:00 AM,76,,,\n"
        "5/2/2026,12:15 AM,61,,,\n"
    ).encode("utf-8")

    pipeline = IngestPipeline(readers=ReaderRegistry(), extractors=ExtractorRegistry())
    workbook = pipeline.read("164971 NB.csv", csv)
    detected = pipeline.detect(workbook)
    assert detected["ok"] is True

    dataset, _confidence, extractor_id = pipeline.extract(workbook, project_hint="26-360073")
    assert extractor_id == "manual_template"
    assert dataset.row_count >= 2
    first = dataset.observations[0]
    assert first.vehicle_class == "FHWA1"
    assert first.fhwa_class_number == 1
    assert first.movement == "NB"
    assert first.direction == "NB"
    assert float(first.value) == 76.0


def test_nycdot_volume_direction_column_header() -> None:
    """NYCDOT Volume may rename Count to NB/SB/EB/WB when one direction per file."""
    from openpyxl import Workbook
    from datetime import datetime

    wb = Workbook()
    ws = wb.active
    ws.title = "164972 NB"
    ws.append(["Version:", "1"])
    ws.append(["Count Type:", "ATR"])
    ws.append(["Segment ID:", "116830"])
    ws.append(["Direction:", "NB"])
    ws.append(["FHWA code:", "1"])
    ws.append(["Start Date:", datetime(2026, 5, 2)])
    ws.append(["Date", "Time", "NB"])
    ws.append([datetime(2026, 5, 2), "12:00 AM", 76])
    ws.append([datetime(2026, 5, 2), "12:15 AM", 61])

    buf = io.BytesIO()
    wb.save(buf)
    pipeline = IngestPipeline(readers=ReaderRegistry(), extractors=ExtractorRegistry())
    workbook = pipeline.read("164972 NB.xlsx", buf.getvalue())
    detected = pipeline.detect(workbook)
    assert detected["ok"] is True
    assert detected["extractor_id"] == "nycdot_volume"

    dataset, _, extractor_id = pipeline.extract(workbook, project_hint="26-360073")
    assert extractor_id == "nycdot_volume"
    assert dataset.row_count == 2
    first = dataset.observations[0]
    assert first.movement == "NB"
    assert first.vehicle_class == "FHWA1"
    assert float(first.value) == 76.0


def test_nds_tmc_oregon_classification_tabs() -> None:
    """Oregon TMC template: classification per worksheet + embedded preamble dates."""
    from datetime import time

    from openpyxl import Workbook

    wb = Workbook()
    car = wb.active
    car.title = "Car"
    car.append(["Turning Movement Count"])
    car.append(["Date:", "06/03/2026"])
    car.append(["IntID:", "999110998"])
    car.append(["TIME", "SWR", "SWT", "SWL", "NWR", "NWT", "NWL"])
    car.append(["6:00 AM", 5, 42, 0, 2, 0, 0])

    bikes = wb.create_sheet("Bikes")
    bikes.append(["Turning Movement Count"])
    bikes.append(["Date: 06/03/2026"])
    bikes.append(["Int ID: 999110998"])
    bikes.append(["TIME", "SWR", "SWT", "SWL", "col", "NWR", "NWT", "NWL", "col_1"])
    bikes.append(["6:15 AM", 0, 1, 0, 0, 0, 0, 0, 0])

    fhwa = wb.create_sheet("FHWA Class 1")
    fhwa.append(["Turning Movement Count"])
    fhwa.append(["Date: 06/03/2026"])
    fhwa.append(["Int ID: 999110998"])
    fhwa.append(["TIME", "SWR", "SWT", "SWL", "col", "NWR", "NWT", "NWL"])
    fhwa.append(["6:30 AM", 0, 1, 0, 0, 0, 0, 0])

    buf = io.BytesIO()
    wb.save(buf)
    pipeline = IngestPipeline(readers=ReaderRegistry(), extractors=ExtractorRegistry())
    workbook = pipeline.read("999110998.xlsx", buf.getvalue())
    dataset, _, extractor_id = pipeline.extract(workbook, project_hint="999110998")
    assert extractor_id == "nds_tmc"
    sheets = {o.worksheet for o in dataset.observations}
    assert sheets == {"Car", "Bikes", "FHWA Class 1"}
    by_sheet = {o.worksheet: o.vehicle_class for o in dataset.observations}
    assert by_sheet["Car"] == "BT-CARS"
    assert by_sheet["Bikes"] == "BT-BIKES"
    assert by_sheet["FHWA Class 1"] == "BT-CLASS-01"
    car_obs = [o for o in dataset.observations if o.worksheet == "Car"]
    assert car_obs[0].obs_timestamp.time() == time(6, 0)
    assert float(car_obs[0].value) == 5.0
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
    assert dataset.observations[0].movement == "CH_1"
    assert float(dataset.observations[0].value) == 12.0


def test_synchro_tmc_compact_hhmm_keeps_movement_and_count() -> None:
    csv = (
        "Turning Movement Count,,,NDS Job #26-510037\n"
        "60 Minute Counts\n"
        "Date,TIME,INTID,NBL,NBT,NBR,SBL,SBT,SBR,EBL,EBT,EBR,WBL,WBT,WBR\n"
        "4/21/2026,1630,1,1,2,1,30,16,173,22,461,12,7,524,49\n"
        "4/21/2026,1630,2,48,30,17,0,0,0,18,477,0,0,694,9\n"
    ).encode("utf-8")
    pipeline = IngestPipeline()
    workbook = pipeline.read("26-510037Synchro_PM.csv", csv)
    dataset, _, extractor_id = pipeline.extract(workbook, project_hint="26-510037")
    assert extractor_id == "synchro_tmc"
    assert dataset.metadata.deliverable_type == "Synchro"
    assert dataset.metadata.interval_min == 60
    nbl = [o for o in dataset.observations if o.movement == "NBL"]
    assert {o.obs_timestamp.hour for o in dataset.observations} == {16}
    assert {o.obs_timestamp.minute for o in dataset.observations} == {30}
    assert sorted(int(o.value) for o in nbl) == [1, 48]
    assert {o.dimensions.get("intid") for o in nbl} == {"1", "2"}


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
    ws1.append(["Node ID:", "34427"])
    ws1.append(["Location1 (N/S):", "117th St"])
    ws1.append(["Location2 (E/W):", "Jamaica Ave"])
    ws1.append(["Start Date:", datetime(2025, 6, 10)])
    ws1.append(["Interval (min):", "15 MIN"])
    ws1.append(["location", "163698"])
    ws1.append(["Surveyors", "", "", "Date", datetime(2025, 6, 10)])
    ws1.append(["", "Sidewalks Number"])
    ws1.append(["Start Time", "1", "2", "3"])
    ws1.append([time(7, 0), 4, 5, 6])
    ws2 = wb.create_sheet("Day2")
    ws2.append(["Start Date:", datetime(2025, 6, 11)])
    ws2.append(["Interval (min):", "15 MIN"])
    ws2.append(["location", "163698"])
    ws2.append(["Surveyors", "", "", "Date", datetime(2025, 6, 11)])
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
    assert dataset.metadata.deliverable_type == "Bikes and Peds"
    assert dataset.metadata.node_id == "34427"
    assert dataset.metadata.station_id == "163698"
    assert dataset.metadata.intersection_int_id == "163698"
    assert dataset.metadata.location_on == "117th St / Jamaica Ave"
    assert dataset.metadata.interval_min == 15
    assert dataset.metadata.study_date == datetime(2025, 6, 10)
    assert all(o.vehicle_class == "BT-PEDS" for o in dataset.observations)
    assert {o.movement for o in dataset.observations} == {"1", "2", "3"}
    assert all(o.direction is None for o in dataset.observations)
    assert dataset.observations[0].obs_timestamp == datetime(2025, 6, 10, 7, 0)


def test_nycdot_peds_grid_two_sidewalk_columns() -> None:
    from datetime import datetime, time

    from openpyxl import Workbook

    from app.ingest.extractors.adapters.nycdot_grid import NycdotPedsGridAdapter
    from app.ingest.readers import ExcelReader

    wb = Workbook()
    ws = wb.active
    ws.title = "Peds Wkdy"
    ws.append(["Node ID:", "360072"])
    ws.append(["Start Date:", datetime(2025, 4, 14)])
    ws.append(["Interval (min):", "15 MIN"])
    ws.append(["location", "164188"])
    ws.append(["Surveyors", "", "", "Date", datetime(2025, 4, 14)])
    ws.append(["", "Sidewalks Number"])
    ws.append(["Start Time", "1", "2"])
    ws.append([time(7, 0), 0, 2])
    ws.append([time(7, 15), 1, 3])

    buf = io.BytesIO()
    wb.save(buf)
    workbook = ExcelReader().read("26-360072-164188 Peds Weekday 1.xlsx", buf.getvalue())
    dataset = NycdotPedsGridAdapter().extract(workbook, project_hint="26-360072")
    assert dataset.row_count == 4
    assert {o.movement for o in dataset.observations} == {"1", "2"}


def test_nycdot_bikes_ebikes_grid_detects_and_extracts() -> None:
    from datetime import datetime, time

    from openpyxl import Workbook

    from app.ingest.extractors.adapters.nycdot_grid import (
        NycdotBikesEbikesGridAdapter,
        NycdotTmcGridAdapter,
    )
    from app.ingest.pipeline import IngestPipeline
    from app.ingest.extractors.registry import ExtractorRegistry
    from app.ingest.readers import ExcelReader, ReaderRegistry

    wb = Workbook()
    ws = wb.active
    ws.title = "162041 Weekend"
    ws.append(["Version: ", 1])
    ws.append(["Count Type:", "PEDESTRIAN"])
    ws.append(["Segment ID: ", 72566])
    ws.append(["Location1 (N/S):", "Amsterdam Ave"])
    ws.append(["Location2 (E/W):", "High Bridge Park"])
    ws.append(["Borough Code:", 1])
    ws.append(["Start Date:", "9/13/2025"])
    ws.append(["Start Time:", time(7, 0)])
    ws.append(["Interval (min):", "15 MIN"])
    for _ in range(20):
        ws.append([])
    ws.append([None, None, "DIR", None, 1, 2, 3, 4])
    ws.append(["From", "To", "Class", "Sub-Class", 10, 20, 30, 40])
    ws.append([time(7, 0), time(7, 15), "Bicycles", "Spandex", 1, 0, 2, 0])
    ws.append([None, None, None, "Streetwear", 0, 1, 0, 3])
    ws.append([None, None, "E-Bikes", "E-Spandex", 0, 0, 1, 0])
    ws.append([None, None, "PEDS", "Walker", 2, 0, 0, 1])

    buf = io.BytesIO()
    wb.save(buf)
    payload = buf.getvalue()

    detect_wb = ExcelReader().read_for_detect("25-360169 - 162041 Weekend.xlsx", payload)
    bikes = NycdotBikesEbikesGridAdapter()
    tmc = NycdotTmcGridAdapter()
    assert bikes.matches(detect_wb) >= 0.85
    assert tmc.matches(detect_wb) == 0.0

    pipeline = IngestPipeline(readers=ReaderRegistry(), extractors=ExtractorRegistry())
    detected = pipeline.detect(
        detect_wb,
        extractor_hints=["nycdot_bikes_ebikes_grid"],
        strict_hints=True,
    )
    assert detected["ok"] is True
    assert detected["extractor_id"] == "nycdot_bikes_ebikes_grid"
    assert detected["deliv_type_name"] == "Bikes and Peds"

    full_wb = ExcelReader().read("25-360169 - 162041 Weekend.xlsx", payload)
    dataset = bikes.extract(full_wb, project_hint="25-360169")
    assert dataset.metadata.deliverable_type == "Bikes and Peds"
    assert dataset.metadata.segment_id == "72566"
    assert dataset.row_count > 0
    assert {o.movement for o in dataset.observations} == {"1", "2", "3", "4"}
    classes = {o.vehicle_class for o in dataset.observations}
    assert any("Bicycles" in c for c in classes)
    assert any("E-Bikes" in c for c in classes)
    assert any("PEDS" in c for c in classes)
    assert dataset.observations[0].obs_timestamp == datetime(2025, 9, 13, 7, 0)


def test_nycdot_bikes_ebikes_grid_two_dir_legs_with_segment_headers() -> None:
    from datetime import datetime, time

    from openpyxl import Workbook

    from app.ingest.extractors.adapters.nycdot_grid import NycdotBikesEbikesGridAdapter
    from app.ingest.pipeline import IngestPipeline
    from app.ingest.extractors.registry import ExtractorRegistry
    from app.ingest.readers import ExcelReader, ReaderRegistry

    wb = Workbook()
    ws = wb.active
    ws.title = "162043 Weekend"
    ws.append(["Version: ", 1])
    ws.append(["Count Type:", "PEDESTRIAN"])
    ws.append(["Segment ID: ", 72566])
    ws.append(["Start Date:", "4/14/2025"])
    ws.append(["Start Time:", time(7, 0)])
    ws.append(["Interval (min):", "15 MIN"])
    for _ in range(20):
        ws.append([])
    ws.append(["DIR", "1", "2"])
    ws.append(["From", "To", "Class", "Sub-Class", "123", "133"])
    ws.append([time(7, 0), time(7, 15), "Bicycles", "Spandex", 0, 1])
    ws.append([None, None, "PEDS", "Walker", 2, 0])

    buf = io.BytesIO()
    wb.save(buf)
    payload = buf.getvalue()

    detect_wb = ExcelReader().read_for_detect("25-360169 - 162043 Weekend.xlsx", payload)
    adapter = NycdotBikesEbikesGridAdapter()
    assert adapter.matches(detect_wb) >= 0.85

    pipeline = IngestPipeline(readers=ReaderRegistry(), extractors=ExtractorRegistry())
    detected = pipeline.detect(detect_wb, fast_rank=True)
    assert detected["ok"] is True
    assert detected["extractor_id"] == "nycdot_bikes_ebikes_grid"

    full_wb = ExcelReader().read("25-360169 - 162043 Weekend.xlsx", payload)
    dataset = adapter.extract(full_wb, project_hint="25-360169")
    assert dataset.row_count > 0
    assert {o.movement for o in dataset.observations} == {"123", "133"}


def test_nycdot_bikes_ebikes_grid_ignores_column_total_header_row() -> None:
    from datetime import time

    from openpyxl import Workbook

    from app.ingest.extractors.adapters.nycdot_grid import NycdotBikesEbikesGridAdapter
    from app.ingest.readers import ExcelReader

    wb = Workbook()
    ws = wb.active
    ws.title = "162042 Weekend"
    ws.append(["Start Date:", "9/13/2025"])
    ws.append(["Start Time:", time(7, 0)])
    for _ in range(22):
        ws.append([])
    ws.append([None, None, "DIR", None, 1, 2, 3, 4, 5, 6])
    ws.append(["From", "To", "Class", "Sub-Class", 10, 12, 3, 25, 20, 7])
    ws.append([time(7, 0), time(7, 15), "Bicycles", "Spandex", 1, 0, 0, 0, 0, 0])
    ws.append([None, None, None, "Streetwear", 1, 0, 0, 0, 0, 0])
    ws.append([None, None, "E-Bikes", "E- Spandex", 0, 1, 0, 0, 0, 0])
    ws.append([None, None, "PEDS", "Walker", 0, 0, 1, 0, 0, 0])

    buf = io.BytesIO()
    wb.save(buf)
    payload = buf.getvalue()

    full_wb = ExcelReader().read("25-360169 - 162042 Weekend.xlsx", payload)
    dataset = NycdotBikesEbikesGridAdapter().extract(full_wb, project_hint="25-360169")
    assert {o.movement for o in dataset.observations} == {"1", "2", "3", "4", "5", "6"}
    assert sum(int(o.value) for o in dataset.observations if o.movement == "1") == 2


def test_detect_hint_miss_suggests_nearest_usable_parser(monkeypatch) -> None:
    """Wrong study hints should fall back to the nearest high-confidence parser, not asset."""
    from unittest.mock import MagicMock

    from app.services import deliverable_store

    calls: list[dict] = []

    class FakePipeline:
        def read(self, *_a, **_k):
            from app.ingest.readers import RawWorkbook, TableSheet

            return RawWorkbook(
                sheets=[TableSheet(name="S", headers=["NL", "NT"], rows=[])],
                source_kind="excel",
                filename="tmc.xlsx",
            )

        def detect(self, *_a, **kwargs):
            calls.append(dict(kwargs))
            if kwargs.get("strict_hints"):
                return {"ok": False, "error": "No matching deliverable extractor for table structure."}
            return {
                "ok": True,
                "extractor_id": "nds_tmc",
                "deliv_type_name": "Turning Movement Count",
                "confidence": 0.88,
                "parsed_format": "excel",
                "candidates": [
                    {
                        "extractor_id": "nds_tmc",
                        "confidence": 0.88,
                        "deliverable_type": "Turning Movement Count",
                    }
                ],
            }

    monkeypatch.setattr(deliverable_store, "get_pipeline", lambda **_: FakePipeline())
    rows = deliverable_store.detect_deliverable_files(
        MagicMock(),
        project_code="PRJ-1",
        files=[("tmc.xlsx", b"PK\x03\x04fake")],
        extractor_hints=[["class_channel_wide"]],
    )
    assert rows[0]["ok"] is True
    assert rows[0]["file_role"] == "primary"
    assert rows[0]["extractor_id"] == "nds_tmc"
    assert rows[0]["deliv_type_name"] == "Turning Movement Count"
    assert any(call.get("strict_hints") for call in calls)
    assert any(not call.get("strict_hints") and not call.get("fast_rank") for call in calls)


def test_detect_low_confidence_becomes_supporting_file(monkeypatch) -> None:
    from unittest.mock import MagicMock

    from app.services import deliverable_store

    class FakePipeline:
        def read(self, *_a, **_k):
            from app.ingest.readers import RawWorkbook, TableSheet

            return RawWorkbook(
                sheets=[TableSheet(name="S", headers=["a"], rows=[])],
                source_kind="excel",
                filename="x.xlsx",
            )

        def detect(self, *_a, **_k):
            return {
                "ok": True,
                "extractor_id": "manual_template",
                "deliv_type_name": "Other Final Deliverable",
                "confidence": 0.2,
                "parsed_format": "excel",
                "candidates": [
                    {
                        "extractor_id": "manual_template",
                        "confidence": 0.2,
                        "deliverable_type": "Other Final Deliverable",
                    }
                ],
            }

    monkeypatch.setattr(deliverable_store, "get_pipeline", lambda **_: FakePipeline())
    rows = deliverable_store.detect_deliverable_files(
        MagicMock(),
        project_code="PRJ-1",
        files=[("odd.xlsx", b"PK\x03\x04fake")],
        fallback_as_supporting_file=True,
    )
    assert rows[0]["ok"] is True
    assert rows[0]["file_role"] == "asset"
    assert rows[0]["deliv_type_name"] == "Supporting file"
    assert "too low" in (rows[0].get("detect_note") or "").lower()


def test_detect_unmatched_xlsx_is_supporting_file(monkeypatch) -> None:
    from unittest.mock import MagicMock

    from app.services import deliverable_store

    class FakePipeline:
        def read(self, *_a, **_k):
            from app.ingest.readers import RawWorkbook, TableSheet

            return RawWorkbook(
                sheets=[TableSheet(name="S", headers=["a"], rows=[])],
                source_kind="excel",
                filename="x.xlsx",
            )

        def detect(self, *_a, **_k):
            return {"ok": False, "error": "No matching deliverable extractor for table structure."}

    monkeypatch.setattr(deliverable_store, "get_pipeline", lambda **_: FakePipeline())
    rows = deliverable_store.detect_deliverable_files(
        MagicMock(),
        project_code="PRJ-1",
        files=[("counts.xlsx", b"PK\x03\x04fake")],
        fallback_as_supporting_file=True,
    )
    assert rows[0]["ok"] is True
    assert rows[0]["file_role"] == "asset"
    assert rows[0]["deliv_type_name"] == "Supporting file"
    assert rows[0]["extractor_id"] == "project_asset"
    assert "supporting file" in (rows[0].get("detect_note") or "").lower()


def test_detect_strict_rejects_unparsed_without_fallback(monkeypatch) -> None:
    from unittest.mock import MagicMock

    from app.services import deliverable_store
    from app.services.deliverable_store import UNKNOWN_DELIVERABLE_PARSE_ERROR

    class FakePipeline:
        def read(self, *_a, **_k):
            from app.ingest.readers import RawWorkbook, TableSheet

            return RawWorkbook(
                sheets=[TableSheet(name="S", headers=["a"], rows=[])],
                source_kind="excel",
                filename="x.xlsx",
            )

        def detect(self, *_a, **_k):
            return {"ok": False, "error": "No matching deliverable extractor for table structure."}

    monkeypatch.setattr(deliverable_store, "get_pipeline", lambda **_: FakePipeline())
    rows = deliverable_store.detect_deliverable_files(
        MagicMock(),
        project_code="PRJ-1",
        files=[("counts.xlsx", b"PK\x03\x04fake")],
        fallback_as_supporting_file=False,
    )
    assert rows[0]["ok"] is False
    assert not rows[0].get("manual_template_available")
    assert (rows[0].get("error") or "").startswith(UNKNOWN_DELIVERABLE_PARSE_ERROR)
    assert "universal csv template" not in (rows[0].get("error") or "").lower()


def test_log_failed_deliverable_files_one_row_per_file() -> None:
    import json
    from unittest.mock import MagicMock

    from app.models.db import DelivJobTrans
    from app.services import deliverable_store

    db = MagicMock()
    deliverable_store.log_failed_deliverable_files(
        db,
        filenames=["Counts Folder/a.csv", "b.xlsx"],
        created_by="ada",
    )
    jobs = [call.args[0] for call in db.add.call_args_list if isinstance(call.args[0], DelivJobTrans)]
    assert len(jobs) == 2
    assert all(job.loc_id is None and job.interval_start is None for job in jobs)
    assert [json.loads(job.payload) for job in jobs] == [
        {"status": "failed", "type": "deliverable", "filename": "a.csv"},
        {"status": "failed", "type": "deliverable", "filename": "b.xlsx"},
    ]


def test_detect_strict_rejects_standalone_pdf() -> None:
    from unittest.mock import MagicMock

    from app.services import deliverable_store

    rows = deliverable_store.detect_deliverable_files(
        MagicMock(),
        project_code="PRJ-1",
        files=[("report.pdf", b"%PDF-1.4")],
        fallback_as_supporting_file=False,
    )
    assert rows[0]["ok"] is False
    assert "not allowed" in (rows[0].get("error") or "").lower()


def test_detect_rejects_disallowed_extension() -> None:
    from unittest.mock import MagicMock

    from app.services import deliverable_store

    rows = deliverable_store.detect_deliverable_files(
        MagicMock(),
        project_code="PRJ-1",
        files=[("malware.exe", b"MZ")],
        fallback_as_supporting_file=False,
    )
    assert rows[0]["ok"] is False
    assert "not allowed" in (rows[0].get("error") or "").lower()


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
    assert all(o.vehicle_class == "BT-TOTAL-PEDS" for o in ped_obs)
    cross_obs = [o for o in dataset.observations if o.worksheet == "Data - Pedestrians (Crosswalks)"]
    assert cross_obs
    assert all(o.vehicle_class == "BT-PEDS" for o in cross_obs)

    total_obs = [o for o in dataset.observations if o.worksheet == "Data - Total"]
    assert total_obs
    assert all(o.vehicle_class == "BT-TOTALS" for o in total_obs)
    assert any(float(o.value) == 1.0 and o.movement == "NEB" for o in ped_obs)
    assert any(float(o.value) == 2.0 and o.movement == "ENB" for o in ped_obs)


def test_nds_dallas_peds_bikes_bare_sheet_names_set_vehicle_class() -> None:
    """Delmar-style workbooks name mode tabs Pedestrian / Bikes (no Data - prefix)."""
    from datetime import datetime, time

    from openpyxl import Workbook

    from app.count_data.lookups import resolve_fact_movement_fields

    wb = Workbook()
    peds = wb.active
    peds.title = "Pedestrian"
    peds.append(["Prepared by National Data & Surveying Services"])
    peds.append(["Dallas Pedestrian Bike Counts"])
    peds.append(["Location:", "Delmar Ave & Monticello Ave", None, None, None, None, "Date:", datetime(2026, 5, 14)])
    peds.append(["TIME", "PEDESTRIAN CROSSWALK COUNTS"])
    peds.append([None, "NORTH LEG", None, "SOUTH LEG", None, "EAST LEG", None, "WEST LEG"])
    peds.append([None, "EB", "WB", "EB", "WB", "NB", "SB", "NB", "SB", "TOTAL"])
    peds.append([time(4, 30), 1, 0, 0, 0, 1, 0, 0, 0, 2])

    bikes = wb.create_sheet("Bikes")
    bikes.append(["Prepared by National Data & Surveying Services"])
    bikes.append(["Location:", "Delmar Ave & Monticello Ave", None, None, None, None, "Date:", datetime(2026, 5, 14)])
    bikes.append(["TIME", "INTERSECTION BIKES VOLUMES"])
    bikes.append([None, "NL", "NT", "NR", "SL", "ST", "SR", "EL", "ET", "ER", "WL", "WT", "WR"])
    bikes.append([time(6, 0), 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0])

    scooters = wb.create_sheet("Motorized Scooter (XWALK)")
    scooters.append(["Location:", "Delmar Ave & Monticello Ave", None, None, None, None, "Date:", datetime(2026, 5, 14)])
    scooters.append([None, "NORTH LEG", None, "SOUTH LEG", None, "EAST LEG", None, "WEST LEG"])
    scooters.append([None, "EB", "WB", "EB", "WB", "NB", "SB", "NB", "SB", "TOTAL"])
    scooters.append([time(7, 0), 0, 1, 0, 0, 0, 0, 0, 0, 1])

    buf = io.BytesIO()
    wb.save(buf)
    pipeline = IngestPipeline(readers=ReaderRegistry(), extractors=ExtractorRegistry())
    workbook = pipeline.read("delmar-peds-bikes.xlsx", buf.getvalue())
    dataset, _confidence, extractor_id = pipeline.extract(workbook, project_hint="26-000017")
    assert extractor_id == "nds_tmc"

    by_sheet = {
        name: [o for o in dataset.observations if o.worksheet == name]
        for name in ("Pedestrian", "Bikes", "Motorized Scooter (XWALK)")
    }
    assert by_sheet["Pedestrian"]
    assert by_sheet["Bikes"]
    assert by_sheet["Motorized Scooter (XWALK)"]
    assert all(o.vehicle_class == "BT-PEDS" for o in by_sheet["Pedestrian"])
    assert all(o.vehicle_class == "BT-BIKES" for o in by_sheet["Bikes"])
    assert all(o.vehicle_class == "BT-MOTORIZED-SCOOTER-XWALK" for o in by_sheet["Motorized Scooter (XWALK)"])
    assert {o.movement for o in by_sheet["Pedestrian"]} >= {"NEB", "ENB"}
    assert any(o.movement == "NL" for o in by_sheet["Bikes"])

    for obs in dataset.observations:
        entry_name, exit_name, movement = resolve_fact_movement_fields(obs)
        assert movement
        assert entry_name
        assert exit_name
        assert obs.value is not None


def test_nds_peds_bikes_crosswalk_sheet_with_time_header_row_maps_movements() -> None:
    """CoD-style ped tabs label the matrix with TIME; do not treat TOTAL as the only value column."""
    from datetime import datetime, time

    from openpyxl import Workbook

    from app.count_data.lookups import resolve_fact_movement_fields

    wb = Workbook()
    peds = wb.active
    peds.title = "Pedestrian"
    peds.append(["Location:", "Delmar Ave & Monticello Ave", None, None, None, None, "Date:", datetime(2026, 5, 14)])
    peds.append(["TIME", "PEDESTRIAN CROSSWALK COUNTS"])
    peds.append([None, "NORTH LEG", None, "SOUTH LEG", None, "EAST LEG", None, "WEST LEG"])
    peds.append([None, "EB", "WB", "EB", "WB", "NB", "SB", "NB", "SB", "TOTAL"])
    peds.append([time(4, 30), 1, 0, 0, 0, 1, 0, 0, 0, 2])

    buf = io.BytesIO()
    wb.save(buf)
    pipeline = IngestPipeline(readers=ReaderRegistry(), extractors=ExtractorRegistry())
    workbook = pipeline.read("delmar-peds-time-header.xlsx", buf.getvalue())
    dataset, _, extractor_id = pipeline.extract(workbook, project_hint="26-000017")
    assert extractor_id == "nds_tmc"
    ped_obs = [o for o in dataset.observations if o.worksheet == "Pedestrian"]
    assert len(ped_obs) == 8
    for obs in ped_obs:
        entry_name, exit_name, movement = resolve_fact_movement_fields(obs)
        assert movement
        assert entry_name
        assert exit_name


def test_nds_peds_bikes_special_crosswalk_only_workbook_is_detected() -> None:
    """Special contracts may contain only leg/direction matrices (no NL/NT headers)."""
    from datetime import datetime, time

    from openpyxl import Workbook

    wb = Workbook()
    peds = wb.active
    peds.title = "Pedestrian"
    peds.append(["Location:", "Alexandria, LA", None, None, None, None, "Date:", datetime(2026, 6, 1)])
    peds.append(["TIME", "PEDESTRIAN CROSSWALK COUNTS"])
    peds.append([None, "NORTH LEG", None, "SOUTH LEG", None, "EAST LEG", None, "WEST LEG"])
    peds.append([None, "EB", "WB", "EB", "WB", "NB", "SB", "NB", "SB", "TOTAL"])
    peds.append([time(7, 0), 2, 1, 0, 1, 3, 0, 1, 0, 8])

    bikes = wb.create_sheet("Bikes (XWALK)")
    bikes.append(["Location:", "Alexandria, LA", None, None, None, None, "Date:", datetime(2026, 6, 1)])
    bikes.append(["TIME", "BIKE CROSSWALK COUNTS"])
    bikes.append([None, "NORTH LEG", None, "SOUTH LEG", None, "EAST LEG", None, "WEST LEG"])
    bikes.append([None, "EB", "WB", "EB", "WB", "NB", "SB", "NB", "SB", "TOTAL"])
    bikes.append([time(7, 0), 0, 1, 1, 0, 0, 1, 1, 0, 4])

    buf = io.BytesIO()
    wb.save(buf)

    pipeline = IngestPipeline(readers=ReaderRegistry(), extractors=ExtractorRegistry())
    workbook = pipeline.read("26-540008_Alexandria, LA.xlsx", buf.getvalue())
    detected = pipeline.detect(workbook)
    dataset, confidence, extractor_id = pipeline.extract(workbook, project_hint="26-540008")

    assert detected["ok"] is True
    assert detected["extractor_id"] == "nds_tmc"
    assert extractor_id == "nds_tmc"
    assert confidence >= 0.75
    assert dataset.observations
    assert {obs.worksheet for obs in dataset.observations} == {"Pedestrian", "Bikes (XWALK)"}
    assert {obs.vehicle_class for obs in dataset.observations} == {"BT-PEDS", "BT-BIKES"}


def test_nds_adt_speed_prefers_mph_input_over_spd_vol() -> None:
    """When MPH Input Data exists, plot per-vehicle speed only; skip SPD/VOL rollups."""
    from datetime import datetime, time

    from openpyxl import Workbook

    from app.count_data.lookups import fact_fields_from_observation, is_speed_metric

    wb = Workbook()
    spd = wb.active
    spd.title = "SPD Tue Mar-24-2026"
    spd.append(["Prepared by National Data & Surveying Services"])
    spd.append(["SPEED"])
    spd.append(["Main St Bet A & B"])
    spd.append([None, "Day:", "Tuesday"])
    spd.append([None, "Date:", datetime(2026, 3, 24)])
    spd.append([])
    spd.append(["Time", None, "EASTBOUND", None, None, "Total", "WESTBOUND", None, None, "Total"])
    spd.append([None, None, 5, 15, 20, None, 5, 15, 20, None])
    spd.append([None, None, 15, 20, 25, None, 15, 20, 25, None])
    spd.append(["HOURLY BREAKDOWN", time(0, 0), 9, 9, 9, 27, 8, 8, 8, 24])
    spd.append([None, "Totals", 9, 9, 9, 27, 8, 8, 8, 24])
    spd.append(["15-MINUTE BREAKDOWN", time(0, 0), 1, 0, 2, 3, 0, 1, 0, 1])
    spd.append([None, time(0, 15), 0, 3, 0, 3, 2, 0, 1, 3])

    vol = wb.create_sheet("VOL Tue Mar-24-2026")
    vol.append(["Prepared by National Data & Surveying Services"])
    vol.append(["VOLUME"])
    vol.append(["Main St Bet A & B"])
    vol.append(["Day:", "Tuesday", None, None, None, None, None, None, None, None, None, None, None, None, None, None, "City:", "Long Beach"])
    vol.append(["Date:", datetime(2026, 3, 24), None, None, None, None, None, None, None, None, None, None, None, None, None, None, "Project #:", "CA26_020127_002"])
    vol.append([])
    vol.append(["DAILY TOTALS", None, None, None, None, None, None, "NB", "SB", "EB", "WB", "Total"])
    vol.append([None, None, None, None, None, None, None, 0, 0, 10, 8, 18])
    vol.append([])
    vol.append(["15-Minutes Interval", None, None, None, None, None, None, None, None, None, None, None, None, "Hourly Intervals"])
    vol.append(["TIME", "NB", "SB", "EB", "WB", "TOTAL", "TIME", "NB", "SB", "EB", "WB", "TOTAL", None, "TIME", None, "NB", "SB", "EB", "WB", "TOTAL"])
    vol.append([time(0, 0), None, None, 1, 0, 1, time(12, 0), None, None, 4, 2, 6, None, "00:00", "01:00", None, None, 9, 9, 18])
    vol.append([time(0, 15), None, None, 0, 1, 1, time(12, 15), None, None, 3, 1, 4, None, "01:00", "02:00", None, None, 8, 8, 16])

    mph = wb.create_sheet("MPH")
    mph.sheet_state = "hidden"
    mph.append(["Input Data"])
    mph.append(["Time Stamp", "Date/Time", "Time", "Lane", "Speed", "Date", "15-min interval"])
    mph.append([46105.00396, datetime(2026, 3, 24, 0, 5, 42), time(0, 5, 42), "Eastbound", 27.4, datetime(2026, 3, 24), time(0, 0)])
    mph.append([46105.00625, datetime(2026, 3, 24, 0, 9, 0), time(0, 9), "Westbound", 31.0, datetime(2026, 3, 24), time(0, 0)])
    mph.append([46105.021, datetime(2026, 3, 24, 0, 30, 14), time(0, 30, 14), "Eastbound", 22.0, datetime(2026, 3, 24), time(0, 30)])

    buf = io.BytesIO()
    wb.save(buf)
    pipeline = IngestPipeline(readers=ReaderRegistry(), extractors=ExtractorRegistry())
    workbook = pipeline.read("26-020127-002_Speed_Main.xlsx", buf.getvalue())
    detected = pipeline.detect(workbook)
    assert detected["extractor_id"] == "nds_adt_speed"
    dataset, confidence, extractor_id = pipeline.extract(workbook, project_hint="26-020127")

    assert extractor_id == "nds_adt_speed"
    assert confidence >= 0.9
    assert dataset.metadata.deliverable_type == "ATR Speed"
    assert dataset.metadata.extras.get("source_mode") == "mph_input"
    assert {o.worksheet for o in dataset.observations} == {"MPH"}
    assert not any(o.metric == "Speed Bin Count" for o in dataset.observations)
    assert not any(o.metric == "Volume Count" for o in dataset.observations)

    speed_obs = [o for o in dataset.observations if o.metric == "Speed Observation"]
    assert len(speed_obs) == 3
    assert len(dataset.observations) == 3
    assert all(is_speed_metric(o.metric) for o in speed_obs)
    assert all((o.dimensions or {}).get("vehicle_count") == 1 for o in speed_obs)

    class _Resolver:
        def resolve(self, tokens):
            del tokens
            return None

    mph_fields = [
        fact_fields_from_observation(object(), obs, filename="26-020127-002_Speed_Main.xlsx", resolver=_Resolver())
        for obs in speed_obs
    ]
    assert all(row["count_value"] == 1 for row in mph_fields)
    assert any(row["speed"] == 27.4 for row in mph_fields)
    assert {o.direction for o in speed_obs} == {"EB", "WB"}
    assert any(float(o.value) == 27.4 and o.direction == "EB" for o in speed_obs)

    # Ranking must not fall through to config extractors that would re-parse SPD/VOL.
    ranked_ids = [ext.id for ext, _conf in pipeline._rank_extractors(workbook)]
    assert ranked_ids == ["nds_adt_speed"]
    assert dataset.metadata.extras.get("workbook_sheets") == ["MPH"]
    assert "SPD Tue Mar-24-2026" in (dataset.metadata.extras.get("workbook_sheet_names") or [])


def test_speed_volume_mph_rows_store_a_count_of_one() -> None:
    """Speed_Volume keeps the mph and counts each vehicle. Speed-only files do not."""
    from datetime import datetime, time

    from openpyxl import Workbook

    from app.count_data.lookups import fact_fields_from_observation

    wb = Workbook()
    vol = wb.active
    vol.title = "Volume"
    vol.append(["VOLUME"])
    vol.append(["Date:", datetime(2026, 2, 12)])
    mph = wb.create_sheet("MPH")
    mph.append(["Time Stamp", "Date/Time", "Time", "Lane", "Speed"])
    mph.append([46064.00315685185, datetime(2026, 2, 12, 0, 4, 33), time(0, 4, 33), "Westbound", 23])
    mph.append([46064.00440449074, datetime(2026, 2, 12, 0, 6, 20), time(0, 6, 20), "Westbound", 16])

    buf = io.BytesIO()
    wb.save(buf)
    pipeline = IngestPipeline(readers=ReaderRegistry(), extractors=ExtractorRegistry())
    workbook = pipeline.read("25-510080-011_Speed_Volume.xlsx", buf.getvalue())
    dataset, _, extractor_id = pipeline.extract(workbook)
    assert extractor_id == "nds_adt_speed"
    assert {o.worksheet for o in dataset.observations} == {"MPH"}
    assert len(dataset.observations) == 2

    class _Resolver:
        def resolve(self, tokens):
            del tokens
            return None

    fields = [
        fact_fields_from_observation(object(), obs, filename=workbook.filename, resolver=_Resolver())
        for obs in dataset.observations
    ]
    assert [row["count_value"] for row in fields] == [1, 1]
    assert [row["speed"] for row in fields] == [23.0, 16.0]
    assert {row["movement"] for row in fields} == {"WB"}


def test_speed_volume_real_file_counts_each_mph_vehicle() -> None:
    from pathlib import Path

    from app.count_data.lookups import fact_fields_from_observation

    path = Path(r"C:\Users\nds-25217\Downloads\25-510080-011_Speed_Volume.xls")
    if not path.is_file():
        return
    pipeline = IngestPipeline(readers=ReaderRegistry(), extractors=ExtractorRegistry())
    workbook = pipeline.read(path.name, path.read_bytes())
    dataset, _, extractor_id = pipeline.extract(workbook)
    assert extractor_id == "nds_adt_speed"
    assert {o.worksheet for o in dataset.observations} == {"MPH"}
    assert "Volume" not in {o.worksheet for o in dataset.observations}

    class _Resolver:
        def resolve(self, tokens):
            del tokens
            return None

    fields = [
        fact_fields_from_observation(object(), obs, filename=path.name, resolver=_Resolver())
        for obs in dataset.observations
    ]
    assert fields
    assert all(row["count_value"] == 1 for row in fields)
    assert all(row["speed"] is not None for row in fields)
    assert sum(row["count_value"] for row in fields) == len(fields)


def test_nds_adt_speed_falls_back_to_spd_vol_without_mph_input() -> None:
    """ADT Speed without usable MPH Input Data: keep 15-min SPD bins + VOL."""
    from datetime import datetime, time

    from openpyxl import Workbook

    wb = Workbook()
    spd = wb.active
    spd.title = "SPD Tue Mar-24-2026"
    spd.append(["Prepared by National Data & Surveying Services"])
    spd.append(["SPEED"])
    spd.append(["Main St Bet A & B"])
    spd.append([None, "Day:", "Tuesday"])
    spd.append([None, "Date:", datetime(2026, 3, 24)])
    spd.append([])
    spd.append(["Time", None, "EASTBOUND", None, None, "Total", "WESTBOUND", None, None, "Total"])
    spd.append([None, None, 5, 15, 20, None, 5, 15, 20, None])
    spd.append([None, None, 15, 20, 25, None, 15, 20, 25, None])
    spd.append(["HOURLY BREAKDOWN", time(0, 0), 9, 9, 9, 27, 8, 8, 8, 24])
    spd.append([None, "Totals", 9, 9, 9, 27, 8, 8, 8, 24])
    spd.append(["15-MINUTE BREAKDOWN", time(0, 0), 1, 0, 2, 3, 0, 1, 0, 1])
    spd.append([None, time(0, 15), 0, 3, 0, 3, 2, 0, 1, 3])

    vol = wb.create_sheet("VOL Tue Mar-24-2026")
    vol.append(["Prepared by National Data & Surveying Services"])
    vol.append(["VOLUME"])
    vol.append(["Main St Bet A & B"])
    vol.append(["Day:", "Tuesday", None, None, None, None, None, None, None, None, None, None, None, None, None, None, "City:", "Long Beach"])
    vol.append(["Date:", datetime(2026, 3, 24), None, None, None, None, None, None, None, None, None, None, None, None, None, None, "Project #:", "CA26_020127_002"])
    vol.append([])
    vol.append(["DAILY TOTALS", None, None, None, None, None, None, "NB", "SB", "EB", "WB", "Total"])
    vol.append([None, None, None, None, None, None, None, 0, 0, 10, 8, 18])
    vol.append([])
    vol.append(["15-Minutes Interval", None, None, None, None, None, None, None, None, None, None, None, None, "Hourly Intervals"])
    vol.append(["TIME", "NB", "SB", "EB", "WB", "TOTAL", "TIME", "NB", "SB", "EB", "WB", "TOTAL", None, "TIME", None, "NB", "SB", "EB", "WB", "TOTAL"])
    vol.append([time(0, 0), None, None, 1, 0, 1, time(12, 0), None, None, 4, 2, 6, None, "00:00", "01:00", None, None, 9, 9, 18])
    vol.append([time(0, 15), None, None, 0, 1, 1, time(12, 15), None, None, 3, 1, 4, None, "01:00", "02:00", None, None, 8, 8, 16])

    mph = wb.create_sheet("MPH")
    mph.sheet_state = "hidden"
    mph.append(["Percentiles only"])
    mph.append(["Date", "15th", "50th", "Average"])

    buf = io.BytesIO()
    wb.save(buf)
    pipeline = IngestPipeline(readers=ReaderRegistry(), extractors=ExtractorRegistry())
    workbook = pipeline.read("26-020127-002_Speed_Main.xlsx", buf.getvalue())
    dataset, confidence, extractor_id = pipeline.extract(workbook, project_hint="26-020127")

    assert extractor_id == "nds_adt_speed"
    assert confidence >= 0.9
    assert dataset.metadata.extras.get("source_mode") == "summary_15min"
    assert "MPH" not in {o.worksheet for o in dataset.observations}

    speed_obs = [o for o in dataset.observations if o.metric == "Speed Bin Count"]
    vol_obs = [o for o in dataset.observations if o.metric == "Volume Count"]
    assert speed_obs
    assert vol_obs
    assert {o.vehicle_class for o in speed_obs} >= {"Auto"}
    assert {o.lane for o in speed_obs} >= {"5-15", "15-20", "20-25"}
    assert {str(o.dimensions.get("speed_bin")) for o in speed_obs} >= {"5-15", "15-20", "20-25"}
    assert {o.direction for o in speed_obs} == {"EB", "WB"}
    assert all(o.obs_timestamp.minute in {0, 15, 30, 45} for o in dataset.observations)
    assert not any(float(o.value) == 9 and o.obs_timestamp.minute == 0 and o.lane == "5-15" for o in speed_obs)
    assert any(float(o.value) == 1 and o.direction == "EB" and o.obs_timestamp.hour == 0 for o in vol_obs)
    assert not any(float(o.value) == 9 for o in vol_obs)


def test_config_extractor_skips_non_mph_when_mph_input_present() -> None:
    """Config plugins must not plot derived SPD/VOL sheets when MPH Input Data exists."""
    from datetime import datetime, time

    from openpyxl import Workbook

    from app.ingest.extractors.config_extractor import ConfigDrivenExtractor
    from app.ingest.extractors.config_schema import config_from_dict

    wb = Workbook()
    spd = wb.active
    spd.title = "SPD Tue Mar-24-2026"
    spd.append(["Prepared by National Data & Surveying Services"])
    spd.append(["SPEED"])
    spd.append(["Main St"])
    spd.append([None, "Date:", datetime(2026, 3, 24)])
    spd.append([])
    spd.append(["Time", None, "EASTBOUND", None, None, "Total"])
    spd.append([None, None, 5, 15, 20, None])
    spd.append([None, None, 15, 20, 25, None])
    spd.append(["15-MINUTE BREAKDOWN", time(0, 0), 1, 0, 2, 3])

    mph = wb.create_sheet("MPH")
    mph.append(["Input Data"])
    mph.append(["Time Stamp", "Date/Time", "Time", "Lane", "Speed", "Date", "15-min interval"])
    mph.append([46105.00396, datetime(2026, 3, 24, 0, 5, 42), time(0, 5, 42), "Eastbound", 27.4, datetime(2026, 3, 24), time(0, 0)])

    buf = io.BytesIO()
    wb.save(buf)
    workbook = ReaderRegistry().read("26-020127-002_Speed_Main.xlsx", buf.getvalue())

    extractor = ConfigDrivenExtractor(
        config_from_dict(
            {
                "id": "atr_speed",
                "deliverable_type": "ATR Speed",
                "priority": 68,
                "any_of_headers": ["speed", "lane"],
                "default_metric": "Speed Observation",
                "columns": {
                    "obs_timestamp": ["date/time", "datetime", "time"],
                    "value": ["speed"],
                    "movement": ["lane"],
                    "lane": ["lane"],
                },
            }
        )
    )
    dataset = extractor.extract(workbook, project_hint="26-020127")
    assert {o.worksheet for o in dataset.observations} == {"MPH"}
    assert dataset.metadata.extras.get("source_mode") == "mph_input"
    assert any("skipping non-MPH" in w for w in dataset.warnings)


def test_mph_helpers_and_refuse_spd_fallback_when_mph_layout_empty() -> None:
    """MPH Input Data layout present but empty → refuse derived SPD/VOL plotting."""
    from datetime import datetime, time

    import pytest
    from openpyxl import Workbook

    from app.ingest.extractors.adapters.nds_adt_speed import (
        NdsAdtSpeedAdapter,
        is_mph_sheet_name,
        mph_only_workbook,
        workbook_has_mph_input,
    )

    assert is_mph_sheet_name("MPH") is True
    assert is_mph_sheet_name("MPH Input") is True
    assert is_mph_sheet_name("SPD") is False

    wb = Workbook()
    spd = wb.active
    spd.title = "SPD Tue Mar-24-2026"
    spd.append(["Prepared by National Data & Surveying Services"])
    spd.append(["SPEED"])
    spd.append(["Main St Bet A & B"])
    spd.append([None, "Day:", "Tuesday"])
    spd.append([None, "Date:", datetime(2026, 3, 24)])
    spd.append([])
    spd.append(["Time", None, "EASTBOUND", None, None, "Total", "WESTBOUND", None, None, "Total"])
    spd.append([None, None, 5, 15, 20, None, 5, 15, 20, None])
    spd.append([None, None, 15, 20, 25, None, 15, 20, 25, None])
    spd.append(["15-MINUTE BREAKDOWN", time(0, 0), 1, 0, 2, 3, 0, 1, 0, 1])

    mph = wb.create_sheet("MPH")
    mph.append(["Input Data"])
    mph.append(["Time Stamp", "Date/Time", "Time", "Lane", "Speed", "Date", "15-min interval"])
    # Header layout only — no vehicle rows → has MPH input layout but zero obs.

    buf = io.BytesIO()
    wb.save(buf)
    pipeline = IngestPipeline(readers=ReaderRegistry(), extractors=ExtractorRegistry())
    workbook = pipeline.read("26-020127-002_Speed_Main.xlsx", buf.getvalue())

    assert workbook_has_mph_input(workbook) is True
    mph_view = mph_only_workbook(workbook)
    assert {s.name for s in mph_view.sheets} == {"MPH"}

    with pytest.raises(ValueError, match="refusing to plot derived"):
        NdsAdtSpeedAdapter().extract(workbook, project_hint="26-020127")


def test_nds_volume_only_keeps_15min_skips_hourly() -> None:
    """Standalone NDS VOLUME workbook: keep 15-min AM/PM blocks, skip hourly."""
    from datetime import datetime, time

    from openpyxl import Workbook

    wb = Workbook()
    vol = wb.active
    vol.title = "VOL Wed Jan-14-2026"
    vol.append(["Prepared by National Data & Surveying Services"])
    vol.append(["VOLUME"])
    vol.append(["University Dr / US 380"])
    vol.append(["Day:", "Wednesday", None, None, None, None, None, None, None, None, None, None, None, None, None, None, "City:", "Frisco"])
    vol.append(["Date:", datetime(2026, 1, 14), None, None, None, None, None, None, None, None, None, None, None, None, None, None, "Project #:", "TX26_470014_001"])
    vol.append([])
    vol.append(["DAILY TOTALS", None, None, None, None, None, None, "NB", "SB", "EB", "WB", "Total"])
    vol.append([None, None, None, None, None, None, None, 0, 0, 100, 90, 190])
    vol.append([])
    vol.append(["15-Minutes Interval", None, None, None, None, None, None, None, None, None, None, None, None, "Hourly Intervals"])
    vol.append(["TIME", "NB", "SB", "EB", "WB", "TOTAL", "TIME", "NB", "SB", "EB", "WB", "TOTAL", None, "TIME", None, "NB", "SB", "EB", "WB", "TOTAL"])
    # AM 15-min | PM 15-min | Hourly (should be skipped)
    vol.append([time(0, 0), None, None, 56, 75, 131, time(12, 0), None, None, 433, 457, 890, None, "00:00", "01:00", None, None, 180, 292, 472])
    vol.append([time(0, 15), None, None, 48, 74, 122, time(12, 15), None, None, 520, 461, 981, None, "01:00", "02:00", None, None, 124, 195, 319])

    buf = io.BytesIO()
    wb.save(buf)
    pipeline = IngestPipeline(readers=ReaderRegistry(), extractors=ExtractorRegistry())
    workbook = pipeline.read(
        "26-470014-001_Volume_University Dr.xlsx",
        buf.getvalue(),
    )
    dataset, confidence, extractor_id = pipeline.extract(workbook, project_hint="26-470014")

    assert extractor_id == "nds_adt_speed"
    assert confidence >= 0.9
    assert dataset.metadata.deliverable_type == "ATR Volume"
    assert dataset.metadata.interval_min == 15
    assert dataset.metadata.project_id == "26-470014"
    assert len(dataset.observations) == 8  # 2 times x 2 dirs (AM) + 2 times x 2 dirs (PM)
    assert all(o.metric == "Volume Count" for o in dataset.observations)
    assert all(o.obs_timestamp.minute in {0, 15, 30, 45} for o in dataset.observations)

    by_key = {(o.obs_timestamp.hour, o.obs_timestamp.minute, o.direction): float(o.value) for o in dataset.observations}
    assert by_key[(0, 0, "EB")] == 56
    assert by_key[(0, 0, "WB")] == 75
    assert by_key[(12, 0, "EB")] == 433
    assert by_key[(12, 15, "EB")] == 520
    # Hourly totals must not appear
    assert 180 not in {float(o.value) for o in dataset.observations}
    assert 292 not in {float(o.value) for o in dataset.observations}
    # No duplicate timestamp+direction pairs
    keys = [(o.obs_timestamp, o.direction) for o in dataset.observations]
    assert len(keys) == len(set(keys))


def test_nds_class_volume_keeps_15min_class_bins() -> None:
    """NDS Class+Volume workbook: extract CLS 15-min FHWA bins and VOL 15-min; skip hourly."""
    from datetime import datetime, time

    from openpyxl import Workbook

    wb = Workbook()
    cls = wb.active
    cls.title = "CLS Tue Apr-28-2026"
    cls.append(["Prepared by National Data & Surveying Services"])
    cls.append(["CLASSIFICATION"])
    cls.append(["Pebblewood Pines Dr E N/O Holly Ave"])
    cls.append([None, "Day:", "Tuesday"])
    cls.append([None, "Date:", datetime(2026, 4, 28), None, None, None, None, None, None, None, None, None, None, None, None, None, None, None, None, None, "Project #:", "CA26_100004_003"])
    cls.append([])
    cls.append(["Time", None, "NORTHBOUND", None, None, None, None, None, None, None, None, None, None, None, None, "Total", "SOUTHBOUND", None, None, None, None, None, None, None, None, None, None, None, None, None, "Total"])
    cls.append([None, None, "#1", "#2", "#3", "#4", "#5", "#6", "#7", "#8", "#9", "#10", "#11", "#12", "#13", None, "#1", "#2", "#3", "#4", "#5", "#6", "#7", "#8", "#9", "#10", "#11", "#12", "#13", None])
    cls.append(["HOURLY BREAKDOWN", time(0, 0), 9, 9, 9, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 27, 8, 8, 8, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 24])
    cls.append([None, "Totals", 9, 9, 9, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 27, 8, 8, 8, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 24])
    cls.append([])
    cls.append(["STATISTICS", "00:00 - 12:00", 0, 1, 0])
    cls.append([])
    cls.append(["15-MINUTE BREAKDOWN", time(0, 0), 0, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0])
    cls.append([None, time(0, 15), 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 2, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 2])
    cls.append(["15-MINUTE BREAKDOWN", time(12, 0), 0, 4, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 5, 0, 3, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 3])

    vol = wb.create_sheet("VOL Tue Apr-28-2026")
    vol.append(["Prepared by National Data & Surveying Services"])
    vol.append(["VOLUME"])
    vol.append(["Pebblewood Pines Dr E N/O Holly Ave"])
    vol.append(["Day:", "Tuesday", None, None, None, None, None, None, None, None, None, None, None, None, None, None, "City:", "Chico"])
    vol.append(["Date:", datetime(2026, 4, 28), None, None, None, None, None, None, None, None, None, None, None, None, None, None, "Project #:", "CA26_100004_003"])
    vol.append([])
    vol.append(["DAILY TOTALS", None, None, None, None, None, None, "NB", "SB", "EB", "WB", "Total"])
    vol.append([None, None, None, None, None, None, None, 1, 2, 0, 0, 3])
    vol.append([])
    vol.append(["15-Minutes Interval", None, None, None, None, None, None, None, None, None, None, None, None, "Hourly Intervals"])
    vol.append(["TIME", "NB", "SB", "EB", "WB", "TOTAL", "TIME", "NB", "SB", "EB", "WB", "TOTAL", None, "TIME", None, "NB", "SB", "EB", "WB", "TOTAL"])
    vol.append([time(0, 0), 1, 0, None, None, 1, time(12, 0), 5, 3, None, None, 8, None, "00:00", "01:00", 9, 9, None, None, 18])
    vol.append([time(0, 15), 0, 2, None, None, 2, time(12, 15), 3, 1, None, None, 4, None, "01:00", "02:00", 8, 8, None, None, 16])

    buf = io.BytesIO()
    wb.save(buf)
    pipeline = IngestPipeline(readers=ReaderRegistry(), extractors=ExtractorRegistry())
    workbook = pipeline.read("26-100004-003_Class_Pebblewood.xlsx", buf.getvalue())
    dataset, confidence, extractor_id = pipeline.extract(workbook, project_hint="26-100004")

    assert extractor_id == "nds_adt_speed"
    assert confidence >= 0.9
    assert dataset.metadata.deliverable_type == "ATR Volume"
    assert dataset.metadata.interval_min == 15

    class_obs = [o for o in dataset.observations if o.worksheet and o.worksheet.startswith("CLS")]
    vol_obs = [o for o in dataset.observations if o.worksheet and o.worksheet.startswith("VOL")]
    assert class_obs
    assert vol_obs
    assert all(o.obs_timestamp.minute in {0, 15, 30, 45} for o in dataset.observations)
    assert {o.vehicle_class for o in class_obs if o.vehicle_class} >= {"FHWA1", "FHWA2", "FHWA3"}
    assert {o.direction for o in class_obs} == {"NB", "SB"}
    # 15-min class values present
    assert any(float(o.value) == 1 and o.vehicle_class == "FHWA2" and o.direction == "NB" and o.obs_timestamp.hour == 0 for o in class_obs)
    assert any(float(o.value) == 4 and o.vehicle_class == "FHWA2" and o.direction == "NB" and o.obs_timestamp.hour == 12 for o in class_obs)
    # Hourly class marker values (9s) must not appear as sole class counts at :00 without 15-min path
    assert not any(float(o.value) == 9 and o.vehicle_class == "FHWA1" for o in class_obs)
    # Hourly volume block skipped
    assert not any(float(o.value) == 9 for o in vol_obs)
    assert any(float(o.value) == 1 and o.direction == "NB" and o.obs_timestamp.hour == 0 for o in vol_obs)

    # Detect must report ATR Volume (not static ATR Speed) so upload override stays correct.
    detected = pipeline.detect(workbook)
    assert detected["ok"] is True
    assert detected["extractor_id"] == "nds_adt_speed"
    assert detected["deliv_type_name"] == "ATR Volume"

    # UI often echoes detect's type; even a stale ATR Speed override must not win.
    dataset2, _conf2, _eid2 = pipeline.extract(
        workbook,
        project_hint="26-100004",
        deliv_type_override="ATR Speed",
    )
    assert dataset2.metadata.deliverable_type == "ATR Volume"
    assert dataset2.metadata.extras.get("source_mode") == "summary_15min"
    assert dataset2.metadata.extras.get("granularity") == "15-minute"


def test_specials_class_hash_columns_match_file_total() -> None:
    """# 1 is FHWA1. Hourly and summary sheets are not added on top of the 15-min counts."""
    from datetime import datetime
    from pathlib import Path

    path = Path(r"C:\Users\nds-25217\Downloads\82_5241_Class.xls")
    if not path.is_file():
        return
    pipeline = IngestPipeline(readers=ReaderRegistry(), extractors=ExtractorRegistry())
    workbook = pipeline.read(path.name, path.read_bytes())
    dataset, confidence, extractor_id = pipeline.extract(workbook)
    assert extractor_id == "nds_adt_speed"
    assert confidence >= 0.9

    class_obs = [o for o in dataset.observations if o.vehicle_class]
    volume_obs = [o for o in dataset.observations if not o.vehicle_class]
    assert {o.vehicle_class for o in class_obs} == {f"FHWA{n}" for n in range(1, 14)}
    assert {o.movement for o in class_obs} == {"NB", "SB"}
    assert sum(int(o.value) for o in class_obs) == 3471
    assert sum(int(o.value) for o in volume_obs) == 3471
    assert sum(int(o.value) for o in class_obs if o.vehicle_class == "FHWA1") == 5
    assert "Hourly Class" not in {o.worksheet for o in dataset.observations}
    assert "15min Summary" not in {o.worksheet for o in dataset.observations}
    spot = [
        o
        for o in class_obs
        if o.worksheet == "15min Class"
        and o.vehicle_class == "FHWA2"
        and o.movement == "NB"
        and o.obs_timestamp == datetime(2026, 6, 2, 0, 30)
    ]
    assert len(spot) == 1 and int(spot[0].value) == 1


def test_specials_speed_old_template_does_not_assign_bt_auto() -> None:
    """Old range columns are mph bins. They must not default the vehicle type to Auto."""
    from datetime import datetime, time

    from openpyxl import Workbook

    from app.count_data.lookups import resolve_vehicle_type

    wb = Workbook()
    sheet = wb.active
    sheet.title = "15min Speed"
    sheet.append(["Prepared by National Data & Surveying Services"])
    sheet.append(["SPEED"])
    sheet.append(["Date:", datetime(2026, 6, 2)])
    sheet.append(["Project #:", "82-005241"])
    sheet.append([])
    sheet.append([None, "North Bound", None, None])
    sheet.append([None, "< 15", "15 - 19", "70 +"])
    sheet.append([time(0, 30), 1, 2, 0])
    sheet.append(["Totals", 1, 2, 0])

    buf = io.BytesIO()
    wb.save(buf)
    pipeline = IngestPipeline(readers=ReaderRegistry(), extractors=ExtractorRegistry())
    workbook = pipeline.read("82_5241_Speed.xlsx", buf.getvalue())
    dataset, _confidence, extractor_id = pipeline.extract(workbook)
    assert extractor_id == "nds_adt_speed"
    speed_obs = [o for o in dataset.observations if o.metric == "Speed Bin Count"]
    assert speed_obs
    assert all(o.vehicle_class is None for o in speed_obs)
    assert all((o.dimensions or {}).get("omit_vehicle_type") for o in speed_obs)
    assert all(
        resolve_vehicle_type(None, obs, filename="82_5241_Speed.xlsx") is None
        for obs in speed_obs
    )


def test_specials_speed_old_template_stores_range_upper_bound() -> None:
    """Range columns store the upper bound. ``70 +`` is 75. Hourly and summary are skipped."""
    from datetime import datetime
    from pathlib import Path

    from app.count_data.lookups import speed_bound_from_observation

    path = Path(r"C:\Users\nds-25217\Downloads\82_5241_Speed.xls")
    if not path.is_file():
        pytest.skip("Local speed workbook not present")
    try:
        payload = path.read_bytes()
    except MemoryError:
        pytest.skip("Local speed workbook too large to load in this environment")
    pipeline = IngestPipeline(readers=ReaderRegistry(), extractors=ExtractorRegistry())
    workbook = pipeline.read(path.name, payload)
    dataset, confidence, extractor_id = pipeline.extract(workbook)
    assert extractor_id == "nds_adt_speed"
    assert confidence >= 0.9

    speed_obs = [o for o in dataset.observations if o.metric == "Speed Bin Count"]
    volume_obs = [o for o in dataset.observations if o.metric == "Volume Count"]
    assert speed_obs
    assert {o.movement for o in speed_obs} == {"NB", "SB"}
    assert {speed_bound_from_observation(o) for o in speed_obs} == {
        15.0, 19.0, 24.0, 29.0, 34.0, 39.0, 44.0, 49.0, 54.0, 59.0, 64.0, 69.0, 75.0,
    }
    assert all(speed_bound_from_observation(o) is not None for o in speed_obs)
    assert sum(int(o.value) for o in speed_obs) == 3471
    assert sum(int(o.value) for o in volume_obs) == 3471
    assert all(o.vehicle_class is None for o in speed_obs)
    assert all((o.dimensions or {}).get("omit_vehicle_type") for o in speed_obs)
    assert "Hourly Speed" not in {o.worksheet for o in dataset.observations}
    assert "15min Summary" not in {o.worksheet for o in dataset.observations}
    spot = [
        o
        for o in speed_obs
        if o.worksheet == "15min Speed"
        and o.movement == "NB"
        and o.dimensions.get("speed_bin") == "< 15"
        and o.obs_timestamp == datetime(2026, 6, 2, 0, 30)
    ]
    assert len(spot) == 1 and int(spot[0].value) == 1
    assert speed_bound_from_observation(spot[0]) == 15.0
    plus = next(o for o in speed_obs if o.dimensions.get("speed_bin") == "70 +")
    assert speed_bound_from_observation(plus) == 75.0


def test_la_od_peds_bikes_preserves_exact_sheet_legs() -> None:
    """LA OD rows keep entry/exit/movement exactly as on the deliverable (no inference)."""
    from datetime import datetime, time

    from openpyxl import Workbook

    from app.count_data.lookups import resolve_fact_movement_fields

    wb = Workbook()
    od = wb.active
    od.title = "OD"
    od.append(["Prepared by National Data & Surveying Services"])
    od.append(["Origin-Destination Study and Bus Association"])
    od.append([])
    od.append(["City:", "Alexandria, LA", None, None, None, None, None, None, None, None, None, None, None, None, None, "Date:", datetime(2026, 4, 10)])
    od.append([])
    od.append(["Origin-Destination (Timestamp & # of Pedestrian/Bikes)"])
    od.append(["Origin Related", None, None, None, None, None, None, "Tracking Between Origin & Destination", None, None, None, None, "Destination Related"])
    od.append(
        [
            "Origin Zone# /\nLocation#",
            "Origin Zone /\nLocation Street Details",
            "Pedestrian / Bikes",
            "# of Pedestrian / Bikes",
            "Side of Zone from where Entered in Origin Zone",
            "Origin Place from where Pedestrian / Bikes Entered Zone",
            "Timestamp when Entered in Zone",
            "Crossing to Other Zones (Zone#)",
            "Crossing the street\nYes/No",
            "Movement / Crossing Direction ",
            "Crossing Time",
            "Crossing Intersection / Midblock / Driveway",
            "Zone Exit Time",
            "Side of Exit",
            "Destination Place from where Pedestrian / Bikes Exited Zone",
        ]
    )
    # Trip 1: entry + exit on the same row, no crossing direction.
    od.append(
        [
            "#001",
            "N MacArthur Dr",
            "Bikes",
            1,
            "West",
            "Quality Inn",
            time(17, 49, 53),
            1,
            "No",
            None,
            None,
            None,
            time(17, 50, 1),
            "North",
            "N MacArthur Dr",
        ]
    )
    # Trip 2: primary row + continuation legs (no mode/count on middle rows).
    od.append(
        [
            None,
            None,
            "Bikes",
            1,
            "North",
            "N MacArthur",
            time(19, 43, 38),
            1,
            "No",
            None,
            None,
            None,
            None,
            None,
            None,
        ]
    )
    od.append([None, None, None, None, None, None, time(19, 44, 10), 2, "No", "EB"])
    od.append(
        [
            None,
            None,
            None,
            None,
            None,
            None,
            time(19, 47, 14),
            7,
            "No",
            None,
            None,
            None,
            time(19, 47, 39),
            "South",
            "Hynson St",
        ]
    )
    # Trip 3: ped with same-side entry/exit and no crossing code.
    od.append(
        [
            "#002",
            "N MacArthur Dr W",
            "Peds",
            2,
            "West",
            "Sidewalk",
            time(12, 0, 0),
            1,
            "No",
            None,
            None,
            None,
            time(12, 1, 0),
            "West",
            "Sidewalk",
        ]
    )

    buf = io.BytesIO()
    wb.save(buf)

    pipeline = IngestPipeline(readers=ReaderRegistry(), extractors=ExtractorRegistry())
    workbook = pipeline.read("26-540008_Alexandria, LA.xlsx", buf.getvalue())
    detected = pipeline.detect(workbook)
    dataset, confidence, extractor_id = pipeline.extract(workbook, project_hint="26-540008")

    assert detected["ok"] is True
    assert detected["extractor_id"] == "la_od_peds_bikes"
    assert extractor_id == "la_od_peds_bikes"
    assert confidence >= 0.55
    assert len(dataset.observations) == 5
    assert {o.vehicle_class for o in dataset.observations if o.value is not None} == {"BT-BIKES", "BT-PEDS"}

    primary = [o for o in dataset.observations if not (o.dimensions or {}).get("incomplete")]
    incomplete = [o for o in dataset.observations if (o.dimensions or {}).get("incomplete")]
    assert len(primary) == 3
    assert len(incomplete) == 2

    facts = [resolve_fact_movement_fields(o) for o in dataset.observations]
    assert facts[0] == ("W", "N", None)
    assert facts[1] == ("N", None, None)
    assert facts[2] == (None, None, "EB")
    assert facts[3] == (None, "S", None)
    assert facts[4] == ("W", "W", None)
    assert all((o.dimensions or {}).get("exact_od_legs") for o in dataset.observations)


def test_ms3_ped_crosswalk_extracts_nsew_interval_counts() -> None:
    """MS3 school-zone crosswalk workbooks: Students by 5 min + N/S/E/W crosswalk columns."""
    from datetime import datetime

    from openpyxl import Workbook

    from app.count_data.lookups import resolve_fact_movement_fields

    wb = Workbook()
    ws = wb.active
    ws.title = "Students by 5 min"
    ws.append(["PEDESTRIAN* CROSSWALK COUNTS"])
    ws.append([None])
    ws.append(["*Children walking alone (do not include adults or kids with adults)"])
    ws.append(["LOCATION#:", "Matilda St & Anita St", None, None, None, None, "Counted By"])
    ws.append(["NORTH / SOUTH:", "Matilda St", None, None, None, None, "DATE:", None, None, datetime(2026, 2, 17)])
    ws.append(["EAST / WEST:", "Anita St", None, None, None, None, "VICINITY:"])
    ws.append(["Notes"])
    ws.append([None])
    ws.append([None])
    ws.append([None, None, "NORTHBOUND", None, None, "SOUTHBOUND", None, None, "EASTBOUND", None, None, "WESTBOUND"])
    ws.append(["DIRECTION:", None, "NORTHERN CROSSWALK", None, None, "SOUTHERN CROSSWALK", None, None, "EASTERN CROSSWALK", None, None, "WESTERN CROSSWALK", None, None, "TOTALS"])
    ws.append(["00:00 - 00:05", None, 0, None, None, 1, None, None, 2, None, None, 3, None, None, 6])
    ws.append(["00:05 - 00:10", None, 4, None, None, 0, None, None, 0, None, None, 1, None, None, 5])
    ws.append(["07:30 - 07:35", None, 10, None, None, 0, None, None, 5, None, None, 0, None, None, 15])
    ws.append(["VOLUME STATS:", None, "NORTHERN CROSSWALK", None, None, "SOUTHERN CROSSWALK"])
    ws.append(["TOTAL:", None, 14, None, None, 1])

    buf = io.BytesIO()
    wb.save(buf)
    pipeline = IngestPipeline(readers=ReaderRegistry(), extractors=ExtractorRegistry())
    workbook = pipeline.read("ms3-crosswalk.xlsx", buf.getvalue())
    detected = pipeline.detect(workbook)
    assert detected["ok"] is True
    assert detected["extractor_id"] == "ms3_ped_crosswalk"

    dataset, confidence, extractor_id = pipeline.extract(workbook, project_hint="2025-90")
    assert extractor_id == "ms3_ped_crosswalk"
    assert confidence >= 0.55
    assert dataset.metadata.deliverable_type == "Bikes and Peds"
    assert dataset.metadata.interval_min == 5

    by_movement = {}
    for obs in dataset.observations:
        by_movement.setdefault(obs.movement, []).append(float(obs.value))

    assert set(by_movement) == {"NB", "SB", "EB", "WB"}
    assert all(o.vehicle_class == "BT-PEDS" for o in dataset.observations)
    assert sum(by_movement["NB"]) == 14.0
    assert sum(by_movement["SB"]) == 1.0
    assert sum(by_movement["EB"]) == 7.0
    assert sum(by_movement["WB"]) == 4.0

    morning = [o for o in dataset.observations if o.obs_timestamp.hour == 7 and o.obs_timestamp.minute == 30]
    assert {o.movement: float(o.value) for o in morning} == {
        "NB": 10.0,
        "SB": 0.0,
        "EB": 5.0,
        "WB": 0.0,
    }

    for obs in dataset.observations:
        entry_name, exit_name, movement = resolve_fact_movement_fields(obs)
        assert movement
        assert entry_name
        assert exit_name


def test_ms3_ped_crosswalk_real_fixture() -> None:
    """Regression: Anita St & Matilda St MS3 workbook is detected and parsed."""
    from pathlib import Path

    path = Path(r"C:\Users\nds-25217\Documents\MS3\#2025-90 Anita Street & Matilda Street-012.xlsx")
    if not path.is_file():
        return

    pipeline = IngestPipeline(readers=ReaderRegistry(), extractors=ExtractorRegistry())
    workbook = pipeline.read(path.name, path.read_bytes())
    detected = pipeline.detect(workbook)
    assert detected["ok"] is True
    assert detected["extractor_id"] == "ms3_ped_crosswalk"

    dataset, _, extractor_id = pipeline.extract(workbook, project_hint="2025-90")
    assert extractor_id == "ms3_ped_crosswalk"
    assert dataset.metadata.deliverable_type == "Bikes and Peds"
    assert dataset.metadata.study_date is not None
    assert dataset.metadata.study_date.date().isoformat() == "2026-02-17"
    assert {o.movement for o in dataset.observations} <= {"NB", "SB", "EB", "WB"}
    assert all(o.worksheet == "Students by 5 min" for o in dataset.observations)


def test_nds_volume_am_pm_period_skips_aggregates() -> None:
    """NDS VOLUME Day 1 layout: AM/PM Period 15-min blocks; skip hourly Data tabs."""
    from datetime import datetime, time

    from openpyxl import Workbook

    wb = Workbook()
    vol = wb.active
    vol.title = "Day 1"
    vol.append(["Prepared by National Data & Surveying Services"])
    vol.append(["VOLUME"])
    vol.append(["Coles Manor Pl N/O N Carroll Ave"])
    vol.append(["Day:", "Tuesday", None, None, None, None, None, None, None, None, None, None, None, None, None, None, "City:", "Dallas"])
    vol.append(["Date:", datetime(2026, 1, 20), None, None, None, None, None, None, None, None, None, None, None, None, None, None, "Project #:", "TX26_470016_001"])
    vol.append([])
    vol.append(["DAILY TOTALS", None, None, None, None, None, None, "NB", "SB", "EB", "WB", "Total"])
    vol.append([None, None, None, None, None, None, None, 508, 539, 0, 0, 1047])
    vol.append([])
    header = [None] * 23
    header[0] = "AM Period"
    header[1] = "NB"
    header[3] = "SB"
    header[5] = "EB"
    header[7] = "WB"
    header[9] = "TOTAL"
    header[12] = "PM Period"
    header[14] = "NB"
    header[16] = "SB"
    header[18] = "EB"
    header[20] = "WB"
    header[22] = "TOTAL"
    vol.append(header)
    row1 = [None] * 23
    row1[0] = time(0, 0)
    row1[1] = 5
    row1[3] = 0
    row1[12] = time(12, 0)
    row1[14] = 9
    row1[16] = 5
    vol.append(row1)
    row2 = [None] * 23
    row2[0] = time(0, 15)
    row2[1] = 3
    row2[3] = 1
    row2[12] = time(12, 15)
    row2[14] = 7
    row2[16] = 5
    vol.append(row2)
    vol.append(["TOTALS"])

    data = wb.create_sheet("Data")
    data.append([None, "NB", "SB", "EB", "WB"])
    data.append([time(0, 0), 14, 4, None, None])  # hourly rollup — must not be ingested

    buf = io.BytesIO()
    wb.save(buf)
    pipeline = IngestPipeline(readers=ReaderRegistry(), extractors=ExtractorRegistry())
    workbook = pipeline.read("coles-manor-volume.xlsx", buf.getvalue())
    detected = pipeline.detect(workbook)
    assert detected["ok"] is True
    assert detected["extractor_id"] == "nds_adt_speed"

    dataset, confidence, extractor_id = pipeline.extract(workbook, project_hint="26-470016")
    assert extractor_id == "nds_adt_speed"
    assert confidence >= 0.9
    assert dataset.metadata.deliverable_type == "ATR Volume"
    assert dataset.metadata.interval_min == 15
    assert dataset.metadata.study_date is not None
    assert dataset.metadata.study_date.date().isoformat() == "2026-01-20"
    assert dataset.metadata.extras.get("worksheets") == ["Day 1"]

    by_key = {(o.obs_timestamp.hour, o.obs_timestamp.minute, o.movement): float(o.value) for o in dataset.observations}
    assert by_key[(0, 0, "NB")] == 5.0
    assert by_key[(0, 0, "SB")] == 0.0
    assert by_key[(12, 0, "NB")] == 9.0
    assert by_key[(12, 15, "SB")] == 5.0
    assert 14 not in {float(o.value) for o in dataset.observations}
    assert 1047 not in {float(o.value) for o in dataset.observations}
    assert all(o.worksheet == "Day 1" for o in dataset.observations)
    assert all(o.metric == "Volume Count" for o in dataset.observations)


def test_nds_volume_am_pm_period_real_fixture() -> None:
    """Regression: Coles Manor Pl legacy .xls volume workbook."""
    from pathlib import Path

    path = Path(r"C:\Users\nds-25217\Documents\MS3\Coles Manor Pl_NO N Carroll Ave-005.xls")
    if not path.is_file():
        return

    pipeline = IngestPipeline(readers=ReaderRegistry(), extractors=ExtractorRegistry())
    workbook = pipeline.read(path.name, path.read_bytes())
    detected = pipeline.detect(workbook)
    assert detected["ok"] is True
    assert detected["extractor_id"] == "nds_adt_speed"

    dataset, _, extractor_id = pipeline.extract(workbook, project_hint="26-470016")
    assert extractor_id == "nds_adt_speed"
    assert dataset.metadata.deliverable_type == "ATR Volume"
    assert dataset.metadata.interval_min == 15
    assert dataset.metadata.extras.get("worksheets") == ["Day 1"]
    assert len({o.obs_timestamp for o in dataset.observations}) == 96
    assert {o.movement for o in dataset.observations} <= {"NB", "SB", "EB", "WB"}
    assert 1047 not in {float(o.value) for o in dataset.observations}
