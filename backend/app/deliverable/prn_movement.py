"""Resolve deliverable PRN movement to compact TMC codes (NL/NT/…/WU)."""

from __future__ import annotations

import re
from pathlib import Path

from app.metrocount.mc_parse import extract_mc_movement_from_filename

_VALID_PRN_MOVEMENTS = frozenset(
    {
        "NL",
        "NT",
        "NR",
        "NU",
        "SL",
        "ST",
        "SR",
        "SU",
        "EL",
        "ET",
        "ER",
        "EU",
        "WL",
        "WT",
        "WR",
        "WU",
    }
)
_THROUGH_MOVEMENTS = frozenset({"NT", "ST", "ET", "WT"})
_OPPOSITE_THROUGH = {"NT": "ST", "ST": "NT", "ET": "WT", "WT": "ET"}
_LANE_INDEX_BY_TOKEN = {
    "LANE_1": 1,
    "LANE_2": 2,
    "1": 1,
    "2": 2,
    "CHANNEL_A": 1,
    "CHANNEL_B": 2,
}
_CARDINAL_TO_THROUGH = {"N": "NT", "S": "ST", "E": "ET", "W": "WT"}
_APPROACH_TO_THROUGH = {"NB": "NT", "SB": "ST", "EB": "ET", "WB": "WT"}
_SYNCHRO_TO_TMC = {
    "NBL": "NL",
    "NBT": "NT",
    "NBR": "NR",
    "NBU": "NU",
    "SBL": "SL",
    "SBT": "ST",
    "SBR": "SR",
    "SBU": "SU",
    "EBL": "EL",
    "EBT": "ET",
    "EBR": "ER",
    "EBU": "EU",
    "WBL": "WL",
    "WBT": "WT",
    "WBR": "WR",
    "WBU": "WU",
}
_CARDINAL_WORD = {
    "NORTH": "N",
    "NORTHBOUND": "N",
    "SOUTH": "S",
    "SOUTHBOUND": "S",
    "EAST": "E",
    "EASTBOUND": "E",
    "WEST": "W",
    "WESTBOUND": "W",
    "N": "N",
    "S": "S",
    "E": "E",
    "W": "W",
    "NB": "N",
    "SB": "S",
    "EB": "E",
    "WB": "W",
}
_TURN_WORD = {
    "LEFT": "L",
    "L": "L",
    "THROUGH": "T",
    "THRU": "T",
    "T": "T",
    "RIGHT": "R",
    "R": "R",
    "U": "U",
    "UTURN": "U",
    "U-TURN": "U",
}
_TMC_FROM_FILENAME_RE = re.compile(
    r"^(NBL|NBT|NBR|NBU|SBL|SBT|SBR|SBU|EBL|EBT|EBR|EBU|WBL|WBT|WBR|WBU|"
    r"NL|NT|NR|NU|SL|ST|SR|SU|EL|ET|ER|EU|WL|WT|WR|WU)$"
)
_COMPACT_TMC_STEM_RE = re.compile(
    r"^(\d+)(NBL|NBT|NBR|NBU|SBL|SBT|SBR|SBU|EBL|EBT|EBR|EBU|WBL|WBT|WBR|WBU|"
    r"NL|NT|NR|NU|SL|ST|SR|SU|EL|ET|ER|EU|WL|WT|WR|WU)(\d+)?$",
    re.IGNORECASE,
)


def is_deliverable_prn_filename(filename: str | None) -> bool:
    return Path(str(filename or "")).suffix.lower() == ".prn"


