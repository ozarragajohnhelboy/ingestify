from __future__ import annotations

from app import db
from app import db_asyncpg


def test_json_dumps_db_preserves_unicode_in_filenames() -> None:
    payload = {
        "source_file": "25-140415_South Miañi, FL_Map V1.0(4).kmz",
        "site_name": "Cañada Norte",
    }
    serialized = db.json_dumps_db(payload)
    assert "Miañi" in serialized
    assert "Cañada" in serialized
    assert "\\u00f1" not in serialized


def test_job_trans_store_text_storage_preserves_unicode_payload() -> None:
    from app.services import job_trans_store

    serialized = job_trans_store._text_storage_value(
        {"source_file": "Site Niños.prn", "site_name": "Peña Blvd"}
    )
    assert serialized is not None
    assert "Niños" in serialized
    assert "Peña" in serialized
    assert "\\u00f1" not in serialized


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
