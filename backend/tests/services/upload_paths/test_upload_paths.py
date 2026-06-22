"""Unit tests for upload path helpers: 2 positive, 2 negative."""

from __future__ import annotations

from app.services.upload_paths import blob_name_for_upload, unsafe_relative_path


def test_positive_blob_name_joins_prefix_and_object() -> None:
    assert (
        blob_name_for_upload("moved-from-storage/26-360050/001", "Manual-counts/Duals/a.csv")
        == "moved-from-storage/26-360050/001/Manual-counts/Duals/a.csv"
    )


def test_positive_safe_nested_path_is_not_unsafe() -> None:
    assert unsafe_relative_path("moved-from-storage/26-360050/001/Manual-counts/Duals/file.csv") is False


def test_negative_path_with_parent_segment_is_unsafe() -> None:
    assert unsafe_relative_path("moved-from-storage/../other-bucket") is True


def test_negative_whitespace_only_path_is_unsafe() -> None:
    assert unsafe_relative_path("   ") is True
