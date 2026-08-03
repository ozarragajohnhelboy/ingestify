from __future__ import annotations

from datetime import datetime, time
from decimal import Decimal

from openpyxl import Workbook

from app.ingest.extractors.adapters.nds_screenline_bikes_peds import (
    NdsScreenlineBikesPedsAdapter,
    NysDtbpiIntervalsAdapter,
)
from app.ingest.extractors.adapters.nds_average_daily import NdsAverageDailyAdapter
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


def _dtbpi_csv() -> bytes:
    header = (
        "Site_ID,Road_Name,Municipality,Location_Description,Facility Type,Location_of_Count,"
        "NYS_Dir,Fed_Dir,Intersection,Zone,Type_of_Count,Method,Year,Month,Day,Count_Start_Time,"
        "Collection_Org_Code,Entered_by,Day_of_Week,"
        + ",".join(f"I{h}-{q}" for h in range(24) for q in range(1, 5))
        + ",Collected_TOTAL"
    )
    # 16:00–17:45 window with a few counts
    intervals = [""] * 96
    intervals[64] = "1"  # I16-1
    intervals[65] = "2"  # I16-2
    intervals[68] = "3"  # I17-1
    row = (
        "26-380034-001,Albany Ave,Kingston,217 ft N/O,2,1,1,1,,ZA,1,1,2026,6,16,1600,NDS,JGA,Tuesday,"
        + ",".join(intervals)
        + ",6"
    )
    return (header + "\n" + row + "\n").encode("utf-8")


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


def test_nys_dtbpi_adapter_extracts_interval_bins() -> None:
    pipe = IngestPipeline(readers=ReaderRegistry())
    wb = pipe.read("26-380034-001DTBPI6162026.csv", _dtbpi_csv())
    adapter = NysDtbpiIntervalsAdapter()
    assert adapter.matches(wb) >= 0.9
    ds = adapter.extract(wb)
    assert len(ds.observations) == 3
    assert ds.observations[0].obs_timestamp == datetime(2026, 6, 16, 16, 0)
    assert ds.observations[0].value == Decimal("1")
    assert ds.observations[0].movement == "NB"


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
    assert len(ds.observations) == 4
    assert ds.metadata.deliverable_type == "ATR Volume"
    assert all(o.metric == "Volume Count" for o in ds.observations)


def test_pipeline_prefers_screenline_over_legacy() -> None:
    pipe = IngestPipeline()
    wb = pipe.read("26-020140-003.xlsx", _screenline_xls_bytes())
    det = pipe.detect(wb)
    assert det["ok"] is True
    assert det["extractor_id"] == "nds_screenline_bikes_peds"
    ds, _conf, eid = pipe.extract(wb)
    assert eid == "nds_screenline_bikes_peds"
    assert len(ds.observations) > 0
