from datetime import datetime

from app.services.bt_job_trans_validate import _find_missing_intervals, classify_count_cell


def test_find_missing_intervals_returns_gap() -> None:
    times = [
        datetime(2024, 1, 1, 8, 0),
        datetime(2024, 1, 1, 8, 30),
    ]
    missing = _find_missing_intervals(times)
    assert missing == ["01/01/2024 08:15"]


def test_classify_count_cell_integer() -> None:
    assert classify_count_cell("42") == "integer"
    assert classify_count_cell(42) == "integer"
    assert classify_count_cell("0") == "integer"


def test_classify_count_cell_negative() -> None:
    assert classify_count_cell("-1") == "negative"
    assert classify_count_cell("-10") == "negative"
    assert classify_count_cell("-100") == "negative"
    assert classify_count_cell(-5) == "negative"
    assert classify_count_cell("-2.1") == "negative"


def test_classify_count_cell_decimal() -> None:
    assert classify_count_cell("2.1") == "decimal"
    assert classify_count_cell(2.1) == "decimal"
    assert classify_count_cell("2.0") == "decimal"


def test_classify_count_cell_invalid() -> None:
    assert classify_count_cell("abc") == "invalid"
    assert classify_count_cell("2.1.0") == "invalid"


def test_classify_count_cell_empty() -> None:
    assert classify_count_cell("") == "empty"
    assert classify_count_cell(None) == "empty"
