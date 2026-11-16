from __future__ import annotations

from types import SimpleNamespace

from starlette.requests import Request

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


class _SearchPageIterator:
    def __init__(self, prefixes: list[str]) -> None:
        self.prefixes = set(prefixes)
        self.pages = [object()]
        self.next_page_token = None


class _SearchClient:
    def __init__(self, prefixes_by_prefix: dict[str | None, list[str]]) -> None:
        self.prefixes_by_prefix = prefixes_by_prefix
        self.calls: list[str | None] = []

    def list_blobs(self, bucket_name, *, prefix=None, **kwargs):
        self.calls.append(prefix)
        return _SearchPageIterator(self.prefixes_by_prefix.get(prefix, []))


def test_recursive_search_returns_project_folder_without_listing_its_contents(monkeypatch) -> None:
    client = _SearchClient(
        {
            None: ["moved-from-storage/"],
            "moved-from-storage/": ["moved-from-storage/26-240035/"],
            # This would be returned if the search incorrectly recursed into the project.
            "moved-from-storage/26-240035/": ["moved-from-storage/26-240035/trajectories/"],
        }
    )
    monkeypatch.setattr(gcs_list, "get_settings", lambda: SimpleNamespace(gcs_bucket_name="test-bucket"))
    monkeypatch.setattr(gcs_list, "get_gcs_client", lambda: client)
    request = Request(
        {
            "type": "http",
            "http_version": "1.1",
            "method": "GET",
            "scheme": "http",
            "path": "/api/gcs/search-trj-paths",
            "raw_path": b"/api/gcs/search-trj-paths",
            "query_string": b"",
            "headers": [],
            "client": ("127.0.0.1", 12345),
            "server": ("testserver", 80),
        }
    )

    endpoint = getattr(gcs_list.search_trj_paths, "__wrapped__", gcs_list.search_trj_paths)
    result = endpoint(
        request,
        query="26-240035",
        prefix="",
        page_token=None,
        page_size=1000,
    )

    assert [(match.name, match.path) for match in result.matches] == [
        ("26-240035", "moved-from-storage/26-240035/")
    ]
    assert client.calls == [None, "moved-from-storage/"]
