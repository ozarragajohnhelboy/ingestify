from __future__ import annotations

import io
import json

from app.services.trj_ingest import (
    _cleanup_downloaded_file,
    _download_trj_blob,
    _parse_trj_content_for_database,
    load_trj_payload_from_blob,
)


class _StreamingBlob:
    def __init__(self, name: str, content: bytes) -> None:
        self.name = name
        self.etag = "etag-stream"
        self.size = len(content)
        self.open_calls = 0
        self.download_calls = 0
        self._content = content

    def open(self, mode: str):
        assert mode == "rb"
        self.open_calls += 1
        return io.BytesIO(self._content)

    def download_as_bytes(self) -> bytes:
        self.download_calls += 1
        return self._content

    def download_to_filename(self, path: str) -> None:
        raise AssertionError("blob.open() should be preferred over download_to_filename().")


def _trj_payload_bytes() -> bytes:
    return json.dumps(
        {
            "zones": [
                {
                    "name": "main",
                    "trajectories": [
                        {
                            "start_frame": 0,
                            "end_frame": 25,
                            "entry_name": "N",
                            "exit_name": "S",
                            "types": ["FHWA1"],
                        }
                    ],
                }
            ]
        }
    ).encode("utf-8")


def test_load_trj_payload_from_blob_uses_streaming_open() -> None:
    blob = _StreamingBlob("folder/20240101_080000.trj", _trj_payload_bytes())

    payload = load_trj_payload_from_blob(blob, blob.name)

    assert blob.open_calls == 1
    assert payload["zones"][0]["trajectories"][0]["entry_name"] == "N"


def test_downloaded_trj_parses_from_memory_via_download_as_bytes() -> None:
    blob = _StreamingBlob("folder/20240101_080000.trj", _trj_payload_bytes())

    downloaded = _download_trj_blob(1, blob)

    # Optimized pipeline pulls each small file in a single GET into memory,
    # avoiding a temp-file write + reread per file.
    assert blob.download_calls == 1
    assert blob.open_calls == 0
    assert downloaded.content == _trj_payload_bytes()

    parsed = _parse_trj_content_for_database(downloaded)

    assert parsed.success
    assert parsed.trajectory_count == 1
    assert parsed.rows[0]["movement"] == "ST"

    # In-memory downloads hold no OS resources; cleanup is a safe no-op.
    _cleanup_downloaded_file(downloaded)
