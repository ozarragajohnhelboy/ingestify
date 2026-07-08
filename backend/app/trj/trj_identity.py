from __future__ import annotations

import re

_TRJ_IDENTIFIER_RE = re.compile(r"^[A-Z0-9-]+$")


def normalize_trj_identifier(value: str | None) -> str:
    return str(value or "").strip().upper()


def validate_trj_identifier(value: str | None, label: str) -> str:
    normalized = normalize_trj_identifier(value)
    if not normalized:
        raise ValueError(f"{label} is required.")
    if not _TRJ_IDENTIFIER_RE.fullmatch(normalized):
        raise ValueError(f"{label} may contain only letters, numbers, and hyphens.")
    return normalized


def validate_optional_trj_identifier(value: str | None, label: str) -> str:
    normalized = normalize_trj_identifier(value)
    if not normalized:
        return ""
    return validate_trj_identifier(normalized, label)
