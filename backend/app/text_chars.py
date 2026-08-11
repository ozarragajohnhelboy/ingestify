"""Character rules: Unicode for usernames/filenames/labels; ASCII for plot field data."""

from __future__ import annotations

import re

# Regex fragment: Unicode letters and digits (excludes underscore) — filename/path parsing.
_UNICODE_ALNUM = r"[^\W_]"

_ASCII_COUNT_RE = re.compile(r"^[-+]?(?:\d+\.?\d*|\.\d+)$")


def is_pure_ascii(text: str | None) -> bool:
    value = str(text or "")
    return bool(value) and value.isascii()


def is_ascii_alnum_char(ch: str, *, extra: str = "") -> bool:
    return len(ch) == 1 and (
        (ch.isascii() and ch.isalnum()) or ch in extra or ch == "-"
    )


def sanitize_ascii_identifier(value: str | None, *, extra: str = "") -> str:
    """Typed project/TRJ IDs — ASCII letters, digits, hyphen only."""
    return "".join(
        ch for ch in str(value or "") if is_ascii_alnum_char(ch, extra=extra)
    ).upper()


def validate_ascii_identifier_chars(value: str, *, extra: str = "") -> bool:
    return bool(value) and all(is_ascii_alnum_char(ch, extra=extra) for ch in value)


def is_letter_or_digit(ch: str) -> bool:
    return len(ch) == 1 and ch.isalnum()


def is_identifier_char(ch: str, *, extra: str = "") -> bool:
    """Unicode letters/digits — filenames and custom path tokens."""
    return is_letter_or_digit(ch) or ch == "-" or ch in extra


def sanitize_identifier(value: str | None, *, extra: str = "") -> str:
    return "".join(
        ch for ch in str(value or "") if is_identifier_char(ch, extra=extra)
    ).upper()


def validate_identifier_chars(value: str, *, extra: str = "") -> bool:
    return bool(value) and all(is_identifier_char(ch, extra=extra) for ch in value)


def is_custom_id(value: str) -> bool:
    return validate_identifier_chars(value, extra="._")


def is_ascii_count_text(text: str) -> bool:
    """Count cells in raw/deliverable data must be pure ASCII numerics."""
    stripped = str(text or "").strip()
    if not stripped:
        return True
    if not is_pure_ascii(stripped):
        return False
    return bool(_ASCII_COUNT_RE.fullmatch(stripped))


def is_ascii_movement_or_direction(text: str | None) -> bool:
    """Movement/direction tokens in file data — ASCII letters, digits, space, _ - only."""
    value = str(text or "").strip()
    if not value:
        return True
    if not is_pure_ascii(value):
        return False
    return all(ch.isalnum() or ch.isspace() or ch in "_-" for ch in value)


def count_cell_has_special_characters(text: str) -> bool:
    """True when a count cell has non-ASCII or symbol characters."""
    for ch in text:
        if not ch.isascii():
            return True
        if ch.isdigit() or ch.isspace() or ch.isalpha():
            continue
        return True
    return False


def collapse_non_alnum_to_dash(text: str) -> str:
    """Uppercase ASCII token; non-alphanumeric runs become a single hyphen."""
    upper = str(text or "").upper()
    out: list[str] = []
    prev_dash = False
    for ch in upper:
        if ch.isascii() and ch.isalnum():
            out.append(ch)
            prev_dash = False
        elif not prev_dash:
            out.append("-")
            prev_dash = True
    return "".join(out).strip("-")


def alnum_only_upper(text: str | None) -> str:
    return "".join(ch for ch in str(text or "").upper() if ch.isascii() and ch.isalnum())


def norm_ascii_header(value: str | None) -> str:
    """Normalize spreadsheet headers used for movement/direction matching (ASCII only)."""
    lowered = re.sub(r"\s+", " ", str(value or "")).strip().lower()
    return "".join(ch for ch in lowered if ch.isascii() and (ch.isalnum() or ch == "#"))


def safe_filename_token(text: str, *, extra: str = "._-", fallback: str = "Sheet") -> str:
    allowed = set(extra)
    token = "".join(
        ch if (ch.isalnum() or ch in allowed) else "_"
        for ch in str(text or fallback).strip()
    )
    cleaned = token.strip("._-")
    return cleaned or fallback


def to_searchable_token(text: str | None) -> str:
    """Lowercase token for fuzzy folder/filename matching; keeps Unicode letters."""
    lowered = str(text or "").lower()
    return re.sub(r"[\W_]+", " ", lowered, flags=re.UNICODE).strip()


def unicode_alnum_pattern(count: str) -> str:
    r"""Return a regex quantity pattern like ``[^\W_]{6,}``."""
    return rf"{_UNICODE_ALNUM}{count}"


def project_code_pattern() -> re.Pattern[str]:
    return re.compile(
        rf"(?P<yy>\d{{2}})-(?P<code>{_UNICODE_ALNUM}{{6,}})(?:-(?P<zone>{_UNICODE_ALNUM}{{1,4}}))?",
        re.IGNORECASE,
    )


def project_code_legacy_pattern() -> re.Pattern[str]:
    return re.compile(rf"\b\d{{2}}-{_UNICODE_ALNUM}{{6,}}\b", re.IGNORECASE)


def normalize_created_by(value: str | None) -> str | None:
    """Trim whitespace only — preserve Unicode letters (e.g. ñ) for DB created_by."""
    text = str(value or "").strip()
    return text or None
