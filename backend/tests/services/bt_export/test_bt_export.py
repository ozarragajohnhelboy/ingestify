"""BT CSV export: group by vehicle type, flat ZIP, Start date in each CSV filename."""
from __future__ import annotations

import io
import zipfile
from datetime import date

from app.bt.bt_export import (
    build_csv_export_zip,
    build_export_download_filename,
    export_arcname_with_date,
    format_csv_start_date_for_filename,
    group_object_names_by_vehicle_type,
)

_SAMPLE_CSV = b"""Unit Type:,Manual Count
Start Date:,05/19/2026
Start Time:,07:00 AM
Title:,Test
TIME,NB,SB
07:00 AM,1,2
"""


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
    object_names = ["26-450017 Golf carts-001.csv"]
    groups = group_object_names_by_vehicle_type(object_names)
    assert len(groups) == 1
    assert groups[0]["type_code"] == "BT-GOLF-CARTS"
    assert groups[0]["label"]


def test_group_by_vehicle_type_skips_names_with_no_derivable_type():
    object_names = ["26-040072-003.csv"]
    groups = group_object_names_by_vehicle_type(object_names)
    assert groups == []


def test_format_csv_start_date_for_filename():
    assert format_csv_start_date_for_filename(date(2026, 5, 19)) == "05-19-2026"
    assert format_csv_start_date_for_filename(None) is None


def test_export_arcname_with_date_inserts_csv_start_date():
    used: set[str] = set()
    assert (
        export_arcname_with_date("Bikes/26-450017 Bikes-001.csv", date(2026, 5, 19), used)
        == "26-450017 Bikes-001 05-19-2026.csv"
    )
    assert (
        export_arcname_with_date("Cars/26-450017 Bikes-001.csv", date(2026, 5, 19), used)
        == "26-450017 Bikes-001 05-19-2026 (2).csv"
    )


def test_export_arcname_without_date_keeps_original_basename():
    used: set[str] = set()
    assert export_arcname_with_date("Bikes/26-450017 Bikes-001.csv", None, used) == "26-450017 Bikes-001.csv"


def test_build_export_download_filename_has_no_csv_dates():
    name = build_export_download_filename(
        project_code="26-450017",
        type_labels=["BT BIKES"],
    )
    assert name == "26-450017 BT BIKES Export.zip"


def test_each_csv_inside_zip_gets_its_own_start_date_in_filename(monkeypatch):
    object_names = [
        "Bikes/26-450017 Bikes-001.csv",
        "Bikes/26-450017 Bikes-002.csv",
    ]

    def fake_download(bucket_name, blob_name, *, for_bt_upload=False):
        if "Bikes-002" in blob_name:
            return _SAMPLE_CSV.replace(b"05/19/2026", b"05/20/2026")
        return _SAMPLE_CSV

    monkeypatch.setattr("app.bt.bt_export.download_blob_bytes", fake_download)

    zip_bytes, included, skipped = build_csv_export_zip(
        bucket_name="bucket",
        destination_prefix="moved-from-storage/26-450017",
        object_names=object_names,
    )

    assert skipped == []
    assert set(included) == set(object_names)

    with zipfile.ZipFile(io.BytesIO(zip_bytes)) as zf:
        assert zf.namelist() == [
            "26-450017 Bikes-001 05-19-2026.csv",
            "26-450017 Bikes-002 05-20-2026.csv",
        ]
        assert b"Start Date:,05/19/2026" in zf.read("26-450017 Bikes-001 05-19-2026.csv")
        assert b"Start Date:,05/20/2026" in zf.read("26-450017 Bikes-002 05-20-2026.csv")


def test_build_csv_export_zip_skips_failed_downloads_but_keeps_others(monkeypatch):
    object_names = ["Cars/a.csv", "Bikes/b.csv"]

    def fake_download(bucket_name, blob_name, *, for_bt_upload=False):
        if "Bikes" in blob_name:
            raise RuntimeError("gone")
        return _SAMPLE_CSV

    monkeypatch.setattr("app.bt.bt_export.download_blob_bytes", fake_download)

    zip_bytes, included, skipped = build_csv_export_zip(
        bucket_name="bucket",
        destination_prefix="prefix",
        object_names=object_names,
    )

    assert included == ["Cars/a.csv"]
    assert skipped == ["Bikes/b.csv"]
    with zipfile.ZipFile(io.BytesIO(zip_bytes)) as zf:
        assert zf.namelist() == ["a 05-19-2026.csv"]
