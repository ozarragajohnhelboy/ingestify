from __future__ import annotations

import io
import json

from app.trj.trj_jobs import load_trj_payload_from_blob


class _StreamingBlob:
    def __init__(self, name: str, content: bytes) -> None:
        self.name = name
        self.etag = "etag-stream"
        self.size = len(content)
        self.open_calls = 0
        self._content = content

    def open(self, mode: str):
        assert mode == "rb"
        self.open_calls += 1
        return io.BytesIO(self._content)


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
