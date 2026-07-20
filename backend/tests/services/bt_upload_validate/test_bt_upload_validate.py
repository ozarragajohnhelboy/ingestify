from app.bt.bt_upload_validate import validate_manual_count_csv_bytes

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
