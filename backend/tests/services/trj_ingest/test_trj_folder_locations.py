from types import SimpleNamespace

from app.routers.trj_ingest import _trj_folder_counts
from app.trj.trj_folder_locations import (
    folder_loc_index_for_path,
    loc_assignment_for_file,
    location_folder_under_prefix,
    location_ids_from_text,
    ordered_folder_location_ids,
)


def test_reads_3_digit_and_6_digit_ids():
    assert location_ids_from_text("ATR 001") == ["001"]
    assert location_ids_from_text("site_123456_cam") == ["123456"]
    assert location_ids_from_text("001 and 002") == ["001", "002"]


def test_does_not_take_the_project_code_as_an_id():
    assert location_ids_from_text("26-770145") == []
    assert location_ids_from_text("20260505") == []
    assert location_ids_from_text("1234") == []
    assert location_ids_from_text("") == []


def test_takes_the_location_suffix_of_a_project_code():
    assert location_ids_from_text("26-770145-001") == ["001"]
    assert location_ids_from_text("26-770145-7") == ["007"]


def test_reads_a_location_id_from_the_first_three_layers_under_the_project():
    assert location_folder_under_prefix(["004_trajectories"]) == "004_trajectories"
    assert location_folder_under_prefix(["videos", "004_trajectories"]) == "videos/004_trajectories"
    assert location_folder_under_prefix(["batch", "day1", "005 trajectories"]) == "batch/day1/005 trajectories"
    assert location_folder_under_prefix(["batch", "day1", "cam", "009"]) == "batch"
    assert location_folder_under_prefix(["videos", "raw"]) == "videos"
    assert location_folder_under_prefix([]) is None


def test_detect_counts_nested_location_folders_under_the_project():
    blobs = [
        SimpleNamespace(name="moved-from-storage/26-770145/videos/004_trajectories/a.trj"),
        SimpleNamespace(name="moved-from-storage/26-770145/batch/day1/005 trajectories/b.trj"),
        SimpleNamespace(name="moved-from-storage/26-770145/004/c.trj"),
    ]
    rows = _trj_folder_counts(source_prefix="moved-from-storage/26-770145", blobs=blobs)
    by_folder = {row.folder: row.trj_file_count for row in rows}
    assert by_folder == {
        "004": 1,
        "batch/day1/005 trajectories": 1,
        "videos/004_trajectories": 1,
    }


def test_orders_folder_ids_the_same_way_as_the_ui():
    paths = [
        "moved-from-storage/26-770145/004_trajectories/a.trj",
        "moved-from-storage/26-770145/005 trajectories/b.trj",
        "moved-from-storage/26-770145/009 trajectories/c.trj",
        "moved-from-storage/26-770145/010 trajectories/d.trj",
    ]
    assert ordered_folder_location_ids(paths) == ["004", "005", "009", "010"]


def test_maps_a_file_to_the_user_id_for_its_original_folder():
    paths = [
        "moved-from-storage/26-770145/004_trajectories/a.trj",
        "moved-from-storage/26-770145/005 trajectories/b.trj",
    ]
    ordered = ordered_folder_location_ids(paths)
    loc_ids = {0: "uuid-001", 1: "uuid-002"}

    loc, zones = loc_assignment_for_file(paths[0], ordered, loc_ids)
    assert loc == "uuid-001"
    assert zones == {0: "uuid-001", 1: "uuid-001"}

    loc, zones = loc_assignment_for_file(paths[1], ordered, loc_ids)
    assert loc == "uuid-002"
    assert zones == {0: "uuid-002", 1: "uuid-002"}


def test_keeps_the_first_location_when_the_path_has_no_folder_id():
    loc, zones = loc_assignment_for_file(
        "moved-from-storage/26-770145/a.trj",
        ["004"],
        {0: "uuid-001", 1: "uuid-002"},
    )
    assert loc == "uuid-001"
    assert zones == {0: "uuid-001", 1: "uuid-001"}
    assert folder_loc_index_for_path("moved-from-storage/26-770145/a.trj", ["004"]) is None


def test_user_edited_id_still_gets_the_original_folder_files():
    paths = [
        "moved-from-storage/26-770145/004_trajectories/a.trj",
        "moved-from-storage/26-770145/005 trajectories/b.trj",
    ]
    ordered = ordered_folder_location_ids(paths)
    loc_ids = {0: "uuid-of-001", 1: "uuid-of-999"}

    loc, zones = loc_assignment_for_file(paths[0], ordered, loc_ids)
    assert loc == "uuid-of-001"
    assert zones == {0: "uuid-of-001", 1: "uuid-of-001"}

    loc, zones = loc_assignment_for_file(paths[1], ordered, loc_ids)
    assert loc == "uuid-of-999"
    assert zones == {0: "uuid-of-999", 1: "uuid-of-999"}
