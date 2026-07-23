from __future__ import annotations

import csv
import io
from datetime import datetime

from app.count_data.transformers import transform_parsed_deliverable
from app.deliverable.manual_template_parse import (
    looks_like_manual_template,
    manual_template_csv_bytes,
    parse_manual_template_csv,
)


def test_manual_template_csv_bytes_has_required_headers() -> None:
    text = manual_template_csv_bytes().decode("utf-8-sig")
    header = next(csv.reader(io.StringIO(text)))
    assert "project_id" in header
    assert "deliverable_type" in header
    assert "time" in header
    assert "count" in header
    assert "location_id" in header
    assert "location_name" in header
    assert "movement" in header
    assert "direction" in header
    assert "class" in header
    assert "speed" in header


def test_manual_template_xlsx_has_readme_lookups_data() -> None:
    from openpyxl import load_workbook

    from app.deliverable.manual_template_parse import manual_template_xlsx_bytes

    wb = load_workbook(io.BytesIO(manual_template_xlsx_bytes()), read_only=True)
    assert set(wb.sheetnames) == {"README", "LOOKUPS", "Data"}
    headers = [c.value for c in next(wb["Data"].iter_rows(min_row=1, max_row=1))]
    assert "time" in headers
    assert "count" in headers
    assert "location_id" in headers
    wb.close()


def test_looks_like_manual_template() -> None:
    payload = manual_template_csv_bytes()
    assert looks_like_manual_template(payload) is True
    assert looks_like_manual_template(b"col1,col2\n1,2\n") is False


def test_parse_manual_template_skips_example_rows() -> None:
    payload = manual_template_csv_bytes()
    # Downloaded template is examples only — should not produce countable rows
    try:
        parse_manual_template_csv("template.csv", payload, "PRJ-1")
        raised = False
    except ValueError as exc:
        raised = True
        assert "no data rows" in str(exc).lower()
    assert raised is True


def test_parse_manual_template_csv() -> None:
    lines = [
        "project_id,deliverable_type,interval_min,time,movement,class,count",
        "PRJ-1,Parking,15,2024-06-01T08:00:00,NB-L,Auto,5",
        "PRJ-1,Parking,15,2024-06-01T08:15:00,NB-T,Auto,3",
    ]
    parsed = parse_manual_template_csv("parking.csv", "\n".join(lines).encode("utf-8"), "PRJ-1")
    assert parsed.parse_summary["format"] == "manual_template_csv"
    observations = transform_parsed_deliverable(parsed)
    assert len(observations) == 2
    assert observations[0].value == 5
    assert observations[0].obs_timestamp == datetime(2024, 6, 1, 8, 0, 0)


def test_parse_manual_template_csv_legacy_headers() -> None:
    lines = [
        "project_id,deliverable_type,interval_min,obs_timestamp,movement_code,class_code,metric_name,value",
        "PRJ-1,Parking,15,2024-06-01T08:00:00,NB-L,Auto,Volume Count,5",
    ]
    parsed = parse_manual_template_csv("legacy.csv", "\n".join(lines).encode("utf-8"), "PRJ-1")
    observations = transform_parsed_deliverable(parsed)
    assert len(observations) == 1
    assert observations[0].movement_code == "NB-L"


def test_transform_bt_manual_rows() -> None:
    from app.deliverable.deliverable_parse import ParsedDeliverable

    parsed = ParsedDeliverable(
        deliv_type_name="ATR Volume",
        project_code="PRJ-1",
        parse_summary={
            "format": "bt_manual_csv",
            "rows": [
                {
                    "interval": "2024-06-01T08:00:00",
                    "movement": "NB-L",
                    "count": 10,
                }
            ],
        },
    )
    observations = transform_parsed_deliverable(parsed)
    assert len(observations) == 1
    assert observations[0].movement_code == "NB-L"
    assert observations[0].value == 10


def test_transform_preserves_sheet_as_worksheet() -> None:
    from app.deliverable.deliverable_parse import ParsedDeliverable

    parsed = ParsedDeliverable(
        deliv_type_name="ATR Volume",
        project_code="PRJ-1",
        parse_summary={
            "format": "xlsx_class",
            "sheets": ["NB", "SB"],
            "rows": [
                {
                    "sheet": "NB",
                    "interval": "2024-06-01T08:00:00",
                    "direction": "NB",
                    "class_counts": {"FHWA1": 2},
                },
                {
                    "sheet": "SB",
                    "interval": "2024-06-01T08:00:00",
                    "direction": "SB",
                    "class_counts": {"FHWA1": 3},
                },
            ],
        },
    )
    observations = transform_parsed_deliverable(parsed)
    assert len(observations) == 2
    assert {o.worksheet for o in observations} == {"NB", "SB"}
    assert observations[0].fhwa_class_number == 1
