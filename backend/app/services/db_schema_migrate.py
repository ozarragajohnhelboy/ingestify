"""In-place PostgreSQL schema upgrades for bt-upload-app (models + legacy renames)."""
from __future__ import annotations

import json
import logging
from typing import Any

from sqlalchemy import text
from sqlalchemy.engine import Connection, Engine
from sqlalchemy.exc import OperationalError

from app.config import get_settings
from app.db import Base
from app.models import db as _models  # noqa: F401
from app.services.job_trans_indexes import ensure_job_trans_indexes
from app.services.vehicle_type_seed import ensure_vehicle_type_schema, ensure_vehicle_types_seeded

logger = logging.getLogger(__name__)

# Drop order: children before parents (tbl_trans_object omitted from ALG list — added here).
_APP_TABLES = (
    "tbl_trans_object",
    "tbl_job_trans",
    "dim_job_trans",
    "dim_loc",
    "dim_zone",
    "dim_proj_date",
    "tbl_proj_details",
    "dim_proj",
    "dim_client_info",
    "dim_vehicle_type",
    "cfg_template_asset",
)

# Generic id -> named PK columns (legacy SQLAlchemy default column names).
_PRIMARY_KEY_RENAMES = (
    ("tbl_trans_object", "id", "trans_obj_id"),
    ("tbl_proj_details", "id", "proj_dtls_id"),
    ("tbl_job_trans", "id", "job_txn_id"),
    ("cfg_template_asset", "id", "temp_asset_id"),
)

# Older tbl_trans_object layouts before named PK / job_txn_id FK.
_TRANS_OBJECT_LEGACY_RENAMES = (
    ("trans_object_id", "trans_obj_id"),
    ("trans_id", "job_txn_id"),
)


def schema_name() -> str:
    return (get_settings().db_schema or "").strip() or "public"


def _qualified(schema: str, table: str) -> str:
    return f"{schema}.{table}"


def wait_for_db(engine: Engine, *, max_attempts: int = 30, delay: float = 2.0) -> None:
    import time

    last_err: Exception | None = None
    for attempt in range(1, max_attempts + 1):
        try:
            with engine.connect() as conn:
                conn.execute(text("SELECT 1"))
            print(f"[schema] DB reachable on attempt {attempt}.", flush=True)
            return
        except OperationalError as exc:
            last_err = exc
            print(f"[schema] DB not ready (attempt {attempt}/{max_attempts}): {exc}", flush=True)
            time.sleep(delay)
    raise RuntimeError(f"Database not reachable after {max_attempts} attempts: {last_err}")


def table_exists(conn: Connection, table: str, schema: str | None = None) -> bool:
    schema = schema or schema_name()
    return bool(conn.execute(text("SELECT to_regclass(:name)"), {"name": _qualified(schema, table)}).scalar())


def column_exists(conn: Connection, table: str, column: str, schema: str | None = None) -> bool:
    schema = schema or schema_name()
    return bool(
        conn.execute(
            text(
                """
                SELECT 1
                FROM information_schema.columns
                WHERE table_schema = :schema
                  AND table_name = :table
                  AND column_name = :column
                """
            ),
            {"schema": schema, "table": table, "column": column},
        ).scalar()
    )


def primary_key_columns(conn: Connection, table: str, schema: str | None = None) -> list[str]:
    schema = schema or schema_name()
    rows = conn.execute(
        text(
            """
            SELECT a.attname
            FROM pg_index i
            JOIN pg_attribute a
              ON a.attrelid = i.indrelid
             AND a.attnum = ANY(i.indkey)
            WHERE i.indrelid = CAST(:table_name AS regclass)
              AND i.indisprimary
            ORDER BY array_position(i.indkey, a.attnum)
            """
        ),
        {"table_name": _qualified(schema, table)},
    ).fetchall()
    return [str(row[0]) for row in rows]


def rename_column(conn: Connection, table: str, old: str, new: str, *, schema: str | None = None) -> str:
    schema = schema or schema_name()
    if not table_exists(conn, table, schema):
        return f"{table}: missing table, skipped"
    has_old = column_exists(conn, table, old, schema)
    has_new = column_exists(conn, table, new, schema)
    if has_new and not has_old:
        return f"{table}: already has {new}"
    if not has_old:
        return f"{table}: {old} not found, skipped"
    if has_new:
        raise RuntimeError(f"{table}: both {old} and {new} exist; resolve manually before renaming")
    conn.execute(text(f'ALTER TABLE "{schema}"."{table}" RENAME COLUMN "{old}" TO "{new}"'))
    return f"{table}: renamed {old} -> {new}"


