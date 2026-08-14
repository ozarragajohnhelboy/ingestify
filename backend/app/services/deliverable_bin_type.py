"""dim_deliv_bin_type seed + auto-register (BT vehicle_type_lookup parity)."""

from __future__ import annotations

import re
from typing import Any

from sqlalchemy import text
from sqlalchemy.engine import Connection
from sqlalchemy.orm import Session

from app.bt.bt_parse import parse_vehicle_type_token_from_filename, vehicle_type_code_from_filename_token
from app.deliverable.deliverable_parse import ParsedDeliverable
from app.services.vehicle_type_constants import VEHICLE_TYPE_SEED
from app.services.vehicle_type_lookup import _FOLDER_TITLE

VEHICLE_BIN_CATEGORY = "vehicle"
AGGREGATE_BIN_CATEGORY = "aggregate"


def deliverable_bin_seed_rows() -> list[tuple[str, str, str | None]]:
    """Rows for dim_deliv_bin_type: (bin_category, bin_name, description)."""
    rows: list[tuple[str, str, str | None]] = [
        (AGGREGATE_BIN_CATEGORY, "Total", "All vehicles / combined movement total"),
    ]
    seen: set[tuple[str, str]] = set()
    for entry in VEHICLE_TYPE_SEED:
        source = str(entry.get("source_system") or "")
        display = str(entry.get("display_name") or "").strip()
        if source == "csv":
            folder = str(entry.get("manual_count_folder") or display).strip()
            if not folder:
                continue
            key = (VEHICLE_BIN_CATEGORY, folder)
            if key in seen:
                continue
            seen.add(key)
            rows.append((VEHICLE_BIN_CATEGORY, folder, display or None))
        elif source == "trj":
            fhwa = entry.get("fhwa_number")
            if fhwa is None:
                continue
            name = f"FHWA {fhwa}"
            key = ("fhwa", name)
            if key in seen:
                continue
            seen.add(key)
            rows.append(("fhwa", name, display or None))
    return rows


def seed_deliverable_bin_types(conn: Connection, *, schema: str | None = None) -> None:
    from app.services.db_schema_migrate import _qname, schema_name

    schema = schema or schema_name()
    rows = deliverable_bin_seed_rows()
    if not rows:
        return
    conn.execute(
        text(  # nosemgrep: avoid-sqlalchemy-text -- SQL fragments/identifiers are code-defined constants; values use bound params.
            f"""
            INSERT INTO {_qname(schema, "dim_deliv_bin_type")}
                (bin_category, bin_name, description)
            VALUES (:bin_category, :bin_name, :description)
            ON CONFLICT (bin_category, bin_name) DO NOTHING
            """
        ),
        [
            {"bin_category": cat, "bin_name": name, "description": desc}
            for cat, name, desc in rows
        ],
    )


def ensure_deliv_bin_type(
    conn: Connection,
    category: str,
    name: str,
    *,
    description: str | None = None,
    schema: str | None = None,
) -> int:
    from app.services.db_schema_migrate import _qname, schema_name

    schema = schema or schema_name()
    category = str(category or "").strip().lower()
    name = str(name or "").strip()
    if not category or not name:
        raise ValueError("bin_category and bin_name are required")

    inserted = conn.execute(
        text(  # nosemgrep: avoid-sqlalchemy-text -- SQL fragments/identifiers are code-defined constants; values use bound params.
            f"""
            INSERT INTO {_qname(schema, "dim_deliv_bin_type")}
                (bin_category, bin_name, description)
            VALUES (:bin_category, :bin_name, :description)
            ON CONFLICT (bin_category, bin_name) DO NOTHING
            RETURNING bin_type_id
            """
        ),
        {"bin_category": category, "bin_name": name, "description": description},
    ).fetchone()
    if inserted:
        return int(inserted[0])

    existing = conn.execute(
        text(  # nosemgrep: avoid-sqlalchemy-text -- SQL fragments/identifiers are code-defined constants; values use bound params.
            f"""
            SELECT bin_type_id
            FROM {_qname(schema, "dim_deliv_bin_type")}
            WHERE bin_category = :bin_category AND bin_name = :bin_name
            LIMIT 1
            """
        ),
        {"bin_category": category, "bin_name": name},
    ).fetchone()
    if not existing:
        raise RuntimeError(f"Could not register dim_deliv_bin_type ({category}, {name})")
    return int(existing[0])


