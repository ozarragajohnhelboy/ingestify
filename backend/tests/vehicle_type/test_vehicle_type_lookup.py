"""Vehicle type resolution for CSV plot (folder + BT codes)."""

from unittest.mock import MagicMock, patch

from app.services.alg_parity import (
    csv_type_code_for_folder,
    manual_count_folder_from_object_name,
)
from app.services.vehicle_type_lookup import VehicleTypeResolver, canonicalize_types_for_storage


def test_csv_type_codes_match_alg_folders():
    assert csv_type_code_for_folder("Cars") == "BT-CARS"
    assert csv_type_code_for_folder("Peds") == "BT-PEDS"
    assert csv_type_code_for_folder("Bikes") == "BT-BIKES"
    assert csv_type_code_for_folder("TTST") == "BT-TTST"


def test_manual_count_folder_from_peds_path():
    folder = manual_count_folder_from_object_name("Manual-counts/Peds/26-430064 Peds_Peds-001.csv")
    assert folder == "PEDS"
    assert csv_type_code_for_folder(folder) == "BT-PEDS"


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
