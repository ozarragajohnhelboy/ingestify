from __future__ import annotations

from datetime import datetime, time

from openpyxl import Workbook

from app.ingest.extractors.adapters.nds_screenline_bikes_peds import (
    NdsScreenlineBikesPedsAdapter,
)
from app.ingest.extractors.adapters.nds_average_daily import NdsAverageDailyAdapter
from app.ingest.extractors.registry import ExtractorRegistry
from app.ingest.pipeline import IngestPipeline
from app.ingest.readers import ReaderRegistry


def _screenline_xls_bytes() -> bytes:
    """Minimal Screenline Study layout (openpyxl xlsx stands in for .xls structure)."""
    wb = Workbook()
    ws = wb.active
    ws.title = "26-020140-003"
    ws.append(["Prepared by National Data & Surveying Services"])
    ws.append(["Screenline Study"])
    ws.append([])
    ws.append(["Location:", "Mulholland Hwy N/O Daguerre Ave"])
    ws.append(["City:", "Calabasas"])
    ws.append(["Date:", datetime(2026, 4, 14)])
    ws.append([])
    ws.append(["TIME", "Peds", None, None, None, None, None, None, None, None, None, None, None, "Bikes"])
    ws.append([None, "Sidewalk", None, None, None, "Street", None, None, None, "Bike Lane", None, None, None, "Sidewalk"])
    ws.append([None, "East Side", None, "West Side", None, "East Side", None, "West Side", None, "East Side", None, "West Side", None, "East Side"])
    ws.append([None, "NB", "SB", "NB", "SB", "NB", "SB", "NB", "SB", "NB", "SB", "NB", "SB", "NB"])
    ws.append([time(7, 0), 2, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0, 1])
    ws.append([time(7, 15), 0, 1, 2, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0])
    from io import BytesIO

    buf = BytesIO()
    wb.save(buf)
    return buf.getvalue()


def test_nds_screenline_adapter_extracts_multilevel_grid() -> None:
    pipe = IngestPipeline(readers=ReaderRegistry())
    wb = pipe.read("26-020140-003.xlsx", _screenline_xls_bytes())
    adapter = NdsScreenlineBikesPedsAdapter()
    assert adapter.matches(wb) >= 0.9
    ds = adapter.extract(wb, project_hint="26-020140")
    assert ds.extractor_id == "nds_screenline_bikes_peds"
    assert len(ds.observations) > 0
    assert ds.metadata.deliverable_type == "Bikes and Peds"
    assert any(o.movement == "NB" for o in ds.observations)
    assert any(o.metric == "Pedestrian Count" for o in ds.observations)
    # First interval counts are 0/1/2, which also look like channel numbers.
    seven = [o for o in ds.observations if o.obs_timestamp == datetime(2026, 4, 14, 7, 0)]
    assert seven
    assert any(o.movement == "NB" and o.metric == "Pedestrian Count" and int(o.value) == 2 for o in seven)
    assert any(o.obs_timestamp == datetime(2026, 4, 14, 7, 15) for o in ds.observations)
    seven_nb = [o for o in seven if o.movement == "NB"]
    assert int(seven_nb[0].value) == 2


def test_pedestrian_bikes_channel_columns_are_movement_only() -> None:
    """A/B/C/D and 1/2/3/4 are the movement. Entry and exit stay empty."""
    from io import BytesIO

    from app.count_data.lookups import resolve_fact_movement_fields

    wb = Workbook()
    ws = wb.active
    ws.title = "Day 1"
    ws.append(["Pedestrian & Bikes Study"])
    ws.append(["Site ID:", "MM0BPR000164", None, None, None, None, None, None, None, None, "Date:", datetime(2026, 4, 28)])
    ws.append(["Location:", "US 219 S/O Martha St"])
    ws.append(["TIME", "Pedestrian", None, None, None, "TOTAL", None, "TIME", "Bikes", None, None, None, "TOTAL"])
    ws.append([None, "A", "B", "C", "D", None, None, None, 1, 2, 3, 4, None])
    ws.append([time(8, 15), 1, 0, 0, 0, 1, None, time(8, 15), 0, 2, 0, 0, 2])
    buf = BytesIO()
    wb.save(buf)

    pipe = IngestPipeline(readers=ReaderRegistry())
    workbook = pipe.read("MM0BPR000164RPBPI04282026.xlsx", buf.getvalue())
    dataset = NdsScreenlineBikesPedsAdapter().extract(workbook)
    by_key = {(o.vehicle_class, o.movement): int(o.value) for o in dataset.observations}
    assert by_key[("BT-PEDS", "A")] == 1
    assert by_key[("BT-BIKES", "2")] == 2
    assert {o.movement for o in dataset.observations} == {"A", "B", "C", "D", "1", "2", "3", "4"}
    for obs in dataset.observations:
        entry_name, exit_name, movement = resolve_fact_movement_fields(obs)
        assert entry_name is None
        assert exit_name is None
        assert movement == obs.movement


