"""BT CSV export: group uploaded files by vehicle type, rebuild folder-structured ZIP."""
from __future__ import annotations

import io
import zipfile

from app.bt.bt_export import build_csv_export_zip, group_object_names_by_vehicle_type


def test_group_by_vehicle_type_from_filename_token():
    object_names = [
        "Manual-counts/Cars/26-450017 Cars-001.csv",
        "Manual-counts/Bikes/26-450017 Bikes-001.csv",
        "Manual-counts/Bikes/26-450017 Bikes-002.csv",
    ]
    groups = group_object_names_by_vehicle_type(object_names)
    by_code = {g["type_code"]: g for g in groups}

    assert by_code["BT-CARS"]["file_count"] == 1
    assert by_code["BT-BIKES"]["file_count"] == 2
    assert by_code["BT-BIKES"]["object_names"] == [
        "Manual-counts/Bikes/26-450017 Bikes-001.csv",
        "Manual-counts/Bikes/26-450017 Bikes-002.csv",
    ]


def test_group_by_vehicle_type_uses_filename_token_when_no_folder():
    object_names = [
        "26-450017 Class 1-001.csv",
        "26-450017 Cars-001.csv",
    ]
    groups = group_object_names_by_vehicle_type(object_names)
    codes = {g["type_code"] for g in groups}
    assert codes == {"BT-CLASS-1", "BT-CARS"}


def test_group_by_vehicle_type_dynamic_no_hardcoded_list():
    # A vehicle name never seen before still forms its own group — no fixed list.
    object_names = ["26-450017 Golf carts-001.csv"]
    groups = group_object_names_by_vehicle_type(object_names)
    assert len(groups) == 1
    assert groups[0]["type_code"] == "BT-GOLF-CARTS"
    assert groups[0]["label"]


def test_group_by_vehicle_type_skips_names_with_no_derivable_type():
    object_names = ["26-040072-003.csv"]
    groups = group_object_names_by_vehicle_type(object_names)
    assert groups == []


def test_same_filename_different_folders_grouped_together_but_zip_paths_stay_separate(monkeypatch):
    # Two files share the exact same basename (same vehicle-type filename token, so
    # they land in the same export group) but were originally uploaded under different
    # folders. Each must keep its own original folder in the export ZIP so they never
    # collide — this restores the same layout they had when uploaded.
    object_names = [
        "Bikes/26-450017 Bikes-001.csv",
        "Cars/26-450017 Bikes-001.csv",
    ]
    groups = group_object_names_by_vehicle_type(object_names)
    assert len(groups) == 1
    assert groups[0]["type_code"] == "BT-BIKES"
    assert set(groups[0]["object_names"]) == set(object_names)

    downloaded = {}

    def fake_download(bucket_name, blob_name, *, for_bt_upload=False):
        downloaded[blob_name] = True
        return f"content-of:{blob_name}".encode()

    monkeypatch.setattr("app.bt.bt_export.download_blob_bytes", fake_download)

    zip_bytes, included, skipped = build_csv_export_zip(
        bucket_name="bucket",
        destination_prefix="moved-from-storage/26-450017",
        object_names=object_names,
    )

    assert skipped == []
    assert set(included) == set(object_names)
    assert "moved-from-storage/26-450017/Bikes/26-450017 Bikes-001.csv" in downloaded
    assert "moved-from-storage/26-450017/Cars/26-450017 Bikes-001.csv" in downloaded

    with zipfile.ZipFile(io.BytesIO(zip_bytes)) as zf:
        names = set(zf.namelist())
        assert names == set(object_names)
        assert zf.read("Bikes/26-450017 Bikes-001.csv") == b"content-of:moved-from-storage/26-450017/Bikes/26-450017 Bikes-001.csv"
        assert zf.read("Cars/26-450017 Bikes-001.csv") == b"content-of:moved-from-storage/26-450017/Cars/26-450017 Bikes-001.csv"


def test_build_csv_export_zip_skips_failed_downloads_but_keeps_others(monkeypatch):
    object_names = ["Cars/a.csv", "Bikes/b.csv"]

    def fake_download(bucket_name, blob_name, *, for_bt_upload=False):
        if "Bikes" in blob_name:
            raise RuntimeError("gone")
        return b"ok"

    monkeypatch.setattr("app.bt.bt_export.download_blob_bytes", fake_download)

    zip_bytes, included, skipped = build_csv_export_zip(
        bucket_name="bucket",
        destination_prefix="prefix",
        object_names=object_names,
    )

    assert included == ["Cars/a.csv"]
    assert skipped == ["Bikes/b.csv"]
    with zipfile.ZipFile(io.BytesIO(zip_bytes)) as zf:
        assert zf.namelist() == ["Cars/a.csv"]
