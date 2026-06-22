from __future__ import annotations

import app.services.trj_ingest as trj_ingest
from app.services.trj_ingest import _BlobStream, trj_blobs_exist


class _Blob:
    def __init__(self, name: str) -> None:
        self.name = name


def _fake_iter(mapping):
    def _iter(*, source_prefix):
        for blob in mapping.get(source_prefix, []):
            yield blob

    return _iter


def test_blob_stream_yields_all_and_counts(monkeypatch) -> None:
    blobs = [_Blob(f"p/{i:04d}.trj") for i in range(50)]
    monkeypatch.setattr(trj_ingest, "find_trj_blobs_iter", _fake_iter({"p": blobs}))

    stream = _BlobStream(["p"])
    got = list(iter(stream))

    assert [b.name for b in got] == [b.name for b in blobs]
    assert stream.counts.total == 50
    assert stream.counts.discovered == 50


def test_blob_stream_dedups_across_prefixes(monkeypatch) -> None:
    shared = _Blob("x/1.trj")
    monkeypatch.setattr(
        trj_ingest,
        "find_trj_blobs_iter",
        _fake_iter({"a": [shared], "b": [shared, _Blob("x/2.trj")]}),
    )

    stream = _BlobStream(["a", "b"])
    names = [b.name for b in iter(stream)]

    assert names == ["x/1.trj", "x/2.trj"]
    assert stream.counts.total == 2


def test_trj_blobs_exist_probe(monkeypatch) -> None:
    monkeypatch.setattr(
        trj_ingest,
        "find_trj_blobs_iter",
        _fake_iter({"has": [_Blob("h/1.trj")], "empty": []}),
    )

    assert trj_blobs_exist(source_prefixes=["empty", "has"]) is True
    assert trj_blobs_exist(source_prefixes=["empty"]) is False


def test_blob_stream_propagates_listing_error(monkeypatch) -> None:
    def _boom(*, source_prefix):
        yield _Blob("p/1.trj")
        raise RuntimeError("listing blew up")

    monkeypatch.setattr(trj_ingest, "find_trj_blobs_iter", _boom)

    stream = _BlobStream(["p"])
    it = iter(stream)
    assert next(it).name == "p/1.trj"
    try:
        next(it)
        raise AssertionError("expected the listing error to propagate")
    except RuntimeError as exc:
        assert "listing blew up" in str(exc)
