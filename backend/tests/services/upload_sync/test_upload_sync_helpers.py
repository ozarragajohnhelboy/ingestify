from __future__ import annotations

from app.services.upload_sync import compute_upload_diff, normalize_object_name, normalize_prefix


def test_normalize_object_name_strips_slashes() -> None:
    assert normalize_object_name("\\Manual-counts\\a.csv") == "Manual-counts/a.csv"


def test_normalize_prefix_trims_and_strips_slashes() -> None:
    assert normalize_prefix("  moved-from-storage/26-001/  ") == "moved-from-storage/26-001"


def test_compute_upload_diff_empty_prefix_has_no_existing(monkeypatch) -> None:
    monkeypatch.setattr(
        "app.services.upload_sync.get_settings",
        lambda: type("S", (), {"gcs_bucket_name": "test-bucket"})(),
    )
    result = compute_upload_diff(
        destination_prefix="   ",
        planned_paths=["Manual-counts/a.csv"],
    )
    assert result["prefix"] == ""
    assert result["new_files"] == ["Manual-counts/a.csv"]
    assert result["overwrites"] == []
    assert result["removed"] == []
