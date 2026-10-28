"""ALG parity: CSV bikes entry/exit and locations result shape."""

from pathlib import Path

from app.bt.bt_parse import (
    LOCATION_MOVEMENT_COLUMNS,
    apply_manual_count_folder_types,
    bike_entry_exit_from_movement,
    build_locations_result,
    csv_type_code_for_folder,
    infer_vehicle_types,
    locations_dim_loc_payload,
    locations_result_to_dim_loc_fields,
    locations_result_payload,
    manual_count_folder_from_object_name,
    parse_location_index,
    parse_locations_list_bytes,
    parse_locations_list_location_number,
    parse_manual_count_location_index,
    parse_vehicle_type_token_from_filename,
    prepare_csv_row_for_insert,
    resolve_locations_list_project_code,
)


def test_positive_bikes_nt_maps_to_alg_compass_entry_exit():
    """Parse may set N/T from header split; insert replaces with S/N for bikes (ALG parity)."""
    row = {
        "movement": "NT",
        "entry_name": "N",
        "exit_name": "T",
        "types": ["BT-BIKES"],
        "payload": {"movement": "NT", "count_value": 2},
    }
    out = prepare_csv_row_for_insert(row)
    assert out["movement"] == "NT"
    assert out["entry_name"] == "S"
    assert out["exit_name"] == "N"


def test_bikes_compass_from_manual_counts_bikes_path_without_types():
    row = {
        "movement": "NT",
        "entry_name": "N",
        "exit_name": "T",
        "types": ["BT-CARS"],
        "payload": {},
    }
    out = prepare_csv_row_for_insert(
        row,
        object_name="26-430064/Manual-counts/Bikes/26-430064 Bikes-001.csv",
    )
    assert out["entry_name"] == "S"
    assert out["exit_name"] == "N"


def test_bikes_compass_applied_when_resolved_types_passed():
    """DB plot resolves vehicle type before insert; bikes remap must still run."""
    row = {
        "movement": "NT",
        "entry_name": "N",
        "exit_name": "T",
        "types": None,
        "manual_count_folder": "BIKES",
        "payload": {},
    }
    out = prepare_csv_row_for_insert(row, resolved_types=["BT-BIKES"])
    assert out["entry_name"] == "S"
    assert out["exit_name"] == "N"


def test_cars_row_gets_tmc_compass_entry_exit():
    row = {
        "movement": "NT",
        "entry_name": "N",
        "exit_name": "T",
        "types": ["BT-CARS"],
        "payload": {},
    }
    out = prepare_csv_row_for_insert(row)
    assert out["movement"] == "NT"
    assert out["entry_name"] == "S"
    assert out["exit_name"] == "N"


def test_buses_row_gets_tmc_compass_entry_exit():
    row = {
        "movement": "ST",
        "entry_name": "S",
        "exit_name": "T",
        "types": ["BT-BUSES"],
        "payload": {},
    }
    out = prepare_csv_row_for_insert(row)
    assert out["entry_name"] == "N"
    assert out["exit_name"] == "S"


def test_u_turn_movements_get_same_compass_leg_entry_exit():
    for movement, leg in (("NU", "N"), ("SU", "S"), ("EU", "E"), ("WU", "W")):
        row = {
            "movement": movement,
            "entry_name": leg,
            "exit_name": "U",
            "types": ["BT-CARS"],
            "payload": {},
        }
        out = prepare_csv_row_for_insert(row)
        assert out["entry_name"] == leg
        assert out["exit_name"] == leg


def test_peds_movement_keeps_parse_entry_exit_not_tmc_compass():
    row = {
        "movement": "ESB",
        "entry_name": "E",
        "exit_name": "B",
        "types": ["BT-PEDS"],
        "payload": {},
    }
    out = prepare_csv_row_for_insert(row)
    assert out["entry_name"] == "E"
    assert out["exit_name"] == "B"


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


def test_negative_peds_row_not_remapped_to_bikes_compass_codes():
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
    assert out["entry_name"] not in ("1", "S")


