from datetime import datetime

from app.bt.bt_data_visual import _detect_sudden_drops
from app.bt.bt_validate import _interval_time_from_payload


def test_sudden_drop_flags_v_shaped_spike() -> None:
    # Sharp dip then bounce back to normal
    assert _detect_sudden_drops([102, 10, 105]) == [False, True, False]


def test_sudden_drop_not_flagged_when_next_stays_low() -> None:
    # Sustained drop (e.g. 18:15 high ΓåÆ 18:30 low ΓåÆ 18:45 still low)
    assert _detect_sudden_drops([90, 15, 15]) == [False, False, False]


def test_sudden_drop_ignores_mild_low_counts() -> None:
    assert _detect_sudden_drops([5, 3, 5]) == [False, False, False]
    assert _detect_sudden_drops([2, 1, 2]) == [False, False, False]


def test_sudden_drop_flags_large_percent_drop_even_when_small_absolute() -> None:
    assert _detect_sudden_drops([5, 2, 5]) == [False, True, False]


def test_sudden_drop_requires_at_least_sixty_percent_drop() -> None:
    assert _detect_sudden_drops([100, 50, 100]) == [False, False, False]
    assert _detect_sudden_drops([10, 4, 10]) == [False, True, False]


def test_sudden_drop_skips_null_values() -> None:
    assert _detect_sudden_drops([100, None, 100]) == [False, False, False]
    assert _detect_sudden_drops([None, 10, 105]) == [False, False, False]


def test_interval_time_from_payload_prefers_csv_time_over_db_shift() -> None:
    # DB interval_start may be timezone-shifted; payload.time is the CSV TIME cell.
    shifted = datetime(2026, 1, 21, 15, 0)
    payload = {"time": "1/21/2026 7:00"}
    assert _interval_time_from_payload(payload, shifted).strftime("%H:%M") == "07:00"

    afternoon_shifted = datetime(2026, 1, 22, 0, 0)
    afternoon_payload = {"time": "1/21/2026 16:00"}
    assert _interval_time_from_payload(afternoon_payload, afternoon_shifted).strftime("%H:%M") == "16:00"


def test_is_nonstandard_time_format_marks_extended_only() -> None:
    from app.bt.bt_parse import is_nonstandard_time_format

    assert is_nonstandard_time_format("04/13/2025 7:30") is False
    assert is_nonstandard_time_format("03-18-2026 06:00") is False
    assert is_nonstandard_time_format("4/13/2025 7:30:00 AM") is False
    assert is_nonstandard_time_format("13/4/2025 7:30:00 AM") is True


def test_order_intervals_clock_aligns_rare_outlier_date() -> None:
    from app.bt.bt_data_visual import _order_intervals_for_display

    # Dominant day 4/12; one day-first row parsed as 4/13 — should sit by clock, not at end.
    intervals = [
        datetime(2025, 4, 12, 7, 0),
        datetime(2025, 4, 12, 7, 15),
        datetime(2025, 4, 12, 8, 0),
        datetime(2025, 4, 12, 16, 0),
        datetime(2025, 4, 13, 7, 30),  # outlier (nonstandard parse)
    ]
    ordered = _order_intervals_for_display(intervals)
    assert [iv.strftime("%H:%M") for iv in ordered] == [
        "07:00",
        "07:15",
        "07:30",
        "08:00",
        "16:00",
    ]


def test_order_intervals_keeps_real_multi_day_absolute_order() -> None:
    from app.bt.bt_data_visual import _order_intervals_for_display

    intervals = [
        datetime(2025, 4, 12, 16, 0),
        datetime(2025, 4, 12, 16, 15),
        datetime(2025, 4, 13, 7, 0),
        datetime(2025, 4, 13, 7, 15),
        datetime(2025, 4, 13, 7, 30),
        datetime(2025, 4, 13, 7, 45),
    ]
    ordered = _order_intervals_for_display(intervals)
    assert ordered == sorted(intervals)
