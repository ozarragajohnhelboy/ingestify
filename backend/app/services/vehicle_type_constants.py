"""dim_vehicle_type seed rows (ALG vehicle_type_store parity). No DB imports."""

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
    for n in range(1, 14)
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
        "legacy_codes": ["BIKES", "BIKE"],
        "sort_order": 101,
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
        for n in range(1, 14)
    ],
    {
        "type_code": "BT-TOTALS",
        "display_name": "BT Totals",
        "source_system": "csv",
        "category": "aggregate",
        "legacy_codes": ["BT-TOTALS", "TOTALS", "TOTAL"],
        "sort_order": 200,
    },
]

VEHICLE_TYPE_SEED: list[dict] = _TRJ_SEED + _CSV_BT_SEED
