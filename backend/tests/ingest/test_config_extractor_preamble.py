"""Config extractor preamble + timestamp column resolution."""

from __future__ import annotations

from datetime import date

from app.ingest.extractors.config_extractor import (
    _EMBEDDED_LABEL_VALUE_RE,
    _preamble_label_value,
    _study_date_from_preamble,
    ConfigDrivenExtractor,
)
from app.ingest.extractors.config_schema import config_from_dict
from app.ingest.readers import TableSheet
import json
from pathlib import Path


def _sheet_with_preamble(preamble_rows: list[list], headers: list[str]) -> TableSheet:
    return TableSheet(
        name="Car",
        headers=headers,
        rows=[],
        preamble_rows=preamble_rows,
        raw_rows=[],
    )


def test_embedded_label_value_regex() -> None:
    match = _EMBEDDED_LABEL_VALUE_RE.match("Date: 06/03/2026")
    assert match is not None
    assert match.group("label").lower().startswith("date")
    assert match.group("value").strip() == "06/03/2026"


def test_study_date_from_embedded_preamble_cell() -> None:
    sheet = _sheet_with_preamble(
        [["Turning Movement Count"], ["Date: 06/03/2026"], ["Int ID: 999110998"]],
        ["TIME", "SWR", "SWT"],
    )
    assert _study_date_from_preamble(sheet) == date(2026, 6, 3)


def test_preamble_label_value_from_embedded_cell() -> None:
    sheet = _sheet_with_preamble(
        [["Int ID: 999110998"]],
        ["TIME"],
    )
    assert _preamble_label_value(sheet, "int id", "intid") == "999110998"


def test_nds_tmc_prefers_time_over_col_header() -> None:
    cfg = json.loads(
        Path("app/ingest/extractors/configs/nds_tmc.json").read_text(encoding="utf-8")
    )
    ex = ConfigDrivenExtractor(config_from_dict(cfg))
    sheet = _sheet_with_preamble(
        [["Date: 06/03/2026"]],
        ["TIME", "SWR", "SWT", "SWL", "col", "NWR", "NWT"],
    )
    date_col, time_col = ex._resolve_timestamp_cols(sheet)
    assert date_col == "TIME"
    assert time_col is None