def test_negative_unknown_movement_has_no_mapping():
    assert bike_entry_exit_from_movement("XX") is None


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
    from app.bt.bt_parse import resolve_manual_count_project_code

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
    from app.bt.bt_parse import csv_count_type, infer_vehicle_types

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


def test_parse_manual_count_filename_with_unbounded_numeric_location_id():
    filename = "26-360037 Auto-123456789012.csv"
    assert parse_vehicle_type_token_from_filename(filename) == "Auto"
    assert parse_manual_count_location_index(filename) == "123456789012"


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


def test_parse_locations_list_location_number_from_full_project_token():
    assert parse_locations_list_location_number("26-470119-001") == "001"
    assert parse_locations_list_location_number("26-470119-012") == "012"


def test_locations_dim_loc_payload_includes_movements():
    result = build_locations_result(
        formatted_project_id="26-470119-001",
        target_location_number="001",
        ns_street="Main",
        ew_street="Oak",
        city="Dallas",
        control="Signal",
        date_value="05/19/2026",
        movements={"NT": 5, "ST": 0},
        custom_id="1C",
        study_times="7-9",
    )
    payload = locations_dim_loc_payload(result, source_file="list.xlsx")
    assert payload["location_index"] == "001"
    assert payload["movements"]["NT"] == 5
    assert payload["custom_id"] == "1C"
    assert payload["source_file"] == "list.xlsx"


def test_locations_result_payload_includes_movements_and_metadata():
    result = build_locations_result(
        formatted_project_id="26-470119-001",
        target_location_number="001",
        ns_street="A",
        ew_street="B",
        city="Dallas",
        control="",
        date_value="",
        movements={"NL": 1},
        sheet_metadata={"city": "Dallas", "company": "City of Dallas"},
    )
    detail = locations_result_payload(result)
    assert detail["movements"]["NL"] == 1
    assert detail["sheet_metadata"]["company"] == "City of Dallas"


def test_locations_list_county_from_sheet_metadata():
    result = build_locations_result(
        formatted_project_id="26-470119-001",
        target_location_number="001",
        ns_street="Main",
        ew_street="Oak",
        city="Dallas",
        county="Texas",
        control="",
        date_value="",
        sheet_metadata={"county": "Texas", "city": "Dallas"},
    )
    fields = locations_result_to_dim_loc_fields(result)
    assert fields["loc_county"] == "Texas"


def test_parse_sample_locations_list_xlsx_headers_and_movements():
    sample = Path(__file__).resolve().parents[3] / "26-470119 Locations List.xlsx"
    if not sample.is_file():
        return
    rows = parse_locations_list_bytes(sample.read_bytes(), sample.name, "26-470119")
    assert len(rows) >= 1
    if len(rows) >= 2:
        indexes = {row["location_number"] for row in rows}
        assert len(indexes) == len(rows), "each parsed row should have a distinct location number"
    first = rows[0]
    assert first["project_id"] == "26-470119-001"
    assert first["location_number"] == "001"
    assert first["custom_id"] == "1C"
    assert set(first["movements"].keys()) == set(LOCATION_MOVEMENT_COLUMNS)
    assert first["sheet_metadata"].get("city") == "Dallas"
    assert first.get("county") == "Texas"
    assert locations_result_to_dim_loc_fields(first).get("loc_county") == "Texas"


def test_apply_folder_types_sets_manual_count_folder_on_existing_types():
    # Filename token ("Peds_Peds") is authoritative over the path folder ("Peds").
    rows = [{"movement": "NEB", "types": ["BT-PEDS"], "payload": {}}]
    out = apply_manual_count_folder_types(
        rows, "Manual-counts/Peds/26-430064 Peds_Peds-001.csv"
    )
    assert out[0]["manual_count_folder"] == "PEDS-PEDS"


