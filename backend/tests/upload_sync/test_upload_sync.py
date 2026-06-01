"""Unit tests for upload_sync diff classification."""

from app.services.upload_sync import compute_upload_diff, is_managed_upload_path


def test_is_managed_upload_path():
    assert is_managed_upload_path("Manual-counts/Cars/a.csv")
    assert is_managed_upload_path("Supporting-files/readme.pdf")
    assert is_managed_upload_path("Data Archive BT/Flowed/CSV/a.csv")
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
