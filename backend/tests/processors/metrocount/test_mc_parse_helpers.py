"""Unit tests for mc_parse pure validation helpers (no fixtures / file I/O)."""

from __future__ import annotations

from app.metrocount.mc_parse import (
    _try_class_header_labels,
    _valid_yymmdd_token,
    _validate_class_header_tokens,
    _validate_class_row_datetime_tokens,
)


def test_validate_class_header_tokens_wrong_length() -> None:
    errors = _validate_class_header_tokens(["01", "02"])
    assert len(errors) == 1
    assert "13 columns" in errors[0]


def test_validate_class_header_tokens_empty_and_non_numeric() -> None:
    tokens = [""] + [f"{i:02d}" for i in range(2, 14)]
    assert len(tokens) == 13
    errors = _validate_class_header_tokens(tokens)
    assert any("empty column label" in e for e in errors)

    tokens_bad = ["AB"] + [f"{i:02d}" for i in range(2, 14)]
    errors_bad = _validate_class_header_tokens(tokens_bad)
    assert any("non-numeric" in e for e in errors_bad)


def test_validate_class_header_tokens_out_of_range() -> None:
    tokens = ["00"] + [f"{i:02d}" for i in range(2, 14)]
    errors = _validate_class_header_tokens(tokens)
    assert any("01-13" in e for e in errors)

    tokens_hi = ["14"] + [f"{i:02d}" for i in range(2, 14)]
    errors_hi = _validate_class_header_tokens(tokens_hi)
    assert any("01-13" in e for e in errors_hi)


def test_validate_class_header_tokens_valid() -> None:
    tokens = [f"{i:02d}" for i in range(1, 14)]
    assert _validate_class_header_tokens(tokens) == []


def test_valid_yymmdd_token_rejects_bad_format_and_calendar() -> None:
    assert _valid_yymmdd_token("260225") is True
    assert _valid_yymmdd_token("2602") is False
    assert _valid_yymmdd_token("abcdef") is False
    assert _valid_yymmdd_token("261332") is False  # invalid month/day
    assert _valid_yymmdd_token("260230") is False  # Feb 30


def test_try_class_header_labels_accepts_and_rejects() -> None:
    good = [f"{i:02d}" for i in range(1, 14)]
    assert _try_class_header_labels(good) == list(range(1, 14))

    assert _try_class_header_labels(good[:5]) is None
    assert _try_class_header_labels(["AB"] + good[1:]) is None
    assert _try_class_header_labels(["00"] + good[1:]) is None
    assert _try_class_header_labels(["14"] + good[1:]) is None


def test_validate_class_row_datetime_tokens_bad_tokens() -> None:
    assert "expected YYMMDD" in (_validate_class_row_datetime_tokens("2602", "0700") or "")
    assert "expected HHMM" in (_validate_class_row_datetime_tokens("260225", "700") or "")
    assert "Invalid calendar date" in (_validate_class_row_datetime_tokens("261332", "0700") or "")


def test_validate_class_row_datetime_tokens_2400_and_hourly() -> None:
    assert _validate_class_row_datetime_tokens("260225", "2400") is None
    assert _validate_class_row_datetime_tokens("260225", "0700") is None
    err = _validate_class_row_datetime_tokens("260225", "0715")
    assert err is not None
    assert "hourly" in err
    err_hour = _validate_class_row_datetime_tokens("260225", "2500")
    assert err_hour is not None
    assert "hourly" in err_hour
