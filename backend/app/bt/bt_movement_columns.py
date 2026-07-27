"""Movement column sets and flexible Microtally extra-leg parsing for manual-count CSV."""

from __future__ import annotations

import re
from typing import TypedDict

BIKE_MOVEMENT_COLUMNS = {
    "NL", "NT", "NR",
    "SL", "ST", "SR",
    "EL", "ET", "ER",
    "WL", "WT", "WR",
    "NU", "SU", "EU", "WU",
}

PEDS_MOVEMENT_COLUMNS = {
    "NEB", "NWB", "SEB", "SWB",
    "ENB", "ESB", "WNB", "WSB",
}

# Microtally extra-leg headers: optional approach/turn leg digits (E2L2, NL2, S2T2, …).
_TMC_EXTRA_LEG_PATTERN = re.compile(r"^([NSEW])(\d*)([LTRU])(\d*)$")

# Synchro / Traffix 3-letter turn codes → compact TMC base used for compass mapping.
_SYNCHRO_TO_BASE_TMC = {
    "NBL": "NL", "NBT": "NT", "NBR": "NR", "NBU": "NU",
    "SBL": "SL", "SBT": "ST", "SBR": "SR", "SBU": "SU",
    "EBL": "EL", "EBT": "ET", "EBR": "ER", "EBU": "EU",
    "WBL": "WL", "WBT": "WT", "WBR": "WR", "WBU": "WU",
}


class ParsedMovement(TypedDict, total=False):
    movement: str
    kind: str
    approach: str
    turn: str
    approach_leg: int | None
    turn_leg: int | None
    base_tmc: str | None
    entry_name: str | None
    exit_name: str | None


def parse_manual_count_movement(movement: str) -> ParsedMovement | None:
    """
    Parse a manual-count CSV movement column header.

    Standard TMC: NT, EL, NU
    Synchro: NBL, NBT, NBR, …
    Turn leg suffix: NL2, WT2, EU2
    Extra approach legs: E2L, E2L2, S2T2, E3L3, …
    """
    movement = (movement or "").strip().upper()
    if not movement:
        return None

    if movement in PEDS_MOVEMENT_COLUMNS:
        return {
            "movement": movement,
            "kind": "peds",
            "entry_name": movement[0],
            "exit_name": movement[1],
            "base_tmc": None,
            "approach_leg": None,
            "turn_leg": None,
        }

    if movement in _SYNCHRO_TO_BASE_TMC:
        base = _SYNCHRO_TO_BASE_TMC[movement]
        return {
            "movement": movement,
            "kind": "tmc",
            "approach": base[0],
            "turn": base[1],
            "approach_leg": None,
            "turn_leg": None,
            "base_tmc": base,
            "entry_name": base[0],
            "exit_name": base[1],
        }

    match = _TMC_EXTRA_LEG_PATTERN.fullmatch(movement)
    if match:
        approach, approach_leg_digits, turn, turn_leg_digits = match.groups()
        approach_leg = int(approach_leg_digits) if approach_leg_digits else None
        turn_leg = int(turn_leg_digits) if turn_leg_digits else None
        base_tmc = f"{approach}{turn}"
        entry_name = approach + (approach_leg_digits or "")
        exit_name = turn + (turn_leg_digits or "")
        return {
            "movement": movement,
            "kind": "tmc",
            "approach": approach,
            "turn": turn,
            "approach_leg": approach_leg,
            "turn_leg": turn_leg,
            "base_tmc": base_tmc,
            "entry_name": entry_name,
            "exit_name": exit_name,
        }

    if len(movement) == 2:
        return {
            "movement": movement,
            "kind": "tmc",
            "approach": movement[0],
            "turn": movement[1],
            "approach_leg": None,
            "turn_leg": None,
            "base_tmc": movement,
            "entry_name": movement[0],
            "exit_name": movement[1],
        }

    return None


def tmc_base_movement(movement: str) -> str | None:
    """Strip extra-leg suffixes to the standard TMC code used for compass mapping (E2L2 → EL)."""
    parsed = parse_manual_count_movement(movement)
    if parsed and parsed.get("kind") == "tmc":
        return parsed.get("base_tmc")
    return None


def is_peds_movement(movement: str) -> bool:
    parsed = parse_manual_count_movement(movement)
    return parsed is not None and parsed.get("kind") == "peds"


def is_tmc_movement(movement: str) -> bool:
    parsed = parse_manual_count_movement(movement)
    if not parsed or parsed.get("kind") != "tmc":
        return False
    base = parsed.get("base_tmc")
    return bool(base and base in BIKE_MOVEMENT_COLUMNS)


def is_plottable_manual_count_column(movement: str) -> bool:
    """True for standard TMC, peds, and extra-leg headers (NL2, E2L2, …)."""
    return parse_manual_count_movement(movement) is not None
