"""Shared numeric parsing for ingest extractors."""

from __future__ import annotations

from decimal import Decimal, InvalidOperation
from typing import Any


def parse_decimal(raw: Any) -> Decimal | None:
    if isinstance(raw, (int, float)) and raw == 0:
        return Decimal(0)
    text = str(raw if raw is not None else "").strip().replace(",", "")
    # Reject ``0_1`` style tokens. Decimal would read the underscore as a
    # thousands separator (``0_1`` == 1) after header-name deduping.
    if not text or text in {"-", "n/a", "N/A"} or "_" in text:
        return None
    try:
        return Decimal(text)
    except (InvalidOperation, ValueError):
        return None


def is_present_obs_value(value: Any) -> bool:
    return value is not None


def is_whole_count(value: Any) -> bool:
    """0 and other integers. Null and fractional cells are not TMC counts."""
    return isinstance(value, Decimal) and value == int(value)
