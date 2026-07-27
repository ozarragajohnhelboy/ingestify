from __future__ import annotations

from decimal import Decimal

from app.ingest.numeric import is_present_obs_value, parse_decimal


def test_zero_count_is_present() -> None:
    assert is_present_obs_value(Decimal("0")) is True
    assert is_present_obs_value(parse_decimal(0)) is True
    assert is_present_obs_value(parse_decimal("0")) is True
    assert is_present_obs_value(None) is False
