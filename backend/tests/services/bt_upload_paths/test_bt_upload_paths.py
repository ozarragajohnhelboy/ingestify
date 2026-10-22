from app.bt.bt_paths import (
    classify_bt_plot_path,
    filter_bt_scoped_csv_paths,
    is_bt_export_csv_path,
    is_bt_flowed_csv_path,
    is_bt_kmz_path,
    is_bt_locations_list_path,
    is_plottable_csv_object_path,
    is_valid_bt_csv_validation_path,
    resolve_bt_manual_count_csv_scope,
)


def test_bt_flowed_csv_path_requires_csv_subfolder() -> None:
    path = "Data Archive BT/Flowed/csv/Bikes/26-120066 Bikes-001.csv"
    assert is_bt_flowed_csv_path(path) is True
    assert is_valid_bt_csv_validation_path(path) is True
    assert classify_bt_plot_path(path) == "csv"


def test_flowed_non_csv_subfolder_not_plottable() -> None:
    txt = "Data Archive BT/flowed/Flow Notes/CS Note/no additional note.txt"
    assert is_bt_flowed_csv_path(txt) is False
    assert classify_bt_plot_path(txt) is None


def test_flowed_csv_directly_under_flowed_not_plottable_in_flowed_scope() -> None:
    path = "Data Archive BT/Flowed/Bikes/26-120066 Bikes-001.csv"
    assert is_bt_flowed_csv_path(path) is False


def test_bt_locations_list_anywhere() -> None:
    path = "26-120066/26-120066_Locations_List.xls"
    assert is_bt_locations_list_path(path) is True
    assert classify_bt_plot_path(path) == "excel"


def test_bt_kmz_path_plottable() -> None:
    path = "26-450017/26-450017 TMC Google Map.kmz"
    assert is_bt_kmz_path(path) is True
    assert classify_bt_plot_path(path) == "kmz"
    assert classify_bt_plot_path("maps/doc.kml") == "kmz"


def test_non_manual_count_csv_not_plottable() -> None:
    path = "Data Archive BT/Notes/26-120066 field notes.txt"
    assert is_bt_flowed_csv_path(path) is False
    assert classify_bt_plot_path(path) is None


def test_standalone_csv_directory_plotted_when_no_flowed_csv_in_batch() -> None:
    path = "CSV/26-120066 Bikes-001.csv"
    assert resolve_bt_manual_count_csv_scope([path]) == "flowed"
    assert classify_bt_plot_path(path, selection_object_names=[path]) == "csv"
    assert filter_bt_scoped_csv_paths([path]) == [path]


def test_mixed_batch_without_flowed_csv_does_not_plot_loose_counts() -> None:
    synchro = "26-120066Synchro_AM.csv"
    manual = "CSV/26-120066 Bikes-001.csv"
    bikes_copy = "Bikes/26-120066 Bikes-001.csv"
    selection = [synchro, manual, bikes_copy]
    assert resolve_bt_manual_count_csv_scope(selection) == "none"
    assert classify_bt_plot_path(manual, selection_object_names=selection) is None
    assert classify_bt_plot_path(synchro, selection_object_names=selection) is None
    assert classify_bt_plot_path(bikes_copy, selection_object_names=selection) is None
    assert filter_bt_scoped_csv_paths(selection) == []


def test_manual_count_csv_only_batch_plots_without_flowed_folder() -> None:
    manual = "CSV/26-120066 Bikes-001.csv"
    bikes_copy = "Bikes/26-120066 Bikes-001.csv"
    selection = [manual, bikes_copy]
    assert resolve_bt_manual_count_csv_scope(selection) == "flowed"
    assert classify_bt_plot_path(manual, selection_object_names=selection) == "csv"
    assert classify_bt_plot_path(bikes_copy, selection_object_names=selection) == "csv"


def test_flowed_csv_scope_excludes_export_and_flow_notes() -> None:
    export_path = "Data Archive BT/Export/26-120066 Bikes-001.csv"
    flowed_csv = "Data Archive BT/Flowed/csv/Bikes/26-120066 Bikes-002.csv"
    flowed_txt = "Data Archive BT/flowed/Flow Notes/note.txt"
    selection = [export_path, flowed_csv, flowed_txt]
    assert resolve_bt_manual_count_csv_scope(selection) == "flowed"
    assert classify_bt_plot_path(flowed_csv, selection_object_names=selection) == "csv"
    assert classify_bt_plot_path(export_path, selection_object_names=selection) is None
    assert classify_bt_plot_path(flowed_txt, selection_object_names=selection) is None
    assert filter_bt_scoped_csv_paths(selection) == [flowed_csv]


def test_mixed_batch_without_flowed_csv_blocks_loose_day_counts() -> None:
    export_path = "Data Archive BT/Export/26-120066 Bikes-001.csv"
    other = "Data Archive BT/Export/random.csv"
    day_path = "Day 1/Cars/25-480042 Cars-001.csv"
    selection = [export_path, other, day_path]
    assert resolve_bt_manual_count_csv_scope(selection) == "none"
    assert classify_bt_plot_path(export_path, selection_object_names=selection) is None
    assert classify_bt_plot_path(other, selection_object_names=selection) is None
    assert classify_bt_plot_path(day_path, selection_object_names=selection) is None
    assert filter_bt_scoped_csv_paths(selection) == []


