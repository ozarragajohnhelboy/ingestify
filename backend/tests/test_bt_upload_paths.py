from app.services.bt_upload_paths import (
    classify_bt_plot_path,
    filter_bt_scoped_csv_paths,
    is_bt_export_csv_path,
    is_bt_flowed_csv_path,
    is_bt_locations_list_path,
    is_plottable_csv_object_path,
    is_valid_bt_csv_validation_path,
    resolve_bt_manual_count_csv_scope,
)


def test_bt_export_csv_path() -> None:
    path = "Data Archive BT/Export/26-120066 Bikes-001.csv"
    assert is_bt_export_csv_path(path) is True
    assert is_bt_flowed_csv_path(path) is True
    assert is_valid_bt_csv_validation_path(path) is True
    assert classify_bt_plot_path(path) == "csv"


def test_bt_locations_list_anywhere() -> None:
    path = "26-120066/26-120066_Locations_List.xls"
    assert is_bt_locations_list_path(path) is True
    assert classify_bt_plot_path(path) == "excel"


def test_non_manual_count_csv_not_plottable() -> None:
    path = "Data Archive BT/Notes/26-120066 field notes.txt"
    assert is_bt_export_csv_path(path) is False
    assert classify_bt_plot_path(path) is None


def test_export_scope_excludes_flowed_csv_with_valid_name() -> None:
    export_path = "Data Archive BT/Export/26-120066 Bikes-001.csv"
    flowed_path = "Data Archive BT/Flowed/Bikes/26-120066 Bikes-002.csv"
    selection = [export_path, flowed_path]
    assert resolve_bt_manual_count_csv_scope(selection) == "export"
    assert classify_bt_plot_path(export_path, selection_object_names=selection) == "csv"
    assert classify_bt_plot_path(flowed_path, selection_object_names=selection) is None
    assert filter_bt_scoped_csv_paths(selection) == [export_path]


def test_all_csv_scope_when_no_export() -> None:
    flowed = "Data Archive BT/Flowed/Bikes/26-120066 Bikes-001.csv"
    other = "Data Archive BT/Flowed/random-export.csv"
    selection = [flowed, other]
    assert resolve_bt_manual_count_csv_scope(selection) == "all_csv"
    assert classify_bt_plot_path(flowed, selection_object_names=selection) == "csv"
    assert classify_bt_plot_path(other, selection_object_names=selection) == "csv"
    assert set(filter_bt_scoped_csv_paths(selection)) == set(selection)


def test_flowed_bikes_path_plottable_without_export_in_batch() -> None:
    path = "Data Archive BT/Flowed/Bikes/26-120066 Bikes-001.csv"
    assert is_bt_export_csv_path(path) is False
    assert classify_bt_plot_path(path, selection_object_names=[path]) == "csv"
    assert is_plottable_csv_object_path(path, selection_object_names=[path]) is True


def test_legacy_manual_count_still_supported_without_export() -> None:
    path = "Manual-counts/Cars/26-430064 Cars-001.csv"
    assert classify_bt_plot_path(path, selection_object_names=[path]) == "csv"
    assert is_plottable_csv_object_path(path, selection_object_names=[path]) is True


def test_file_pick_manual_count_csv_by_filename() -> None:
    path = "25-120471 Cars-001.csv"
    assert classify_bt_plot_path(path, selection_object_names=[path]) == "csv"
    assert is_plottable_csv_object_path(path, selection_object_names=[path]) is True


def test_nested_folder_cars_csv_all_csv_scope() -> None:
    path = "25-150018/25-150018 Cars-001.csv"
    assert classify_bt_plot_path(path, selection_object_names=[path]) == "csv"


def test_normalize_plot_object_name() -> None:
    from app.services.bt_upload_paths import normalize_plot_object_name

    assert normalize_plot_object_name("\\FolderA\\file.csv") == "FolderA/file.csv"
    assert normalize_plot_object_name("/Export/Bikes/file.csv") == "Export/Bikes/file.csv"
