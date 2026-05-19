"""ALG parity: CSV bikes entry/exit and locations result shape."""

from app.services.alg_parity import (
    apply_manual_count_folder_types,
    bike_entry_exit_from_movement,
    build_locations_result,
    parse_location_index,
    parse_manual_count_location_index,
    prepare_csv_row_for_insert,
    resolve_locations_list_project_code,
)


def test_positive_bikes_nt_maps_to_trj_style_entry_exit():
    row = {
        "movement": "NT",
        "entry_name": "N",
        "exit_name": "T",
        "types": ["BT-BIKES"],
        "payload": {"movement": "NT", "count_value": 2},
    }
    out = prepare_csv_row_for_insert(row)
    assert out["entry_name"] == "1"
    assert out["exit_name"] == "N"


def test_positive_locations_result_matches_alg_shape():
    result = build_locations_result(
        formatted_project_id="26-040072-003",
        target_location_number="003",
        ns_street="Main St",
        ew_street="Oak Ave",
        city="Toronto",
        control="Signal",
        date_value="05/18/2026",
    )
    assert result["project_id"] == "26-040072-003"
    assert result["location_number"] == "003"
    assert result["north_south_street"] == "Main St"
    assert result["street_header_display"] == "Main St & Oak Ave"


def test_negative_peds_row_not_remapped_to_bikes_trj_codes():
    row = {
        "movement": "NEB",
        "entry_name": None,
        "exit_name": None,
        "types": ["BT-PEDS"],
        "payload": {},
    }
    out = prepare_csv_row_for_insert(row)
    assert out["entry_name"] is None
    assert out["exit_name"] is None
    assert out["entry_name"] != "1"


def test_negative_unknown_bike_movement_has_no_mapping():
    assert bike_entry_exit_from_movement("NU") is None


def test_locations_list_uses_upload_path_when_no_batch_project():
    code, warning = resolve_locations_list_project_code(
        "26-130098_Locations_List.xls",
        "moved-from-storage/27-350023/543213",
    )
    assert code == "27-350023"
    assert warning is not None
    assert "26-130098" in warning


def test_locations_list_uses_batch_csv_project_over_filename():
    code, warning = resolve_locations_list_project_code(
        "26-130098_Locations_List.xls",
        "moved-from-storage/27-350023/543213",
        plot_project_code="26-430064",
    )
    assert code == "26-430064"
    assert warning is not None
    assert "26-430064" in warning


def test_csv_uses_filename_project_when_path_differs():
    from app.services.alg_parity import resolve_manual_count_project_code

    code, warning = resolve_manual_count_project_code(
        "26-430064 Cars-001.csv",
        "moved-from-storage/27-350023/543213",
        file_label="CSV",
    )
    assert code == "26-430064"
    assert warning is not None
    assert "26-430064" in warning


def test_cars_folder_csv_gets_bt_cars_types():
    rows = [
        {
            "movement": "NT",
            "types": None,
            "count_value": 5,
            "payload": {"movement": "NT", "count_value": 5},
        }
    ]
    out = apply_manual_count_folder_types(
        rows, "Manual-counts/CSV/Cars/26-430064 Cars-001.csv"
    )
    assert out[0]["types"] == ["BT-CARS"]
    assert out[0]["payload"]["count_type"] == "BT-CARS"


def test_bikes_row_not_overwritten_by_cars_folder():
    rows = [{"movement": "NT", "types": ["BT-BIKES"], "payload": {}}]
    out = apply_manual_count_folder_types(
        rows, "Manual-counts/CSV/Bikes/26-430064 Bikes-001.csv"
    )
    assert out[0]["types"] == ["BT-BIKES"]


def test_buses_csv_movements_get_bt_buses_not_bt_bikes():
    from app.services.alg_parity import csv_count_type, infer_vehicle_types

    vehicle_types = infer_vehicle_types(
        "26-430064 Buses-001.csv",
        {},
        object_name="Manual-counts/Buses/26-430064 Buses-001.csv",
    )
    assert vehicle_types == ["BT-BUSES"]
    assert csv_count_type("NT", vehicle_types) == ["BT-BUSES"]
    assert csv_count_type("NEB", vehicle_types) == ["BT-PEDS"]


def test_parse_manual_count_location_index_from_cars_filename():
    assert parse_manual_count_location_index("26-430064 Cars-001.csv") == "001"


def test_parse_manual_count_location_index_from_peds_filename():
    assert parse_manual_count_location_index("26-430064 Peds_Peds-001.csv") == "001"


def test_parse_manual_count_location_index_from_full_project_token():
    assert parse_manual_count_location_index("26-040072-003.csv") == "003"


def test_parse_manual_count_location_index_from_header():
    assert parse_manual_count_location_index(
        "counts.csv", {"location_code": "12"}
    ) == "012"


def test_parse_location_index_normalizes_single_digit():
    assert parse_location_index("3") == "003"


def test_apply_folder_types_sets_manual_count_folder_on_existing_types():
    rows = [{"movement": "NEB", "types": ["BT-PEDS"], "payload": {}}]
    out = apply_manual_count_folder_types(
        rows, "Manual-counts/Peds/26-430064 Peds_Peds-001.csv"
    )
    assert out[0]["manual_count_folder"] == "PEDS"
