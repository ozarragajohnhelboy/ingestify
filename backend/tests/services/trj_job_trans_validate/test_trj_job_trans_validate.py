from datetime import datetime

from app.trj.trj_validate import (
    _exclude_data_covered_missing_file_slots,
    _file_issues,
    _find_missing_intervals,
    _find_source_file_for_interval,
    _find_missing_trj_file_windows,
    _invalid_type_code_summary,
    _latest_trj_run,
    _should_include_analytics_rows,
    _trj_analytics_rows_aggregated_for_run,
    _trj_analytics_rows_for_run,
    _trj_files_for_run,
)


def test_trj_find_missing_intervals_returns_gap() -> None:
    times = [
        datetime(2024, 1, 1, 8, 15),
        datetime(2024, 1, 1, 8, 30),
        datetime(2024, 1, 1, 9, 0),
    ]
    assert _find_missing_intervals(times) == ["01/01/2024 08:45"]


def test_trj_file_issues_flags_empty_interval() -> None:
    issues = _file_issues(
        {
            "file_name": "20240101_084500.trj",
            "capture_date": datetime(2024, 1, 1, 8, 45),
            "payload": {"trajectory_count": 0},
            "row_count": 0,
            "null_interval_count": 0,
            "null_movement_count": 0,
            "null_entry_count": 0,
            "null_exit_count": 0,
            "null_count_count": 0,
            "unexpected_count_count": 0,
        }
    )
    assert issues["empty_intervals"][0]["interval"] == "01/01/2024 08:45"
    assert issues["empty_intervals"][0]["file_name"] == "20240101_084500.trj"


def test_trj_file_issues_flags_row_count_mismatch() -> None:
    issues = _file_issues(
        {
            "file_name": "20240101_084500.trj",
            "capture_date": datetime(2024, 1, 1, 8, 45),
            "payload": {"trajectory_count": 3},
            "row_count": 2,
            "null_interval_count": 0,
            "null_movement_count": 0,
            "null_entry_count": 0,
            "null_exit_count": 0,
            "null_count_count": 0,
            "unexpected_count_count": 0,
        }
    )
    assert issues["row_count_mismatches"][0]["expected"] == "3"
    assert issues["row_count_mismatches"][0]["actual"] == "2"


def test_trj_file_issues_flags_invalid_type_codes() -> None:
    type_summary = _invalid_type_code_summary(
        [
            {"types": ["FHWA1"], "count_value": 2},
            {"types": ["UNKNOWN"], "count_value": 3},
            {"types": [], "count_value": 1},
        ],
        {"FHWA1"},
    )
    issues = _file_issues(
        {
            "file_name": "20240101_084500.trj",
            "capture_date": datetime(2024, 1, 1, 8, 45),
            "payload": {"trajectory_count": 6},
            "row_count": 6,
            "null_interval_count": 0,
            "null_movement_count": 0,
            "null_entry_count": 0,
            "null_exit_count": 0,
            "null_count_count": 0,
            "unexpected_count_count": 0,
            **type_summary,
        }
    )

    assert issues["invalid_type_codes"][0]["count"] == "4"
    assert "UNKNOWN" in issues["invalid_type_codes"][0]["detail"]
    assert "missing a vehicle type code" in issues["invalid_type_codes"][0]["detail"]


def test_one_skipped_trj_file_is_one_missing_file_window() -> None:
    issues = _find_missing_trj_file_windows(
        [
            datetime(2026, 6, 16, 6, 10, 57),
            datetime(2026, 6, 16, 7, 10, 57),
        ]
    )
    assert len(issues) == 1
    assert issues[0]["interval"] == "06/16/2026 06:30"
    assert issues[0]["covered_intervals"] == ["06/16/2026 06:30", "06/16/2026 06:45"]
    assert issues[0]["detail"] == "Missing file coverage from 06:30 to 07:00."


def test_trj_missing_file_window_expands_to_two_15_minute_intervals() -> None:
    issues = _find_missing_trj_file_windows(
        [
            datetime(2026, 3, 14, 5, 1, 52),
            datetime(2026, 3, 14, 7, 31, 53),
        ]
    )
    assert [item["interval"] for item in issues] == [
        "03/14/2026 05:30",
        "03/14/2026 06:00",
        "03/14/2026 06:30",
        "03/14/2026 07:00",
    ]
    assert issues[0]["covered_intervals"] == ["03/14/2026 05:30", "03/14/2026 05:45"]
    assert issues[0]["detail"] == "Missing file coverage from 05:30 to 06:00."


def test_missing_file_windows_exclude_slots_with_transaction_data() -> None:
    issues = [
        {
            "interval": "06/16/2026 06:30",
            "detail": "Missing file coverage from 06:30 to 07:00.",
            "covered_intervals": ["06/16/2026 06:30", "06/16/2026 06:45"],
        },
        {
            "interval": "06/16/2026 07:00",
            "detail": "Missing file coverage from 07:00 to 07:30.",
            "covered_intervals": ["06/16/2026 07:00", "06/16/2026 07:15"],
        },
    ]

    filtered = _exclude_data_covered_missing_file_slots(
        issues,
        [
            datetime(2026, 6, 16, 6, 45),
            datetime(2026, 6, 16, 7, 0),
            datetime(2026, 6, 16, 7, 15),
        ],
    )

    assert filtered == [
        {
            "interval": "06/16/2026 06:30",
            "detail": "Missing TRJ data for interval(s): 06/16/2026 06:30.",
            "covered_intervals": ["06/16/2026 06:30"],
        }
    ]


