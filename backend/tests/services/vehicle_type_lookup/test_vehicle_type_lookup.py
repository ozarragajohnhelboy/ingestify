"""Vehicle type resolution for CSV plot (folder + BT codes)."""

from unittest.mock import MagicMock, patch

from app.bt.bt_parse import (
    csv_type_code_for_folder,
    manual_count_folder_from_object_name,
)
from app.services.vehicle_type_lookup import (
    VehicleTypeResolver,
    canonicalize_types_for_storage,
    normalize_bt_type_code,
    register_bt_csv_vehicle_type,
)


def test_normalize_bt_type_code_formats_new_name():
    assert normalize_bt_type_code("new name") == "BT-NEW-NAME"
    assert normalize_bt_type_code("BT-CARS") == "BT-CARS"
    assert normalize_bt_type_code("Custom/Vehicle") == "BT-CUSTOM-VEHICLE"


def test_csv_type_codes_derive_from_folder_name():
    # No hardcoded alias table — the folder/token name is normalized as-is into BT-<NAME>.
    assert csv_type_code_for_folder("Cars") == "BT-CARS"
    assert csv_type_code_for_folder("Peds") == "BT-PEDS"
    assert csv_type_code_for_folder("Bikes") == "BT-BIKES"
    assert csv_type_code_for_folder("TTST") == "BT-TTST"


def test_manual_count_folder_from_peds_path():
    # Filename token ("Peds_Peds") is authoritative over the path folder ("Peds").
    folder = manual_count_folder_from_object_name("Manual-counts/Peds/26-430064 Peds_Peds-001.csv")
    assert folder == "PEDS-PEDS"
    assert csv_type_code_for_folder(folder) == "BT-PEDS-PEDS"


def _fetchone_result(value):
    result = MagicMock()
    result.fetchone.return_value = value
    return result


@patch("app.services.vehicle_type_lookup.ensure_vehicle_types_ready", return_value=0)
def test_resolver_canonicalizes_from_folder(_mock_ready):
    conn = MagicMock()
    load_result = MagicMock()
    load_result.fetchall.return_value = [
        ("vt-uuid-cars", "BT-CARS", "Cars", ["CARS"]),
        ("vt-uuid-buses", "BT-BUSES", "Buses", ["BUSES"]),
    ]
    conn.execute.return_value = load_result

    resolver = VehicleTypeResolver(conn)
    resolver.set_default_from_object_name("Manual-counts/Cars/26-430064 Cars-001.csv")

    row = {"movement": "NT", "types": ["BT-CARS"], "payload": {}}
    types, vehicle_type_id = resolver.resolve(
        row, object_name="Manual-counts/Cars/26-430064 Cars-001.csv"
    )

    assert types == ["BT-CARS"]
    assert vehicle_type_id == "vt-uuid-cars"


@patch("app.services.vehicle_type_lookup.ensure_vehicle_types_ready", return_value=0)
def test_canonicalize_bike_drops_fhwa(_mock_ready):
    conn = MagicMock()
    load_result = MagicMock()
    load_result.fetchall.return_value = [
        ("vt-bikes", "BT-BIKES", "Bikes", ["BIKES", "BIKE"]),
        ("vt-fhwa1", "FHWA1", None, ["FHWA1"]),
    ]
    conn.execute.return_value = load_result

    out = canonicalize_types_for_storage(conn, ["BIKE", "FHWA1"])
    assert out == ["BT-BIKES"]


@patch("app.services.vehicle_type_lookup.ensure_vehicle_types_ready", return_value=0)
def test_canonicalize_fhwa_only(_mock_ready):
    conn = MagicMock()
    load_result = MagicMock()
    load_result.fetchall.return_value = [
        ("vt-fhwa2", "FHWA2", None, ["FHWA2"]),
    ]
    conn.execute.return_value = load_result

    out = canonicalize_types_for_storage(conn, ["FHWA2"])
    assert out == ["FHWA2"]


@patch("app.services.vehicle_type_lookup.ensure_vehicle_types_ready", return_value=0)
def test_resolver_auto_registers_unknown_bt_csv_type(_mock_ready):
    conn = MagicMock()
    load_result = MagicMock()
    load_result.fetchall.return_value = [
        ("vt-uuid-cars", "BT-CARS", "Cars", ["CARS"]),
    ]
    insert_result = MagicMock()
    insert_result.fetchone.return_value = ("vt-new", "BT-NEW-VEHICLE")
    conn.execute.side_effect = [load_result, insert_result]

    resolver = VehicleTypeResolver(conn, auto_register_bt_csv=True)
    types, vehicle_type_id = resolver.resolve(
        {"types": ["BT-NEW-VEHICLE"], "movement": "NT"},
        object_name="Manual-counts/New-Vehicle/26-430064.csv",
    )

    assert types == ["BT-NEW-VEHICLE"]
    assert vehicle_type_id == "vt-new"
    assert conn.execute.call_count == 2


@patch("app.services.vehicle_type_lookup.ensure_vehicle_types_ready", return_value=0)
def test_resolver_without_auto_register_keeps_null_vehicle_type_id(_mock_ready):
    conn = MagicMock()
    load_result = MagicMock()
    load_result.fetchall.return_value = []
    conn.execute.return_value = load_result

    resolver = VehicleTypeResolver(conn, auto_register_bt_csv=False)
    types, vehicle_type_id = resolver.resolve(
        {"types": ["BT-UNKNOWN"], "movement": "NT"},
        object_name="Manual-counts/Unknown/26-430064.csv",
    )

    assert types == ["BT-UNKNOWN"]
    assert vehicle_type_id is None
    assert conn.execute.call_count == 1


@patch("app.services.vehicle_type_lookup.ensure_vehicle_types_ready", return_value=0)
def test_resolver_auto_registers_single_unit_from_filename(_mock_ready):
    conn = MagicMock()
    load_result = MagicMock()
    load_result.fetchall.return_value = [
        ("vt-uuid-cars", "BT-CARS", "Cars", ["CARS"]),
    ]
    insert_result = MagicMock()
    insert_result.fetchone.return_value = ("vt-single-unit", "BT-SINGLE-UNIT")
    conn.execute.side_effect = [load_result, insert_result]

    resolver = VehicleTypeResolver(conn, auto_register_bt_csv=True)
    resolver.set_default_from_object_name("26-450017 Single unit-001.csv")
    types, vehicle_type_id = resolver.resolve(
        {"types": ["BT-SINGLE-UNIT"], "movement": "NT"},
        object_name="26-450017 Single unit-001.csv",
    )

    assert types == ["BT-SINGLE-UNIT"]
    assert vehicle_type_id == "vt-single-unit"


@patch("app.services.vehicle_type_lookup.ensure_vehicle_types_ready", return_value=0)
def test_register_bt_csv_vehicle_type_inserts_bt_prefix(_mock_ready):
    conn = MagicMock()
    insert_result = MagicMock()
    insert_result.fetchone.return_value = ("vt-1", "BT-MICRO-MOBILE")
    conn.execute.return_value = insert_result

    code, vehicle_type_id = register_bt_csv_vehicle_type(
        conn,
        type_code="micro mobile",
        manual_count_folder="Micro-mobile",
        legacy_tokens=["MICRO-MOBILE"],
    )

    assert code == "BT-MICRO-MOBILE"
    assert vehicle_type_id == "vt-1"
