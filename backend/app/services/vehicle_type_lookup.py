"""
Resolve dim_vehicle_type for tbl_trans_object rows (ALG attach_vehicle_type parity).
Uses an in-memory cache per plot batch to avoid thousands of DB round-trips.
"""
from __future__ import annotations

import json
import logging
import uuid
from sqlalchemy import text
from sqlalchemy.engine import Connection

from app.db import json_dumps_db
from app.text_chars import collapse_non_alnum_to_dash
from app.bt.bt_parse import (
    csv_type_code_for_folder,
    manual_count_folder_from_object_name,
)
from app.services.vehicle_type_constants import FHWA_CLASS_MAX, is_fhwa_type_code
from app.services.vehicle_type_seed import ensure_vehicle_types_ready

logger = logging.getLogger(__name__)

_BT_TYPE_CODE_MAX_LEN = 32
_AUTO_DISCOVERED_SORT_ORDER = 999

_FOLDER_TITLE = {
    "CARS": "Cars",
    "BIKES": "Bikes",
    "PEDS": "Peds",
    "TRUCKS": "Trucks",
    "HT": "Trucks",
    "BUSES": "Buses",
    "DUALS": "Duals",
    "TTST": "TTST",
    "TOTAL": "Totals",
    "TOTALS": "Totals",
    "RTOR": "RTOR",
    "C-E-SCOOTER": "C-E-scooter",
    "C-SCOOTER": "C-scooter",
    "E-SCOOTER": "E-scooter",
    "SCOOTER": "Scooter",
    "OTHERS": "Others",
    "GOLF-CART": "Golf-cart",
    **{f"CLASS-{n}": f"Class {n}" for n in range(1, FHWA_CLASS_MAX + 1)},
}


def _normalize_token(value: str | None) -> str:
    return str(value or "").strip().upper()


def primary_type_token(types: list[str] | None) -> str | None:
    if not types:
        return None
    token = str(types[0] or "").strip().upper()
    return token or None


def _is_ebike_token(token: str) -> bool:
    """E-Bike / Ebike / BT-E-BIKES — not the plain BT Bikes class."""
    compact = "".join(ch for ch in str(token or "").upper() if ch.isalnum())
    if compact.startswith("BT"):
        compact = compact[2:]
    return compact in {"EBIKE", "EBIKES"}


def _is_bike_token(token: str) -> bool:
    if _is_ebike_token(token):
        return False
    t = str(token or "").strip().upper()
    return t in {"BIKE", "BIKES", "BT-BIKES", "BICYCLE", "BICYCLES"} or "BIKE" in t


def _is_fhwa_token(token: str) -> bool:
    return is_fhwa_type_code(token)


def normalize_bt_type_code(raw: str | None) -> str | None:
    """Normalize a folder or token name to dim_vehicle_type.type_code (BT-NEW-NAME)."""
    text_value = str(raw or "").strip()
    if not text_value:
        return None
    upper = text_value.upper()
    body = upper[3:] if upper.startswith("BT-") else upper
    body = collapse_non_alnum_to_dash(body)
    if not body:
        return None
    if body == "TOTAL":
        body = "TOTALS"
    code = f"BT-{body}"
    return code[:_BT_TYPE_CODE_MAX_LEN]


def bt_type_display_name(type_code: str) -> str:
    body = type_code[3:] if type_code.startswith("BT-") else type_code
    return f"BT {body.replace('-', ' ').strip()}"


def derive_bt_register_type_code(*, token: str | None, folder: str | None) -> str | None:
    """Pick the BT-* code to register for an unresolved CSV row."""
    if token and not _is_fhwa_token(token):
        normalized = normalize_bt_type_code(token)
        if normalized:
            return normalized
    if folder:
        return normalize_bt_type_code(folder)
    if token:
        return normalize_bt_type_code(token)
    return None


