from app.services.bt_upload_paths import (
    classify_bt_plot_path,
    is_bt_export_csv_path,
    is_bt_flowed_csv_path,
    is_bt_locations_list_path,
    is_plottable_csv_object_path,
    is_valid_bt_csv_validation_path,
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


def test_flowed_bikes_path_plottable_by_filename() -> None:
    """Under Flowed/Bikes/ (not Export/) but standard Bikes CSV name → plottable."""
    path = "Data Archive BT/Flowed/Bikes/26-120066 Bikes-001.csv"
    assert is_bt_export_csv_path(path) is False
    assert classify_bt_plot_path(path) == "csv"
    assert is_plottable_csv_object_path(path) is True


def test_legacy_manual_count_still_supported() -> None:
    path = "Manual-counts/Cars/26-430064 Cars-001.csv"
    assert is_valid_bt_csv_validation_path(path) is True
    assert classify_bt_plot_path(path) == "csv"
    assert is_plottable_csv_object_path(path) is True


def test_plottable_csv_object_path_rejects_unrecognized_name() -> None:
    path = "Data Archive BT/Flowed/random-export.csv"
    assert is_plottable_csv_object_path(path) is False


def test_file_pick_manual_count_csv_by_filename() -> None:
    path = "25-120471 Cars-001.csv"
    assert classify_bt_plot_path(path) == "csv"
    assert is_plottable_csv_object_path(path) is True
    assert is_valid_bt_csv_validation_path(path) is True


def test_file_pick_routed_manual_count_path() -> None:
    path = "Manual-counts/Cars/25-120471 Cars-001.csv"
    assert classify_bt_plot_path(path) == "csv"
    assert is_plottable_csv_object_path(path) is True


def test_nested_folder_cars_csv_by_basename() -> None:
    """Folder upload: CSV not under Export/ but standard Cars filename."""
    path = "25-150018/25-150018 Cars-001.csv"
    assert is_valid_bt_csv_validation_path(path) is True
    assert classify_bt_plot_path(path) == "csv"


def test_normalize_plot_object_name() -> None:
    from app.services.bt_upload_paths import normalize_plot_object_name

    assert normalize_plot_object_name("\\FolderA\\file.csv") == "FolderA/file.csv"
    assert normalize_plot_object_name("/Export/Bikes/file.csv") == "Export/Bikes/file.csv"


def test_flowed_cars_subfolder_not_export_path() -> None:
    path = "Data Archive BT/Flowed/Cars/25-150018 Cars-001.csv"
    assert is_valid_bt_csv_validation_path(path) is True
    assert is_bt_export_csv_path(path) is False