def test_ht_filename_adopts_ht_token_over_path_folder():
    # No hardcoded HT→Trucks alias — the filename's own "HT" token wins, even though
    # the file sits in a "Trucks" path folder.
    path = "moved-from-storage/26-360050/001/Manual-counts/Trucks/26-430064 HT-001.csv"
    assert manual_count_folder_from_object_name(path) == "HT"
    assert infer_vehicle_types("26-430064 HT-001.csv", {}, object_name=path) == ["BT-HT"]
    rows = apply_manual_count_folder_types(
        [{"movement": "NT", "types": None, "payload": {}}],
        path,
    )
    assert rows[0]["types"] == ["BT-HT"]
    assert rows[0]["manual_count_folder"] == "HT"


def test_ht_token_in_filename_without_folder_in_path():
    assert manual_count_folder_from_object_name("26-430064 HT-001.csv") == "HT"
    assert infer_vehicle_types("26-430064 HT-001.csv", {}) == ["BT-HT"]


def test_golf_cart_filename_maps_to_golf_cart_folder_and_bt_golf_cart():
    path = "moved-from-storage/26-360050/001/Manual-counts/Golf-cart/26-430064 Golf-cart-001.csv"
    assert manual_count_folder_from_object_name(path) == "GOLF-CART"
    assert infer_vehicle_types("26-430064 Golf-cart-001.csv", {}, object_name=path) == [
        "BT-GOLF-CART"
    ]


def test_single_unit_filename_maps_to_dynamic_bt_type():
    filename = "26-450017 Single unit-001.csv"
    assert parse_vehicle_type_token_from_filename(filename) == "Single unit"
    assert manual_count_folder_from_object_name(filename) == "SINGLE-UNIT"
    assert infer_vehicle_types(filename, {}) == ["BT-SINGLE-UNIT"]
    assert csv_type_code_for_folder("SINGLE-UNIT") == "BT-SINGLE-UNIT"


def test_single_unit_filename_with_gcs_suffix():
    filename = "26-450017 Single unit-001(2).csv"
    assert parse_vehicle_type_token_from_filename(filename) == "Single unit"
    assert infer_vehicle_types(filename, {}) == ["BT-SINGLE-UNIT"]


def test_project_location_only_filename_has_no_type_token():
    assert parse_vehicle_type_token_from_filename("26-040072-003.csv") is None
    assert manual_count_folder_from_object_name("26-040072-003.csv") is None


def test_peds_peds_filename_token_maps_to_peds_peds():
    filename = "26-430064 Peds_Peds-001.csv"
    assert parse_vehicle_type_token_from_filename(filename) == "Peds_Peds"
    assert infer_vehicle_types(filename, {}) == ["BT-PEDS-PEDS"]


def test_class_token_keeps_filename_number():
    filename = "26-450017 Class 1-001.csv"
    assert parse_vehicle_type_token_from_filename(filename) == "Class 1"
    assert infer_vehicle_types(filename, {}) == ["BT-CLASS-1"]


def test_csv_path_uses_filename_token_not_generic_path_folder():
    # A generic "CSV" path bucket must never be mistaken for the vehicle type — the
    # filename's own token ("Cars") is used instead.
    path = "moved-from-storage/26-450017/CSV/26-450017 Cars-001.csv"
    assert manual_count_folder_from_object_name(path) == "CARS"
    assert infer_vehicle_types("26-450017 Cars-001.csv", {}, object_name=path) == ["BT-CARS"]


def test_csv_path_with_no_filename_token_does_not_capture_filename_as_folder():
    # When the filename carries no recognizable vehicle token (project+location only)
    # and "CSV" is the immediate parent, there is no real vehicle sub-folder to fall
    # back to — must not treat the file itself as the folder.
    path = "moved-from-storage/26-450017/CSV/26-040072-003.csv"
    assert manual_count_folder_from_object_name(path) is None


def test_filename_with_unbounded_numeric_location_id_maps_vehicle_type():
    filename = "26-450017 Bikes-123456789012.csv"
    assert parse_vehicle_type_token_from_filename(filename) == "Bikes"
    assert infer_vehicle_types(filename, {}) == ["BT-BIKES"]
