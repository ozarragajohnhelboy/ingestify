from __future__ import annotations

from datetime import datetime

from app.services.metrocount_trans_object import (
    MC_JOB_TRANS_OBJECT_JOIN,
    _MC_ANALYTICS_ROWS_SQL,
    format_mc_analytics_row,
    metrocount_trans_object_mappings,
)


def test_mc_analytics_sql_joins_trans_object_by_job_txn_id() -> None:
    assert MC_JOB_TRANS_OBJECT_JOIN in _MC_ANALYTICS_ROWS_SQL
    assert "o.job_txn_id = t.id" in _MC_ANALYTICS_ROWS_SQL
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


def test_metrocount_trans_object_mappings_use_distinct_id_and_job_txn_id() -> None:
    job_txn_id = "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee"
    rows = metrocount_trans_object_mappings(
        [
            {
                "id": job_txn_id,
                "movement": "ST",
                "entry_name": "N",
                "exit_name": "S",
                "types": ["FHWA1", "FHWA2"],
                "count_value": 7,
            }
        ]
    )

    assert len(rows) == 1
    assert "trans_id" not in rows[0]
    assert rows[0]["job_txn_id"] == job_txn_id
    assert rows[0]["id"] != job_txn_id
    assert rows[0]["types"] == '["FHWA1", "FHWA2"]'