def test_rpbpi_file_channel_movement_only() -> None:
    from pathlib import Path

    from app.count_data.lookups import resolve_fact_movement_fields

    path = Path(r"C:\Users\nds-25217\Downloads\MM0BPR000164RPBPI04282026.xlsx")
    if not path.is_file():
        return
    pipe = IngestPipeline(readers=ReaderRegistry())
    workbook = pipe.read(path.name, path.read_bytes())
    dataset, _, extractor_id = pipe.extract(workbook)
    assert extractor_id == "nds_screenline_bikes_peds"
    assert {o.movement for o in dataset.observations} == {"A", "B", "C", "D", "1", "2", "3", "4"}
    spot = [
        o
        for o in dataset.observations
        if o.worksheet == "Day 1"
        and o.vehicle_class == "BT-PEDS"
        and o.movement == "A"
        and o.obs_timestamp == datetime(2026, 4, 28, 8, 15)
    ]
    assert len(spot) == 1 and int(spot[0].value) == 1
    for obs in dataset.observations:
        entry_name, exit_name, movement = resolve_fact_movement_fields(obs)
        assert entry_name is None and exit_name is None and movement == obs.movement


def test_dtbpi_csv_is_not_a_recognized_deliverable() -> None:
    from pathlib import Path

    path = Path(r"C:\Users\nds-25217\Downloads\MM0BPR000165DTBPI04282026.csv")
    if not path.is_file():
        return
    pipe = IngestPipeline(readers=ReaderRegistry(), extractors=ExtractorRegistry())
    workbook = pipe.read(path.name, path.read_bytes())
    detected = pipe.detect(workbook)
    assert detected["ok"] is False


def test_average_daily_collapses_double_spaced_title() -> None:
    wb_xlsx = Workbook()
    ws = wb_xlsx.active
    ws.title = "Volume"
    ws.append(["Prepared by NDS"])
    ws.append(["AVERAGE  DAILY  VOLUME"])  # double spaces as in production samples
    ws.append([])
    ws.append(["South Ave S/O Beacon St"])
    ws.append([None, "City:", "Beacon"])
    ws.append([None, "Project #:", "NY82_4073"])
    ws.append([])
    ws.append([])
    ws.append([None, "Start Time", datetime(2026, 6, 2), None, "Wed", None, "Thu"])
    ws.append([None, None, "North Bound", "South Bound", "North Bound", "South Bound"])
    ws.append([None, time(0, 0), 4, 4, 5, 8])
    ws.append([None, time(1, 0), 4, 3, 1, 3])
    from io import BytesIO

    buf = BytesIO()
    wb_xlsx.save(buf)
    pipe = IngestPipeline(readers=ReaderRegistry())
    wb = pipe.read("82_4073.xlsx", buf.getvalue())
    adapter = NdsAverageDailyAdapter()
    assert adapter.matches(wb) >= 0.9
    assert adapter.infer_deliverable_type(wb) == "ATR Volume"
    ds = adapter.extract(wb)
    # Tue 2026-06-02 and Wed, NB/SB, two morning hours. Thu has no direction cells.
    assert len(ds.observations) == 8
    assert ds.metadata.deliverable_type == "ATR Volume"
    by_key = {
        (o.obs_timestamp.date().isoformat(), o.obs_timestamp.hour, o.movement): int(o.value)
        for o in ds.observations
    }
    assert by_key[("2026-06-02", 0, "NB")] == 4
    assert by_key[("2026-06-02", 0, "SB")] == 4
    assert by_key[("2026-06-03", 0, "NB")] == 5
    assert by_key[("2026-06-03", 0, "SB")] == 8
    assert by_key[("2026-06-02", 1, "NB")] == 4
    assert by_key[("2026-06-03", 1, "SB")] == 3
    assert all(o.metric == "Volume Count" for o in ds.observations)
    assert all(o.obs_timestamp.date().isoformat() != "2026-06-04" for o in ds.observations)


