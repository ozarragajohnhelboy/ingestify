from __future__ import annotations

import csv
import io
from datetime import datetime
from unittest.mock import MagicMock
import uuid

import pytest

from app.count_data.transformers import transform_parsed_deliverable
from app.deliverable.manual_template_parse import (
    EMPTY_UNIVERSAL_MANUAL_TEMPLATE_MESSAGE,
    empty_universal_manual_template_error,
    looks_like_manual_template,
    manual_template_csv_bytes,
    parse_manual_template_csv,
)
from app.services import deliverable_store


def test_manual_template_csv_matches_universal_layout() -> None:
    text = manual_template_csv_bytes().decode("utf-8-sig")
    rows = list(csv.reader(io.StringIO(text)))
    assert rows[0][0] == "Project ID:"
    assert rows[1][0] == "Location ID:"
    assert rows[3] == ["date", "time", "direction", "count", "class", "speed"]
    assert rows[4] == ["2025-06-10", "07:00", "NBL", "12", "", ""]


def test_manual_template_xlsx_has_counts_sheet() -> None:
    from openpyxl import load_workbook

    from app.deliverable.manual_template_parse import manual_template_xlsx_bytes

    wb = load_workbook(io.BytesIO(manual_template_xlsx_bytes()), read_only=True)
    assert "Counts" in wb.sheetnames
    rows = list(wb["Counts"].iter_rows(values_only=True))
    assert rows[0][0] == "Project ID:"
    assert rows[1][0] == "Location ID:"
    assert list(rows[3]) == ["date", "time", "direction", "count", "class", "speed"]
    wb.close()


def test_looks_like_manual_template() -> None:
    payload = manual_template_csv_bytes()
    assert looks_like_manual_template(payload) is True
    assert looks_like_manual_template(b"col1,col2\n1,2\n") is False
    nycdot = (
        "Version,1\n"
        "Direction,NB\n"
        "Date,Time,Count\n"
        "5/2/2026,12:00 AM,76\n"
    ).encode("utf-8")
    assert looks_like_manual_template(nycdot, filename="164971 NB.csv") is False


def test_empty_universal_manual_template_error() -> None:
    empty = manual_template_csv_bytes(include_examples=False)
    assert empty_universal_manual_template_error("universal_deliverable_template.csv", empty) == (
        EMPTY_UNIVERSAL_MANUAL_TEMPLATE_MESSAGE
    )
    filled = manual_template_csv_bytes(include_examples=True)
    assert empty_universal_manual_template_error("universal_deliverable_template.csv", filled) is None


def test_parse_manual_template_skips_example_rows() -> None:
    payload = manual_template_csv_bytes()
    parsed = parse_manual_template_csv("universal_deliverable_template.csv", payload, "PRJ-1")
    observations = transform_parsed_deliverable(parsed)
    assert len(observations) == 1


def test_parse_universal_template_with_project_header() -> None:
    lines = [
        "Project ID:,PRJ-9,,,,,",
        "Location ID:,42,,,,,",
        "Location:,Main & 1st,,,,,",
        ",,,,,,",
        "date,time,direction,class,count,speed",
        "6/10/2025,7:00,NBL,2,8,",
        "6/10/2025,7:15,NBT,2,3,",
    ]
    parsed = parse_manual_template_csv(
        "universal_deliverable_template.csv",
        "\n".join(lines).encode("utf-8"),
        "PRJ-1",
    )
    assert parsed.project_code == "PRJ-9"
    assert parsed.parse_summary["study"]["location_id"] == "42"
    observations = transform_parsed_deliverable(parsed)
    assert len(observations) == 2
    assert observations[0].movement_code == "NBL"
    assert observations[0].obs_timestamp == datetime(2025, 6, 10, 7, 0, 0)


def test_detect_rejects_pdf_extension() -> None:
    db = MagicMock()
    rows = deliverable_store.detect_deliverable_files(
        db,
        project_code="PRJ-1",
        files=[("report.pdf", b"%PDF-1.4")],
        fallback_as_supporting_file=True,
    )
    assert rows[0]["ok"] is False
    assert "not allowed" in (rows[0].get("error") or "").lower()


