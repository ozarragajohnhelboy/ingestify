from __future__ import annotations

from unittest.mock import MagicMock

from app.services import upload_sync


def test_list_managed_objects_skips_unsafe_and_non_managed(monkeypatch) -> None:
    blob_ok = MagicMock()
    blob_ok.name = "prefix/Manual-counts/Cars/a.csv"
    blob_ok.size = 10
    blob_dir = MagicMock()
    blob_dir.name = "prefix/"
    blob_dir.size = 0
    blob_bad = MagicMock()
    blob_bad.name = "prefix/../escape.csv"
    blob_bad.size = 1
    blob_other = MagicMock()
    blob_other.name = "prefix/other/x.csv"
    blob_other.size = 2

    client = MagicMock()
    client.list_blobs.return_value = [blob_ok, blob_dir, blob_bad, blob_other]
    monkeypatch.setattr("app.services.gcs_client.get_gcs_client", lambda **_kwargs: client)

    out = upload_sync.list_managed_objects("bucket", "prefix")
    assert out == {
        "Manual-counts/Cars/a.csv": 10,
        "other/x.csv": 2,
    }


def test_list_managed_objects_empty_prefix_returns_empty() -> None:
    assert upload_sync.list_managed_objects("bucket", "  ") == {}