def _folder_title_from_token(token: str) -> str:
    upper = str(token or "").strip().upper()
    if upper in _FOLDER_TITLE:
        return _FOLDER_TITLE[upper]
    if upper.startswith("CLASS-"):
        num = upper.split("-", 1)[-1]
        if num.isdigit():
            return f"Class {int(num)}"
    body = upper.replace("_", "-")
    return body.replace("-", " ").title()


def infer_deliv_bin_from_filename(filename: str) -> tuple[str, str] | None:
    """Infer primary bin from BT-style manual-count filename tokens."""
    token = parse_vehicle_type_token_from_filename(filename)
    if token:
        code = vehicle_type_code_from_filename_token(token)
        if code:
            body = code[3:] if code.startswith("BT-") else code
            folder_key = body.replace("-", " ").upper()
            for key, title in _FOLDER_TITLE.items():
                if key == body or key.replace("-", "") == body.replace("-", ""):
                    return VEHICLE_BIN_CATEGORY, title
            return VEHICLE_BIN_CATEGORY, _folder_title_from_token(token)

    lowered = filename.lower()
    if any(token in lowered for token in ("total", "tmc", "turning", "intersection")):
        return AGGREGATE_BIN_CATEGORY, "Total"
    if "class" in lowered or "fhwa" in lowered:
        match = re.search(r"(?:class|fhwa)\s*(\d{1,2})", lowered)
        if match:
            return "fhwa", f"FHWA {int(match.group(1))}"
    return None


def _normalize_fhwa_bin_name(raw: str) -> tuple[str, str]:
    raw_text = str(raw or "").strip()
    text_value = raw_text.upper().replace("_", " ")
    match = re.fullmatch(r"FHWA\s*(\d{1,2})", text_value)
    if match:
        return "fhwa", f"FHWA {int(match.group(1))}"
    match = re.fullmatch(r"CLASS\s*(\d{1,2})", text_value)
    if match:
        return "class", f"Class {int(match.group(1))}"
    return "class", raw_text.replace("_", " ").title()


def register_bins_from_parse_summary(conn: Connection, parse_summary: dict[str, Any] | None) -> None:
    """Ensure every bin referenced in parsed output exists in dim_deliv_bin_type."""
    if not parse_summary:
        return

    candidates: list[tuple[str, str]] = []

    for key in parse_summary.get("class_totals") or {}:
        candidates.append(_normalize_fhwa_bin_name(str(key)))

    for row in parse_summary.get("rows") or []:
        if not isinstance(row, dict):
            continue
        for key in row.get("class_counts") or {}:
            candidates.append(_normalize_fhwa_bin_name(str(key)))
        speed = row.get("speed")
        if speed not in (None, ""):
            candidates.append(("speed", str(speed)))

    speed_bins = (parse_summary.get("parse") or {}).get("speed_bins")
    if isinstance(speed_bins, list):
        for item in speed_bins:
            if isinstance(item, dict) and item.get("bin"):
                candidates.append(("speed", str(item["bin"])))

    for category, name in candidates:
        if category and name:
            ensure_deliv_bin_type(conn, category, name)


def resolve_deliv_bin(
    parsed: ParsedDeliverable,
    *,
    filename: str,
) -> tuple[str | None, str | None]:
    """Pick tbl_deliverable.bin_type_id category/name from parser output or filename."""
    if parsed.bin_category and parsed.bin_name:
        return parsed.bin_category, parsed.bin_name

    if parsed.bin_category and not parsed.bin_name:
        summary = parsed.parse_summary or {}
        class_totals = summary.get("class_totals") or {}
        if class_totals:
            top = max(class_totals.items(), key=lambda item: int(item[1] or 0))
            cat, name = _normalize_fhwa_bin_name(str(top[0]))
            return cat, name

    inferred = infer_deliv_bin_from_filename(filename)
    if inferred:
        return inferred

    if parsed.deliv_type_name == "Turning Movement Count":
        return AGGREGATE_BIN_CATEGORY, "Total"

    return None, None


def ensure_bin_type_id(
    db: Session,
    category: str | None,
    name: str | None,
    *,
    description: str | None = None,
) -> int | None:
    if not category or not name:
        return None
    return ensure_deliv_bin_type(db.connection(), category, name, description=description)
