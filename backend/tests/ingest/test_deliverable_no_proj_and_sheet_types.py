from __future__ import annotations

import io
from datetime import datetime, time
from unittest.mock import MagicMock

from openpyxl import Workbook

from app.ingest.extractors.registry import ExtractorRegistry
from app.ingest.pipeline import IngestPipeline, _apply_deliv_type_override, _resolved_deliverable_type
from app.ingest.readers import ReaderRegistry
from app.deliverable.manual_template_parse import manual_template_csv_bytes
from app.services.project_identity import NO_PROJECT_ID, parse_project_code
from app.services.vehicle_type_constants import vehicle_type_code_from_worksheet


def _nds_data_tab_workbook() -> bytes:
    wb = Workbook()
    cars = wb.active
    cars.title = "Data - Cars"
    cars.append(["Location:", "Main & 1st"])
    cars.append(["Date:", datetime(2026, 2, 3)])
    cars.append(["AM", "NORTHBOUND", None, None, "SOUTHBOUND"])
    cars.append([None, "NL", "NT", "NR", "SL", "ST", "SR"])
    cars.append([time(7, 0), 1, 2, 3, 4, 5, 6])
    bikes = wb.create_sheet("Data - Bikes")
    bikes.append(["Location:", "Main & 1st"])
    bikes.append(["Date:", datetime(2026, 2, 3)])
    bikes.append(["AM", "NORTHBOUND", None, None, "SOUTHBOUND"])
    bikes.append([None, "NL", "NT", "NR", "SL", "ST", "SR"])
    bikes.append([time(7, 15), 0, 1, 0, 0, 2, 0])
    buf = io.BytesIO()
    wb.save(buf)
    return buf.getvalue()


def test_nds_tmc_keeps_motorcycle_ht_and_total_trucks_separate() -> None:
    wb = Workbook()
    specs = (
        ("Data - Motorcycle", "BT-MOTORCYCLE", 4),
        ("Data - HT", "BT-TRUCKS", 2),
        ("Data - Total Trucks", "BT-TOTAL-TRUCKS", 9),
    )
    first = True
    for title, _code, count in specs:
        ws = wb.active if first else wb.create_sheet(title)
        first = False
        ws.title = title
        ws.append(["Location:", "5th Ave & 19th St"])
        ws.append(["Date:", datetime(2026, 4, 21)])
        ws.append(["AM", "NORTHBOUND", None, None, "SOUTHBOUND"])
        ws.append([None, "NL", "NT", "NR", "SL", "ST", "SR"])
        ws.append([time(7, 15), count, 0, 0, 0, 0, 0])
    buf = io.BytesIO()
    wb.save(buf)
    pipeline = IngestPipeline(readers=ReaderRegistry(), extractors=ExtractorRegistry())
    workbook = pipeline.read("26-510037-001 tmc.xlsx", buf.getvalue())
    dataset, _conf, extractor_id = pipeline.extract(workbook, project_hint="26-510037")
    assert extractor_id == "nds_tmc"
    by_sheet = {o.worksheet: o.vehicle_class for o in dataset.observations}
    assert by_sheet["Data - Motorcycle"] == "BT-MOTORCYCLE"
    assert by_sheet["Data - HT"] == "BT-TRUCKS"
    assert by_sheet["Data - Total Trucks"] == "BT-TOTAL-TRUCKS"
    assert by_sheet["Data - Motorcycle"] != by_sheet["Data - HT"]
    assert by_sheet["Data - Total Trucks"] != by_sheet["Data - HT"]


def test_nds_tmc_sets_vehicle_class_from_data_sheet_name() -> None:
    pipeline = IngestPipeline(readers=ReaderRegistry(), extractors=ExtractorRegistry())
    workbook = pipeline.read("26-780108-001_Beech.xlsx", _nds_data_tab_workbook())
    dataset, _conf, extractor_id = pipeline.extract(workbook, project_hint=NO_PROJECT_ID)
    assert extractor_id == "nds_tmc"
    by_sheet = {o.worksheet: o.vehicle_class for o in dataset.observations}
    assert by_sheet["Data - Cars"] == "BT-CARS"
    assert by_sheet["Data - Bikes"] == "BT-BIKES"


def test_pipeline_extract_universal_manual_template_csv() -> None:
    payload = manual_template_csv_bytes(include_examples=True)
    pipeline = IngestPipeline(readers=ReaderRegistry(), extractors=ExtractorRegistry())
    workbook = pipeline.read("universal_deliverable_template.csv", payload)
    dataset, _confidence, extractor_id = pipeline.extract(workbook, project_hint=NO_PROJECT_ID)
    assert extractor_id == "manual_template"
    assert dataset.row_count >= 1
    assert dataset.metadata.deliverable_type == "Other Final Deliverable"


def test_pipeline_extract_rejects_empty_universal_template() -> None:
    import pytest

    payload = manual_template_csv_bytes(include_examples=False)
    pipeline = IngestPipeline(readers=ReaderRegistry(), extractors=ExtractorRegistry())
    workbook = pipeline.read("universal_deliverable_template.csv", payload)
    with pytest.raises(ValueError, match="no plottable count data"):
        pipeline.extract(workbook, project_hint=NO_PROJECT_ID)


def test_pipeline_run_accepts_no_proj_id(monkeypatch) -> None:
    """Deliverable 'Project ID not applicable' must plot under dim_proj.project_code=NO_PROJ_ID."""
    from app.ingest import pipeline as pipeline_mod

    calls: dict[str, object] = {}

    def fake_load(db, **kwargs):
        calls["project_code"] = kwargs.get("project_code")
        return {
            "ok": True,
            "ingest_id": "ing-1",
            "study_id": "stu-1",
            "fact_count": 2,
            "status": "loaded",
            "message": None,
            "proj_id": "proj-1",
            "loc_id": "loc-1",
        }

    monkeypatch.setattr(pipeline_mod, "load_canonical_dataset", fake_load)
    pipeline = IngestPipeline(readers=ReaderRegistry(), extractors=ExtractorRegistry())
    result = pipeline.run(
        MagicMock(),
        filename="26-780108-001_Beech.xlsx",
        payload=_nds_data_tab_workbook(),
        project_code=NO_PROJECT_ID,
        created_by="tester",
        location_index="001",
    )
    assert result.ok is True
    assert result.project_code == NO_PROJECT_ID
    assert calls["project_code"] == NO_PROJECT_ID
    assert parse_project_code(NO_PROJECT_ID) == NO_PROJECT_ID


def test_resolved_deliverable_type_prefers_infer() -> None:
    class Fake:
        id = "fake"
        deliverable_type = "ATR Speed"

        def infer_deliverable_type(self, workbook):
            del workbook
            return "ATR Volume"

    assert _resolved_deliverable_type(Fake(), MagicMock()) == "ATR Volume"


def test_apply_deliv_type_override_keeps_inferred_when_static_echoed() -> None:
    class Fake:
        id = "nds_adt_speed"
        deliverable_type = "ATR Speed"

        def infer_deliverable_type(self, workbook):
            del workbook
            return "ATR Volume"

    dataset = MagicMock()
    dataset.metadata.deliverable_type = "ATR Volume"
    _apply_deliv_type_override(dataset, Fake(), MagicMock(), "ATR Speed")
    assert dataset.metadata.deliverable_type == "ATR Volume"


def test_vehicle_type_code_from_worksheet_unmatched_returns_none() -> None:
    assert vehicle_type_code_from_worksheet("Peak Summary") is None
    assert vehicle_type_code_from_worksheet("Instructions") is None
    assert vehicle_type_code_from_worksheet("") is None
