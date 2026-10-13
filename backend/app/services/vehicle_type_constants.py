"""dim_vehicle_type seed rows (ALG vehicle_type_store parity). No DB imports."""

from __future__ import annotations

import re

from app.text_chars import alnum_only_upper

# NYS regular class channel workbooks include Class 1..Class 15.
FHWA_CLASS_MAX = 15

_TRJ_SEED: list[dict] = [
    {
        "type_code": f"FHWA{n}",
        "display_name": f"FHWA Class {n}",
        "source_system": "trj",
        "category": "motor_vehicle",
        "fhwa_number": n,
        "legacy_codes": [f"FHWA{n}"],
        "sort_order": n,
    }
    for n in range(1, FHWA_CLASS_MAX + 1)
]

_CSV_BT_SEED: list[dict] = [
    {
        "type_code": "BT-CARS",
        "display_name": "BT Cars",
        "source_system": "csv",
        "category": "aggregate",
        "manual_count_folder": "Cars",
        "legacy_codes": ["CARS"],
        "sort_order": 100,
    },
    {
        "type_code": "BT-BIKES",
        "display_name": "BT Bikes",
        "source_system": "csv",
        "category": "bike",
        "manual_count_folder": "Bikes",
        "legacy_codes": ["BIKES", "BIKE", "BICYCLE", "BICYCLES"],
        "sort_order": 101,
    },
    {
        "type_code": "BT-E-BIKES",
        "display_name": "BT E-Bikes",
        "source_system": "csv",
        "category": "bike",
        "manual_count_folder": "E-Bikes",
        "legacy_codes": ["E-BIKES", "E-BIKE", "EBIKES", "EBIKE", "E BIKE", "E BIKES"],
        "sort_order": 108,
    },
    {
        "type_code": "BT-PEDS",
        "display_name": "BT Pedestrians",
        "source_system": "csv",
        "category": "pedestrian",
        "manual_count_folder": "Peds",
        "legacy_codes": ["PEDS", "PED"],
        "sort_order": 102,
    },
    {
        "type_code": "BT-TRUCKS",
        "display_name": "BT Trucks",
        "source_system": "csv",
        "category": "truck",
        "manual_count_folder": "Trucks",
        "legacy_codes": ["TRUCKS", "TRUCK"],
        "sort_order": 103,
    },
    {
        "type_code": "BT-HT",
        "display_name": "BT HT",
        "source_system": "csv",
        "category": "truck",
        "manual_count_folder": "HT",
        "legacy_codes": ["HT", "HEAVY TRUCK", "HEAVY-TRUCK"],
        "sort_order": 107,
    },
    {
        "type_code": "BT-MOTORCYCLE",
        "display_name": "BT Motorcycle",
        "source_system": "csv",
        "category": "motor_vehicle",
        "manual_count_folder": "Motorcycle",
        "legacy_codes": ["MOTORCYCLE", "MOTORCYCLES", "MC"],
        "sort_order": 109,
    },
    {
        "type_code": "BT-TOTAL-TRUCKS",
        "display_name": "BT Total Trucks",
        "source_system": "csv",
        "category": "truck",
        "manual_count_folder": "Total Trucks",
        "legacy_codes": ["TOTAL-TRUCKS", "TOTAL TRUCKS", "TOTAL TRUCK", "TOTAL-TRUCK"],
        "sort_order": 210,
    },
    {
        "type_code": "BT-BUSES",
        "display_name": "BT Buses",
        "source_system": "csv",
        "category": "bus",
        "manual_count_folder": "Buses",
        "legacy_codes": ["BUSES", "BUS"],
        "sort_order": 104,
    },
    {
        "type_code": "BT-DUALS",
        "display_name": "BT Duals",
        "source_system": "csv",
        "category": "truck",
        "manual_count_folder": "Duals",
        "legacy_codes": ["DUALS", "DUAL"],
        "sort_order": 105,
    },
    {
        "type_code": "BT-TTST",
        "display_name": "BT TTST",
        "source_system": "csv",
        "category": "truck",
        "manual_count_folder": "TTST",
        "legacy_codes": ["TTST"],
        "sort_order": 106,
    },
    *[
        {
            "type_code": f"BT-CLASS-{n:02d}",
            "display_name": f"BT Class {n}",
            "source_system": "csv",
            "category": "motor_vehicle",
            "fhwa_number": n,
            "manual_count_folder": f"Class {n}",
            "legacy_codes": [f"BT-CLASS-{n}", f"BT-CLASS-{n:02d}", f"CLASS-{n}"],
            "sort_order": 110 + n,
        }
        for n in range(1, FHWA_CLASS_MAX + 1)
    ],
    {
        "type_code": "BT-TOTALS",
        "display_name": "BT Totals",
        "source_system": "csv",
        "category": "aggregate",
        "manual_count_folder": "Totals",
        "legacy_codes": ["BT-TOTALS", "TOTALS", "TOTAL"],
        "sort_order": 200,
    },
    {
        "type_code": "BT-RTOR",
        "display_name": "BT RTOR",
        "source_system": "csv",
        "category": "motor_vehicle",
        "manual_count_folder": "RTOR",
        "legacy_codes": ["RTOR"],
        "sort_order": 201,
    },
    {
        "type_code": "BT-C-E-SCOOTER",
        "display_name": "BT C-E-Scooter",
        "source_system": "csv",
        "category": "micro_mobility",
        "manual_count_folder": "C-E-scooter",
        "legacy_codes": ["C-E-SCOOTER", "CE-SCOOTER", "CESCOOTER"],
        "sort_order": 202,
    },
    {
        "type_code": "BT-C-SCOOTER",
        "display_name": "BT C-Scooter",
        "source_system": "csv",
        "category": "micro_mobility",
        "manual_count_folder": "C-scooter",
        "legacy_codes": ["C-SCOOTER", "CSCOOTER"],
        "sort_order": 203,
    },
    {
        "type_code": "BT-E-SCOOTER",
        "display_name": "BT E-Scooter",
        "source_system": "csv",
        "category": "micro_mobility",
        "manual_count_folder": "E-scooter",
        "legacy_codes": ["E-SCOOTER", "ESCOOTER"],
        "sort_order": 204,
    },
    {
        "type_code": "BT-SCOOTER",
        "display_name": "BT Scooter",
        "source_system": "csv",
        "category": "micro_mobility",
        "manual_count_folder": "Scooter",
        "legacy_codes": ["SCOOTER"],
        "sort_order": 205,
    },
    {
        "type_code": "BT-OTHERS",
        "display_name": "BT Others",
        "source_system": "csv",
        "category": "other",
        "manual_count_folder": "Others",
        "legacy_codes": ["OTHERS", "OTHER"],
        "sort_order": 206,
    },
    {
        "type_code": "BT-GOLF-CART",
        "display_name": "BT Golf Cart",
        "source_system": "csv",
        "category": "micro_mobility",
        "manual_count_folder": "Golf-cart",
        "legacy_codes": ["GOLF-CART", "GOLFCART", "GOLF CART"],
        "sort_order": 207,
    },
]

