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


def test_offstreet_pedestrian_jogger_movement_is_null() -> None:
    """Pedestrian/Jogger sits outside the NB/SB groups and must not inherit Direction."""
    wb = Workbook()
    ws = wb.active
    ws.title = "Off-Street & Greenway"
    ws.append(["Count Type:", "Bike"])
    ws.append(["Segment ID:", "239067"])
    ws.append(["Location1 (On):", "Empire State Trl"])
    ws.append(["Direction:", "NB"])
    ws.append(["Start Date:", datetime(2026, 5, 5)])
    ws.append(["Start Time:", datetime(2026, 5, 5, 6, 0)])
    ws.append(["Interval (min):", 15])
    ws.append([None])
    ws.append([None, None, "Direction 1 - NB", None, None, "Direction 2 - SB", None, None, None])
    ws.append(["Date", "Start Time", "Bike", "Ebike", "Scooter", "Bike", "Ebike", "Scooter", "Pedestrian/Jogger"])
    ws.append([datetime(2026, 5, 5), datetime(2026, 5, 5, 6, 0), 11, 4, 1, 6, 9, 2, 29])

    buf = io.BytesIO()
    wb.save(buf)

    pipeline = IngestPipeline(readers=ReaderRegistry(), extractors=ExtractorRegistry())
    workbook = pipeline.read("26-360066-164847 Weekday.xlsx", buf.getvalue())
    dataset, _, extractor_id = pipeline.extract(workbook, project_hint="26-360066")
    assert extractor_id in {"contract_upload_bikes", "bikes_peds_modes"}

    by_class: dict[tuple[str, str | None], Decimal] = {}
    for obs in dataset.observations:
        by_class[(obs.vehicle_class, obs.movement)] = obs.value

    assert by_class[("BIKE", "NB")] == 11
    assert by_class[("EBIKE", "NB")] == 4
    assert by_class[("SCOOTER", "NB")] == 1
    assert by_class[("BIKE", "SB")] == 6
    assert by_class[("EBIKE", "SB")] == 9
    assert by_class[("SCOOTER", "SB")] == 2

    pedestrians = [obs for obs in dataset.observations if obs.vehicle_class == "PEDESTRIAN/JOGGER"]
    assert len(pedestrians) == 1
    assert pedestrians[0].value == 29
    assert pedestrians[0].movement is None
    assert pedestrians[0].direction is None
    entry_name, exit_name, movement = resolve_fact_movement_fields(pedestrians[0])
    assert entry_name is None
    assert exit_name is None
    assert movement is None


def test_onstreet_facility_class_and_blank_direction_2() -> None:
    """On-street 'Bike in Facility' is class Bike. Direction 2 with no compass stays null.

    Sidewalk is its own class, not Pedestrian/Jogger.
    """
    from app.services.vehicle_type_constants import vehicle_type_code_from_label

    wb = Workbook()
    ws = wb.active
    ws.title = "On-Street with Bike Lane & Dir."
    ws.append(["Count Type:", "Bike"])
    ws.append(["Segment ID:", "34097"])
    ws.append(["Location1 (On):", "8th Ave"])
    ws.append(["Direction:", "NB"])
    ws.append(["Start Date:", datetime(2026, 5, 14)])
    ws.append(["Start Time:", datetime(2026, 5, 14, 6, 0)])
    ws.append(["Interval (min):", 15])
    ws.append([None])
    ws.append(
        [
            None,
            None,
            "Direction 1 - NB",
            None,
            None,
            None,
            "Direction 2",
            None,
            None,
            None,
            None,
        ]
    )
    ws.append(
        [
            "Date",
            "Start Time",
            "Bike in Facility",
            "Bike in Street",
            "E-Bike in Facility",
            "Scooter in Street",
            "Bike in Facility",
            "Bike in Street",
            "E-Bike in Facility",
            "Scooter in Street",
            "Sidewalk",
        ]
    )
    ws.append([datetime(2026, 5, 14), datetime(2026, 5, 14, 6, 0), 2, 1, 10, 3, 4, 5, 6, 7, 8])

    buf = io.BytesIO()
    wb.save(buf)

    pipeline = IngestPipeline(readers=ReaderRegistry(), extractors=ExtractorRegistry())
    workbook = pipeline.read("26-360066-164852 Weekday.xlsx", buf.getvalue())
    dataset, _, extractor_id = pipeline.extract(workbook, project_hint="26-360066")
    assert extractor_id in {"contract_upload_bikes", "bikes_peds_modes"}

    classes = {obs.vehicle_class for obs in dataset.observations}
    assert "BIKE IN FACILITY" not in classes
    assert "BIKE IN STREET" not in classes
    assert "SIDEWALK" in classes
    assert "PEDESTRIAN/JOGGER" not in classes

    def _one(vehicle_class: str, movement: str | None) -> Decimal:
        matches = [
            obs
            for obs in dataset.observations
            if obs.vehicle_class == vehicle_class and obs.movement == movement
        ]
        assert matches, (vehicle_class, movement)
        return sum(obs.value for obs in matches)

    assert _one("BIKE", "NB") == 3
    assert _one("E-BIKE", "NB") == 10
    assert _one("SCOOTER", "NB") == 3
    assert vehicle_type_code_from_label("BIKE") == "BT-BIKES"
    assert vehicle_type_code_from_label("E-BIKE") == "BT-E-BIKES"
    assert vehicle_type_code_from_label("SCOOTER") == "BT-SCOOTER"
    assert vehicle_type_code_from_label("SIDEWALK") is None

    direction_2 = [obs for obs in dataset.observations if obs.movement is None and obs.vehicle_class != "SIDEWALK"]
    assert sum(obs.value for obs in direction_2) == 4 + 5 + 6 + 7
    for obs in direction_2:
        entry_name, exit_name, movement = resolve_fact_movement_fields(obs)
        assert entry_name is None
        assert exit_name is None
        assert movement is None

    sidewalk = [obs for obs in dataset.observations if obs.vehicle_class == "SIDEWALK"]
    assert len(sidewalk) == 1
    assert sidewalk[0].value == 8
    assert sidewalk[0].movement is None
    assert resolve_fact_movement_fields(sidewalk[0]) == (None, None, None)


