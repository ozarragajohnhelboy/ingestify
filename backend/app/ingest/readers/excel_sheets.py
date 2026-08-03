"""Excel worksheet visibility helpers for deliverable / ingest parsing."""

from __future__ import annotations

import io
from typing import Any

from app.ingest.upload_safety import validate_zip_archive


def unhide_all_worksheets(wb: Any) -> int:
    """Set every worksheet to visible. Returns how many sheets were unhidden."""
    changed = 0
    for ws in list(getattr(wb, "worksheets", []) or []):
        state = str(getattr(ws, "sheet_state", "visible") or "visible").lower()
        if state == "visible":
            continue
        try:
            ws.sheet_state = "visible"
            changed += 1
        except Exception:
            # read_only worksheets are immutable — caller must load without read_only
            continue
    return changed


def load_workbook_all_sheets(payload: bytes, *, data_only: bool = True):
    """
    Load an .xlsx/.xlsm workbook and unhide all worksheets before use.

    Uses read_only=False so hidden / veryHidden sheet_state can be cleared;
    callers then iterate wb.worksheets / wb.sheetnames and cover every sheet.
    """
    from openpyxl import load_workbook

    validate_zip_archive(payload, label="Excel workbook")
    wb = load_workbook(io.BytesIO(payload), data_only=data_only, read_only=False)
    unhide_all_worksheets(wb)
    return wb
