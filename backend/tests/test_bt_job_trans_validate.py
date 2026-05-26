from datetime import datetime

from app.services.bt_job_trans_validate import _find_missing_intervals


def test_find_missing_intervals_returns_gap() -> None:
    times = [
        datetime(2024, 1, 1, 8, 0),
        datetime(2024, 1, 1, 8, 30),
    ]
    missing = _find_missing_intervals(times)
    assert missing == ["01/01/2024 08:15"]