def test_onstreet_real_file_uses_base_class_and_null_direction_2() -> None:
    from app.services.vehicle_type_constants import vehicle_type_code_from_label

    path = Path(r"C:\Users\nds-25217\Downloads\26-360066-164852 Weekday.xlsx")
    if not path.is_file():
        return

    pipeline = IngestPipeline(readers=ReaderRegistry(), extractors=ExtractorRegistry())
    workbook = pipeline.read(path.name, path.read_bytes())
    dataset, _, extractor_id = pipeline.extract(
        workbook,
        project_hint="26-360066",
        extractor_hints=["contract_upload_bikes", "bikes_peds_modes"],
    )
    assert extractor_id in {"contract_upload_bikes", "bikes_peds_modes"}
    classes = {obs.vehicle_class for obs in dataset.observations}
    assert classes == {
        "BIKE",
        "E-BIKE",
        "MOPED",
        "SCOOTER",
        "COMMERCIAL CARGO BIKE",
        "SIDEWALK",
    }
    assert all("FACILITY" not in (obs.vehicle_class or "") for obs in dataset.observations)
    assert all("STREET" not in (obs.vehicle_class or "") for obs in dataset.observations)
    assert {obs.movement for obs in dataset.observations if obs.vehicle_class == "BIKE"} == {"NB", None}
    sidewalk = [obs for obs in dataset.observations if obs.vehicle_class == "SIDEWALK"]
    assert sidewalk
    assert all(obs.movement is None for obs in sidewalk)
    assert all(vehicle_type_code_from_label(obs.vehicle_class) == "BT-BIKES" for obs in dataset.observations if obs.vehicle_class == "BIKE")
    assert all(vehicle_type_code_from_label(obs.vehicle_class) == "BT-E-BIKES" for obs in dataset.observations if obs.vehicle_class == "E-BIKE")


def test_offstreet_ebike_totals_stay_out_of_bt_bikes() -> None:
    """Ebike columns must resolve to BT-E-BIKES and must not inflate BT-BIKES."""
    from app.services.vehicle_type_constants import vehicle_type_code_from_label

    path = Path(r"C:\Users\nds-25217\Downloads\26-360066-164847 Weekday.xlsx")
    if not path.is_file():
        return

    pipeline = IngestPipeline(readers=ReaderRegistry(), extractors=ExtractorRegistry())
    workbook = pipeline.read(path.name, path.read_bytes())
    dataset, _, extractor_id = pipeline.extract(
        workbook,
        project_hint="26-360066",
        extractor_hints=["contract_upload_bikes", "bikes_peds_modes"],
    )
    assert extractor_id == "bikes_peds_modes"

    totals: dict[str, int] = {}
    for obs in dataset.observations:
        if obs.vehicle_class not in {"BIKE", "EBIKE"}:
            continue
        code = vehicle_type_code_from_label(obs.vehicle_class)
        assert code == ("BT-E-BIKES" if obs.vehicle_class == "EBIKE" else "BT-BIKES")
        totals[code] = totals.get(code, 0) + int(obs.value)

    sheet_totals = _sheet_class_totals(path)
    assert totals["BT-BIKES"] == sheet_totals["Bike"]
    assert totals["BT-E-BIKES"] == sheet_totals["Ebike"]
    assert totals["BT-BIKES"] != sheet_totals["Bike"] + sheet_totals["Ebike"]
    assert sheet_totals["Ebike"] > 0
    assert all(
        vehicle_type_code_from_label(obs.vehicle_class) == "BT-E-BIKES"
        for obs in dataset.observations
        if obs.vehicle_class == "EBIKE"
    )


def _sheet_class_totals(path: Path) -> dict[str, int]:
    from openpyxl import load_workbook

    wb = load_workbook(path, data_only=True, read_only=True)
    try:
        ws = wb.active
        rows = ws.iter_rows(values_only=True)
        header = None
        for row in rows:
            cells = ["" if cell is None else str(cell).strip() for cell in row]
            if "Pedestrian/Jogger" in cells and "Ebike" in cells:
                header = cells
                break
        assert header is not None
        indexes = {
            name: [i for i, cell in enumerate(header) if cell == name]
            for name in ("Bike", "Ebike")
        }
        totals = {name: 0 for name in indexes}
        for row in rows:
            cells = list(row)
            for name, cols in indexes.items():
                for col in cols:
                    if col < len(cells) and isinstance(cells[col], (int, float)):
                        totals[name] += int(cells[col])
        return totals
    finally:
        wb.close()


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
