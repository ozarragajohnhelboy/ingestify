from __future__ import annotations

from datetime import datetime

from app.services.bt_trans_object_read import BT_JOB_TRANS_OBJECT_JOIN
from app.services.trans_object_store import (
    _MC_ANALYTICS_ROWS_SQL,
    format_mc_analytics_row,
)


def test_mc_analytics_sql_joins_trans_object_by_trans_id_and_row_id() -> None:
    assert BT_JOB_TRANS_OBJECT_JOIN in _MC_ANALYTICS_ROWS_SQL
    assert "o.trans_id = t.trans_id" in _MC_ANALYTICS_ROWS_SQL
    assert "o.job_trans_id = t.id" in _MC_ANALYTICS_ROWS_SQL
    assert "o.trans_object_id = t.id" in _MC_ANALYTICS_ROWS_SQL
    assert "o.movement" in _MC_ANALYTICS_ROWS_SQL
    assert "t.movement" not in _MC_ANALYTICS_ROWS_SQL


def test_format_mc_analytics_row_parses_types_and_payload() -> None:
    formatted = format_mc_analytics_row(
        (
            datetime(2026, 1, 2, 3, 4, 5),
            "NT",
            "S",
            "N",
            '["FHWA1", "FHWA2"]',
            1,
            7,
            '{"direction": 1}',
        )
    )

    assert formatted["movement"] == "NT"
    assert formatted["entry_name"] == "S"
    assert formatted["exit_name"] == "N"
    assert formatted["types"] == ["FHWA1", "FHWA2"]
    assert formatted["count_value"] == 7
    assert formatted["payload"] == {"direction": 1}