def register_bt_csv_vehicle_type(
    conn: Connection,
    *,
    type_code: str,
    manual_count_folder: str | None = None,
    legacy_tokens: list[str] | None = None,
    source_system: str = "csv",
    category: str = "auto_discovered",
) -> tuple[str, str]:
    """
    Insert a BT CSV vehicle type when missing. Returns (type_code, vehicle_type_id).
    Safe to call concurrently — uses ON CONFLICT on type_code.
    """
    ensure_vehicle_types_ready(conn)
    code = normalize_bt_type_code(type_code) or type_code
    legacy: list[str] = []
    for value in legacy_tokens or []:
        token = str(value or "").strip().upper()
        if token and token not in legacy and token != code:
            legacy.append(token)
    if manual_count_folder:
        folder_token = str(manual_count_folder).strip().upper()
        if folder_token and folder_token not in legacy:
            legacy.append(folder_token)

    new_id = str(uuid.uuid4())
    inserted = conn.execute(
        text("""
            INSERT INTO dim_vehicle_type (
                vehicle_type_id, type_code, display_name, source_system,
                category, manual_count_folder, legacy_codes, sort_order, is_active
            ) VALUES (
                CAST(:id AS uuid), :type_code, :display_name, :source_system,
                :category, :manual_count_folder,
                CAST(:legacy_codes AS jsonb), :sort_order, true
            )
            ON CONFLICT (type_code) DO NOTHING
            RETURNING vehicle_type_id::text, type_code
        """),
        {
            "id": new_id,
            "type_code": code,
            "display_name": bt_type_display_name(code),
            "source_system": source_system,
            "category": category,
            "manual_count_folder": manual_count_folder,
            "legacy_codes": json_dumps_db(legacy or None),
            "sort_order": _AUTO_DISCOVERED_SORT_ORDER,
        },
    ).fetchone()

    if inserted:
        vehicle_type_id, stored_code = str(inserted[0]), str(inserted[1])
        logger.info(
            "Auto-registered BT vehicle type %s (folder=%s)",
            stored_code,
            manual_count_folder,
        )
        return stored_code, vehicle_type_id

    existing = conn.execute(
        text("""
            SELECT vehicle_type_id::text, type_code, legacy_codes
            FROM dim_vehicle_type
            WHERE type_code = :type_code
            LIMIT 1
        """),
        {"type_code": code},
    ).fetchone()
    if not existing:
        raise RuntimeError(f"Could not register or load vehicle type {code}")

    vehicle_type_id, stored_code, current_legacy = (
        str(existing[0]),
        str(existing[1]),
        existing[2],
    )
    merged_legacy: list[str] = []
    for bucket in (current_legacy, legacy):
        if not bucket:
            continue
        if isinstance(bucket, str):
            try:
                bucket = json.loads(bucket)
            except (TypeError, ValueError):
                bucket = [bucket]
        for value in bucket:
            token = str(value or "").strip().upper()
            if token and token not in merged_legacy and token != stored_code.upper():
                merged_legacy.append(token)

    if merged_legacy != (current_legacy or []):
        conn.execute(
            text("""
                UPDATE dim_vehicle_type
                SET legacy_codes = CAST(:legacy_codes AS jsonb)
                WHERE vehicle_type_id = CAST(:vehicle_type_id AS uuid)
            """),
            {
                "vehicle_type_id": vehicle_type_id,
                "legacy_codes": json_dumps_db(merged_legacy or None),
            },
        )
    return stored_code, vehicle_type_id


def canonicalize_types_for_storage(
    conn: Connection,
    types: list[str] | None,
    *,
    object_name: str | None = None,
) -> list[str] | None:
    """
    Map raw trajectory/CSV type tokens to dim_vehicle_type.type_code values.

    - BIKE / BIKES (legacy) → BT-BIKES only (drop conflicting FHWA motor classes on same row)
    - FHWA1..FHWA15 → unchanged when not a bike row
    """
    if not types:
        return None
    tokens = [str(value).strip().upper() for value in types if str(value or "").strip()]
    if not tokens:
        return None

    resolver = VehicleTypeResolver(conn)

    if any(_is_bike_token(token) for token in tokens):
        canonical, _ = resolver.resolve({"types": ["BIKE"]}, object_name=object_name)
        return list(canonical or ["BT-BIKES"])

    canonical: list[str] = []
    for token in tokens:
        if _is_bike_token(token):
            continue
        resolved, _ = resolver.resolve({"types": [token]}, object_name=object_name)
        if resolved:
            for code in resolved:
                if code not in canonical:
                    canonical.append(code)
        elif token not in canonical:
            canonical.append(token)
    return canonical or None


