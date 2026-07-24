"""Shared numeric parsing for ingest extractors."""

from __future__ import annotations

from decimal import Decimal, InvalidOperation
from typing import Any


def parse_decimal(raw: Any) -> Decimal | None:
    if isinstance(raw, (int, float)) and raw == 0:
        return Decimal(0)
    text = str(raw if raw is not None else "").strip().replace(",", "")
    if not text or text in {"-", "n/a", "N/A"}:
        return None
    try:
        return Decimal(text)
    except (InvalidOperation, ValueError):
        return None


def is_present_obs_value(value: Any) -> bool:
    return value is not None
