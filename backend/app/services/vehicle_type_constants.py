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

VEHICLE_TYPE_SEED: list[dict] = _TRJ_SEED
