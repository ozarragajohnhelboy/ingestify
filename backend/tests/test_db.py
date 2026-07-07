from __future__ import annotations

from app import db
from app import db_asyncpg


def test_normalize_database_url_adds_psycopg2_driver(monkeypatch):
    monkeypatch.setattr(db, "_running_in_container", lambda: False)

    assert (
        db._normalize_database_url("postgresql://user:pass@localhost:5432/postgres")
        == "postgresql+psycopg2://user:pass@localhost:5432/postgres"
    )


def test_normalize_database_url_rewrites_localhost_inside_container(monkeypatch):
    monkeypatch.setattr(db, "_running_in_container", lambda: True)

    assert (
        db._normalize_database_url("postgresql://user:pass@localhost:5432/postgres")
        == "postgresql+psycopg2://user:pass@host.docker.internal:5432/postgres"
    )


def test_asyncpg_dsn_uses_normalized_database_url(monkeypatch):
    monkeypatch.setattr(db, "_running_in_container", lambda: True)

    assert (
        db_asyncpg.sqlalchemy_url_to_asyncpg_dsn("postgresql://user:pass@localhost:5432/postgres")
        == "postgresql://user:pass@host.docker.internal:5432/postgres"
    )
