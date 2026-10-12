from app.bt.bt_upload_validate import (
    _binary_corruption_message,
    _empty_count_column_summary,
    blank_column_header_warnings,
    csv_has_time_header,
    decode_validation_b64,
    duplicate_time_row_warnings,
    empty_count_cell_warnings,
    invalid_time_format_warnings,
    non_numeric_count_warnings,
    unknown_column_warnings,
    upload_content_warnings,
    validate_manual_count_csv_bytes,
    validate_plottable_csv_path_name,
    decode_validation_b64,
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


def test_validate_manual_count_csv_comma_only_rows() -> None:
    comma_only = b",\r\n,\r\n,\r\n"
    ok, errors, row_count = validate_manual_count_csv_bytes(comma_only, object_name=OBJECT_NAME)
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
not-a-date,0,1
"""
    ok, errors, _row_count = validate_manual_count_csv_bytes(
        mixed_times, object_name=OBJECT_NAME
    )
    warnings = invalid_time_format_warnings(mixed_times)

    assert ok is True
    assert errors == []
    assert len(warnings) == 1
    assert "invalid or missing TIME" in warnings[0]
    assert "not-a-date" in warnings[0]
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


def test_invalid_time_format_warnings_silent_for_glued_ampm() -> None:
    """Excel/Microtally often emit 5:45:00PM without a space — that is a valid TIME."""
    glued = b"""TIME,NL,NT
12/4/2025 7:00,0,0
12/4/2025 5:45:00PM,1,2
"""
    assert invalid_time_format_warnings(glued) == []


def test_invalid_time_format_warnings_silent_for_zero_padded_blank_time() -> None:
    """Trailing Excel rows of zeros with a blank TIME are not missing-TIME errors."""
    padded = b"""TIME,NL,NT
01/01/2024 08:00,1,2
,0,0
"""
    assert invalid_time_format_warnings(padded) == []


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


EMPTY_COUNT_CSV = b"""Location,start
Test,01/01/2024
TIME,NEB,NWB,SEB,SWB,ENB,ESB,WNB,WSB
01/01/2024 08:00,0,0,0,0,,1,0,0
01/01/2024 08:15,1,0,0,0,,0,0,1
01/01/2024 08:30,0,1,0,0,,0,2,0
"""


def test_empty_count_cell_warnings_flags_blank_movement_cells() -> None:
    """Blank cells inside a plottable column (e.g. ENB) must warn before upload."""
    warnings = empty_count_cell_warnings(EMPTY_COUNT_CSV)

    assert len(warnings) == 1
    assert "empty or missing" in warnings[0]
    assert "3 count cell(s)" in warnings[0]
    assert "ENB (3, lines 4-6)" in warnings[0]
    assert "(empty)" not in warnings[0]
    assert "+2 more" not in warnings[0]


def test_empty_count_cell_warnings_summarize_multiple_columns() -> None:
    csv_bytes = b"""TIME,NL,NT
01/01/2024 08:00,,2
01/01/2024 08:15,1,
"""
    warnings = empty_count_cell_warnings(csv_bytes)
    assert len(warnings) == 1
    assert "NL (1, line 2)" in warnings[0]
    assert "NT (1, line 3)" in warnings[0]
    assert "(empty)" not in warnings[0]


def test_empty_count_cell_warnings_do_not_block_the_upload() -> None:
    ok, errors, row_count = validate_manual_count_csv_bytes(
        EMPTY_COUNT_CSV, object_name="Manual-counts/Peds/26-780068 Peds-001.csv"
    )

    assert ok is True
    assert errors == []
    assert row_count > 0


def test_empty_count_cell_warnings_ignore_zero_counts() -> None:
    assert empty_count_cell_warnings(VALID_CSV) == []


def test_upload_content_warnings_includes_empty_count_cells() -> None:
    warnings = upload_content_warnings(EMPTY_COUNT_CSV)
    assert any("empty or missing" in warning for warning in warnings)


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


def test_validate_manual_count_csv_rejects_non_csv_name() -> None:
    ok, errors, row_count = validate_manual_count_csv_bytes(VALID_CSV, object_name="notes.txt")
    assert ok is False
    assert "csv" in errors[0].lower()
    assert row_count == 0


def test_csv_has_time_header_false_for_plain_table() -> None:
    assert csv_has_time_header(b"foo,bar\n1,2\n") is False


def test_binary_corruption_detects_control_heavy_and_ole_payloads() -> None:
    weird = bytes([1, 2, 3, 4] * 20)
    assert _binary_corruption_message(weird) is not None
    ole = b"\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1" + b"a" * 20
    assert _binary_corruption_message(ole) is not None
    assert _binary_corruption_message(VALID_CSV) is None


def test_empty_count_column_summary_handles_missing_line_numbers() -> None:
    summary = _empty_count_column_summary(
        [{"column": "NL"}, {"column": "NT", "line": 5}, {"column": "NT", "line": 8}]
    )
    assert "NL (0)" in summary
    assert "NT (2, lines 5-8)" in summary


def test_unknown_column_warnings_ignore_blank_column_names() -> None:
    from unittest.mock import patch

    with patch("app.bt.bt_upload_validate.find_unknown_count_column_issues", return_value=[{"column": "  "}]):
        assert unknown_column_warnings(b"TIME,NL\n") == []


def test_warning_helpers_return_empty_on_undecodable_bytes() -> None:
    junk = b"\xff\xfe"
    assert invalid_time_format_warnings(junk) == []
    assert empty_count_cell_warnings(junk) == []
    assert non_numeric_count_warnings(junk) == []
    assert blank_column_header_warnings(junk) == []
    assert duplicate_time_row_warnings(junk) == []
    assert unknown_column_warnings(junk) == []


def test_duplicate_time_row_warnings_flag_repeated_timestamps() -> None:
    csv_bytes = b"""TIME,NL
01/01/2024 08:00,1
01/01/2024 08:00,2
"""
    warnings = duplicate_time_row_warnings(csv_bytes)
    assert len(warnings) == 1
    assert "duplicate TIME" in warnings[0]
    assert "line" in warnings[0]


def test_unknown_column_warnings_flag_non_tmc_headers() -> None:
    csv_bytes = b"""TIME,NL,A+B
01/01/2024 08:00,1,2
"""
    warnings = unknown_column_warnings(csv_bytes)
    assert len(warnings) == 1
    assert "A+B" in warnings[0]
    assert unknown_column_warnings(VALID_CSV) == []
    assert duplicate_time_row_warnings(VALID_CSV) == []


def test_invalid_time_format_warnings_include_more_suffix() -> None:
    rows = b"TIME,NL\n" + b"".join(f"not-a-date-{idx},1\n".encode() for idx in range(6))
    warnings = invalid_time_format_warnings(rows)
    assert len(warnings) == 1
    assert "+1 more" in warnings[0]


def test_non_numeric_count_warnings_include_more_suffix() -> None:
    rows = b"TIME,NL\n" + b"".join(f"01/01/2024 08:{idx:02d},@\n".encode() for idx in range(6))
    warnings = non_numeric_count_warnings(rows)
    assert len(warnings) == 1
    assert "special characters" in warnings[0]
    assert "+1 more" in warnings[0]


def test_validate_manual_count_csv_parse_errors() -> None:
    import csv
    from unittest.mock import patch

    with patch("app.bt.bt_upload_validate.parse_csv_for_plot", side_effect=csv.Error("bad")):
        ok, errors, _row_count = validate_manual_count_csv_bytes(VALID_CSV, object_name=OBJECT_NAME)
        assert ok is False
        assert "malformed" in errors[0].lower()

    with patch(
        "app.bt.bt_upload_validate.parse_csv_for_plot",
        side_effect=UnicodeDecodeError("utf-8", b"x", 0, 1, "bad"),
    ):
        ok, errors, _row_count = validate_manual_count_csv_bytes(VALID_CSV, object_name=OBJECT_NAME)
        assert ok is False
        assert "utf-8" in errors[0].lower()

    with patch("app.bt.bt_upload_validate.parse_csv_for_plot", side_effect=RuntimeError("codec decode failed")):
        ok, errors, _row_count = validate_manual_count_csv_bytes(VALID_CSV, object_name=OBJECT_NAME)
        assert ok is False
        assert "utf-8" in errors[0].lower()

    with patch("app.bt.bt_upload_validate.parse_csv_for_plot", side_effect=RuntimeError("")):
        ok, errors, _row_count = validate_manual_count_csv_bytes(VALID_CSV, object_name=OBJECT_NAME)
        assert ok is False
        assert errors[0]


def test_decode_validation_b64_round_trip_and_reject_invalid() -> None:
    import base64

    payload = base64.b64encode(b"hello").decode("ascii")
    assert decode_validation_b64(payload) == b"hello"
    try:
        decode_validation_b64("@@@")
        raise AssertionError("expected ValueError")
    except ValueError as exc:
        assert "base64" in str(exc).lower()


def test_validate_plottable_csv_path_name_ok_from_folder_segment() -> None:
    ok, errors = validate_plottable_csv_path_name(
        "26-430064/Flowed/csv/Cars/26-430064 Cars-001.csv",
        expected_project_code="26-430064",
    )
    assert ok is True
    assert errors == []


def test_validate_plottable_csv_path_name_rejects_mismatch() -> None:
    ok, errors = validate_plottable_csv_path_name(
        "26-430064/Flowed/csv/Cars/26-999999 Cars-001.csv",
        expected_project_code="26-430064",
    )
    assert ok is False
    assert errors and "does not match" in errors[0]


def test_validate_plottable_csv_path_name_requires_project_in_path() -> None:
    ok, errors = validate_plottable_csv_path_name("Manual-counts/Cars/counts.csv")
    assert ok is False
    assert errors and "project id" in errors[0].lower()

