from __future__ import annotations

from types import SimpleNamespace
from unittest.mock import MagicMock, patch

from app.db import get_engine


def test_get_engine_sets_utf8_client_encoding() -> None:
    get_engine.cache_clear()
    captured: dict = {}

    def fake_create_engine(_url: str, **kwargs):
        captured.update(kwargs)
        engine = MagicMock()
        engine.dialect.name = "postgresql"
        engine.url.drivername = "postgresql+psycopg2"
        return engine

    with patch("app.db.get_settings") as mock_settings, patch(
        "app.db.create_engine", side_effect=fake_create_engine
    ):
        mock_settings.return_value = SimpleNamespace(
            database_url="postgresql://user:pass@localhost/db",
            db_schema="public",
            database_pool_size=5,
            database_max_overflow=10,
            database_pool_timeout_sec=30,
        )
        engine = get_engine()

    get_engine.cache_clear()
    assert engine is not None
    assert captured["connect_args"]["client_encoding"] == "utf8"
