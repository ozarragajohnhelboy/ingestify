from unittest.mock import patch

from fastapi import FastAPI
from fastapi.testclient import TestClient

from app.config import get_settings
from app.middleware.proxy_auth import ProxyAuthMiddleware


def _client() -> TestClient:
    app = FastAPI()
    app.add_middleware(ProxyAuthMiddleware)

    @app.get("/api/ping")
    def ping():
        return {"ok": True}

    return TestClient(app)


@patch("app.middleware.proxy_auth.resolve_created_by_display_name", return_value=None)
def test_api_401_without_proxy_user_or_windows_user(mock_resolve) -> None:
    get_settings.cache_clear()
    with patch.dict("os.environ", {"WINDOWS_USER": ""}, clear=False):
        get_settings.cache_clear()
        client = _client()
        assert client.get("/api/ping").status_code == 401
    mock_resolve.assert_not_called()


@patch("app.middleware.proxy_auth.resolve_created_by_display_name", return_value="Jane Doe")
def test_api_ok_with_windows_user_env(mock_resolve) -> None:
    get_settings.cache_clear()
    with patch.dict("os.environ", {"WINDOWS_USER": "jdoe"}, clear=False):
        get_settings.cache_clear()
        client = _client()
        response = client.get("/api/ping")
        assert response.status_code == 200
    mock_resolve.assert_called_once_with("jdoe")
