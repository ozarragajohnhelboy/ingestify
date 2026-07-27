from __future__ import annotations

import inspect
from types import SimpleNamespace
from unittest.mock import MagicMock

from app.routers import deliverable


def _call_get_deliverable_asset(**kwargs):
    # CI wraps the endpoint with slowapi (needs a real Request); unwrap to the handler.
    return inspect.unwrap(deliverable.get_deliverable_asset)(**kwargs)


def test_safe_header_filename_strips_path_quotes_and_newlines() -> None:
    name = deliverable._safe_header_filename('..\\bad/"name\r\n.png')
    assert name == "name.png"


def test_get_deliverable_asset_inline_header(monkeypatch) -> None:
    fake_asset = SimpleNamespace(
        file_name='road photo "1".jpg',
        file_data=b"abc",
        content_type="image/jpeg",
    )
    monkeypatch.setattr(deliverable.deliverable_store, "get_deliverable_asset", lambda *_a, **_k: fake_asset)

    response = _call_get_deliverable_asset(
        request=SimpleNamespace(),
        asset_id="11111111-1111-1111-1111-111111111111",
        db=MagicMock(),
        disposition="inline",
    )

    assert response.status_code == 200
    assert response.media_type == "image/jpeg"
    assert response.body == b"abc"
    assert response.headers["content-disposition"] == 'inline; filename="road photo 1.jpg"'


def test_get_deliverable_asset_attachment_header(monkeypatch) -> None:
    fake_asset = SimpleNamespace(file_name="map.kmz", file_data=b"kmz", content_type=None)
    monkeypatch.setattr(deliverable.deliverable_store, "get_deliverable_asset", lambda *_a, **_k: fake_asset)

    response = _call_get_deliverable_asset(
        request=SimpleNamespace(),
        asset_id="22222222-2222-2222-2222-222222222222",
        db=MagicMock(),
        disposition="attachment",
    )

    assert response.status_code == 200
    assert response.media_type == "application/octet-stream"
    assert response.headers["content-disposition"] == 'attachment; filename="map.kmz"'
