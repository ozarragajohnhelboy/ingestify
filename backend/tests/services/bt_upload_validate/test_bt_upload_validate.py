from app.bt.bt_upload_validate import (
    invalid_time_format_warnings,
    validate_manual_count_csv_bytes,
)

VALID_CSV = b"""Location,start
Test,01/01/2024
TIME,NL,NT
01/01/2024 08:00,1,2
"""
OBJECT_NAME = "Manual-counts/Cars/26-430064 Cars-001.csv"


def test_validate_manual_count_csv_ok() -> None:
    ok, errors, row_count = validate_manual_count_csv_bytes(VALID_CSV, object_name=OBJECT_NAME)
    assert ok is True
    assert errors == []
    assert row_count > 0


def test_validate_manual_count_csv_empty_file() -> None:
    ok, errors, row_count = validate_manual_count_csv_bytes(b"   \n", object_name=OBJECT_NAME)
    assert ok is False
    assert "empty" in errors[0].lower()
    assert row_count == 0


def test_validate_manual_count_csv_header_only() -> None:
    header_only = b"""Location,start
Test,01/01/2024
TIME,NL,NT
"""
    ok, errors, row_count = validate_manual_count_csv_bytes(header_only, object_name=OBJECT_NAME)
    assert ok is True
    assert errors == []
    assert row_count == 0


def test_validate_manual_count_csv_invalid_time_still_ok() -> None:
    # Day-first dates like 15/01/2025 are now plottable (nonstandard flag only).
    # Use values that still fail every accepted TIME format.
    invalid_times = b"""Location,start
Test,01/01/2024
TIME,NL,NT
32/01/2025 08:00,1,2
not-a-date,3,4
"""
    ok, errors, row_count = validate_manual_count_csv_bytes(invalid_times, object_name=OBJECT_NAME)
    assert ok is True
    assert errors == []
    assert row_count == 0


def test_invalid_time_format_warnings_flags_unparseable_rows() -> None:
    """DEV-149: skipped TIME rows never reach the DB, so upload must report them."""
    mixed_times = b"""Unit Type:,MICROTALLY
Location:,25-140415-001
TIME,NL,NT
12/4/2025 7:00,0,0
12/4/2025 7:15,0,0
12/4/2025 5:45:00PM,0,1
"""
    ok, errors, _row_count = validate_manual_count_csv_bytes(
        mixed_times, object_name=OBJECT_NAME
    )
    warnings = invalid_time_format_warnings(mixed_times)

    assert ok is True
    assert errors == []
    assert len(warnings) == 1
    assert "invalid TIME format" in warnings[0]
    assert "12/4/2025 5:45:00PM" in warnings[0]
    assert "line 6" in warnings[0]


def test_invalid_time_format_warnings_silent_for_valid_file() -> None:
    assert invalid_time_format_warnings(VALID_CSV) == []


def test_validate_manual_count_csv_binary_corrupt() -> None:
    ok, errors, row_count = validate_manual_count_csv_bytes(b"TIME,NL\x00bad", object_name=OBJECT_NAME)
    assert ok is False
    assert "binary" in errors[0].lower() or "corrupt" in errors[0].lower()
    assert row_count == 0


def test_validate_manual_count_csv_invalid_utf8() -> None:
    ok, errors, row_count = validate_manual_count_csv_bytes(b"\xff\xfeTIME,NL", object_name=OBJECT_NAME)
    assert ok is False
    assert "utf-8" in errors[0].lower() or "corrupt" in errors[0].lower() or "unreadable" in errors[0].lower()
    assert row_count == 0
