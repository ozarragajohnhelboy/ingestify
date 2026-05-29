from app.services.bt_data_visual import _detect_sudden_drops


def test_sudden_drop_flags_v_shaped_spike() -> None:
    # Sharp dip then bounce back to normal
    assert _detect_sudden_drops([102, 10, 105]) == [False, True, False]


def test_sudden_drop_not_flagged_when_next_stays_low() -> None:
    # Sustained drop (e.g. 18:15 high → 18:30 low → 18:45 still low)
    assert _detect_sudden_drops([90, 15, 15]) == [False, False, False]


def test_sudden_drop_ignores_mild_low_counts() -> None:
    assert _detect_sudden_drops([5, 3, 5]) == [False, False, False]
    assert _detect_sudden_drops([2, 1, 2]) == [False, False, False]


def test_sudden_drop_flags_large_percent_drop_even_when_small_absolute() -> None:
    assert _detect_sudden_drops([5, 2, 5]) == [False, True, False]


def test_sudden_drop_requires_at_least_sixty_percent_drop() -> None:
    assert _detect_sudden_drops([100, 50, 100]) == [False, False, False]
    assert _detect_sudden_drops([10, 4, 10]) == [False, True, False]


def test_sudden_drop_skips_when_previous_below_minimum() -> None:
    assert _detect_sudden_drops([2, 0, 2]) == [False, False, False]
    assert _detect_sudden_drops([1, 0, 1]) == [False, False, False]
