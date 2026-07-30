from __future__ import annotations

import io
from datetime import datetime
from decimal import Decimal
from pathlib import Path

from openpyxl import Workbook

from app.count_data.lookups import resolve_fact_movement_fields
from app.ingest.extractors.adapters.la_od_peds_bikes import (
    extract_la_od_sheet,
    sheet_has_la_od_layout,
)
from app.ingest.extractors.registry import ExtractorRegistry
from app.ingest.pipeline import IngestPipeline
from app.ingest.readers import ReaderRegistry, TableSheet


def _build_sample_workbook() -> bytes:
    wb = Workbook()
    ws = wb.active
    ws.title = "OD"
    ws.append(["Prepared by National Data & Surveying Services"])
    ws.append(["Origin-Destination Study and Bus Association"])
    ws.append([None])
    ws.append(["City:", "Alexandria, LA", None, None, None, None, None, None, None, None, None, None, None, None, "Date:", datetime(2026, 4, 10)])
    ws.append([None])
    ws.append(["Origin-Destination (Timestamp & # of Pedestrian/Bikes)"])
    ws.append(["Origin Related", None, None, None, None, None, None, "Tracking Between Origin & Destination", None, None, None, None, "Destination Related", None, None, "Notes"])
    ws.append(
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
            "Notes",
        ]
    )
    ws.append(
        [
            "#001",
            "N MacArthur Dr W Bet England Dr & Pedros Tacos",
            "Bikes",
            1,
            "West",
            "Quality Inn Alexandria",
            datetime(2026, 4, 10, 17, 49, 53),
            1,
            "No",
            None,
            None,
            None,
            datetime(2026, 4, 10, 17, 50, 1),
            "North",
            "N MacArthur Dr",
            None,
        ]
    )
    ws.append(
        [
            None,
            None,
            "Peds",
            2,
            "North",
            "N MacArthur",
            datetime(2026, 4, 10, 19, 51, 58),
            1,
            "No",
            None,
            None,
            None,
            datetime(2026, 4, 10, 19, 52, 19),
            "West",
            "Dwy of Quality Inn Alexandria",
            None,
        ]
    )
    ws.append(
        [
            "#002",
            "N MacArthur Dr W Bet Pedros Tacos & Louise St",
            None,
            None,
            None,
            None,
            None,
            None,
            None,
            None,
            None,
            None,
            None,
            None,
            None,
            "No recorded movements",
        ]
    )
    ws.append(
        [
            "#004",
            "N MacArthur Dr W Bet Southern Bus Sales Inc Dwy & Browns Bend Rd",
            "Bikes",
            1,
            "West",
            "Northern Dwy of tasTea Donuts",
            datetime(2026, 4, 10, 17, 50, 1),
            4,
            "Yes",
            "EB",
            datetime(2026, 4, 10, 17, 50, 2),
            "Driveway",
            None,
            None,
            None,
            None,
        ]
    )
    buf = io.BytesIO()
    wb.save(buf)
    return buf.getvalue()


def test_sheet_has_la_od_layout_detects_od_tab() -> None:
    payload = _build_sample_workbook()
    pipeline = IngestPipeline(readers=ReaderRegistry(), extractors=ExtractorRegistry())
    workbook = pipeline.read("sample-la-od.xlsx", payload)
    sheet = workbook.sheets[0]
    assert sheet_has_la_od_layout(sheet) is True


def test_la_od_adapter_extracts_unaggregated_event_counts() -> None:
    payload = _build_sample_workbook()
    pipeline = IngestPipeline(readers=ReaderRegistry(), extractors=ExtractorRegistry())
    workbook = pipeline.read("sample-la-od.xlsx", payload)

    detected = pipeline.detect(workbook)
    assert detected["ok"] is True
    assert detected["extractor_id"] == "la_od_peds_bikes"

    dataset, confidence, extractor_id = pipeline.extract(workbook, project_hint="26-540008")
    assert extractor_id == "la_od_peds_bikes"
    assert confidence >= 0.55
    assert dataset.metadata.deliverable_type == "Bikes and Peds"
    assert dataset.metadata.city == "Alexandria, LA"
    assert dataset.metadata.study_date is not None
    assert dataset.metadata.study_date.date().isoformat() == "2026-04-10"

    assert len(dataset.observations) == 3
    assert sum(float(o.value) for o in dataset.observations) == 4.0

    bikes = [o for o in dataset.observations if o.metric == "Bike Count"]
    peds = [o for o in dataset.observations if o.metric == "Pedestrian Count"]
    assert len(bikes) == 2
    assert len(peds) == 1
    assert float(peds[0].value) == 2.0

    crossing = next(o for o in dataset.observations if o.movement == "EB")
    assert crossing.vehicle_class == "BT-BIKES"
    assert crossing.dimensions["cross_street"] == "Yes"
    assert crossing.dimensions["cross_location"] == "Driveway"
    assert crossing.segment.startswith("N MacArthur Dr W Bet Southern")

    for obs in dataset.observations:
        entry_name, exit_name, movement = resolve_fact_movement_fields(obs)
        if movement:
            assert entry_name
            assert exit_name


def test_la_od_adapter_skips_no_recorded_movements_zone() -> None:
    sheet = TableSheet(
        name="OD",
        rows=[],
        preamble_rows=[
            ["Origin-Destination Study and Bus Association"],
            ["City:", "Alexandria, LA", None, None, None, None, None, None, None, None, None, None, None, None, "Date:", datetime(2026, 4, 10)],
        ],
        headers=[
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
            "Notes",
        ],
        raw_rows=[
            [
                "#002",
                "N MacArthur Dr W Bet Pedros Tacos & Louise St",
                None,
                None,
                None,
                None,
                None,
                None,
                None,
                None,
                None,
                None,
                None,
                None,
                None,
                "No recorded movements",
            ]
        ],
    )
    from app.ingest.model.canonical import StudyMetadata

    observations, _warnings = extract_la_od_sheet(
        sheet,
        meta=StudyMetadata(deliverable_type="Bikes and Peds", source_file="sample.xlsx"),
        source_file="sample.xlsx",
    )
    assert observations == []


def test_la_od_real_fixture() -> None:
    path = Path(r"C:\Users\nds-25217\Documents\MS3\26-540008_Alexandria, LA.xlsx")
    if not path.is_file():
        return

    pipeline = IngestPipeline(readers=ReaderRegistry(), extractors=ExtractorRegistry())
    workbook = pipeline.read(path.name, path.read_bytes())
    detected = pipeline.detect(workbook)
    assert detected["ok"] is True
    assert detected["extractor_id"] == "la_od_peds_bikes"

    dataset, _, extractor_id = pipeline.extract(workbook, project_hint="26-540008")
    assert extractor_id == "la_od_peds_bikes"
    assert dataset.metadata.deliverable_type == "Bikes and Peds"
    assert dataset.metadata.city == "Alexandria, LA"
    assert dataset.metadata.study_date is not None
    assert dataset.metadata.study_date.date().isoformat() == "2026-04-10"
    assert len(dataset.observations) == 282
    assert sum(float(o.value) for o in dataset.observations) == 368.0

    by_metric: dict[str, float] = {}
    for obs in dataset.observations:
        by_metric[obs.metric] = by_metric.get(obs.metric, 0.0) + float(obs.value)
    assert by_metric["Pedestrian Count"] == 300.0
    assert by_metric["Bike Count"] == 64.0
    assert by_metric["Scooter Count"] == 4.0

    assert all(isinstance(o.value, Decimal) for o in dataset.observations)
    assert {o.worksheet for o in dataset.observations} == {"OD"}