def rename_primary_key_columns(conn: Connection, *, schema: str | None = None) -> list[str]:
    schema = schema or schema_name()
    lines: list[str] = []
    for table, old, new in _PRIMARY_KEY_RENAMES:
        lines.append(rename_column(conn, table, old, new, schema=schema))
    return lines


def rename_legacy_trans_object_columns(conn: Connection, *, schema: str | None = None) -> list[str]:
    schema = schema or schema_name()
    table = "tbl_trans_object"
    if not table_exists(conn, table, schema):
        return [f"{table}: missing table, skipped"]
    lines: list[str] = []
    for old, new in _TRANS_OBJECT_LEGACY_RENAMES:
        lines.append(rename_column(conn, table, old, new, schema=schema))
    return lines


def promote_dim_job_trans_key(conn: Connection, *, schema: str | None = None) -> list[str]:
    schema = schema or schema_name()
    table = "dim_job_trans"
    if not table_exists(conn, table, schema):
        return [f"{table}: missing table, skipped"]

    changes: list[str] = []
    pk_cols = primary_key_columns(conn, table, schema)
    if pk_cols and pk_cols != ["trans_id"]:
        conn.execute(text(f'ALTER TABLE "{schema}"."{table}" DROP CONSTRAINT dim_job_trans_pkey'))
        changes.append(f"{table}: dropped old primary key on {', '.join(pk_cols)}")
        pk_cols = []

    conn.execute(text(f'ALTER TABLE "{schema}"."{table}" ALTER COLUMN trans_id SET NOT NULL'))
    if not pk_cols:
        conn.execute(text(f'ALTER TABLE "{schema}"."{table}" ADD CONSTRAINT dim_job_trans_pkey PRIMARY KEY (trans_id)'))
        changes.append(f"{table}: added primary key on trans_id")
    else:
        changes.append(f"{table}: trans_id is already primary key")

    if column_exists(conn, table, "id", schema):
        conn.execute(text(f'ALTER TABLE "{schema}"."{table}" DROP COLUMN id'))
        changes.append(f"{table}: dropped id column")
    else:
        changes.append(f"{table}: id column already absent")
    return changes


def rename_preserved_tables(conn: Connection, *, schema: str | None = None) -> None:
    """tbl_generator_template_asset → cfg_template_asset when upgrading in place."""
    schema = schema or schema_name()
    old_name = _qualified(schema, "tbl_generator_template_asset")
    new_name = _qualified(schema, "cfg_template_asset")
    conn.execute(
        text(
            f"""
            DO $$
            BEGIN
                IF to_regclass('{old_name}') IS NOT NULL
                   AND to_regclass('{new_name}') IS NULL THEN
                    ALTER TABLE "{schema}".tbl_generator_template_asset RENAME TO cfg_template_asset;
                END IF;
            END $$;
            """
        )
    )


def upgrade_dim_loc_schema(conn: Connection, *, schema: str | None = None) -> None:
    """BT Locations List: payload + loc_index on dim_loc."""
    schema = schema or schema_name()
    if not table_exists(conn, "dim_loc", schema):
        return
    conn.execute(text(f'ALTER TABLE "{schema}"."dim_loc" ADD COLUMN IF NOT EXISTS payload JSONB'))
    conn.execute(text(f'ALTER TABLE "{schema}"."dim_loc" ADD COLUMN IF NOT EXISTS loc_index VARCHAR'))
    conn.execute(
        text(f'CREATE INDEX IF NOT EXISTS idx_dim_loc_loc_index ON "{schema}"."dim_loc" (loc_index)')
    )
    conn.execute(
        text(
            f"""
            CREATE INDEX IF NOT EXISTS idx_dim_loc_payload_location_index
            ON "{schema}"."dim_loc" ((payload->>'location_index'))
            """
        )
    )


def drop_app_tables(conn: Connection, *, schema: str | None = None) -> None:
    schema = schema or schema_name()
    for table in _APP_TABLES:
        conn.execute(text(f'DROP TABLE IF EXISTS "{schema}"."{table}" CASCADE'))


