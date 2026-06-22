"""Unit tests for upload_sync diff classification."""

from app.services.upload_sync import (
    build_upload_path_plan,
    compute_upload_diff,
    is_managed_upload_path,
    resolve_gcs_append_path,
)


def test_is_managed_upload_path():
    assert is_managed_upload_path("Manual-counts/Cars/a.csv")
    assert is_managed_upload_path("Supporting-files/readme.pdf")
    assert is_managed_upload_path("Data Archive BT/Export/a.csv")
    assert not is_managed_upload_path("../escape.csv")
    assert not is_managed_upload_path("")


def test_compute_upload_diff_classifies_new_overwrite_removed(monkeypatch):
    def fake_list(_bucket, prefix):
        assert prefix == "moved-from-storage/26-430064/001"
        return {
            "Manual-counts/Cars/old.csv": 100,
            "Manual-counts/Cars/keep-skip.csv": 50,
            "Manual-counts/Bikes/stale.csv": 20,
        }

    monkeypatch.setattr(
        "app.services.upload_sync.list_managed_objects",
        lambda bucket, prefix: fake_list(bucket, prefix),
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
    assert "Manual-counts/Cars/old.csv" in result["existing_paths"]
    assert result["upload_path_map"]["Manual-counts/Cars/old.csv"] == "Manual-counts/Cars/old(1).csv"
    assert result["append_renames"][0]["upload_path"] == "Manual-counts/Cars/old(1).csv"


def test_resolve_gcs_append_path_increments_suffix() -> None:
    taken = {"Cars/26-99234.csv", "Cars/26-99234(1).csv"}
    assert resolve_gcs_append_path("Cars/26-99234.csv", taken) == "Cars/26-99234(2).csv"


def test_build_upload_path_plan_handles_batch_duplicates() -> None:
    existing = {"Cars/26-99234.csv": 10}
    _path_map, renames = build_upload_path_plan(
        ["Cars/26-99234.csv", "Cars/26-99234.csv"],
        existing,
    )
    assert [r["upload_path"] for r in renames] == [
        "Cars/26-99234(1).csv",
        "Cars/26-99234(2).csv",
    ]
