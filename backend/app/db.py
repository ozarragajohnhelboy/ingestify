from __future__ import annotations

import json
import os
from functools import lru_cache

from sqlalchemy import create_engine
from sqlalchemy.orm import DeclarativeBase, sessionmaker


class Base(DeclarativeBase):
    pass


def _build_url_from_secret_json(data: dict) -> str:
    """
    Supports common secret JSON formats.

    Example supported keys:
    {
      "username": "...",
      "password": "...",
      "host": "...",
      "port": 5432,
      "database": "..."
    }

    or:
    {
      "user": "...",
      "password": "...",
      "host": "...",
      "port": 5432,
      "dbname": "..."
    }
    """
    username = data.get("username") or data.get("user")
    password = data.get("password")
    host = data.get("host")
    port = data.get("port") or 5432
    database = data.get("database") or data.get("dbname") or data.get("db_name")

    if not all([username, password, host, database]):
        raise RuntimeError(
            "DB secret JSON is missing required fields. "
            "Expected username/user, password, host, and database/dbname."
        )

    return f"postgresql+psycopg2://{username}:{password}@{host}:{port}/{database}"


def _load_database_url_from_secret(secret_name: str) -> str:
    try:
        from google.cloud import secretmanager
    except ImportError as exc:
        raise RuntimeError(
            "google-cloud-secret-manager is not installed. "
            "Add google-cloud-secret-manager to requirements.txt."
        ) from exc

    client = secretmanager.SecretManagerServiceClient()
    response = client.access_secret_version(request={"name": secret_name})
    secret_value = response.payload.data.decode("utf-8").strip()

    if not secret_value:
        raise RuntimeError("DB secret value is empty.")

    # If the secret itself is already a SQLAlchemy/Postgres URL.
    if secret_value.startswith(("postgresql://", "postgresql+psycopg2://")):
        if secret_value.startswith("postgresql://"):
            return secret_value.replace("postgresql://", "postgresql+psycopg2://", 1)
        return secret_value

    # If the secret is JSON.
    try:
        data = json.loads(secret_value)
    except json.JSONDecodeError as exc:
        raise RuntimeError(
            "DB secret is not a Postgres URL and is not valid JSON."
        ) from exc

    if isinstance(data, str):
        if data.startswith(("postgresql://", "postgresql+psycopg2://")):
            return data.replace("postgresql://", "postgresql+psycopg2://", 1)
        raise RuntimeError("DB secret JSON string is not a Postgres URL.")

    if not isinstance(data, dict):
        raise RuntimeError("DB secret JSON must be an object or connection string.")

    # If JSON contains a full URL field.
    url = data.get("database_url") or data.get("DATABASE_URL") or data.get("url") or data.get("connection_string")
    if url:
        url = str(url)
        if url.startswith("postgresql://"):
            return url.replace("postgresql://", "postgresql+psycopg2://", 1)
        return url

    return _build_url_from_secret_json(data)


@lru_cache
def get_database_url() -> str:
    # Optional fallback if ever needed, but you do not need to add this to .env now.
    database_url = os.getenv("DATABASE_URL", "").strip()
    if database_url:
        if database_url.startswith("postgresql://"):
            return database_url.replace("postgresql://", "postgresql+psycopg2://", 1)
        return database_url

    secret_name = os.getenv("DB_SECRET_NAME", "").strip()
    if secret_name:
        return _load_database_url_from_secret(secret_name)

    raise RuntimeError("Set DB_SECRET_NAME or DATABASE_URL in the backend environment.")


DATABASE_URL = get_database_url()

engine = create_engine(
    DATABASE_URL,
    pool_pre_ping=True,
)

SessionLocal = sessionmaker(
    autocommit=False,
    autoflush=False,
    bind=engine,
)


def get_db():
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()