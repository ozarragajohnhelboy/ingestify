"""Helpers for asyncpg DatabaseWorker (ingestify-style COPY path)."""
from __future__ import annotations

from app.db import _normalize_database_url


def sqlalchemy_url_to_asyncpg_dsn(url: str) -> str:
    """Convert SQLAlchemy postgres URL to an asyncpg-compatible DSN."""
    value = _normalize_database_url(url or "")
    if not value:
        return ""
    if value.startswith("postgresql+psycopg2://"):
        return "postgresql://" + value[len("postgresql+psycopg2://") :]
    if value.startswith("postgresql+psycopg://"):
        return "postgresql://" + value[len("postgresql+psycopg://") :]
    if value.startswith("postgres://"):
        return "postgresql://" + value[len("postgres://") :]
    return value
