from datetime import datetime

from app.services.bt_job_trans_validate import _find_missing_intervals, _scan_csv_quality

GAP_CSV = b"""Location,start
Test,01/01/2024
TIME,NL,NT
01/01/2024 08:00,1,2
01/01/2024 08:30,3,4
"""
OBJECT_NAME = "Manual-counts/Cars/26-430064 Cars-001.csv"


def test_scan_csv_quality_detects_missing_interval() -> None:
    issues = _scan_csv_quality(GAP_CSV, object_name=OBJECT_NAME, filename="26-430064 Cars-001.csv")
    assert any(item["interval"] == "01/01/2024 08:15" for item in issues["missing_intervals"])


def test_scan_csv_quality_detects_empty_and_invalid_cells() -> None:
    csv_bytes = b"""Location,start
Test,01/01/2024
TIME,NL,NT
01/01/2024 08:00,,abc
01/01/2024 08:15,2,3
"""
    issues = _scan_csv_quality(csv_bytes, object_name=OBJECT_NAME, filename="26-430064 Cars-001.csv")
    assert issues["empty_cells"]
    assert issues["invalid_numeric_cells"]
    assert issues["invalid_numeric_cells"][0]["value"] == "abc"


def test_find_missing_intervals_returns_gap() -> None:
    times = [
        datetime(2024, 1, 1, 8, 0),
        datetime(2024, 1, 1, 8, 30),
    ]
    missing = _find_missing_intervals(times)
    assert missing == ["01/01/2024 08:15"]
