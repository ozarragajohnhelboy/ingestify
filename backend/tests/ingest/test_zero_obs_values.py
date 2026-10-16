from __future__ import annotations

from decimal import Decimal

from app.ingest.numeric import is_present_obs_value, is_whole_count, parse_decimal


def test_zero_count_is_present() -> None:
    assert is_present_obs_value(Decimal("0")) is True
    assert is_present_obs_value(parse_decimal(0)) is True
    assert is_present_obs_value(parse_decimal("0")) is True
    assert is_present_obs_value(None) is False


def test_parse_decimal_treats_blank_as_null() -> None:
    assert parse_decimal(None) is None
    assert parse_decimal("") is None
    assert parse_decimal("n/a") is None
    assert parse_decimal("-") is None
    assert parse_decimal("1,234") == Decimal("1234")


def test_parse_decimal_rejects_invalid_text() -> None:
    assert parse_decimal("not-a-number") is None


def test_whole_count_keeps_zero_and_integers_only() -> None:
    assert is_whole_count(Decimal("0")) is True
    assert is_whole_count(Decimal("4")) is True
    assert is_whole_count(Decimal("-2")) is True
    assert is_whole_count(Decimal("0.5")) is False
    assert is_whole_count(None) is False
    assert is_whole_count(1) is False
