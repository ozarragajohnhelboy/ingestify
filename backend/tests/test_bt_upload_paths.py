from app.services.bt_upload_paths import (
    classify_bt_plot_path,
    is_bt_flowed_csv_path,
    is_bt_locations_list_path,
    is_plottable_csv_object_path,
    is_valid_bt_csv_validation_path,
)
from app.services.upload_plot_jobs import classify_for_plot


def test_bt_flowed_csv_path() -> None:
    path = "Data Archive BT/Flowed/CSV/26-120066 Bikes-001.csv"
    assert is_bt_flowed_csv_path(path) is True
    assert is_valid_bt_csv_validation_path(path) is True
    assert classify_bt_plot_path(path) == "csv"
    assert classify_for_plot(path) == "csv"


def test_bt_locations_list_anywhere() -> None:
    path = "26-120066/26-120066_Locations_List.xls"
    assert is_bt_locations_list_path(path) is True
    assert classify_bt_plot_path(path) == "excel"


def test_non_flowed_csv_not_plottable() -> None:
    path = "Data Archive BT/Flowed/Bikes/26-120066 Bikes-001.csv"
    assert is_bt_flowed_csv_path(path) is False
    assert classify_bt_plot_path(path) is None


def test_legacy_manual_count_still_supported() -> None:
    path = "Manual-counts/Cars/26-430064 Cars-001.csv"
    assert is_valid_bt_csv_validation_path(path) is True
    assert classify_bt_plot_path(path) == "csv"
    assert is_plottable_csv_object_path(path) is True


def test_plottable_csv_object_path_rejects_non_flowed() -> None:
    path = "Data Archive BT/Flowed/Bikes/26-120066 Bikes-001.csv"
    assert is_plottable_csv_object_path(path) is False
