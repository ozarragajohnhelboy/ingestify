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

    # 3 primary events + 1 "No recorded movements" zone marker
    assert len(dataset.observations) == 4
    primary = [o for o in dataset.observations if not (o.dimensions or {}).get("incomplete")]
    incomplete = [o for o in dataset.observations if (o.dimensions or {}).get("incomplete")]
    assert len(primary) == 3
    assert len(incomplete) == 1
    assert sum(float(o.value) for o in primary) == 4.0

    bikes = [o for o in primary if o.metric == "Bike Count"]
    peds = [o for o in primary if o.metric == "Pedestrian Count"]
    assert len(bikes) == 2
    assert len(peds) == 1
    assert float(peds[0].value) == 2.0

    crossing = next(o for o in primary if o.movement == "EB")
    assert crossing.vehicle_class == "BT-BIKES"
    assert crossing.entry_name == "W"
    assert crossing.exit_name is None
    assert crossing.dimensions["cross_street"] == "Yes"
    assert crossing.dimensions["cross_location"] == "Driveway"
    assert crossing.segment.startswith("N MacArthur Dr W Bet Southern")

    # Exact sheet legs — no invented movement from entry/exit alone.
    west_north = next(
        o for o in primary if o.entry_name == "W" and o.exit_name == "N" and o.movement is None
    )
    assert float(west_north.value) == 1.0

    for obs in primary:
        entry_name, exit_name, movement = resolve_fact_movement_fields(obs)
        assert entry_name == obs.entry_name
        assert exit_name == obs.exit_name
        assert movement == obs.movement

    no_movements = incomplete[0]
    assert no_movements.value == Decimal(0)
    assert no_movements.movement is None
    assert "No recorded movements" in str(no_movements.dimensions.get("notes") or "")


def test_la_od_partial_exit_keeps_movement_null() -> None:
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
                "#001",
                "N MacArthur Dr",
                "Bikes",
                1,
                None,
                None,
                datetime(2026, 4, 10, 17, 49, 53),
                None,
                None,
                None,
                None,
                None,
                None,
                "South",
                None,
                None,
            ],
        ],
    )
    from app.ingest.model.canonical import StudyMetadata

    observations, _warnings = extract_la_od_sheet(
        sheet,
        meta=StudyMetadata(deliverable_type="Bikes and Peds", source_file="sample.xlsx"),
        source_file="sample.xlsx",
    )
    assert len(observations) == 1
    obs = observations[0]
    assert obs.entry_name is None
    assert obs.exit_name == "S"
    assert obs.movement is None
    entry_name, exit_name, movement = resolve_fact_movement_fields(obs)
    assert entry_name is None
    assert exit_name == "S"
    assert movement is None


def test_la_od_adapter_keeps_no_recorded_movements_zone() -> None:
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
    assert len(observations) == 1
    assert observations[0].value == Decimal(0)
    assert (observations[0].dimensions or {}).get("incomplete") is True
    assert observations[0].segment == "N MacArthur Dr W Bet Pedros Tacos & Louise St"


def test_la_od_adapter_keeps_incomplete_continuation_rows() -> None:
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
                "#001",
                "N MacArthur Dr",
                "Bikes",
                1,
                "West",
                "Quality Inn",
                datetime(2026, 4, 10, 17, 49, 53),
                1,
                "No",
                None,
                None,
                None,
                None,
                None,
                None,
                None,
            ],
            [
                None,
                None,
                None,
                None,
                None,
                None,
                datetime(2026, 4, 10, 17, 50, 10),
                2,
                "Yes",
                "EB",
                datetime(2026, 4, 10, 17, 50, 12),
                "Midblock",
                datetime(2026, 4, 10, 17, 50, 20),
                "East",
                "Rapides Ave",
                None,
            ],
        ],
    )
    from app.ingest.model.canonical import StudyMetadata

    observations, _warnings = extract_la_od_sheet(
        sheet,
        meta=StudyMetadata(deliverable_type="Bikes and Peds", source_file="sample.xlsx"),
        source_file="sample.xlsx",
    )
    assert len(observations) == 2
    primary, cont = observations
    assert float(primary.value) == 1.0
    assert primary.entry_name == "W"
    assert primary.exit_name is None
    assert primary.movement is None
    assert cont.value is None
    assert (cont.dimensions or {}).get("incomplete") is True
    assert cont.movement == "EB"
    assert cont.entry_name is None
    assert cont.exit_name == "E"
    assert cont.vehicle_class is None
    assert cont.dimensions["cross_zone"] == "2"
    # Do not copy continuation exit onto the primary — keep each row as on the sheet.
    assert primary.exit_name is None
    entry_name, exit_name, movement = resolve_fact_movement_fields(cont)
    assert entry_name is None
    assert exit_name == "E"
    assert movement == "EB"