_AUTO_DISCOVERED_BT: list[tuple[str, str, str, list[str]]] = [
    ("BT-AUTO", "BT AUTO", "AUTO", ["AUTO"]),
    ("BT-CV", "BT CV", "CV", ["CV"]),
    ("BT-MT", "BT MT", "MT", ["MT"]),
    ("BT-OTHER-BUSES", "BT OTHER BUSES", "OTHER-BUSES", ["OTHER-BUSES"]),
    ("BT-SCHOOL-BUSES", "BT SCHOOL BUSES", "SCHOOL-BUSES", ["SCHOOL-BUSES"]),
    ("BT-TAXI", "BT TAXI", "TAXI", ["TAXI"]),
    ("BT-BOBTAIL", "BT BOBTAIL", "BOBTAIL", ["BOBTAIL"]),
    ("BT-DELIVERY-VEHICLE", "BT DELIVERY VEHICLE", "DELIVERY-VEHICLE", ["DELIVERY-VEHICLE"]),
    ("BT-EQUIPMENT-BIKE", "BT EQUIPMENT BIKE", "EQUIPMENT-BIKE", ["EQUIPMENT-BIKE"]),
    ("BT-FORK-LIFT-TOW", "BT FORK LIFT TOW", "FORK-LIFT-TOW", ["FORK-LIFT-TOW"]),
    ("BT-FORK-LIFT", "BT FORK LIFT", "FORK-LIFT", ["FORK-LIFT"]),
    ("BT-LT", "BT LT", "LT", ["LT"]),
    ("BT-OTHER-TRUCK", "BT OTHER TRUCK", "OTHER-TRUCK", ["OTHER-TRUCK"]),
    ("BT-SPV", "BT SPV", "SPV", ["SPV"]),
    ("BT-SSWV", "BT SSWV", "SSWV", ["SSWV"]),
    ("BT-SST", "BT SST", "SST", ["SST"]),
    ("BT-STV", "BT STV", "STV", ["STV"]),
    ("BT-SUV", "BT SUV", "SUV", ["SUV"]),
    ("BT-TV", "BT TV", "TV", ["TV"]),
    ("BT-VANS", "BT VANS", "VANS", ["VANS"]),
    ("BT-YD", "BT YD", "YD", ["YD"]),
    ("BT-YDT", "BT YDT", "YDT", ["YDT"]),
    ("BT-PEDS-PEDS", "BT PEDS PEDS", "PEDS-PEDS", ["PEDS-PEDS"]),
    ("BT-MIDBLOCK", "BT MIDBLOCK", "MIDBLOCK", ["MIDBLOCK"]),
    ("BT-COMBO-UNIT", "BT COMBO UNIT", "COMBO-UNIT", ["COMBO-UNIT"]),
    ("BT-SINGLE-UNIT", "BT SINGLE UNIT", "SINGLE-UNIT", ["SINGLE-UNIT"]),
]

