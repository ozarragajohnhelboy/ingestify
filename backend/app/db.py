from __future__ import annotations

import json
from collections.abc import Callable, Generator
from functools import lru_cache
from pathlib import Path
from typing import Any
from urllib.parse import urlsplit, urlunsplit

from sqlalchemy import create_engine
from sqlalchemy.orm import DeclarativeBase, Session, sessionmaker

from app.config import get_settings


class Base(DeclarativeBase):
    pass


def json_dumps_db(value: Any, *, default: Callable[..., str] = str, **kwargs: Any) -> str:
    """Serialize JSON for PostgreSQL jsonb bound params.

    Uses UTF-8 literals instead of \\uXXXX escapes so SQL_ASCII databases accept
    Unicode in filenames and labels stored in jsonb payloads.
    """
    return json.dumps(value, default=default, ensure_ascii=False, **kwargs)


def _running_in_container() -> bool:
    return Path("/.dockerenv").exists()


def _rewrite_container_localhost(url: str) -> str:
    parsed = urlsplit(url)
    if parsed.hostname not in {"localhost", "127.0.0.1"}:
        return url
    if not _running_in_container():
        return url

    userinfo = ""
    if parsed.username:
        userinfo = parsed.username
        if parsed.password:
            userinfo += f":{parsed.password}"
        userinfo += "@"
    host = "host.docker.internal"
    if parsed.port:
        host = f"{host}:{parsed.port}"
    return urlunsplit(
        (
            parsed.scheme,
            f"{userinfo}{host}",
            parsed.path,
            parsed.query,
            parsed.fragment,
        )
    )


def _normalize_database_url(url: str) -> str:
    value = url.strip()
    if value.startswith("postgres://"):
        value = "postgresql+psycopg2://" + value[len("postgres://") :]
        return _rewrite_container_localhost(value)
    if value.startswith("postgresql://") and "+" not in value.split("://", 1)[0]:
        value = "postgresql+psycopg2://" + value[len("postgresql://") :]
    return _rewrite_container_localhost(value)


@lru_cache
def get_engine():
    settings = get_settings()
    database_url = _normalize_database_url(settings.database_url or "")
    if not database_url:
        return None
    connect_args = {}
    if database_url.startswith("postgresql+psycopg2://"):
        connect_args["connect_timeout"] = 10
        connect_args["client_encoding"] = "utf8"
        has_options_in_url = "options=" in database_url.lower()
        if not has_options_in_url:
            schema = (settings.db_schema or "").strip() or "public"
            connect_args["options"] = f"-csearch_path={schema}"
    return create_engine(
        database_url,
        future=True,
        pool_pre_ping=True,
        connect_args=connect_args,
        pool_size=max(1, int(settings.database_pool_size)),
        max_overflow=max(0, int(settings.database_max_overflow)),
        pool_timeout=max(1, int(settings.database_pool_timeout_sec)),
    )


@lru_cache
def get_session_factory() -> sessionmaker[Session]:
    engine = get_engine()
    if engine is None:
        raise RuntimeError("DATABASE_URL is required")
    return sessionmaker(bind=engine, autoflush=False, autocommit=False, expire_on_commit=False, class_=Session)


def get_db() -> Generator[Session, None, None]:
    db = get_session_factory()()
    try:
        yield db
    finally:
        db.close()
