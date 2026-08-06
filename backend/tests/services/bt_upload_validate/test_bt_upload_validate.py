from app.bt.bt_upload_validate import (
    blank_column_header_warnings,
    invalid_time_format_warnings,
    non_numeric_count_warnings,
    upload_content_warnings,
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
    assert "invalid or missing TIME" in warnings[0]
    assert "12/4/2025 5:45:00PM" in warnings[0]
    assert "line 6" in warnings[0]


def test_invalid_time_format_warnings_flags_blank_required_time() -> None:
    """Blank TIME with count data must warn — row is skipped on plot."""
    blank_time = b"""TIME,NL,NT
01/01/2024 08:00,1,2
,3,4
01/01/2024 08:30,5,6
"""
    warnings = invalid_time_format_warnings(blank_time)
    assert len(warnings) == 1
    assert "invalid or missing TIME" in warnings[0]
    assert "(blank)" in warnings[0]
    assert "line 3" in warnings[0]


def test_invalid_time_format_warnings_silent_for_valid_file() -> None:
    assert invalid_time_format_warnings(VALID_CSV) == []


SPECIAL_AND_TEXT_CSV = b"""Location,start
Test,01/01/2024
TIME,NL,NT
01/01/2024 08:00,1,@
01/01/2024 08:15,abc,3
"""


def test_non_numeric_count_warnings_separates_special_characters_from_text() -> None:
    """DEV-150 / non-numeric strings: both are stored as NULL, so upload must report them."""
    warnings = non_numeric_count_warnings(SPECIAL_AND_TEXT_CSV)

    assert len(warnings) == 2
    special, non_numeric = warnings
    assert "special characters" in special
    assert "line 4 NT: @" in special
    assert "non-numeric text" in non_numeric
    assert "line 5 NL: abc" in non_numeric


def test_non_numeric_count_warnings_do_not_block_the_upload() -> None:
    ok, errors, row_count = validate_manual_count_csv_bytes(
        SPECIAL_AND_TEXT_CSV, object_name=OBJECT_NAME
    )

    assert ok is True
    assert errors == []
    assert row_count > 0


def test_non_numeric_count_warnings_silent_for_valid_file() -> None:
    assert non_numeric_count_warnings(VALID_CSV) == []


def test_upload_content_warnings_combines_time_and_count_findings() -> None:
    mixed = b"""Location,start
Test,01/01/2024
TIME,NL,NT
01/01/2024 08:00,1,#
not-a-date,3,4
"""
    warnings = upload_content_warnings(mixed)

    assert any("invalid or missing TIME" in warning for warning in warnings)
    assert any("special characters" in warning for warning in warnings)


def test_blank_column_header_warnings_flags_blank_with_counts() -> None:
    csv_bytes = b"""TIME,NL,,WR
01/01/2024 08:00,1,242,3
"""
    warnings = blank_column_header_warnings(csv_bytes)
    assert len(warnings) == 1
    assert "blank column header" in warnings[0].lower()
    assert "col 3" in warnings[0]


def test_validate_manual_count_csv_missing_time_header() -> None:
    """DEV-175 / REG21: required TIME row missing must block upload."""
    ok, errors, row_count = validate_manual_count_csv_bytes(
        b"foo,bar\n1,2\n", object_name=OBJECT_NAME
    )
    assert ok is False
    assert "time" in errors[0].lower()
    assert row_count == 0


def test_validate_manual_count_csv_zip_magic_corrupt() -> None:
    """Excel/zip bytes renamed to .csv must not pass as a manual-count file."""
    ok, errors, row_count = validate_manual_count_csv_bytes(
        b"PK\x03\x04" + b"a" * 100, object_name=OBJECT_NAME
    )
    assert ok is False
    assert "binary" in errors[0].lower() or "corrupt" in errors[0].lower()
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
