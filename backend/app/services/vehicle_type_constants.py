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

# BT manual-count (CSV) vehicle types are no longer pre-seeded with a fixed name list —
# they are auto-registered on upload from whatever valid CSV filename/folder was actually
# uploaded (see VehicleTypeResolver._auto_register_bt_csv_type / derive_bt_register_type_code).
VEHICLE_TYPE_SEED: list[dict] = _TRJ_SEED