def test_trj_missing_interval_can_identify_source_file_window() -> None:
    source_file = _find_source_file_for_interval(
        [
            {
                "file_name": "20251004_052404B.mp4.trj",
                "capture_date": datetime(2025, 10, 4, 5, 24, 4),
            },
            {
                "file_name": "20251004_055404B.mp4.trj",
                "capture_date": datetime(2025, 10, 4, 5, 54, 4),
            },
        ],
        datetime(2025, 10, 4, 5, 30),
    )
    assert source_file == "20251004_052404B.mp4.trj"


def test_latest_trj_run_falls_back_to_latest_source_file_parent() -> None:
    class _Result:
        def __init__(self, row):
            self.row = row

        def fetchone(self):
            return self.row

    class _Conn:
        def __init__(self):
            self.calls = []

        def execute(self, statement, params):
            self.calls.append((str(statement), params))
            if len(self.calls) == 1:
                return _Result(None)
            return _Result(("run-123", datetime(2026, 5, 30, 1, 2, 3), {"status": "completed"}))

    conn = _Conn()

    run = _latest_trj_run(conn, project_code="25-360104", location_id="160208")

    assert run == {
        "trans_id": "run-123",
        "created_at": datetime(2026, 5, 30, 1, 2, 3),
        "payload": {"status": "completed"},
    }
    assert len(conn.calls) == 2
    assert conn.calls[1][1]["path_fragment"] == "25-360104/160208/"
    assert "ORDER BY MAX(f.created_at) DESC" in conn.calls[1][0]


def test_trj_file_validation_counts_use_trans_object_join() -> None:
    class _Result:
        def fetchall(self):
            return [
                (
                    "file-trans",
                    "20240101_080000.trj",
                    datetime(2024, 1, 1, 8, 0),
                    datetime(2024, 1, 1, 8, 0),
                    {"trajectory_count": 1},
                    1,
                    0,
                    0,
                    0,
                    0,
                    0,
                    0,
                    1,
                )
            ]

    class _Conn:
        def __init__(self):
            self.sql = ""

        def execute(self, statement, params):
            self.sql = str(statement)
            return _Result()

    conn = _Conn()

    files = _trj_files_for_run(conn, "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa")

    assert files[0]["row_count"] == 1
    assert "LEFT JOIN LATERAL (" in conn.sql
    assert "FROM tbl_trans_object candidate" in conn.sql
    assert "ORDER BY candidate.confidence_value DESC NULLS LAST" in conn.sql
    assert "candidate.types)) ~ '^FHWA[[:space:]]*([1-9]|1[0-3])$'" in conn.sql
    assert "candidate.job_txn_id = t.job_txn_id" in conn.sql
    assert "COUNT(DISTINCT t.job_txn_id) AS row_count" in conn.sql
    assert "o.movement" in conn.sql


def test_should_include_analytics_rows_skips_large_runs() -> None:
    small_files = [{"row_count": 100} for _ in range(10)]
    large_files = [{"row_count": 1000} for _ in range(1000)]

    assert _should_include_analytics_rows(small_files) is True
    assert _should_include_analytics_rows(large_files) is False
    assert _should_include_analytics_rows(large_files, include_analytics_rows=True) is True
    assert _should_include_analytics_rows(small_files, include_analytics_rows=False) is False


def test_trj_analytics_rows_use_trans_object_values() -> None:
    interval = datetime(2024, 1, 1, 8, 0)

    class _Result:
        def fetchall(self):
            return [("file-trans", interval, "ST", "N", "S", "FHWA1", 2, 42.5)]

    class _Conn:
        def __init__(self):
            self.sql = ""

        def execute(self, statement, params):
            self.sql = str(statement)
            return _Result()

    conn = _Conn()

    by_file = _trj_analytics_rows_for_run(conn, "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa")

    assert by_file["file-trans"][0]["movement"] == "ST"
    assert by_file["file-trans"][0]["types"] == ["FHWA1"]
    assert by_file["file-trans"][0]["count_value"] == 2
    assert by_file["file-trans"][0]["loc_index"] is None
    assert "JOIN LATERAL (" in conn.sql
    assert "FROM tbl_trans_object candidate" in conn.sql
    assert "ORDER BY candidate.confidence_value DESC NULLS LAST" in conn.sql
    assert "candidate.types)) ~ '^FHWA[[:space:]]*([1-9]|1[0-3])$'" in conn.sql
    assert "candidate.job_txn_id = t.job_txn_id" in conn.sql
    assert "LEFT JOIN dim_loc loc ON loc.loc_id = t.loc_id" in conn.sql
    assert "t.interval_start" in conn.sql
    assert "o.types" in conn.sql
    assert "loc.loc_index" in conn.sql


def test_trj_analytics_rows_aggregated_for_run_groups_across_files() -> None:
    interval = datetime(2024, 1, 1, 8, 0)

    class _Result:
        def fetchall(self):
            return [(interval, "ST", "N", "S", "FHWA1", 5, 40.0, 0)]

    class _Conn:
        def __init__(self):
            self.sql = ""

        def execute(self, statement, params):
            self.sql = str(statement)
            return _Result()

    conn = _Conn()
    rows = _trj_analytics_rows_aggregated_for_run(conn, "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa")

    assert rows[0]["movement"] == "ST"
    assert rows[0]["count_value"] == 5
    assert rows[0]["loc_index"] is None
    assert "SUM(COALESCE(o.count_value, 0))" in conn.sql
    assert "LEFT JOIN dim_loc loc ON loc.loc_id = t.loc_id" in conn.sql
    group_by_clause = conn.sql.split("GROUP BY", 1)[1]
    assert "t.interval_start" in group_by_clause
    assert "o.movement" in group_by_clause
    assert "loc.loc_index" in group_by_clause
    assert "d.trans_id" not in group_by_clause
