from __future__ import annotations

from app.routers import gcs_list


class _FakeIterator:
    def __init__(self, prefixes: list[str]) -> None:
        self.prefixes = set(prefixes)

    def __iter__(self):
        return iter(())


class _FakeClient:
    def __init__(self, prefixes_by_prefix: dict[str, list[str]]) -> None:
        self.prefixes_by_prefix = prefixes_by_prefix
        self.calls: list[tuple[str, str | None, str | None, int]] = []

    def list_blobs(self, bucket_name, *, prefix=None, delimiter=None, max_results=None):
        self.calls.append((bucket_name, prefix, delimiter, max_results))
        return _FakeIterator(self.prefixes_by_prefix.get(prefix or "", []))


def test_search_child_folders_only_scans_direct_children() -> None:
    client = _FakeClient(
        {
            "moved-from-storage/": [
                "moved-from-storage/25-150018/",
                "moved-from-storage/25-180287/",
                "moved-from-storage/26-360103/",
            ],
            "moved-from-storage/25-150018/": [
                "moved-from-storage/25-150018/nested-25-value/",
            ],
        }
    )

    matches = gcs_list._search_child_folders(client, "bucket", "moved-from-storage/", "25-")

    assert matches == [
        "moved-from-storage/25-150018/",
        "moved-from-storage/25-180287/",
    ]
    assert client.calls == [("bucket", "moved-from-storage/", "/", 2000)]


def test_search_child_folders_does_not_match_parent_path() -> None:
    client = _FakeClient(
        {
            "moved-from-storage/": [
                "moved-from-storage/25-150018/",
                "moved-from-storage/26-360103/",
            ],
        }
    )

    matches = gcs_list._search_child_folders(client, "bucket", "moved-from-storage/", "moved")

    assert matches == []
