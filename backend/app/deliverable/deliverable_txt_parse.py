"""Parse deliverable .txt / .prn text files (Traffix, MetroCount PRN, generic)."""

from __future__ import annotations

import re
from collections import defaultdict
from pathlib import Path
from typing import Any

from app.bt.bt_parse import parse_location_index
from app.deliverable.deliverable_direction import classify_intersection_layout
from app.deliverable.deliverable_parse import (
    ParsedDeliverable,
    _interval_type_name,
    _movement_payload,
    decode_deliverable_text,
)
from app.services.project_identity import parse_project_code

_TRAFFIX_NODE_RE = re.compile(
    r"\(node\s+(\d+)\s*\(volume\s+((?:\([^)]+\))+)\)\s*\)",
    re.IGNORECASE | re.DOTALL,
)
_TRAFFIX_VOLUME_RE = re.compile(
    r"\(volume\s+((?:\([^)]+\))+)\)",
    re.IGNORECASE | re.DOTALL,
)
_TRAFFIX_APPROACH_RE = re.compile(
    r"\((nb|sb|eb|wb)\s+([^)]+)\)",
    re.IGNORECASE,
)
_TRAFFIX_PERIOD_RE = re.compile(r"(?:traffix|trffix)[_\s\-]*(am|noon|pm|md)", re.IGNORECASE)
_SYNCHRO_ROW_RE = re.compile(
    r"^\s*(\d+)\s+(-?\d+(?:\.\d+)?(?:\s+-?\d+(?:\.\d+)?){11,})\s*$"
)

_APPROACH_TO_SYNCHRO = {
    "NB": ("NBL", "NBT", "NBR"),
    "SB": ("SBL", "SBT", "SBR"),
    "EB": ("EBL", "EBT", "EBR"),
    "WB": ("WBL", "WBT", "WBR"),
}
_SYNCHRO_ORDER = (
    "NBL", "NBT", "NBR",
    "SBL", "SBT", "SBR",
    "EBL", "EBT", "EBR",
    "WBL", "WBT", "WBR",
)


def _period_from_filename(filename: str) -> str | None:
    match = _TRAFFIX_PERIOD_RE.search(filename)
    return match.group(1).upper() if match else None


def _counts_from_volume_block(volume_block: str) -> dict[str, int]:
    counts: dict[str, int] = {}
    for approach_match in _TRAFFIX_APPROACH_RE.finditer(volume_block):
        approach = approach_match.group(1).upper()
        values = [int(float(v)) for v in approach_match.group(2).split() if v.strip()]
        synchro_codes = _APPROACH_TO_SYNCHRO.get(approach, ())
        for code, raw in zip(synchro_codes, values):
            if raw:
                counts[code] = raw
    return counts


def _parse_traffix_lisp(text: str, *, filename: str) -> ParsedDeliverable | None:
    if "(volume" not in text.lower():
        return None

    movement_totals: dict[str, int] = defaultdict(int)
    interval_rows: list[dict[str, Any]] = []
    period = _period_from_filename(filename)

    node_blocks = list(_TRAFFIX_NODE_RE.finditer(text))
    if node_blocks:
        volume_iter = ((match.group(1), match.group(2)) for match in node_blocks)
    else:
        volume_iter = (
            (str(idx), match.group(1))
            for idx, match in enumerate(_TRAFFIX_VOLUME_RE.finditer(text), start=1)
        )

    for node_id, volume_block in volume_iter:
        counts = _counts_from_volume_block(volume_block)
        for code, raw in counts.items():
            movement_totals[code] += raw
        if counts:
            interval_rows.append(
                {
                    "node": node_id,
                    "period": period,
                    "counts": counts,
                    "row_total": sum(counts.values()),
                }
            )

    if not interval_rows:
        return None

    layout = classify_intersection_layout(movement_totals.keys())
    return ParsedDeliverable(
        deliv_type_name="Traffix",
        project_code=parse_project_code(filename),
        interval_minutes=60,
        direction_name=layout,
        location_index=parse_location_index(filename),
        direction_json={
            **_movement_payload(movement_totals, known_approaches=("NB", "SB", "EB", "WB")),
            "intersection_layout": layout,
        },
        parse_summary={
            "format": "traffix_lisp",
            "period": period,
            "interval_type_name": _interval_type_name(60),
            "intersection_layout": layout,
            "row_count": len(interval_rows),
            "rows": interval_rows,
        },
    )


def _parse_traffix_alt_rows(text: str, *, filename: str) -> ParsedDeliverable | None:
    movement_totals: dict[str, int] = defaultdict(int)
    interval_rows: list[dict[str, Any]] = []
    period = _period_from_filename(filename)

    for line in text.splitlines():
        match = _SYNCHRO_ROW_RE.match(line)
        if not match:
            continue
        node_id = match.group(1)
        values = [int(float(v)) for v in match.group(2).split()]
        if len(values) < len(_SYNCHRO_ORDER):
            continue
        counts: dict[str, int] = {}
        for code, raw in zip(_SYNCHRO_ORDER, values):
            if raw:
                counts[code] = raw
                movement_totals[code] += raw
        if counts:
            interval_rows.append(
                {
                    "node": node_id,
                    "period": period,
                    "counts": counts,
                    "row_total": sum(counts.values()),
                }
            )

    if not interval_rows:
        return None

    layout = classify_intersection_layout(movement_totals.keys())
    return ParsedDeliverable(
        deliv_type_name="Traffix",
        project_code=parse_project_code(filename),
        interval_minutes=60,
        direction_name=layout,
        location_index=parse_location_index(filename),
        direction_json={
            **_movement_payload(movement_totals, known_approaches=("NB", "SB", "EB", "WB")),
            "intersection_layout": layout,
        },
        parse_summary={
            "format": "traffix_alt_rows",
            "period": period,
            "interval_type_name": _interval_type_name(60),
            "intersection_layout": layout,
            "row_count": len(interval_rows),
            "rows": interval_rows,
        },
    )


def parse_deliverable_txt(
    *,
    filename: str,
    payload: bytes,
    project_code_hint: str | None = None,
) -> ParsedDeliverable | None:
    """Try Traffix and other text deliverable layouts before MetroCount PRN."""
    name = Path(filename).name
    text = decode_deliverable_text(payload)
    if not text.strip():
        return None

    hint = (project_code_hint or "").strip() or None
    lowered = name.lower()

    if "traffix" in lowered or "trffix" in lowered or "(volume" in text.lower():
        parsed = _parse_traffix_lisp(text, filename=name)
        if parsed:
            if hint:
                parsed.project_code = parse_project_code(hint) or parsed.project_code
            return parsed
        parsed = _parse_traffix_alt_rows(text, filename=name)
        if parsed:
            if hint:
                parsed.project_code = parse_project_code(hint) or parsed.project_code
            return parsed

    return None
