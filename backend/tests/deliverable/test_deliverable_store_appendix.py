from __future__ import annotations

import sys
import types

try:
    import fastapi  # noqa: F401
except ModuleNotFoundError:
    fastapi_stub = types.ModuleType("fastapi")
    fastapi_stub.HTTPException = Exception
    sys.modules["fastapi"] = fastapi_stub

from app.services.deliverable_store import _compact_appendix_parse_summary


def test_compact_appendix_parse_summary_omits_duplicate_rows() -> None:
    original = {
        "format": "xlsx_totals",
        "row_count": 2,
        "rows": [{"source_row": 3, "row_total": 10}],
        "rows_truncated": True,
    }

    compact = _compact_appendix_parse_summary(original)

    assert "rows" not in compact
    assert "rows_truncated" not in compact
    assert compact["format"] == "xlsx_totals"
    assert compact["row_count"] == 2
    assert compact["rows_omitted"] is True
    assert compact["rows_source"] == "appendix_json.rows"
    assert original["rows"] == [{"source_row": 3, "row_total": 10}]
