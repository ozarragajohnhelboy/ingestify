"""TRJ analytics row fetch + validation modes added for large uploads."""

from datetime import datetime
from unittest.mock import MagicMock, patch

from app.routers.trj_ingest import TrjAnalyticsRowsResponse
from app.trj.trj_validate import fetch_trj_analytics_rows, validate_latest_trj_job_trans


def test_analytics_rows_response_keeps_loc_index_for_each_row() -> None:
    payload = {
        "ok": True,
        "project_code": "26-770145",
        "location_id": "001",
        "analytics_mode": "aggregated",
        "results": [
            {
                "object_name": "",
                "file_name": "All TRJ files",
                "trans_id": "run-1",
                "rows": [
                    {"movement": "NT", "count_value": 2, "loc_index": "001"},
                    {"movement": "ST", "count_value": 3, "loc_index": "002"},
                    {"movement": "ET", "count_value": 1},
                ],
            }
        ],
    }

    rows = TrjAnalyticsRowsResponse(**payload).model_dump()["results"][0]["rows"]

    assert [row["loc_index"] for row in rows] == ["001", "002", None]


def _mock_engine(conn: MagicMock) -> MagicMock:
    engine = MagicMock()
    engine.connect.return_value.__enter__.return_value = conn
    engine.connect.return_value.__exit__.return_value = False
    return engine


def test_fetch_trj_analytics_rows_uses_per_file_mode_for_small_runs() -> None:
    conn = MagicMock()
    engine = _mock_engine(conn)
    run = {
        "trans_id": "run-small",
        "created_at": datetime(2026, 1, 1, 8, 0),
        "payload": {},
        "location_id": "001",
    }
    files = [
        {
            "trans_id": "file-a",
            "file_name": "20260101_080000.trj",
            "object_name": "proj/001/20260101_080000.trj",
            "rows": [],
        },
    ]
    per_file_rows = {
        "file-a": [
            {
                "interval_start": "2026-01-01T08:00:00",
                "movement": "NT",
                "entry_name": "N",
                "exit_name": "S",
                "types": ["FHWA1"],
                "count_value": 2,
                "speed_value": 40.0,
                "zone_index": 0,
            }
        ]
    }

    with patch("app.trj.trj_validate.get_engine", return_value=engine):
        with patch("app.trj.trj_validate._trj_run_by_trans_id", return_value=run):
            with patch("app.trj.trj_validate._trj_files_for_run", return_value=files):
                with patch(
                    "app.trj.trj_validate._trj_analytics_rows_for_run",
                    return_value=per_file_rows,
                ) as analytics_mock:
                    response = fetch_trj_analytics_rows(
                        project_code="26-360104",
                        location_id="001",
                        run_trans_id="run-small",
                    )

    analytics_mock.assert_called_once()
    assert response["ok"] is True
    assert response["analytics_mode"] == "per_file"
    assert response["results"] == [
        {
            "object_name": "proj/001/20260101_080000.trj",
            "file_name": "20260101_080000.trj",
            "trans_id": "file-a",
            "rows": per_file_rows["file-a"],
        }
    ]


def test_fetch_trj_analytics_rows_uses_aggregated_mode_for_large_runs() -> None:
    conn = MagicMock()
    engine = _mock_engine(conn)
    run = {
        "trans_id": "run-big",
        "created_at": datetime(2026, 1, 1, 8, 0),
        "payload": {},
        "location_id": "001",
    }
    files = [{"trans_id": f"file-{idx}", "row_count": 1000} for idx in range(100)]
    aggregated_rows = [
        {
            "interval_start": "2026-01-01T08:00:00",
            "movement": "NT",
            "entry_name": "N",
            "exit_name": "S",
            "types": ["FHWA1"],
            "count_value": 50,
            "speed_value": 35.0,
            "zone_index": 0,
        }
    ]

    with patch("app.trj.trj_validate.get_engine", return_value=engine):
        with patch("app.trj.trj_validate._trj_run_by_trans_id", return_value=run):
            with patch("app.trj.trj_validate._trj_files_for_run", return_value=files):
                with patch(
                    "app.trj.trj_validate._trj_analytics_rows_aggregated_for_run",
                    return_value=aggregated_rows,
                ) as aggregated_mock:
                    with patch("app.trj.trj_validate._trj_analytics_rows_for_run") as per_file_mock:
                        response = fetch_trj_analytics_rows(
                            project_code="26-360104",
                            location_id="001",
                            run_trans_id="run-big",
                        )

    aggregated_mock.assert_called_once()
    per_file_mock.assert_not_called()
    assert response["analytics_mode"] == "aggregated"
    assert response["results"] == [
        {
            "object_name": "",
            "file_name": "All TRJ files",
            "trans_id": "run-big",
            "rows": aggregated_rows,
        }
    ]


def test_fetch_trj_analytics_rows_returns_not_ok_when_run_missing() -> None:
    conn = MagicMock()
    engine = _mock_engine(conn)

    with patch("app.trj.trj_validate.get_engine", return_value=engine):
        with patch("app.trj.trj_validate._trj_run_by_trans_id", return_value=None):
            with patch("app.trj.trj_validate._latest_trj_run", return_value=None):
                response = fetch_trj_analytics_rows(
                    project_code="26-360104",
                    location_id="001",
                )

    assert response == {
        "ok": False,
        "project_code": "26-360104",
        "location_id": "001",
        "run_trans_id": None,
        "results": [],
    }


def test_validate_latest_trj_job_trans_skips_row_payload_for_large_runs() -> None:
    conn = MagicMock()
    engine = _mock_engine(conn)
    run = {
        "trans_id": "run-big",
        "created_at": datetime(2026, 1, 1, 8, 0),
        "payload": {},
        "location_id": "001",
    }
    files = [
        {
            "trans_id": "file-1",
            "file_name": "20260101_080000.trj",
            "object_name": "proj/001/20260101_080000.trj",
            "capture_date": datetime(2026, 1, 1, 8, 0),
            "payload": {"trajectory_count": 10},
            "row_count": 10,
            "null_interval_count": 0,
            "null_movement_count": 0,
            "null_entry_count": 0,
            "null_exit_count": 0,
            "null_count_count": 0,
            "unexpected_count_count": 0,
            "interval_count": 2,
        }
        for _ in range(100)
    ]
    type_summaries = {
        "file-1": {
            "invalid_type_code_count": 0,
            "invalid_type_codes": [],
            "missing_type_code_count": 0,
            "invalid_type_code_detail": "",
        }
    }

    with patch("app.trj.trj_validate.get_engine", return_value=engine):
        with patch("app.trj.trj_validate._trj_run_history", return_value=[]):
            with patch("app.trj.trj_validate._trj_run_by_trans_id", return_value=run):
                with patch("app.trj.trj_validate._trj_files_for_run", return_value=files):
                    with patch("app.trj.trj_validate._interval_times_for_run", return_value=[]):
                        with patch(
                            "app.trj.trj_validate._invalid_type_code_summaries_for_run",
                            return_value=type_summaries,
                        ) as summaries_mock:
                            with patch("app.trj.trj_validate._trj_analytics_rows_for_run") as rows_mock:
                                response = validate_latest_trj_job_trans(
                                    project_code="26-360104",
                                    location_id="001",
                                    run_trans_id="run-big",
                                )

    summaries_mock.assert_called_once()
    rows_mock.assert_not_called()
    assert response["analytics_rows_included"] is False
    assert all(result["rows"] == [] for result in response["results"])
    assert response["files_checked"] == 100