class VehicleTypeResolver:
    """Load dim_vehicle_type once per CSV plot; O(1) resolve per row."""

    def __init__(self, conn: Connection, *, auto_register_bt_csv: bool = False) -> None:
        self._conn = conn
        self._auto_register_bt_csv = auto_register_bt_csv
        ensure_vehicle_types_ready(conn)
        self._by_token: dict[str, tuple[list[str], str]] = {}
        rows = conn.execute(
            text("""
                SELECT vehicle_type_id::text, type_code, manual_count_folder, legacy_codes
                FROM dim_vehicle_type
                WHERE is_active = true
            """)
        ).fetchall()
        for vehicle_type_id, type_code, folder, legacy_codes in rows:
            entry = ([str(type_code)], str(vehicle_type_id))
            self._by_token[str(type_code).upper()] = entry
            if folder:
                self._by_token[str(folder).upper()] = entry
                key = _FOLDER_TITLE.get(_normalize_token(folder), folder)
                self._by_token[key.upper()] = entry
            if legacy_codes:
                for legacy in legacy_codes:
                    self._by_token[str(legacy).upper()] = entry

        self._default_folder_entry: tuple[list[str], str] | None = None

    def set_default_from_object_name(self, object_name: str) -> None:
        folder = manual_count_folder_from_object_name(object_name)
        if not folder:
            return
        code = csv_type_code_for_folder(folder)
        if code and code.upper() in self._by_token:
            self._default_folder_entry = self._by_token[code.upper()]

    def resolve(
        self,
        row: dict[str, object],
        *,
        object_name: str | None = None,
    ) -> tuple[list[str] | None, str | None]:
        folder = row.get("manual_count_folder") or manual_count_folder_from_object_name(object_name or "")
        types = row.get("types")
        if types is None and folder:
            code = csv_type_code_for_folder(folder)
            if code:
                types = [code]

        token = primary_type_token(types)
        if token and token in self._by_token:
            return self._by_token[token]

        if folder:
            folder_key = _FOLDER_TITLE.get(_normalize_token(folder), folder).upper()
            if folder_key in self._by_token:
                return self._by_token[folder_key]
            code = csv_type_code_for_folder(folder)
            if code and code.upper() in self._by_token:
                return self._by_token[code.upper()]

        if self._default_folder_entry:
            return self._default_folder_entry

        if self._auto_register_bt_csv:
            registered = self._auto_register_bt_csv_type(
                token=token,
                folder=folder,
                legacy_tokens=[str(value) for value in (types or []) if str(value or "").strip()],
            )
            if registered:
                return registered

        return types, None

    def _cache_type_entry(
        self,
        *,
        type_code: str,
        vehicle_type_id: str,
        folder: str | None = None,
        legacy_tokens: list[str] | None = None,
    ) -> tuple[list[str], str]:
        entry = ([type_code], vehicle_type_id)
        self._by_token[type_code.upper()] = entry
        if folder:
            self._by_token[str(folder).upper()] = entry
            folder_key = _FOLDER_TITLE.get(_normalize_token(folder), folder)
            self._by_token[str(folder_key).upper()] = entry
        for legacy in legacy_tokens or []:
            self._by_token[str(legacy).upper()] = entry
        return entry

    def _auto_register_bt_csv_type(
        self,
        *,
        token: str | None,
        folder: str | None,
        legacy_tokens: list[str] | None,
    ) -> tuple[list[str], str] | None:
        type_code = derive_bt_register_type_code(token=token, folder=folder)
        if not type_code or _is_fhwa_token(type_code):
            return None
        stored_code, vehicle_type_id = register_bt_csv_vehicle_type(
            self._conn,
            type_code=type_code,
            manual_count_folder=folder,
            legacy_tokens=legacy_tokens,
        )
        return self._cache_type_entry(
            type_code=stored_code,
            vehicle_type_id=vehicle_type_id,
            folder=folder,
            legacy_tokens=legacy_tokens,
        )


def attach_vehicle_type(
    conn: Connection,
    row: dict[str, object],
    *,
    object_name: str | None = None,
    resolver: VehicleTypeResolver | None = None,
) -> tuple[list[str] | None, str | None]:
    if resolver is not None:
        return resolver.resolve(row, object_name=object_name)
    one_off = VehicleTypeResolver(conn)
    one_off.set_default_from_object_name(object_name or "")
    return one_off.resolve(row, object_name=object_name)