def test_average_daily_keeps_raw_days_class_and_speed_bounds() -> None:
    """Raw day columns, FHWA class hours, and speed-bin upper bounds — no totals."""
    wb_xlsx = Workbook()
    volume = wb_xlsx.active
    volume.title = "Volume"
    volume.append(["AVERAGE  DAILY  VOLUME"])
    volume.append([None, "Start Time", datetime(2026, 6, 2), None, "Wed", None, "Weekday Average"])
    volume.append([None, None, "North Bound", "South Bound", "North Bound", "South Bound", "North Bound", "South Bound"])
    volume.append([None, time(0, 0), 4, 4, 5, 8, 3.6, 6])
    volume.append([None, time(12, 0), 10, 11, 12, 13, 1, 2])
    volume.append([None, time(1, 0), 57, 51, 59, 37, 9, 8])
    volume.append([None, "Total", 71, 66, 76, 58, 13.6, 16])
    volume.append([None, "AM Peak", time(7, 0), time(6, 0), time(7, 0), time(6, 0), time(7, 0), time(6, 0)])
    volume.append([None, "Vol.", 164, 530, 157, 507, 162, 497])

    klass = wb_xlsx.create_sheet("Class Weekday")
    klass.append(["Classification Count Average Weekday Data Report"])
    klass.append([None, "Vehicle Class", None, "F1", "F2", "F3", "TOTAL"])
    klass.append([None, "No. Of Axles", None, 2, 2, 2, None])
    klass.append(["Ending Hour", None, time(0, 0), 1, 2, 0, 3])
    klass.append(["North", None, time(1, 0), 0, 4, 1, 5])
    klass.append([None, "TOTAL VEHICLES", None, 1, 6, 1, 8])
    klass.append(["Ending Hour", None, time(0, 0), 0, 1, 0, 1])
    klass.append(["South", None, time(1, 0), 2, 0, 0, 2])
    klass.append([None, "GRAND TOTAL VEHICLES", None, 3, 7, 1, 11])

    speed = wb_xlsx.create_sheet("Speed Weekday")
    speed.append(["Speed Count Average Weekday Data Report"])
    speed.append([None, None, "Time", "0 - 14.9", "70 +", "Total"])
    speed.append(["Ending Hour", None, time(0, 0), 1, 0, 1])
    speed.append(["North", None, time(1, 0), 2, 1, 3])
    speed.append([None, "Avg. Daily Total", None, 3, 1, 4])
    speed.append([None, "Percent", None, 0.75, 0.25, None])
    speed.append([None, None, "Time", "0 - 14.9", "70 +", "Total"])
    speed.append(["Ending Hour", None, time(0, 0), 4, 0, 4])
    speed.append(["South", None, time(1, 0), 0, 2, 2])
    speed.append([None, "Combined Avg. Daily Total", None, 7, 3, 10])

    from io import BytesIO

    buf = BytesIO()
    wb_xlsx.save(buf)
    pipe = IngestPipeline(readers=ReaderRegistry())
    wb = pipe.read("average-daily.xlsx", buf.getvalue())
    ds = NdsAverageDailyAdapter().extract(wb)

    volume_obs = [o for o in ds.observations if o.worksheet == "Volume"]
    class_obs = [o for o in ds.observations if o.worksheet == "Class Weekday"]
    speed_obs = [o for o in ds.observations if o.worksheet == "Speed Weekday"]

    vol_key = {
        (o.obs_timestamp.date().isoformat(), o.obs_timestamp.hour, o.movement): int(o.value)
        for o in volume_obs
    }
    assert len(volume_obs) == 12
    assert vol_key[("2026-06-02", 0, "NB")] == 4
    assert vol_key[("2026-06-03", 0, "SB")] == 8
    assert vol_key[("2026-06-02", 13, "NB")] == 57
    assert vol_key[("2026-06-03", 13, "SB")] == 37
    assert all(o.obs_timestamp.hour != 1 for o in volume_obs)
    assert all(o.value == int(o.value) for o in volume_obs)
    assert sum(int(o.value) for o in volume_obs) == 4 + 4 + 5 + 8 + 10 + 11 + 12 + 13 + 57 + 51 + 59 + 37

    class_key = {
        (o.obs_timestamp.hour, o.movement, o.vehicle_class): int(o.value) for o in class_obs
    }
    assert len(class_obs) == 12
    assert class_key[(0, "NB", "FHWA1")] == 1
    assert class_key[(1, "NB", "FHWA2")] == 4
    assert class_key[(1, "SB", "FHWA1")] == 2
    assert {o.fhwa_class_number for o in class_obs} == {1, 2, 3}
    assert all(o.obs_timestamp.date().isoformat() == "2026-06-02" for o in class_obs)
    assert sum(int(o.value) for o in class_obs) == 1 + 2 + 0 + 0 + 4 + 1 + 0 + 1 + 0 + 2 + 0 + 0

    speed_key = {
        (o.obs_timestamp.hour, o.movement, o.dimensions["speed_mph"]): int(o.value) for o in speed_obs
    }
    assert speed_key[(0, "NB", 14.9)] == 1
    assert speed_key[(1, "NB", 75)] == 1
    assert speed_key[(0, "SB", 14.9)] == 4
    assert speed_key[(1, "SB", 75)] == 2
    assert {o.dimensions["speed_mph"] for o in speed_obs} == {14.9, 75}
    assert all(o.vehicle_class is None for o in speed_obs)
    assert all(o.dimensions.get("omit_vehicle_type") for o in speed_obs)
    assert sum(int(o.value) for o in speed_obs) == 1 + 0 + 2 + 1 + 4 + 0 + 0 + 2


