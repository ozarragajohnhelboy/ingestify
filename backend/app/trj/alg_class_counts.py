"""FHWA class counts for the ALG report's Class tab, per 15-minute interval and movement."""

from __future__ import annotations

import re
from datetime import datetime

FHWA_CLASS_KEYS = tuple(f"FHWA{number}" for number in range(1, 14))

ClassCounts = dict[datetime, dict[str, dict[str, int]]]


def fhwa_class_tokens(type_tokens: list[str]) -> list[str]:
    """The FHWA1-FHWA13 codes in a row's type tokens. Bikes and other codes are not classes."""
    tokens = []
    for token in type_tokens:
        normalized = str(token or "").strip().upper()
        if re.fullmatch(r"FHWA\d+", normalized) and normalized in FHWA_CLASS_KEYS:
            tokens.append(normalized)
    return tokens


def add_class_counts(
    target: ClassCounts,
    interval_start: datetime,
    movement: str,
    type_tokens: list[str],
    count_value: int,
) -> None:
    """Add one TRJ row's count to each FHWA class it carries."""
    class_keys = fhwa_class_tokens(type_tokens)
    if not class_keys or not count_value:
        return
    by_class = target.setdefault(interval_start, {}).setdefault(movement, {})
    for class_key in class_keys:
        by_class[class_key] = by_class.get(class_key, 0) + int(count_value)
