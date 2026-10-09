"""Worksheet row/column provenance for deliverable facts (audit trail in job_trans payload)."""

from __future__ import annotations

from typing import TYPE_CHECKING, Any

if TYPE_CHECKING:
    from app.ingest.model.canonical import Observation
    from app.ingest.readers import TableSheet

SOURCE_ROW_KEY = "source_row"
SOURCE_COLUMN_KEY = "source_column"


def excel_row_for_data_index(header_row_index: int, data_row_index: int) -> int:
    """1-based worksheet row for ``sheet.rows[data_row_index]``."""
    return int(header_row_index) + 2 + int(data_row_index)


def stamp_source_cell(
    obs: Observation,
    *,
    source_row: int | None = None,
    source_column: str | None = None,
) -> None:
    """Attach spreadsheet coordinates on the observation (stored in ``dimensions``)."""
    col = str(source_column or "").strip()
    if source_row is None and not col:
        return
    dims = dict(obs.dimensions or {})
    if source_row is not None:
        dims[SOURCE_ROW_KEY] = int(source_row)
    if col:
        dims[SOURCE_COLUMN_KEY] = col
    obs.dimensions = dims


def stamp_from_sheet_row(
    obs: Observation,
    sheet: TableSheet,
    data_row_index: int,
    *,
    source_column: str | None = None,
) -> None:
    stamp_source_cell(
        obs,
        source_row=excel_row_for_data_index(sheet.header_row_index, data_row_index),
        source_column=source_column,
    )


def source_cells_for_observations(observations: list[Observation]) -> list[dict[str, Any]]:
    """Compact per-fact source coordinates for ``tbl_deliv_job_trans.payload``."""
    cells: list[dict[str, Any]] = []
    for obs in observations:
        dims = obs.dimensions or {}
        row = dims.get(SOURCE_ROW_KEY)
        column = dims.get(SOURCE_COLUMN_KEY)
        if row is None and not column:
            continue
        entry: dict[str, Any] = {}
        if row is not None:
            entry["row"] = int(row)
        if column:
            entry["column"] = str(column)
        if obs.movement:
            entry["movement"] = str(obs.movement)
        if obs.value is not None:
            try:
                entry["value"] = float(obs.value)
            except (TypeError, ValueError):
                entry["value"] = obs.value
        cells.append(entry)
    return cells
