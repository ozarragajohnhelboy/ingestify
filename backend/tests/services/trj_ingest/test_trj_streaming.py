from __future__ import annotations

import asyncio
import tarfile
from datetime import datetime, timezone
from io import BytesIO

from app.services.trj_ingest import stream_trj_blobs_as_tar


class _Blob:
    def __init__(self, name: str, payload: bytes) -> None:
        self.name = name
        self.size = len(payload)
        self.updated = datetime(2024, 1, 2, 3, 4, 5, tzinfo=timezone.utc)
        self._payload = payload

    def open(self, mode: str, **kwargs):
        del mode, kwargs
        return BytesIO(self._payload)


async def _collect_tar(blobs: list[_Blob], source_prefixes: list[str]) -> bytes:
    chunks = []
    async for chunk in stream_trj_blobs_as_tar(blobs, source_prefixes=source_prefixes, chunk_size=2):
        chunks.append(chunk)
    return b"".join(chunks)


def test_stream_trj_blobs_as_tar_preserves_file_boundaries() -> None:
    payload = asyncio.run(
        _collect_tar(
            [
                _Blob("root/a/one.trj", b"abc"),
                _Blob("root/a/two.trj", b"defg"),
            ],
            ["root/a"],
        )
    )

    with tarfile.open(fileobj=BytesIO(payload), mode="r:") as archive:
        names = archive.getnames()
        extracted = {
            name: archive.extractfile(name).read()
            for name in names
        }

    assert names == ["one.trj", "two.trj"]
    assert extracted == {
        "one.trj": b"abc",
        "two.trj": b"defg",
    }


def test_stream_trj_blobs_as_tar_disambiguates_duplicate_relative_names() -> None:
    payload = asyncio.run(
        _collect_tar(
            [
                _Blob("root/a/same.trj", b"a"),
                _Blob("root/b/same.trj", b"b"),
            ],
            ["root/a", "root/b"],
        )
    )

    with tarfile.open(fileobj=BytesIO(payload), mode="r:") as archive:
        names = archive.getnames()
        extracted = {
            name: archive.extractfile(name).read()
            for name in names
        }

    assert names == ["same.trj", "00002-same.trj"]
    assert extracted == {
        "same.trj": b"a",
        "00002-same.trj": b"b",
    }