def test_average_daily_82_4073_matches_workbook_raw_cells() -> None:
    from pathlib import Path

    path = Path(r"C:\Users\nds-25217\Downloads\82_4073.xlsx")
    if not path.is_file():
        return
    pipe = IngestPipeline()
    wb = pipe.read(path.name, path.read_bytes())
    detected = pipe.detect(wb)
    assert detected["ok"] is True
    assert detected["extractor_id"] == "nds_average_daily"
    ds, _confidence, extractor_id = pipe.extract(wb)
    assert extractor_id == "nds_average_daily"
    assert ds.metadata.extras.get("worksheets") == ["Volume", "Class Weekday", "Speed Weekday"]

    volume = [o for o in ds.observations if o.worksheet == "Volume"]
    classes = [o for o in ds.observations if o.worksheet == "Class Weekday"]
    speeds = [o for o in ds.observations if o.worksheet == "Speed Weekday"]

    assert len(volume) == 3 * 24 * 2
    assert sum(int(o.value) for o in volume) == 5471
    assert {o.movement for o in volume} == {"NB", "SB"}
    assert {o.obs_timestamp.date().isoformat() for o in volume} == {
        "2026-06-02",
        "2026-06-03",
        "2026-06-04",
    }
    june2_nb = {
        o.obs_timestamp.hour: int(o.value)
        for o in volume
        if o.movement == "NB" and o.obs_timestamp.date().isoformat() == "2026-06-02"
    }
    assert june2_nb[1] == 4
    assert june2_nb[13] == 57
    assert june2_nb[23] == 10
    assert all(o.vehicle_class is None for o in volume)
    assert all(not (o.dimensions or {}).get("speed_mph") for o in volume)

    assert len(classes) == 2 * 24 * 13
    assert {o.vehicle_class for o in classes} == {f"FHWA{n}" for n in range(1, 14)}
    assert sum(int(o.value) for o in classes if o.movement == "NB") == 985
    assert sum(int(o.value) for o in classes if o.movement == "SB") == 832
    assert {o.obs_timestamp.hour for o in classes} == set(range(24))
    assert all(o.obs_timestamp.date().isoformat() == "2026-06-02" for o in classes)

    assert len(speeds) == 2 * 24 * 13
    assert {o.dimensions["speed_mph"] for o in speeds} == {
        14.9, 19.9, 24.9, 29.9, 34.9, 39.9, 44.9, 49.9, 54.9, 59.9, 64.9, 69.9, 75,
    }
    assert sum(int(o.value) for o in speeds if o.movement == "NB") == 986
    assert sum(int(o.value) for o in speeds if o.movement == "SB") == 836
    assert all(o.metric == "Speed Bin Count" for o in speeds)
    assert all((o.dimensions or {}).get("omit_vehicle_type") for o in speeds)
    assert all(o.vehicle_class is None for o in speeds)
    assert {o.obs_timestamp.hour for o in speeds} == set(range(24))


def test_pipeline_prefers_screenline_over_legacy() -> None:
    pipe = IngestPipeline()
    wb = pipe.read("26-020140-003.xlsx", _screenline_xls_bytes())
    det = pipe.detect(wb)
    assert det["ok"] is True
    assert det["extractor_id"] == "nds_screenline_bikes_peds"
    ds, _conf, eid = pipe.extract(wb)
    assert eid == "nds_screenline_bikes_peds"
    assert len(ds.observations) > 0
