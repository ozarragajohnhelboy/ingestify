"""Unit tests for upload_sync diff classification and orphan removal."""

from __future__ import annotations

from app.services.upload_sync import (
    build_upload_path_plan,
    compute_upload_diff,
    is_managed_upload_path,
    remove_orphan_objects,
    resolve_gcs_append_path,
)


def test_is_managed_upload_path():
    assert is_managed_upload_path("Manual-counts/Cars/a.csv")
    assert is_managed_upload_path("Supporting-files/readme.pdf")
    assert is_managed_upload_path("Data Archive BT/Export/a.csv")
    assert not is_managed_upload_path("../escape.csv")
    assert not is_managed_upload_path("")


def test_compute_upload_diff_classifies_new_overwrite_removed(monkeypatch):
    def fake_meta(_bucket, prefix, _planned):
        assert prefix == "moved-from-storage/26-430064/001"
        return {
            "Manual-counts/Cars/old.csv": {"size_bytes": 100, "md5_hex": "abc"},
            "Manual-counts/Cars/keep-skip.csv": {"size_bytes": 50, "md5_hex": "def"},
            "Manual-counts/Bikes/stale.csv": {"size_bytes": 20, "md5_hex": "eee"},
        }

    monkeypatch.setattr(
        "app.services.upload_sync.list_managed_object_meta_for_planned",
        fake_meta,
    )
    monkeypatch.setattr(
        "app.services.upload_sync.get_settings",
        lambda: type("S", (), {"gcs_bucket_name": "test-bucket"})(),
    )

    result = compute_upload_diff(
        destination_prefix="moved-from-storage/26-430064/001",
        planned_paths=[
            "Manual-counts/Cars/old.csv",
            "Manual-counts/Cars/new.csv",
            "Manual-counts/Cars/keep-skip.csv",
        ],
    )

    assert result["new_files"] == ["Manual-counts/Cars/new.csv"]
    assert [e["object_name"] for e in result["overwrites"]] == [
        "Manual-counts/Cars/keep-skip.csv",
        "Manual-counts/Cars/old.csv",
    ]
    assert [e["object_name"] for e in result["removed"]] == ["Manual-counts/Bikes/stale.csv"]
    assert result["overwrites"][0]["md5_hex"] in {"abc", "def"}
    assert "Manual-counts/Cars/old.csv" in result["existing_paths"]
    assert result["upload_path_map"]["Manual-counts/Cars/old.csv"] == "Manual-counts/Cars/old(1).csv"
    assert result["append_renames"][0]["upload_path"] == "Manual-counts/Cars/old(1).csv"


def test_resolve_gcs_append_path_increments_suffix() -> None:
    taken = {"Cars/26-99234.csv", "Cars/26-99234(1).csv"}
    assert resolve_gcs_append_path("Cars/26-99234.csv", taken) == "Cars/26-99234(2).csv"
    assert resolve_gcs_append_path("plain", set()) == "plain"


def test_resolve_gcs_append_path_root_file_without_dir() -> None:
    taken = {"report.csv"}
    assert resolve_gcs_append_path("report.csv", taken) == "report(1).csv"


def test_resolve_gcs_append_path_no_extension_stem() -> None:
    taken = {"readme", "readme(1)"}
    assert resolve_gcs_append_path("readme", taken) == "readme(2)"


def test_build_upload_path_plan_skips_unmanaged_and_empty() -> None:
    path_map, renames = build_upload_path_plan(
        ["", "../escape.csv", "Manual-counts/Cars/a.csv"],
        {},
    )
    assert path_map == {"Manual-counts/Cars/a.csv": "Manual-counts/Cars/a.csv"}
    assert renames == []

    existing = {"Cars/26-99234.csv": 10}
    _path_map, renames = build_upload_path_plan(
        ["Cars/26-99234.csv", "Cars/26-99234.csv"],
        existing,
    )
    assert [r["upload_path"] for r in renames] == [
        "Cars/26-99234(1).csv",
        "Cars/26-99234(2).csv",
    ]


def test_build_upload_path_plan_keeps_same_filename_in_different_day_folders() -> None:
    existing = {"Day 1 CSV/26-020098 Cars-001.csv": 10}
    path_map, renames = build_upload_path_plan(
        ["Day 2 CSV/26-020098 Cars-001.csv"],
        existing,
    )
    assert path_map == {
        "Day 2 CSV/26-020098 Cars-001.csv": "Day 2 CSV/26-020098 Cars-001.csv"
    }
    assert renames == []

    _path_map, same_day_renames = build_upload_path_plan(
        ["Day 1 CSV/26-020098 Cars-001.csv"],
        existing,
    )
    assert [r["upload_path"] for r in same_day_renames] == [
        "Day 1 CSV/26-020098 Cars-001(1).csv"
    ]


