"""Intersection layout classification for tbl_deliverable.direction_id."""

from __future__ import annotations

from typing import Iterable

from app.bt.bt_movement_columns import parse_manual_count_movement
from app.bt.bt_parse import LOCATION_MOVEMENT_COLUMNS

LAYOUT_4_ENTRIES = "4 Entries"
LAYOUT_EXTRA_LEGS = "Extra Legs"
LAYOUT_4_WITH_EXTRA = "4 Entries with Extra Legs"

_SYNCHRO_STANDARD = frozenset({
    "NBL", "NBT", "NBR", "NUL",
    "SBL", "SBT", "SBR", "SUL",
    "EBL", "EBT", "EBR", "EUL",
    "WBL", "WBT", "WBR", "WUL",
})


def _is_standard_movement(code: str) -> bool:
    movement = str(code or "").strip().upper()
    if not movement:
        return False
    if movement in _SYNCHRO_STANDARD:
        return True
    parsed = parse_manual_count_movement(movement)
    if not parsed or parsed.get("kind") != "tmc":
        return False
    if parsed.get("approach_leg") or parsed.get("turn_leg"):
        return False
    base = parsed.get("base_tmc")
    return bool(base and base in LOCATION_MOVEMENT_COLUMNS)


def _is_extra_leg_movement(code: str) -> bool:
    movement = str(code or "").strip().upper()
    if not movement:
        return False
    parsed = parse_manual_count_movement(movement)
    if not parsed or parsed.get("kind") != "tmc":
        return False
    return bool(parsed.get("approach_leg") or parsed.get("turn_leg"))


def classify_intersection_layout(movement_codes: Iterable[str]) -> str | None:
    """
    Map parsed movement column codes to dim_deliv_direction layout names.

    1. 4 Entries — standard NL/NT/NR (or Synchro NBL/NBT/…) only
    2. Extra Legs — extra-leg columns only (E2L, NL2, …)
    3. 4 Entries with Extra Legs — both present
    """
    codes = [str(code or "").strip().upper() for code in movement_codes if str(code or "").strip()]
    if not codes:
        return None

    has_standard = any(_is_standard_movement(code) for code in codes)
    has_extra = any(_is_extra_leg_movement(code) for code in codes)

    if has_standard and has_extra:
        return LAYOUT_4_WITH_EXTRA
    if has_extra:
        return LAYOUT_EXTRA_LEGS
    if has_standard:
        return LAYOUT_4_ENTRIES
    return None