def test_la_od_volume_column_keeps_street_out_of_vehicle_class() -> None:
    """V2 OD sheets insert Total Volume before the street; that must not become the class."""
    street = "N MacArthur Dr E Bet Despino\u2019s Tire Access Dwy & Louise St"
    sheet = TableSheet(
        name="OD",
        rows=[],
        preamble_rows=[
            ["Origin-Destination Study and Bus Association"],
            ["City:", "Alexandria, LA", None, None, None, None, None, None, None, None, None, None, None, None, None, "Date:", datetime(2026, 4, 10)],
        ],
        headers=[
            "Origin Zone# /\nLocation#",
            "Total Volume (Exposure)",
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
                "#034",
                11,
                street,
                "Peds",
                2,
                "East",
                "Despino's Tire Service",
                datetime(2026, 4, 10, 16, 45, 3),
                34,
                "No",
                None,
                None,
                None,
                None,
                None,
                None,
                None,
            ]
        ],
    )
    from app.ingest.model.canonical import StudyMetadata

    observations, warnings = extract_la_od_sheet(
        sheet,
        meta=StudyMetadata(deliverable_type="Bikes and Peds", source_file="26-540008_Alexandria, LA V2.xlsx"),
        source_file="26-540008_Alexandria, LA V2.xlsx",
    )
    assert warnings == []
    assert len(observations) == 1
    obs = observations[0]
    assert obs.vehicle_class == "BT-PEDS"
    assert obs.metric == "Pedestrian Count"
    assert float(obs.value) == 2.0
    assert obs.segment == street
    assert obs.entry_name == "E"
    assert obs.dimensions["origin_place"] == "Despino's Tire Service"
    assert "\u2019" not in str(obs.vehicle_class)


def test_la_od_blank_notes_header_keeps_no_recorded_movements() -> None:
    sheet = TableSheet(
        name="OD",
        rows=[],
        preamble_rows=[
            ["Origin-Destination Study and Bus Association"],
            ["City:", "Alexandria, LA", None, None, None, None, None, None, None, None, None, None, None, None, None, "Date:", datetime(2026, 4, 10)],
        ],
        headers=[
            "Origin Zone# /\nLocation#",
            "Total Volume (Exposure)",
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
            "col",
        ],
        raw_rows=[
            [
                "#002",
                3,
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
    assert len(observations) == 1
    assert observations[0].value == Decimal(0)
    assert observations[0].vehicle_class is None
    assert "No recorded movements" in str(observations[0].dimensions.get("notes") or "")


def test_la_od_real_fixture() -> None:
    path = Path(r"C:\Users\nds-25217\Documents\MS3\26-540008_Alexandria, LA.xlsx")
    if not path.is_file():
        path = Path(r"C:\Users\nds-25217\Downloads\26-540008_Alexandria, LA.xlsx")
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

    primary = [o for o in dataset.observations if not (o.dimensions or {}).get("incomplete")]
    incomplete = [o for o in dataset.observations if (o.dimensions or {}).get("incomplete")]
    assert len(primary) == 282
    assert len(incomplete) >= 333
    assert sum(float(o.value) for o in primary) == 368.0

    by_metric: dict[str, float] = {}
    for obs in primary:
        by_metric[obs.metric] = by_metric.get(obs.metric, 0.0) + float(obs.value)
    assert by_metric["Pedestrian Count"] == 300.0
    assert by_metric["Bike Count"] == 64.0
    assert by_metric["Scooter Count"] == 4.0

    assert all(isinstance(o.value, Decimal) for o in primary)
    assert all(o.value is None or isinstance(o.value, Decimal) for o in incomplete)
    assert {o.worksheet for o in dataset.observations} == {"OD"}
    assert any(o.movement is None for o in incomplete)
    assert any(o.value is None for o in incomplete)