def test_remove_orphan_objects_deletes_gcs_and_db(monkeypatch) -> None:
    deleted = []

    def fake_delete(bucket, blob_name, for_bt_upload=False):
        deleted.append((bucket, blob_name, for_bt_upload))

    class FakeConn:
        def execute(self, *_args, **_kwargs):
            return None

    class FakeBegin:
        def __enter__(self):
            return FakeConn()

        def __exit__(self, *_args):
            return False

    class FakeEngine:
        def begin(self):
            return FakeBegin()

    monkeypatch.setattr(
        "app.services.upload_sync.get_settings",
        lambda: type("S", (), {"gcs_bucket_name": " bucket "})(),
    )
    monkeypatch.setattr("app.services.gcs_client.delete_blob", fake_delete)
    monkeypatch.setattr("app.services.upload_sync.get_engine", lambda: FakeEngine())
    monkeypatch.setattr(
        "app.services.upload_sync.find_csv_trans_id_by_object_for_project",
        lambda *_args, **_kwargs: "11111111-1111-1111-1111-111111111111",
    )

    result = remove_orphan_objects(
        destination_prefix="moved-from-storage/26-430064",
        object_names=["Manual-counts/Cars/a.csv", "../escape.csv", ""],
        project_code="26-430064",
    )

    assert result["deleted_gcs"] == ["Manual-counts/Cars/a.csv"]
    assert result["deleted_db"] == ["Manual-counts/Cars/a.csv"]
    assert result["errors"] == []
    assert deleted


def test_remove_orphan_objects_gcs_failure_and_skip_non_csv(monkeypatch) -> None:
    def boom(*_args, **_kwargs):
        raise RuntimeError("denied")

    monkeypatch.setattr(
        "app.services.upload_sync.get_settings",
        lambda: type("S", (), {"gcs_bucket_name": "bucket"})(),
    )
    monkeypatch.setattr("app.services.gcs_client.delete_blob", boom)
    monkeypatch.setattr("app.services.upload_sync.get_engine", lambda: object())

    failed = remove_orphan_objects(
        destination_prefix="moved-from-storage/26-430064",
        object_names=["Manual-counts/Cars/a.csv"],
        project_code="26-430064",
    )
    assert failed["deleted_gcs"] == []
    assert failed["errors"]
    assert "GCS delete failed" in failed["errors"][0]

    deleted = []

    def ok_delete(bucket, blob_name, for_bt_upload=False):
        deleted.append(blob_name)

    monkeypatch.setattr("app.services.gcs_client.delete_blob", ok_delete)
    pdf = remove_orphan_objects(
        destination_prefix="moved-from-storage/26-430064",
        object_names=["Supporting-files/note.pdf"],
        project_code="26-430064",
    )
    assert pdf["deleted_gcs"] == ["Supporting-files/note.pdf"]
    assert pdf["deleted_db"] == []


def test_remove_orphan_objects_skips_db_when_engine_missing(monkeypatch) -> None:
    monkeypatch.setattr(
        "app.services.upload_sync.get_settings",
        lambda: type("S", (), {"gcs_bucket_name": "bucket"})(),
    )
    monkeypatch.setattr("app.services.gcs_client.delete_blob", lambda *_a, **_k: None)
    monkeypatch.setattr("app.services.upload_sync.get_engine", lambda: None)

    result = remove_orphan_objects(
        destination_prefix="moved-from-storage/26-430064",
        object_names=["Manual-counts/Cars/a.csv"],
        project_code="26-430064",
    )
    assert result["deleted_gcs"] == ["Manual-counts/Cars/a.csv"]
    assert result["skipped_db"]
    assert "DB not configured" in result["skipped_db"][0]


def test_remove_orphan_objects_db_delete_miss_and_error(monkeypatch) -> None:
    class BoomConn:
        def execute(self, *_args, **_kwargs):
            raise RuntimeError("db down")

    class BoomBegin:
        def __enter__(self):
            return BoomConn()

        def __exit__(self, *_args):
            return False

    class BoomEngine:
        def begin(self):
            return BoomBegin()

    monkeypatch.setattr(
        "app.services.upload_sync.get_settings",
        lambda: type("S", (), {"gcs_bucket_name": "bucket"})(),
    )
    monkeypatch.setattr("app.services.gcs_client.delete_blob", lambda *_a, **_k: None)
    monkeypatch.setattr("app.services.upload_sync.get_engine", lambda: BoomEngine())
    monkeypatch.setattr(
        "app.services.upload_sync.find_csv_trans_id_by_object_for_project",
        lambda *_a, **_k: "11111111-1111-1111-1111-111111111111",
    )

    failed = remove_orphan_objects(
        destination_prefix="moved-from-storage/26-430064",
        object_names=["Manual-counts/Cars/a.csv"],
        project_code="26-430064",
    )
    assert failed["errors"]
    assert "DB delete failed" in failed["errors"][0]

    monkeypatch.setattr(
        "app.services.upload_sync.find_csv_trans_id_by_object_for_project",
        lambda *_a, **_k: None,
    )
    missed = remove_orphan_objects(
        destination_prefix="moved-from-storage/26-430064",
        object_names=["Manual-counts/Cars/a.csv"],
        project_code="26-430064",
    )
    assert missed["deleted_gcs"] == ["Manual-counts/Cars/a.csv"]
    assert missed["deleted_db"] == []
