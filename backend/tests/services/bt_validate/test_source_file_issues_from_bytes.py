"""Pre-upload source CSV issue scan (Data Quality parity)."""

from app.bt.bt_validate import bt_db_check_issue_counts, source_file_issues_from_bytes

OBJECT_NAME = "Manual-counts/Cars/26-430064 Cars-001.csv"

EMPTY_COUNT_CSV = b"""Location,start
Test,01/01/2024
TIME,NEB,NWB,SEB,SWB,ENB,ESB,WNB,WSB
01/01/2024 08:00,0,0,0,0,,1,0,0
01/01/2024 08:15,1,0,0,0,,0,0,1
01/01/2024 08:30,0,1,0,0,,0,2,0
"""

MIXED_ISSUES_CSV = b"""Location,start
Test,01/01/2024
TIME,NL,NT
01/01/2024 08:00,1,#
not-a-date,3,4
"""

DUPLICATE_TIME_CSV = (
    b"TIME,NL\r\n"
    b"12/04/2023 07:00,1\r\n"
    b"12/04/2023 07:00,2\r\n"
).replace(b"\r\n", b"\n")

OUT_OF_ORDER_CSV = b"""TIME,NL,NT
01/01/2024 08:30,1,0
01/01/2024 08:00,2,0
"""

UNKNOWN_COLUMN_CSV = b"""TIME,NL,NOT_A_LEG
01/01/2024 08:00,1,2
"""


def test_bt_db_check_issue_counts_returns_zero_for_missing_keys() -> None:
    counts = bt_db_check_issue_counts({})
    assert counts["empty_cells"] == 0
    assert counts["duplicate_time_rows"] == 0
    assert counts["validation_incomplete"] == 0


def test_source_file_issues_from_bytes_detects_empty_and_invalid_cells() -> None:
    issues = source_file_issues_from_bytes(EMPTY_COUNT_CSV, object_name=OBJECT_NAME)
    counts = bt_db_check_issue_counts(issues)
    assert counts["empty_cells"] >= 1

    mixed = source_file_issues_from_bytes(MIXED_ISSUES_CSV, object_name=OBJECT_NAME)
    mixed_counts = bt_db_check_issue_counts(mixed)
    assert mixed_counts["invalid_numeric_cells"] >= 1


def test_source_file_issues_from_bytes_detects_invalid_time_rows() -> None:
    issues = source_file_issues_from_bytes(MIXED_ISSUES_CSV, object_name=OBJECT_NAME)
    assert bt_db_check_issue_counts(issues)["invalid_time_rows"] >= 1


def test_source_file_issues_from_bytes_detects_duplicate_time_rows() -> None:
    issues = source_file_issues_from_bytes(DUPLICATE_TIME_CSV, object_name=OBJECT_NAME)
    assert bt_db_check_issue_counts(issues)["duplicate_time_rows"] >= 1


def test_source_file_issues_from_bytes_detects_out_of_order_time_rows() -> None:
    issues = source_file_issues_from_bytes(OUT_OF_ORDER_CSV, object_name=OBJECT_NAME)
    assert bt_db_check_issue_counts(issues)["out_of_order_time_rows"] >= 1


def test_source_file_issues_from_bytes_detects_unknown_columns() -> None:
    issues = source_file_issues_from_bytes(UNKNOWN_COLUMN_CSV, object_name=OBJECT_NAME)
    assert bt_db_check_issue_counts(issues)["unknown_columns"] >= 1


def test_source_file_issues_from_bytes_returns_validation_incomplete_for_unparseable_csv() -> None:
    issues = source_file_issues_from_bytes(b"\xff\xfe not csv", object_name=OBJECT_NAME)
    assert bt_db_check_issue_counts(issues)["validation_incomplete"] == 1
    assert "Could not parse the CSV" in issues["validation_incomplete"][0]["detail"]


def test_source_file_issues_from_bytes_accepts_missing_object_name() -> None:
    issues = source_file_issues_from_bytes(DUPLICATE_TIME_CSV)
    assert bt_db_check_issue_counts(issues)["duplicate_time_rows"] >= 1
