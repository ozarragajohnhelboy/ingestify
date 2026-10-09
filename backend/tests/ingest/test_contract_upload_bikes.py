from __future__ import annotations

import io
from datetime import datetime
from decimal import Decimal
from pathlib import Path

from openpyxl import Workbook

from app.count_data.lookups import resolve_fact_movement_fields
from app.ingest.extractors.config_extractor import _direction_by_header_from_preamble
from app.ingest.extractors.registry import ExtractorRegistry
from app.ingest.pipeline import IngestPipeline
from app.ingest.readers import ReaderRegistry


def _build_contract_upload_workbook() -> bytes:
    wb = Workbook()
    ws = wb.active
    ws.title = "26-360072-164188 Bikes Wkdy 1"
    ws.append(["Count Type:", "Bike"])
    ws.append(["Segment ID:", "158557"])
    ws.append(["Location1 (On):", "Bronx and Pelham Pkwy"])
    ws.append(["Location2 (From):", "Bronx Riv Pkwy 7W Exit"])
    ws.append(["Location3 (To):", "Bronx Riv Pkwy South"])
    ws.append(["Direction:", "EB"])
    ws.append(["Start Date:", datetime(2025, 4, 14)])
    ws.append(["Start Time:", datetime(2025, 4, 14, 7, 0)])
    ws.append(["Interval (min):", 15])
    ws.append([None])
    ws.append([None, None, "Direction 1 - EB", "Direction 2 - WB"])
    ws.append(["Date", "Start Time", "Bike", "Bike"])
    ws.append([datetime(2025, 4, 14), datetime(2025, 4, 14, 7, 0), 3, 0])
    ws.append([datetime(2025, 4, 14), datetime(2025, 4, 14, 7, 15), 1, 3])
    buf = io.BytesIO()
    wb.save(buf)
    return buf.getvalue()


def test_direction_by_header_from_preamble_maps_wide_columns() -> None:
    pipeline = IngestPipeline(readers=ReaderRegistry(), extractors=ExtractorRegistry())
    workbook = pipeline.read("contract-upload-bikes.xlsx", _build_contract_upload_workbook())
    sheet = workbook.sheets[0]
    mapping = _direction_by_header_from_preamble(sheet)
    assert mapping["Bike"] == "EB"
    assert mapping["Bike_1"] == "WB"


def test_contract_upload_bikes_extracts_movement_and_entry_exit() -> None:
    pipeline = IngestPipeline(readers=ReaderRegistry(), extractors=ExtractorRegistry())
    workbook = pipeline.read("contract-upload-bikes.xlsx", _build_contract_upload_workbook())
    detected = pipeline.detect(workbook)
    assert detected["ok"] is True
    assert detected["extractor_id"] in {"contract_upload_bikes", "bikes_peds_modes"}

    dataset, _, extractor_id = pipeline.extract(workbook, project_hint="26-360072")
    assert extractor_id in {"contract_upload_bikes", "bikes_peds_modes"}
    assert dataset.metadata.deliverable_type == "Bikes and Peds"
    assert dataset.metadata.segment_id == "158557"
    assert dataset.metadata.location_on == "Bronx and Pelham Pkwy"
    assert dataset.metadata.interval_min == 15

    by_movement: dict[str, list[Decimal]] = {}
    for obs in dataset.observations:
        by_movement.setdefault(obs.movement, []).append(obs.value)

    assert set(by_movement) == {"EB", "WB"}
    assert sum(by_movement["EB"]) == 4
    assert sum(by_movement["WB"]) == 3

    for obs in dataset.observations:
        entry_name, exit_name, movement = resolve_fact_movement_fields(obs)
        assert movement in {"EB", "WB"}
        assert entry_name
        assert exit_name
        assert obs.dimensions.get("source_row")
        assert obs.dimensions.get("source_column")


def test_contract_upload_bikes_real_fixture() -> None:
    path = Path(r"C:\Users\nds-25217\Documents\MS3\26-360072-164188 Bikes Weekday 1.xlsx")
    if not path.is_file():
        return

    pipeline = IngestPipeline(readers=ReaderRegistry(), extractors=ExtractorRegistry())
    workbook = pipeline.read(path.name, path.read_bytes())
    dataset, _, extractor_id = pipeline.extract(workbook, project_hint="26-360072")
    assert extractor_id in {"contract_upload_bikes", "bikes_peds_modes"}
    assert len(dataset.observations) == 96
    assert {obs.movement for obs in dataset.observations} == {"EB", "WB"}
    assert all(resolve_fact_movement_fields(obs)[0] for obs in dataset.observations)
    assert all(resolve_fact_movement_fields(obs)[1] for obs in dataset.observations)
    assert all(resolve_fact_movement_fields(obs)[2] for obs in dataset.observations)
