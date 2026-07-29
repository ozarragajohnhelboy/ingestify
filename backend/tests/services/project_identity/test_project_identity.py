from __future__ import annotations

from app.services.project_identity import parse_project_code, parse_zone_code, project_name_from_input


def test_parse_project_code_no_proj_id_placeholder() -> None:
    from app.services.project_identity import NO_PROJECT_ID

    assert parse_project_code("NO_PROJ_ID") == NO_PROJECT_ID
    assert parse_project_code("no_proj_id") == NO_PROJECT_ID
    assert parse_project_code("  NO_PROJ_ID  ") == NO_PROJECT_ID


def test_parse_project_code_none_and_blank() -> None:
    assert parse_project_code(None) is None
    assert parse_project_code("") is None
    assert parse_project_code("   ") is None
    assert parse_project_code("/") is None


def test_parses_numeric_filename_as_project_id() -> None:
    assert parse_project_code("0004785.txt") == "4785"
    assert parse_project_code("00123") == "123"
    assert parse_project_code("00038275 E.txt") == "38275"


def test_keeps_standard_project_pattern() -> None:
    assert parse_project_code("moved-from-storage/26-360050/001/file.txt") == "26-360050"
    assert parse_project_code("26-360050 Cars-001.csv") == "26-360050"
    assert parse_project_code("26-NYS720 deliverable.prn") == "26-NYS720"
    assert parse_project_code("26-380034NYS") == "26-380034NYS"


def test_parse_project_code_embedded_pattern() -> None:
    assert parse_project_code("noise::26-430064.bin") == "26-430064"


def test_datetime_trj_filename_returns_none() -> None:
    assert parse_project_code("20240115_120000_site.trj") is None


def test_parse_project_code_from_trj_year_code() -> None:
    assert parse_project_code("2024-01-15_430064.trj") == "24-430064"


def test_parse_project_code_legacy_word_boundary() -> None:
    assert parse_project_code("archive 26-111111 copy") == "26-111111"
    # Alphanumeric project codes absorb trailing letters when embedded without separators.
    assert parse_project_code("xx26-111111yy") == "26-111111YY"


def test_parse_project_code_from_filename_when_path_has_no_match() -> None:
    # Full-path search misses; basename still matches (covers name-branch lookup).
    assert parse_project_code("noise-only/26-222222.prn") == "26-222222"


def test_parse_project_code_legacy_backslash_path() -> None:
    assert parse_project_code(r"archive\26-333333\file.bin") == "26-333333"


def test_parse_project_code_digit_first_path_variants() -> None:
    assert parse_project_code("0007/notes.txt") == "7"
    assert parse_project_code("42") == "42"
    assert parse_project_code("0009.txt") == "9"


def test_parse_project_code_digit_stem_variants() -> None:
    assert parse_project_code("00042.txt") == "42"
    assert parse_project_code("00099") == "99"
    assert parse_project_code("ALPHA/file.txt") == "ALPHA"


def test_parse_project_code_name_branch_when_full_text_differs() -> None:
    # Path-like value where basename still carries a project code after Path.name.
    assert parse_project_code(r"prefix\26-444444.dat") == "26-444444"


def test_parse_project_code_first_segment_digit_variants() -> None:
    # first_token digit (path segment with spaces after stem)
    assert parse_project_code("0008 extra/notes.txt") == "8"
    # bare digit-only first segment
    assert parse_project_code("0005/") == "5"


def test_parse_zone_none_and_missing() -> None:
    assert parse_zone_code(None) is None
    assert parse_zone_code("") is None
    assert parse_zone_code("readme.txt") is None


def test_parse_zone_from_csv_totals_filename() -> None:
    assert parse_zone_code("26-430064_Totals-001.csv") == "001"


def test_parse_zone_from_project_code_suffix() -> None:
    assert parse_zone_code("26-430064-012.trj") == "012"
    assert parse_zone_code("26-430064.trj") is None


def test_project_name_from_input_prefers_explicit_value() -> None:
    assert project_name_from_input("my-folder/", fallback_code="26-001") == "my-folder"


def test_project_name_falls_back_to_code() -> None:
    assert project_name_from_input(None, fallback_code="26-001") == "26-001"
    assert project_name_from_input("   ", fallback_code="26-001") == "26-001"
    assert project_name_from_input(None, fallback_code=None) is None
