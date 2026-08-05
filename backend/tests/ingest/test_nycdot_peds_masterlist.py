from __future__ import annotations

import io
from datetime import datetime

import openpyxl
import pytest

from app.count_data.transformers import transform_parsed_deliverable
from app.deliverable.deliverable_parse import parse_deliverable_file
from app.ingest.extractors.adapters.nycdot_peds_masterlist import NycdotPedsMasterlistAdapter
from app.ingest.readers import ExcelReader


def _masterlist_bytes() -> bytes:
    wb = openpyxl.Workbook()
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
            None,
        ]
    )
    ws.append(["", "", "", "", "", "", "", "", "", "EB", 3, 4])
    ws.append(["", "", "", "", "", "", "", "", "S", "WB", 5, None])
    ws.append(["", "", "", "", "", "", "", "", "", "EB", 0, 1])
    bio = io.BytesIO()
    wb.save(bio)
    return bio.getvalue()


def test_nycdot_peds_masterlist_adapter_matches_and_extracts() -> None:
    payload = _masterlist_bytes()
    workbook = ExcelReader().read("Master List 2025.xlsx", payload)
    adapter = NycdotPedsMasterlistAdapter()
    assert adapter.matches(workbook) == 0.85

    dataset = adapter.extract(workbook, project_hint="PRJ-1")
    assert dataset.row_count == 6
    movements = {o.movement for o in dataset.observations}
    assert movements == {"NWB", "NEB", "SWB", "SEB"}
    assert any(float(o.value) == 0.0 and o.movement == "SEB" for o in dataset.observations)


def test_nycdot_peds_masterlist_carries_side_for_eb_rows() -> None:
    parsed = parse_deliverable_file(filename="Master List 2025.xlsx", payload=_masterlist_bytes())
    assert parsed.parse_summary["format"] == "xlsx_nyc_peds_masterlist"
    rows = parsed.parse_summary["rows"]
    assert rows[1]["movement"] == "NEB"
    assert rows[1]["side"] == "N"
    assert rows[4]["movement"] == "SEB"
    assert rows[4]["side"] == "S"
    assert rows[4]["count"] == 0

    observations = transform_parsed_deliverable(parsed)
    assert {o.movement_code for o in observations} == {"NWB", "NEB", "SWB", "SEB"}


@pytest.mark.parametrize(
    ("side", "direction", "expected"),
    [
        ("N", "WB", "NWB"),
        ("", "EB", "EB"),
        ("S", "EB", "SEB"),
    ],
)
def test_masterlist_movement_helper(side: str, direction: str, expected: str | None) -> None:
    from app.deliverable.deliverable_xlsx_parse import _masterlist_movement

    assert _masterlist_movement(side, direction) == expected