def normalize_deliverable_prn_movement(value: str | None) -> str | None:
    """Normalize to compact TMC (NL/NT/…/WU). Rejects lane/channel tokens."""
    raw = str(value or "").strip().upper()
    if not raw:
        return None

    compact = re.sub(r"[\s_\-]+", "", raw)
    if compact in _VALID_PRN_MOVEMENTS:
        return compact
    if compact in _SYNCHRO_TO_TMC:
        return _SYNCHRO_TO_TMC[compact]
    if compact in _APPROACH_TO_THROUGH:
        return _APPROACH_TO_THROUGH[compact]
    if compact in _CARDINAL_TO_THROUGH:
        return _CARDINAL_TO_THROUGH[compact]
    # Bare approach words ("south", "northbound") → through
    bare_letter = _CARDINAL_WORD.get(compact)
    if bare_letter and bare_letter in _CARDINAL_TO_THROUGH:
        return _CARDINAL_TO_THROUGH[bare_letter]

    parts = [part for part in re.split(r"[\s_\-/]+", raw) if part]
    if len(parts) >= 2:
        approach = _CARDINAL_WORD.get(parts[0])
        turn = _TURN_WORD.get("".join(parts[1:])) or _TURN_WORD.get(parts[1])
        if approach and turn:
            code = f"{approach}{turn}"
            if code in _VALID_PRN_MOVEMENTS:
                return code

    for word, letter in _CARDINAL_WORD.items():
        if len(word) < 2 or not compact.startswith(word):
            continue
        turn = _TURN_WORD.get(compact[len(word) :])
        if turn:
            code = f"{letter}{turn}"
            if code in _VALID_PRN_MOVEMENTS:
                return code
    return None


def _movement_from_prn_filename(filename: str | None) -> str | None:
    """Filename TMC/NSEW token → compact movement (extends MC single-letter extract)."""
    stem = Path(str(filename or "")).stem.strip().upper()
    if not stem:
        return None

    parts = [token for token in re.split(r"[\s_-]+", stem) if token]
    if len(parts) >= 2:
        token = parts[1]
        tmc_match = re.fullmatch(r"([A-Z]{2,3})\d*", token)
        if tmc_match and _TMC_FROM_FILENAME_RE.fullmatch(tmc_match.group(1)):
            return normalize_deliverable_prn_movement(tmc_match.group(1))

    compact = _COMPACT_TMC_STEM_RE.fullmatch(stem)
    if compact:
        return normalize_deliverable_prn_movement(compact.group(2))

    return normalize_deliverable_prn_movement(extract_mc_movement_from_filename(filename))


def resolve_deliverable_prn_movement(
    filename: str | None,
    *,
    movement_override: str | None = None,
) -> str | None:
    """Filename movement wins; otherwise UI override. Only compact TMC codes."""
    resolved = _movement_from_prn_filename(filename) or normalize_deliverable_prn_movement(
        movement_override
    )
    return resolved if resolved in _VALID_PRN_MOVEMENTS else None


def _obs_lane_index(obs) -> int | None:
    raw = str(getattr(obs, "movement", None) or "").strip().upper()
    return _LANE_INDEX_BY_TOKEN.get(raw)


def _movement_for_observation(obs, primary: str) -> str:
    """Map lane/direction tokens to primary + opposite through when applicable."""
    if primary not in _THROUGH_MOVEMENTS:
        return primary
    opposite = _OPPOSITE_THROUGH[primary]
    lane = _obs_lane_index(obs)
    if lane == 1:
        return primary
    if lane == 2:
        return opposite
    return primary


def apply_deliverable_prn_movement(dataset, *, filename: str | None, movement_override: str | None) -> None:
    """Force PRN observations to valid TMC codes (through pairs for two-lane/class rows)."""
    if not is_deliverable_prn_filename(filename):
        return
    movement = resolve_deliverable_prn_movement(filename, movement_override=movement_override)
    if not movement:
        raise ValueError(
            "PRN deliverable requires a movement (NL/NT/NR/NU … WU). "
            "Include a direction letter or TMC code in the filename "
            "(e.g. 11394E1.prn, site_NL.prn) or select Direction on upload."
        )

    from app.count_data.lookups import sync_obs_movement

    for obs in getattr(dataset, "observations", None) or []:
        obs.movement = _movement_for_observation(obs, movement)
        if hasattr(obs, "direction"):
            obs.direction = None
        sync_obs_movement(obs)
