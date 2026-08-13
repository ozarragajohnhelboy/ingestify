from __future__ import annotations

from datetime import datetime

from app.metrocount.mc_trans_object import (
    MC_JOB_TRANS_OBJECT_JOIN,
    _MC_ANALYTICS_ROWS_SQL,
    format_mc_analytics_row,
    metrocount_trans_object_mappings,
)
from app.services.trans_object_store import analytics_rows_from_normalized
from app.metrocount.mc_records import mc_row_to_upload


def test_mc_analytics_sql_joins_trans_object_by_job_txn_id() -> None:
    assert MC_JOB_TRANS_OBJECT_JOIN in _MC_ANALYTICS_ROWS_SQL
    assert "o.job_txn_id = t.job_txn_id" in _MC_ANALYTICS_ROWS_SQL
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


def test_analytics_rows_from_normalized_matches_db_shape() -> None:
    txn = mc_row_to_upload(
        {
            "interval_start": datetime(2026, 3, 15, 8, 0, 0),
            "movement": "NT",
            "types": ["FHWA3"],
            "lane": 1,
            "count_value": 42,
            "entry_name": "S",
            "exit_name": "N",
            "payload": {"direction": 1},
        }
    )
    rows = analytics_rows_from_normalized([txn])
    assert len(rows) == 1
    assert rows[0]["movement"] == "NT"
    assert rows[0]["types"] == ["FHWA3"]
    assert rows[0]["count_value"] == 42
    assert rows[0]["payload"] == {"direction": 1}
    assert rows[0]["interval_start"] == "2026-03-15T08:00:00"


def test_analytics_rows_from_normalized_parses_json_types_string() -> None:
    rows = analytics_rows_from_normalized(
        [
            {
                "interval_start": datetime(2026, 3, 15, 8, 0, 0),
                "movement": "WT",
                "types": '["FHWA2"]',
                "lane": 2,
                "count_value": 256,
            }
        ]
    )
    assert len(rows) == 1
    assert rows[0]["types"] == ["FHWA2"]
    assert rows[0]["count_value"] == 256


def test_metrocount_trans_object_mappings_split_types_by_job_txn_id() -> None:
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

    assert len(rows) == 2
    assert all("trans_id" not in row for row in rows)
    assert [row["job_txn_id"] for row in rows] == [job_txn_id, job_txn_id]
    assert all(row["id"] != job_txn_id for row in rows)
    assert rows[0]["id"] != rows[1]["id"]
    assert [row["types"] for row in rows] == ["FHWA1", "FHWA2"]