def test_flowed_csv_path_plottable_in_batch() -> None:
    path = "Data Archive BT/Flowed/csv/Bikes/26-120066 Bikes-001.csv"
    assert is_bt_export_csv_path(path) is False
    assert classify_bt_plot_path(path, selection_object_names=[path]) == "csv"
    assert is_plottable_csv_object_path(path, selection_object_names=[path]) is True


def test_legacy_manual_count_outside_strict_folders_is_not_plotted() -> None:
    path = "Manual-counts/Cars/26-430064 Cars-001.csv"
    assert classify_bt_plot_path(path, selection_object_names=[path]) is None
    assert is_plottable_csv_object_path(path, selection_object_names=[path]) is False


def test_file_pick_manual_count_csv_without_count_folder_is_plotted() -> None:
    path = "25-120471 Cars-001.csv"
    assert resolve_bt_manual_count_csv_scope([path]) == "files"
    assert classify_bt_plot_path(path, selection_object_names=[path]) == "csv"
    assert is_plottable_csv_object_path(path, selection_object_names=[path]) is True
    assert filter_bt_scoped_csv_paths([path]) == [path]


def test_file_pick_single_unit_csv_without_count_folder_is_plotted() -> None:
    path = "26-450017 Single unit-001.csv"
    assert classify_bt_plot_path(path, selection_object_names=[path]) == "csv"
    assert is_plottable_csv_object_path(path, selection_object_names=[path]) is True


def test_nested_folder_cars_csv_plotted_when_selection_has_no_flowed() -> None:
    path = "25-150018/25-150018 Cars-001.csv"
    assert classify_bt_plot_path(path, selection_object_names=[path]) == "csv"


def test_only_flowed_csv_directories_are_plotted() -> None:
    counted = [
        "Flowed/CSV/26-120066 Cars-002.csv",
        "Data Archive BT/Flowed/CSV/Bikes/26-120066 Bikes-003.csv",
        "26-120066 - Issues/Data Archive BT/Flowed/CSV/26-120066 Cars-001.csv",
        "NorthGate/Flowed/CSV/25-150018 Cars-001.csv",
    ]
    rejected = [
        "CSV/26-120066 Bikes-001.csv",  # sibling when Flowed/CSV exists in batch
        "Day 1 CSV/26-120066 Cars-002.csv",
        "Day 2 CSV/Cars/26-120066 Bikes-001.csv",
        "Counted Data 26-510022 Day 3/CSV/Bikes/26-510022 Bikes-001.csv",
        "Day 1/Cars/25-480042 Cars-001.csv",
        "Data Archive BT/Export/26-120066 Bikes-001.csv",
        "Data Archive BT/Export/Flowed/CSV/26-120066 Cars-002.csv",
        "Data Archive BT/Flowed/Bikes/26-120066 Bikes-001.csv",
        "Data Archive BT/Processed/CSV/26-120066 Bikes-001.csv",
        "Processed/CSV/26-120066 Cars-002.csv",
        "Data Archive BT/Processed Original/Bikes/26-120066 Bikes-001.csv",
        "CSV/notes.csv",
    ]
    assert resolve_bt_manual_count_csv_scope(counted + rejected) == "flowed"
    assert filter_bt_scoped_csv_paths(counted + rejected) == counted
    full = counted + rejected
    for path in counted:
        assert classify_bt_plot_path(path, selection_object_names=full) == "csv"
    for path in rejected:
        assert classify_bt_plot_path(path, selection_object_names=full) is None


def test_validate_csv_path_includes_flowed_csv_and_direct_children() -> None:
    """Pre-upload checks Flowed/CSV and a count CSV that sits in the uploaded folder."""
    full = [
        "Flowed/CSV/26-120066 Cars-002.csv",
        "Project/26-120066 Bikes-009.csv",
        "26-120066 Cars-010.csv",
        "Project/Day 1 CSV/26-120066 Cars-003.csv",
        "Project/Bikes/26-120066 Bikes-001.csv",
    ]
    assert is_valid_bt_csv_validation_path(full[0], selection_object_names=full) is True
    assert is_valid_bt_csv_validation_path(full[1], selection_object_names=full) is True
    assert is_valid_bt_csv_validation_path(full[2], selection_object_names=full) is True
    for path in full[3:]:
        assert is_valid_bt_csv_validation_path(path, selection_object_names=full) is False
    assert classify_bt_plot_path(full[1], selection_object_names=full) is None


def test_nested_csvs_are_not_validation_paths_even_without_flowed() -> None:
    """Empty or corrupt copies outside Flowed/CSV and direct children must not be validated."""
    nested = [
        "Project/Day 1 CSV/26-120066 Cars-003.csv",
        "Project/Bikes/26-120066 Bikes-001.csv",
        "Project/Export/26-120066 Cars-001.csv",
        "Project/Data Archive BT/Flowed/26-120066 Cars-001.csv",
        "Project/Data Archive BT/Processed/CSV/26-120066 Cars-001.csv",
    ]
    for path in nested:
        assert is_valid_bt_csv_validation_path(path, selection_object_names=nested) is False
        assert is_valid_bt_csv_validation_path(path) is False


def test_normalize_plot_object_name() -> None:
    from app.bt.bt_paths import logical_plot_object_name, normalize_plot_object_name

    assert normalize_plot_object_name("\\FolderA\\file.csv") == "FolderA/file.csv"
    assert normalize_plot_object_name("/Flowed/csv/Bikes/file.csv") == "Flowed/csv/Bikes/file.csv"
    assert (
        logical_plot_object_name("Manual-counts/Cars/26-450017 Cars-001(1).csv")
        == "Manual-counts/Cars/26-450017 Cars-001.csv"
    )