def test_detect_rejects_empty_universal_manual_template() -> None:
    db = MagicMock()
    payload = manual_template_csv_bytes(include_examples=False)
    rows = deliverable_store.detect_deliverable_files(
        db,
        project_code="NO_PROJ_ID",
        files=[("universal_deliverable_template.csv", payload)],
        fallback_as_supporting_file=False,
    )
    assert rows[0]["ok"] is False
    assert rows[0].get("error") == EMPTY_UNIVERSAL_MANUAL_TEMPLATE_MESSAGE


def test_plot_stores_unparsed_csv_as_asset(monkeypatch) -> None:
    proj_id = uuid.uuid4()
    loc_id = uuid.uuid4()
    ensure_calls: list[tuple[str | None, str | None]] = []

    def fake_ensure_proj(db, project_ref, *, created_by=None):
        ensure_calls.append(("proj", project_ref))
        return proj_id

    def fake_ensure_loc(db, *, proj_id, location_index, city=None, payload=None):
        ensure_calls.append(("loc", location_index))
        return loc_id

    monkeypatch.setattr(deliverable_store, "ensure_deliv_proj_id", fake_ensure_proj)
    monkeypatch.setattr(deliverable_store, "ensure_deliv_loc_id", fake_ensure_loc)

    from app.ingest.pipeline import IngestResult

    class FakePipeline:
        def run(self, *_args, **_kwargs):
            return IngestResult(
                ok=False,
                filename="notes.csv",
                size_bytes=5,
                file_hash="abc",
                error="No matching deliverable extractor",
            )

    db = MagicMock()
    db.scalars.return_value.first.return_value = None
    monkeypatch.setattr(deliverable_store, "get_pipeline", lambda **_: FakePipeline())

    rows = deliverable_store.plot_deliverable_files(
        db,
        project_code="PRJ-1",
        location_index="53",
        files=[("notes.csv", b"hello")],
        created_by="tester",
        request_id="req-1",
        fallback_as_supporting_file=True,
    )
    assert rows[0]["ok"] is True
    assert rows[0]["file_role"] == "asset"
    assert rows[0]["location_index"] == "053"
    assert rows[0]["loc_id"] == str(loc_id)
    assert ("loc", "053") in ensure_calls
    db.commit.assert_called_once()


def test_plot_stores_unparsed_xlsx_as_asset(monkeypatch) -> None:
    """Unmatched structured primaries are stored as supporting files instead of failing the batch."""
    proj_id = uuid.uuid4()
    loc_id = uuid.uuid4()

    monkeypatch.setattr(
        deliverable_store,
        "ensure_deliv_proj_id",
        lambda *_a, **_k: proj_id,
    )
    monkeypatch.setattr(
        deliverable_store,
        "ensure_deliv_loc_id",
        lambda *_a, **_k: loc_id,
    )

    from app.ingest.pipeline import IngestResult

    class FakePipeline:
        def run(self, *_args, **_kwargs):
            return IngestResult(
                ok=False,
                filename="26-540008_Alexandria, LA.xlsx",
                size_bytes=12,
                file_hash="def",
                error="No matching deliverable extractor for table structure.",
            )

    db = MagicMock()
    db.scalars.return_value.first.return_value = None
    monkeypatch.setattr(deliverable_store, "get_pipeline", lambda **_: FakePipeline())

    rows = deliverable_store.plot_deliverable_files(
        db,
        project_code="26-540008",
        location_index="001",
        files=[("26-540008_Alexandria, LA.xlsx", b"not-a-real-xlsx")],
        created_by="tester",
        request_id="req-xlsx",
        fallback_as_supporting_file=True,
    )

    assert rows[0]["ok"] is True
    assert rows[0]["file_role"] == "asset"
    assert "No matching deliverable extractor" in str(rows[0].get("etl_message") or "")
    db.commit.assert_called_once()