def print_schema_summary(conn: Connection, *, schema: str | None = None) -> None:
    schema = schema or schema_name()
    tables = conn.execute(
        text(
            """
            SELECT table_name
            FROM information_schema.tables
            WHERE table_schema = :schema
              AND table_type = 'BASE TABLE'
            ORDER BY table_name
            """
        ),
        {"schema": schema},
    ).fetchall()
    vt_count: int | None = None
    if table_exists(conn, "dim_vehicle_type", schema):
        row = conn.execute(text(f'SELECT COUNT(*) FROM "{schema}"."dim_vehicle_type"')).fetchone()
        vt_count = int(row[0]) if row else 0
    loc_cols: list[str] = []
    if table_exists(conn, "dim_loc", schema):
        rows = conn.execute(
            text(
                """
                SELECT column_name
                FROM information_schema.columns
                WHERE table_schema = :schema AND table_name = 'dim_loc'
                ORDER BY ordinal_position
                """
            ),
            {"schema": schema},
        ).fetchall()
        loc_cols = [str(row[0]) for row in rows]

    print(f"[schema] schema={schema}", flush=True)
    print(f"[schema] Tables ({len(tables)}):", ", ".join(row[0] for row in tables), flush=True)
    if vt_count is not None:
        print(f"[schema] dim_vehicle_type rows: {vt_count}", flush=True)
    if loc_cols:
        print(f"[schema] dim_loc columns: {', '.join(loc_cols)}", flush=True)

    for table in ("tbl_trans_object", "tbl_job_trans", "dim_job_trans", "cfg_template_asset"):
        if not table_exists(conn, table, schema):
            print(f"[schema] {table}: MISSING", flush=True)
            continue
        cols = conn.execute(
            text(
                """
                SELECT column_name
                FROM information_schema.columns
                WHERE table_schema = :schema AND table_name = :table
                ORDER BY ordinal_position
                """
            ),
            {"schema": schema, "table": table},
        ).fetchall()
        pk = primary_key_columns(conn, table, schema)
        print(f"[schema] {table}: columns={[row[0] for row in cols]} pk={pk}", flush=True)


def apply_schema_migrations(engine: Engine, *, reset: bool = False) -> None:
    schema = schema_name()
    print(f"[schema] Using search_path schema: {schema}", flush=True)

    with engine.begin() as conn:
        conn.execute(text(f'SET LOCAL search_path TO "{schema}"'))

        if reset:
            print("[schema] --reset: dropping app tables before recreate...", flush=True)
            drop_app_tables(conn, schema=schema)
        else:
            print(
                "[schema] Keeping existing tables; will CREATE missing + ALTER columns.",
                flush=True,
            )

        rename_preserved_tables(conn, schema=schema)

    print("[schema] Creating / updating tables from SQLAlchemy models...", flush=True)
    Base.metadata.create_all(bind=engine)

    with engine.begin() as conn:
        conn.execute(text(f'SET LOCAL search_path TO "{schema}"'))
        conn.execute(text("SET LOCAL lock_timeout = '5s'"))
        conn.execute(text("SET LOCAL statement_timeout = '120s'"))

        for line in rename_primary_key_columns(conn, schema=schema):
            print(f"[schema] {line}", flush=True)
        for line in rename_legacy_trans_object_columns(conn, schema=schema):
            print(f"[schema] {line}", flush=True)
        for line in promote_dim_job_trans_key(conn, schema=schema):
            print(f"[schema] {line}", flush=True)

        print("[schema] Upgrading dim_loc (payload, loc_index)...", flush=True)
        upgrade_dim_loc_schema(conn, schema=schema)

        print("[schema] Upgrading vehicle types + tbl_trans_object FKs...", flush=True)
        ensure_vehicle_type_schema(conn)

        print("[schema] Ensuring dim_job_trans indexes...", flush=True)
        n = ensure_job_trans_indexes(conn)
        print(f"[schema] Ensured {n} dim_job_trans index(es).", flush=True)

        seeded = ensure_vehicle_types_seeded(conn)
        print(f"[schema] Seeded {seeded} new dim_vehicle_type row(s).", flush=True)

    with engine.connect() as conn:
        conn.execute(text(f'SET search_path TO "{schema}"'))
        print_schema_summary(conn, schema=schema)

    print("[schema] Done.", flush=True)