_CSV_BT_SEED.extend(
    {
        "type_code": code,
        "display_name": display,
        "source_system": "csv",
        "category": "auto_discovered",
        "manual_count_folder": folder,
        "legacy_codes": legacy,
        "sort_order": 300 + idx,
    }
    for idx, (code, display, folder, legacy) in enumerate(_AUTO_DISCOVERED_BT)
)

VEHICLE_TYPE_SEED: list[dict] = _TRJ_SEED + _CSV_BT_SEED

_SHEET_PREFIX_RE = re.compile(r"^(?:data|total)(?:\s*[-–—:]\s*|\s+)", re.I)
_PAREN_RE = re.compile(r"\([^)]*\)")


def is_fhwa_type_code(token: str | None) -> bool:
    """True for seeded FHWA type codes (FHWA1..FHWA15), including NYS Class 14 and 15."""
    match = re.fullmatch(r"FHWA(\d{1,2})", str(token or "").strip().upper())
    if not match:
        return False
    return 1 <= int(match.group(1)) <= FHWA_CLASS_MAX


def _norm_type_key(value: str | None) -> str:
    return alnum_only_upper(value)


def _bt_alias_to_type_code() -> dict[str, str]:
    """Normalized alias → type_code (longest match wins at lookup time)."""
    mapping: dict[str, str] = {}
    for row in _CSV_BT_SEED:
        code = str(row["type_code"])
        aliases = [code, str(row.get("manual_count_folder") or "")]
        aliases.extend(str(x) for x in (row.get("legacy_codes") or []))
        for alias in aliases:
            key = _norm_type_key(alias)
            if key:
                mapping.setdefault(key, code)
    # Common worksheet wording not always in legacy_codes.
    mapping.setdefault(_norm_type_key("Pedestrians"), "BT-PEDS")
    mapping.setdefault(_norm_type_key("Pedestrian"), "BT-PEDS")
    # NYCDOT bikes sheets count Ebike in its own columns. Those must not roll into BT-BIKES.
    mapping[_norm_type_key("E Bike")] = "BT-E-BIKES"
    mapping[_norm_type_key("Ebike")] = "BT-E-BIKES"
    mapping[_norm_type_key("E-Bikes")] = "BT-E-BIKES"
    mapping[_norm_type_key("Ebikes")] = "BT-E-BIKES"
    mapping.setdefault(_norm_type_key("Motorized Scooter"), "BT-SCOOTER")
    mapping.setdefault(_norm_type_key("Non-Motorized Scooter"), "BT-SCOOTER")
    mapping.setdefault(_norm_type_key("Non Motorized Scooter"), "BT-SCOOTER")
    mapping.setdefault(_norm_type_key("E Scooter"), "BT-E-SCOOTER")
    # NYC / contract deliverable class column labels (non-FHWA schemes).
    mapping.setdefault(_norm_type_key("Car"), "BT-CARS")
    mapping.setdefault(_norm_type_key("Autos"), "BT-AUTO")
    mapping.setdefault(_norm_type_key("Taxi"), "BT-TAXI")
    mapping.setdefault(_norm_type_key("Commercial Vehicle"), "BT-CV")
    mapping.setdefault(_norm_type_key("Medium Truck"), "BT-MT")
    mapping.setdefault(_norm_type_key("School Bus"), "BT-SCHOOL-BUSES")
    mapping.setdefault(_norm_type_key("Other Bus"), "BT-OTHER-BUSES")
    return mapping


