"""BT upload hybrid GCS routing."""

from __future__ import annotations

from google.auth.credentials import AnonymousCredentials

from app.config import get_settings
from app.services import gcs_client


def test_gcs_client_is_reused_for_the_same_endpoint(monkeypatch):
    monkeypatch.setenv("GCS_ENV", "emulator")
    monkeypatch.setenv("GCS_EMULATOR_HOST", "127.0.0.1:4444")
    monkeypatch.setenv("BT_UPLOAD_GCS_EMULATOR_ENABLED", "true")
    monkeypatch.setenv("BT_UPLOAD_GCS_EMULATOR_HOST", "192.168.10.7:4444")
    get_settings.cache_clear()
    gcs_client.settings = get_settings()
    gcs_client._clients.clear()

    first = gcs_client.get_gcs_client(for_bt_upload=True)
    second = gcs_client.get_gcs_client(for_bt_upload=True)
    assert first is second


def test_bt_upload_uses_dedicated_emulator_when_flag_on(monkeypatch):
    monkeypatch.setenv("GCS_ENV", "production")
    monkeypatch.setenv("GCS_BUCKET_NAME", "test-bucket")
    monkeypatch.setenv("GCS_EMULATOR_HOST", "127.0.0.1:4444")
    monkeypatch.setenv("BT_UPLOAD_GCS_EMULATOR_ENABLED", "true")
    monkeypatch.setenv("BT_UPLOAD_GCS_EMULATOR_HOST", "192.168.10.7:4444")
    get_settings.cache_clear()
    gcs_client.settings = get_settings()

    client = gcs_client.get_gcs_client(for_bt_upload=True)
    assert isinstance(client._credentials, AnonymousCredentials)
    assert client.api_endpoint == "http://192.168.10.7:4444"
    assert gcs_client.bt_upload_uses_emulator() is True


def test_bt_upload_follows_global_gcs_when_flag_off(monkeypatch):
    monkeypatch.setenv("GCS_ENV", "emulator")
    monkeypatch.setenv("GCS_BUCKET_NAME", "test-bucket")
    monkeypatch.setenv("GCS_EMULATOR_HOST", "127.0.0.1:4444")
    monkeypatch.setenv("BT_UPLOAD_GCS_EMULATOR_ENABLED", "false")
    monkeypatch.setenv("BT_UPLOAD_GCS_EMULATOR_HOST", "192.168.10.7:4444")
    get_settings.cache_clear()
    gcs_client.settings = get_settings()

    client = gcs_client.get_gcs_client(for_bt_upload=True)
    assert client.api_endpoint == "http://127.0.0.1:4444"
    assert gcs_client.bt_upload_uses_emulator() is False


def test_ensure_bucket_exists_is_cached(monkeypatch):
    monkeypatch.setenv("GCS_ENV", "emulator")
    monkeypatch.setenv("GCS_BUCKET_NAME", "test-bucket")
    monkeypatch.setenv("GCS_EMULATOR_HOST", "127.0.0.1:4444")
    monkeypatch.setenv("BT_UPLOAD_GCS_EMULATOR_ENABLED", "true")
    get_settings.cache_clear()
    gcs_client.settings = get_settings()
    gcs_client._ensured_buckets.clear()

    calls = {"get": 0}

    class _Bucket:
        def get_bucket(self, _name):
            calls["get"] += 1
            return object()

    monkeypatch.setattr(gcs_client, "get_gcs_client", lambda **_kwargs: _Bucket())
    gcs_client.ensure_bucket_exists("test-bucket", for_bt_upload=True)
    gcs_client.ensure_bucket_exists("test-bucket", for_bt_upload=True)
    assert calls["get"] == 1
