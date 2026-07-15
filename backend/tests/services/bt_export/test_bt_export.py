"""BT CSV export: structured nest vs mirror upload tree."""
from __future__ import annotations

import io
import zipfile
from datetime import date

from app.bt.bt_export import (
    EXPORT_LAYOUT_MIRROR,
    EXPORT_LAYOUT_STRUCTURED,
    build_csv_export_zip,
    build_export_download_filename,
    export_dated_type_folder_name,
    export_type_folder_base,
    export_zip_arcname,
    format_csv_start_date_for_folder,
    format_csv_weekday_short,
    group_object_names_by_vehicle_type,
    is_structured_bt_export_path,
    resolve_export_zip_layout,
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


def test_format_csv_start_date_and_weekday_for_folder():
    assert format_csv_start_date_for_folder(date(2026, 5, 19)) == "05-19-2026"
    assert format_csv_weekday_short(date(2026, 5, 19)) == "Tue"
    assert format_csv_start_date_for_folder(None) is None


def test_export_dated_type_folder_name():
    assert export_dated_type_folder_name("Bikes", date(2026, 5, 19)) == "Bikes 05-19-2026 Tue"
    assert export_dated_type_folder_name("Cars", None) == "Cars"


def test_export_type_folder_base_strips_bt_prefix():
    assert export_type_folder_base("BT-BIKES") == "Bikes"
    assert export_type_folder_base("BT-GOLF-CARTS") == "Golf Carts"


def test_resolve_export_layout_structured_vs_mirror():
    assert is_structured_bt_export_path(
        "Data Archive BT/Flowed/CSV/26-450017 Bikes-001.csv",
    )
    assert is_structured_bt_export_path("Manual-counts/Cars/26-450017 Cars-001.csv")
    assert not is_structured_bt_export_path(
        "Counted Data 26-510022 Day 3/CSV/Bikes/26-510022 Bikes-001.csv",
    )
    assert (
        resolve_export_zip_layout(
            ["Data Archive BT/Flowed/CSV/26-450017 Bikes-001.csv"],
        )
        == EXPORT_LAYOUT_STRUCTURED
    )
    assert (
        resolve_export_zip_layout(
            ["Counted Data Day 3/CSV/Bikes/26-510022 Bikes-001.csv"],
        )
        == EXPORT_LAYOUT_MIRROR
    )


def test_export_zip_arcname_structured_nested_project_loc_type():
    used: set[str] = set()
    path = export_zip_arcname(
        project_code="26-450017",
        object_name="Data Archive BT/Flowed/CSV/26-450017 Bikes-001.csv",
        start_date=date(2026, 5, 19),
        used_names=used,
        layout=EXPORT_LAYOUT_STRUCTURED,
    )
    assert path == "26-450017/001/Bikes/26-450017 Bikes-001.csv"
    assert "05-19-2026" not in path


def test_export_zip_arcname_mirror_keeps_day_folders():
    used: set[str] = set()
    path = export_zip_arcname(
        object_name="Counted Data 26-510022 Day 3/CSV/Other/26-510022 Other-001.csv",
        used_names=used,
        layout=EXPORT_LAYOUT_MIRROR,
    )
    assert path == "Counted Data 26-510022 Day 3/CSV/Other/26-510022 Other-001.csv"


def test_export_zip_arcname_strips_gcs_append_in_both_layouts():
    used: set[str] = set()
    structured = export_zip_arcname(
        project_code="26-450017",
        object_name="Flowed/CSV/26-450017 Bikes-001(16).csv",
        start_date=date(2026, 5, 19),
        used_names=used,
        layout=EXPORT_LAYOUT_STRUCTURED,
    )
    assert structured.endswith("/26-450017 Bikes-001.csv")
    assert structured == "26-450017/001/Bikes/26-450017 Bikes-001.csv"
    assert "(16)" not in structured

    mirror = export_zip_arcname(
        object_name="Counted Data Day 3/CSV/Bikes/26-510022 Bikes-001(16).csv",
        used_names=set(),
        layout=EXPORT_LAYOUT_MIRROR,
    )
    assert mirror == "Counted Data Day 3/CSV/Bikes/26-510022 Bikes-001.csv"


def test_build_export_download_filename():
    assert (
        build_export_download_filename(project_code="26-450017", type_labels=["BT BIKES"])
        == "26-450017 Bikes Export.zip"
    )
    assert (
        build_export_download_filename(
            project_code="26-450017",
            type_labels=["BT BIKES", "BT CARS"],
            export_all=True,
        )
        == "26-450017 All Export.zip"
    )


def test_zip_structured_uses_type_folders_without_date(monkeypatch):
    object_names = [
        "Data Archive BT/Flowed/CSV/26-450017 Bikes-001.csv",
        "Data Archive BT/Flowed/CSV/26-450017 Bikes-002.csv",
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
        project_code="26-450017",
    )

    assert skipped == []
    assert set(included) == set(object_names)

    with zipfile.ZipFile(io.BytesIO(zip_bytes)) as zf:
        names = sorted(zf.namelist())
        assert names == [
            "26-450017/001/Bikes/26-450017 Bikes-001.csv",
            "26-450017/002/Bikes/26-450017 Bikes-002.csv",
        ]
        assert not any("05-19-2026" in n or "05-20-2026" in n for n in names)


def test_zip_unstructured_mirrors_upload_paths(monkeypatch):
    object_names = [
        "Counted Data Day 3/CSV/Bikes/26-510022 Bikes-001.csv",
        "Counted Data Day 4/CSV/Bikes/26-510022 Bikes-001.csv",
    ]

    monkeypatch.setattr(
        "app.bt.bt_export.download_blob_bytes",
        lambda *a, **k: _SAMPLE_CSV,
    )

    zip_bytes, included, skipped = build_csv_export_zip(
        bucket_name="bucket",
        destination_prefix="prefix",
        object_names=object_names,
        project_code="26-510022",
    )

    assert skipped == []
    with zipfile.ZipFile(io.BytesIO(zip_bytes)) as zf:
        assert sorted(zf.namelist()) == [
            "Counted Data Day 3/CSV/Bikes/26-510022 Bikes-001.csv",
            "Counted Data Day 4/CSV/Bikes/26-510022 Bikes-001.csv",
        ]


def test_build_csv_export_zip_skips_failed_downloads_but_keeps_others(monkeypatch):
    object_names = [
        "Manual-counts/Cars/26-450017 Cars-001.csv",
        "Manual-counts/Bikes/26-450017 Bikes-001.csv",
    ]

    def fake_download(bucket_name, blob_name, *, for_bt_upload=False):
        if "Bikes" in blob_name:
            raise RuntimeError("gone")
        return _SAMPLE_CSV

    monkeypatch.setattr("app.bt.bt_export.download_blob_bytes", fake_download)

    zip_bytes, included, skipped = build_csv_export_zip(
        bucket_name="bucket",
        destination_prefix="prefix",
        object_names=object_names,
        project_code="26-450017",
    )

    assert included == ["Manual-counts/Cars/26-450017 Cars-001.csv"]
    assert skipped == ["Manual-counts/Bikes/26-450017 Bikes-001.csv"]
    with zipfile.ZipFile(io.BytesIO(zip_bytes)) as zf:
        assert zf.namelist() == [
            "26-450017/001/Cars/26-450017 Cars-001.csv",
        ]
