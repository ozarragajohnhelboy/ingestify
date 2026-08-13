from __future__ import annotations

from app.text_chars import (
    alnum_only_upper,
    collapse_non_alnum_to_dash,
    count_cell_has_special_characters,
    decode_text_bytes,
    is_ascii_count_text,
    is_ascii_movement_or_direction,
    is_custom_id,
    is_pure_ascii,
    normalize_created_by,
    project_code_pattern,
    safe_http_header_value,
    sanitize_ascii_identifier,
    sanitize_identifier,
    validate_ascii_identifier_chars,
    validate_identifier_chars,
    validate_text_upload_bytes,
)


def test_sanitize_ascii_identifier_strips_enye() -> None:
    assert sanitize_ascii_identifier("señor-01") == "SEOR-01"


def test_sanitize_identifier_keeps_enye_for_filenames() -> None:
    assert sanitize_identifier("señor-01") == "SEÑOR-01"


def test_validate_ascii_identifier_rejects_enye() -> None:
    assert validate_ascii_identifier_chars("CAÑADA-123") is False


def test_validate_identifier_chars_accepts_enye_for_filename_tokens() -> None:
    assert validate_identifier_chars("CAÑADA-123")


def test_is_custom_id_accepts_enye_in_filename_token() -> None:
    assert is_custom_id("Niños.csv")


def test_count_cell_has_special_characters_rejects_enye() -> None:
    assert count_cell_has_special_characters("caña") is True
    assert count_cell_has_special_characters("12") is False
    assert count_cell_has_special_characters("@") is True


def test_is_ascii_count_text() -> None:
    assert is_ascii_count_text("12")
    assert is_ascii_count_text("-3")
    assert is_ascii_count_text("3.5")
    assert not is_ascii_count_text("caña")
    assert not is_ascii_count_text("12€")


def test_is_ascii_movement_or_direction() -> None:
    assert is_ascii_movement_or_direction("NBL")
    assert is_ascii_movement_or_direction("EB IN")
    assert not is_ascii_movement_or_direction("ÑBL")
    assert is_ascii_movement_or_direction("")


def test_collapse_non_alnum_to_dash_strips_enye() -> None:
    assert collapse_non_alnum_to_dash("Niños") == "NI-OS"


def test_alnum_only_upper_strips_enye() -> None:
    assert alnum_only_upper("caña 123") == "CAA123"


def test_project_code_pattern_matches_enye_code_in_filename() -> None:
    match = project_code_pattern().search("folder/26-caña123/file.csv")
    assert match is not None
    assert match.group("code") == "caña123"


def test_validate_ascii_identifier_chars_rejects_underscore() -> None:
    assert validate_ascii_identifier_chars("ABC_123") is False


def test_sanitize_ascii_identifier_strips_symbols() -> None:
    assert sanitize_ascii_identifier("26-nys720x!") == "26-NYS720X"


def test_normalize_created_by_preserves_enye() -> None:
    assert normalize_created_by("  José Niño  ") == "José Niño"
    assert normalize_created_by("") is None


def test_is_pure_ascii() -> None:
    assert is_pure_ascii("Main St")
    assert not is_pure_ascii("Calle Niño")


def test_decode_text_bytes_accepts_utf8_and_latin1_enye() -> None:
    assert decode_text_bytes("Cañada".encode("utf-8")) == "Cañada"
    assert decode_text_bytes(b"Site Ca\xf1ada") == "Site Cañada"


def test_validate_text_upload_bytes_rejects_nul_bytes() -> None:
    import pytest

    with pytest.raises(ValueError, match="Binary"):
        validate_text_upload_bytes(b"hello\x00world")


def test_safe_http_header_value_preserves_enye() -> None:
    assert safe_http_header_value("José Niño") == "José Niño"