_BT_ALIAS_TO_TYPE_CODE = _bt_alias_to_type_code()


def vehicle_type_code_from_label(label: str | None) -> str | None:
    """Map a deliverable cell/class label (Auto, Pedestrian, Bike, …) to a seeded type_code."""
    key = _norm_type_key(label)
    if not key:
        return None
    return _BT_ALIAS_TO_TYPE_CODE.get(key)


_NON_COUNT_SHEET_RE = re.compile(
    r"(?:^|\b)(?:peak|summary|instruction|instructions|headers|notes)(?:\b|$)|%",
    re.I,
)


def _match_bt_alias(haystack: str, *, allow_short_exact: bool = True) -> str | None:
    """Longest alias contained in haystack; short tokens (HT, CV) need exact match."""
    if not haystack:
        return None
    best_code: str | None = None
    best_len = 0
    for alias_key, code in _BT_ALIAS_TO_TYPE_CODE.items():
        if not alias_key:
            continue
        if len(alias_key) < 3:
            if allow_short_exact and alias_key == haystack and best_len < len(alias_key):
                best_code = code
                best_len = len(alias_key)
            continue
        if alias_key in haystack and len(alias_key) > best_len:
            best_code = code
            best_len = len(alias_key)
    return best_code


def vehicle_type_code_from_worksheet(sheet_name: str | None) -> str | None:
    """Map sheet titles like 'Data - Bikes' / 'Pedestrian' to a seeded BT type_code.

    Prefers Data-/Total- tabs (ALG multi-class workbooks). Also accepts bare mode
    tabs used by Dallas-style peds/bikes deliverables (Pedestrian, Bikes,
    Motorized Scooter (XWALK), …). Non-count sheets (Peak Summary, HT%, …) stay None.
    """
    raw = str(sheet_name or "").strip()
    if not raw:
        return None

    has_data_total_prefix = bool(_SHEET_PREFIX_RE.match(raw))
    if not has_data_total_prefix and _NON_COUNT_SHEET_RE.search(raw):
        return None

    remainder = raw
    if has_data_total_prefix:
        once = _SHEET_PREFIX_RE.sub("", raw, count=1).strip()
        once_key = _norm_type_key(once)
        # "Data - Total Trucks" is its own class. Further stripping would
        # reduce it to "Trucks" (BT-TRUCKS) instead of BT-TOTAL-TRUCKS.
        if once_key and once_key in _BT_ALIAS_TO_TYPE_CODE:
            return _BT_ALIAS_TO_TYPE_CODE[once_key]
        for _ in range(3):
            updated = _SHEET_PREFIX_RE.sub("", remainder, count=1).strip()
            if updated == remainder:
                break
            remainder = updated
        if not remainder:
            return None

    candidates = [remainder, _PAREN_RE.sub("", remainder).strip(), raw]
    for candidate in candidates:
        key = _norm_type_key(candidate)
        if key and key in _BT_ALIAS_TO_TYPE_CODE:
            return _BT_ALIAS_TO_TYPE_CODE[key]

    haystack = _norm_type_key(_PAREN_RE.sub("", remainder).strip() or remainder)
    return _match_bt_alias(haystack, allow_short_exact=has_data_total_prefix)
