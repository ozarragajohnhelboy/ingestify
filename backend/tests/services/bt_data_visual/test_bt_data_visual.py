from app.services.bt_data_visual import _detect_sudden_drops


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
