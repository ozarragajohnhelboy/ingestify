from __future__ import annotations

from app.text_chars import validate_ascii_identifier_chars


def normalize_trj_identifier(value: str | None) -> str:
    return str(value or "").strip().upper()


def validate_trj_identifier(value: str | None, label: str) -> str:
    normalized = normalize_trj_identifier(value)
    if not normalized:
        raise ValueError(f"{label} is required.")
    if not validate_ascii_identifier_chars(normalized):
        raise ValueError(f"{label} may contain only letters, numbers, and hyphens.")
    return normalized


def validate_optional_trj_identifier(value: str | None, label: str) -> str:
    normalized = normalize_trj_identifier(value)
    if not normalized:
        return ""
    return validate_trj_identifier(normalized, label)
