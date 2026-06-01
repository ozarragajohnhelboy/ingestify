"""
Resolve dim_vehicle_type for tbl_job_trans rows (ALG attach_vehicle_type parity).
Uses an in-memory cache per plot batch to avoid thousands of DB round-trips.
"""
from __future__ import annotations

import re
from typing import Any

from sqlalchemy import text

from app.services.alg_parity import (
    csv_type_code_for_folder,
    manual_count_folder_from_object_name,
)
from app.services.vehicle_type_seed import ensure_vehicle_types_ready

_FOLDER_TITLE = {
    "CARS": "Cars",
    "BIKES": "Bikes",
    "PEDS": "Peds",
    "TRUCKS": "Trucks",
    "HT": "Trucks",
    "BUSES": "Buses",
    "DUALS": "Duals",
    "TTST": "TTST",
    "TOTALS": "Totals",
    "RTOR": "RTOR",
    "C-E-SCOOTER": "C-E-scooter",
    "C-SCOOTER": "C-scooter",
    "E-SCOOTER": "E-scooter",
    "SCOOTER": "Scooter",
    "OTHERS": "Others",
    "GOLF-CART": "Golf-cart",
    **{f"CLASS-{n}": f"Class {n}" for n in range(1, 14)},
}


def _normalize_token(value: str | None) -> str:
    return str(value or "").strip().upper()


def primary_type_token(types: list | None) -> str | None:
    if not types:
        return None
    token = str(types[0] or "").strip().upper()
    return token or None


def _is_bike_token(token: str) -> bool:
    t = str(token or "").strip().upper()
    return t in {"BIKE", "BIKES", "BT-BIKES", "BICYCLE", "BICYCLES"} or "BIKE" in t


def _is_fhwa_token(token: str) -> bool:
    return bool(re.fullmatch(r"FHWA(?:[1-9]|1[0-3])", str(token or "").strip().upper()))


def canonicalize_types_for_storage(
    conn: Any,
    types: list | None,
    *,
    object_name: str | None = None,
) -> list[str] | None:
    """
    Map raw trajectory/CSV type tokens to dim_vehicle_type.type_code values.

    - BIKE / BIKES (legacy) → BT-BIKES only (drop conflicting FHWA motor classes on same row)
    - FHWA1..FHWA13 → unchanged when not a bike row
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

    def __init__(self, conn: Any) -> None:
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
        row: dict,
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

        return types, None


def attach_vehicle_type(
    conn: Any,
    row: dict,
    *,
    object_name: str | None = None,
    resolver: VehicleTypeResolver | None = None,
) -> tuple[list[str] | None, str | None]:
    if resolver is not None:
        return resolver.resolve(row, object_name=object_name)
    one_off = VehicleTypeResolver(conn)
    one_off.set_default_from_object_name(object_name or "")
    return one_off.resolve(row, object_name=object_name)
