"""In-place PostgreSQL schema upgrades for bt-upload-app (models + legacy renames)."""
from __future__ import annotations

import logging
from typing import Any

from sqlalchemy import text
from sqlalchemy.engine import Connection, Engine
from sqlalchemy.exc import OperationalError

from app.config import get_settings
from app.db import Base
from app.models import db as _models  # noqa: F401
from app.services.job_trans_indexes import ensure_job_trans_indexes
from app.services.deliverable_bin_type import deliverable_bin_seed_rows, seed_deliverable_bin_types
from app.services.vehicle_type_seed import ensure_vehicle_type_schema, ensure_vehicle_types_seeded

logger = logging.getLogger(__name__)

# Drop order: children before parents (tbl_trans_object omitted from ALG list - added here).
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

_DELIVERABLE_TABLES = (
    "cfg_deliverable_config",
    "tbl_deliverable",
    "dim_deliv_direction",
    "dim_deliv_bin_type",
    "dim_deliv_interval_type",
    "dim_deliv_type",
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


def deliverables_schema_name() -> str:
    """Deliverables use the main app schema (public by default)."""
    return schema_name()


def _ident(value: str) -> str:
    return '"' + value.replace('"', '""') + '"'


def _qname(schema: str, table: str) -> str:
    return f"{_ident(schema)}.{_ident(table)}"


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
    conn.execute(text(f'ALTER TABLE "{schema}"."{table}" RENAME COLUMN "{old}" TO "{new}"'))  # nosemgrep: avoid-sqlalchemy-text -- SQL fragments/identifiers are code-defined constants; values use bound params.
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
        conn.execute(text(f'ALTER TABLE "{schema}"."{table}" DROP CONSTRAINT dim_job_trans_pkey'))  # nosemgrep: avoid-sqlalchemy-text -- SQL fragments/identifiers are code-defined constants; values use bound params.
        changes.append(f"{table}: dropped old primary key on {', '.join(pk_cols)}")
        pk_cols = []

    conn.execute(text(f'ALTER TABLE "{schema}"."{table}" ALTER COLUMN trans_id SET NOT NULL'))  # nosemgrep: avoid-sqlalchemy-text -- SQL fragments/identifiers are code-defined constants; values use bound params.
    if not pk_cols:
        conn.execute(text(f'ALTER TABLE "{schema}"."{table}" ADD CONSTRAINT dim_job_trans_pkey PRIMARY KEY (trans_id)'))  # nosemgrep: avoid-sqlalchemy-text -- SQL fragments/identifiers are code-defined constants; values use bound params.
        changes.append(f"{table}: added primary key on trans_id")
    else:
        changes.append(f"{table}: trans_id is already primary key")

    if column_exists(conn, table, "id", schema):
        conn.execute(text(f'ALTER TABLE "{schema}"."{table}" DROP COLUMN id'))  # nosemgrep: avoid-sqlalchemy-text -- SQL fragments/identifiers are code-defined constants; values use bound params.
        changes.append(f"{table}: dropped id column")
    else:
        changes.append(f"{table}: id column already absent")
    return changes


def rename_preserved_tables(conn: Connection, *, schema: str | None = None) -> None:
    """tbl_generator_template_asset -> cfg_template_asset when upgrading in place."""
    schema = schema or schema_name()
    old_name = _qualified(schema, "tbl_generator_template_asset")
    new_name = _qualified(schema, "cfg_template_asset")
    conn.execute(
        text(  # nosemgrep: avoid-sqlalchemy-text -- SQL fragments/identifiers are code-defined constants; values use bound params.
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
    conn.execute(text(f'ALTER TABLE "{schema}"."dim_loc" ADD COLUMN IF NOT EXISTS payload JSONB'))  # nosemgrep: avoid-sqlalchemy-text -- SQL fragments/identifiers are code-defined constants; values use bound params.
    conn.execute(text(f'ALTER TABLE "{schema}"."dim_loc" ADD COLUMN IF NOT EXISTS loc_index VARCHAR'))  # nosemgrep: avoid-sqlalchemy-text -- SQL fragments/identifiers are code-defined constants; values use bound params.
    conn.execute(
        text(f'CREATE INDEX IF NOT EXISTS idx_dim_loc_loc_index ON "{schema}"."dim_loc" (loc_index)')  # nosemgrep: avoid-sqlalchemy-text -- SQL fragments/identifiers are code-defined constants; values use bound params.
    )
    conn.execute(
        text(  # nosemgrep: avoid-sqlalchemy-text -- SQL fragments/identifiers are code-defined constants; values use bound params.
            f"""
            CREATE INDEX IF NOT EXISTS idx_dim_loc_payload_location_index
            ON "{schema}"."dim_loc" ((payload->>'location_index'))
            """
        )
    )


def drop_deliverable_tables(
    conn: Connection,
    *,
    schema: str | None = None,
) -> None:
    schema = schema or schema_name()
    for table in _DELIVERABLE_TABLES:
        conn.execute(text(f"DROP TABLE IF EXISTS {_qname(schema, table)} CASCADE"))  # nosemgrep: avoid-sqlalchemy-text -- SQL fragments/identifiers are code-defined constants; values use bound params.


def _is_current_tbl_deliverable(conn: Connection, schema: str) -> bool:
    return table_exists(conn, "tbl_deliverable", schema) and column_exists(
        conn, "tbl_deliverable", "appendix_json", schema
    ) and not column_exists(conn, "tbl_deliverable", "ingest_status", schema)


def drop_legacy_deliverable_tables(
    conn: Connection,
    *,
    schema: str | None = None,
) -> None:
    """Remove superseded deliverable layouts before creating tbl_deliverable / dim_deliv_*."""
    schema = schema or schema_name()
    for table in (
        "cfg_deliverable_file",
        "tbl_deliverable_data",
        "fact_deliverable",
        "deliverable_config",
        "dim_deliv_interval",
        "dim_direction",
        "dim_bin_type",
        "dim_interval_type",
    ):
        if table_exists(conn, table, schema):
            conn.execute(text(f"DROP TABLE {_qname(schema, table)} CASCADE"))  # nosemgrep: avoid-sqlalchemy-text -- SQL fragments/identifiers are code-defined constants; values use bound params.

    if table_exists(conn, "tbl_deliverable", schema) and not _is_current_tbl_deliverable(conn, schema):
        conn.execute(text(f"DROP TABLE {_qname(schema, 'tbl_deliverable')} CASCADE"))  # nosemgrep: avoid-sqlalchemy-text -- SQL fragments/identifiers are code-defined constants; values use bound params.

    if table_exists(conn, "dim_deliv_type", schema) and column_exists(
        conn, "dim_deliv_type", "type_code", schema
    ):
        conn.execute(text(f"DROP TABLE {_qname(schema, 'dim_deliv_type')} CASCADE"))  # nosemgrep: avoid-sqlalchemy-text -- SQL fragments/identifiers are code-defined constants; values use bound params.

    for table, legacy_column in (
        ("dim_deliv_direction", "direction_code"),
        ("dim_deliv_bin_type", "bin_type_code"),
    ):
        if table_exists(conn, table, schema) and column_exists(conn, table, legacy_column, schema):
            conn.execute(text(f"DROP TABLE {_qname(schema, table)} CASCADE"))  # nosemgrep: avoid-sqlalchemy-text -- SQL fragments/identifiers are code-defined constants; values use bound params.

    # Tables created in the old separate deliverables schema.
    old_schema = (get_settings().deliverables_schema or "").strip()
    if old_schema and old_schema != schema:
        for table in _DELIVERABLE_TABLES + (
            "fact_deliverable",
            "deliverable_config",
            "dim_direction",
            "dim_bin_type",
            "dim_interval_type",
            "cfg_deliverable_file",
            "tbl_deliverable_data",
            "tbl_deliverable",
            "dim_deliv_direction",
            "dim_deliv_bin_type",
            "dim_deliv_interval",
            "dim_deliv_type",
        ):
            if table_exists(conn, table, old_schema):
                conn.execute(text(f"DROP TABLE {_qname(old_schema, table)} CASCADE"))  # nosemgrep: avoid-sqlalchemy-text -- SQL fragments/identifiers are code-defined constants; values use bound params.
        conn.execute(text(f"DROP SCHEMA IF EXISTS {_ident(old_schema)} CASCADE"))  # nosemgrep: avoid-sqlalchemy-text -- SQL fragments/identifiers are code-defined constants; values use bound params.


_DELIVERABLE_DIM_TABLES = (
    "dim_deliv_type",
    "dim_deliv_interval_type",
    "dim_deliv_direction",
    "dim_deliv_bin_type",
)

_LEGACY_DELIVERABLE_DIRECTION_NAMES = (
    "NB",
    "SB",
    "EB",
    "WB",
    "NB2",
    "SB2",
    "EB2",
    "WB2",
    "Northbound",
    "Southbound",
    "Eastbound",
    "Westbound",
)

_runtime_seed_verified: set[str] = set()


def deliverable_dimension_tables_exist(conn: Connection, *, schema: str | None = None) -> bool:
    schema = schema or schema_name()
    return all(table_exists(conn, table, schema) for table in _DELIVERABLE_DIM_TABLES)


def deliverable_dimensions_have_rows(conn: Connection, *, schema: str | None = None) -> bool:
    schema = schema or schema_name()
    if not table_exists(conn, "dim_deliv_type", schema):
        return False
    return bool(
        conn.execute(
            text(f"SELECT EXISTS (SELECT 1 FROM {_qname(schema, 'dim_deliv_type')} LIMIT 1)")  # nosemgrep: avoid-sqlalchemy-text -- SQL fragments/identifiers are code-defined constants; values use bound params.
        ).scalar()
    )


def reset_deliverable_dimension_runtime_seed_cache() -> None:
    """Clear per-process seed cache (tests only)."""
    _runtime_seed_verified.clear()


def _cleanup_legacy_deliverable_directions(conn: Connection, *, schema: str) -> None:
    """One-time migration: detach fact rows from retired cardinal direction labels."""
    if not table_exists(conn, "tbl_deliverable", schema) or not table_exists(
        conn, "dim_deliv_direction", schema
    ):
        return
    legacy_names = list(_LEGACY_DELIVERABLE_DIRECTION_NAMES)
    conn.execute(
        text(  # nosemgrep: avoid-sqlalchemy-text -- SQL fragments/identifiers are code-defined constants; values use bound params.
            f"""
            UPDATE {_qname(schema, "tbl_deliverable")}
            SET direction_id = NULL
            WHERE direction_id IN (
                SELECT direction_id
                FROM {_qname(schema, "dim_deliv_direction")}
                WHERE direction_name = ANY(:legacy_names)
            )
            """
        ),
        {"legacy_names": legacy_names},
    )
    conn.execute(
        text(  # nosemgrep: avoid-sqlalchemy-text -- SQL fragments/identifiers are code-defined constants; values use bound params.
            f"""
            DELETE FROM {_qname(schema, "dim_deliv_direction")}
            WHERE direction_name = ANY(:legacy_names)
            """
        ),
        {"legacy_names": legacy_names},
    )


def _insert_deliverable_dimension_rows(conn: Connection, *, schema: str) -> None:
    deliv_type_rows = [
        {"deliv_type_name": "ATR Volume", "description": "category: atr"},
        {"deliv_type_name": "ATR Speed", "description": "category: atr"},
        {"deliv_type_name": "Turning Movement Count", "description": "category: intersection"},
        {"deliv_type_name": "Bikes and Peds", "description": "category: multimodal"},
        {"deliv_type_name": "Parking", "description": "category: parking"},
        {"deliv_type_name": "Drone", "description": "category: video"},
        {"deliv_type_name": "Synchro", "description": "category: traffic_model"},
        {"deliv_type_name": "Traffix", "description": "category: traffic_model"},
        {"deliv_type_name": "PRN", "description": "category: counter_export"},
        {"deliv_type_name": "Other Final Deliverable", "description": "category: other"},
    ]
    conn.execute(
        text(  # nosemgrep: avoid-sqlalchemy-text -- SQL fragments/identifiers are code-defined constants; values use bound params.
            f"""
            INSERT INTO {_qname(schema, "dim_deliv_type")}
                (deliv_type_name, description)
            VALUES (:deliv_type_name, :description)
            ON CONFLICT (deliv_type_name) DO NOTHING
            """
        ),
        deliv_type_rows,
    )

    interval_type_rows = [
        {"interval_type_name": "Timestamp"},
        {"interval_type_name": "15-minute"},
        {"interval_type_name": "Hourly"},
        {"interval_type_name": "Daily"},
    ]
    conn.execute(
        text(  # nosemgrep: avoid-sqlalchemy-text -- SQL fragments/identifiers are code-defined constants; values use bound params.
            f"""
            INSERT INTO {_qname(schema, "dim_deliv_interval_type")}
                (interval_type_name)
            VALUES (:interval_type_name)
            ON CONFLICT (interval_type_name) DO NOTHING
            """
        ),
        interval_type_rows,
    )

    direction_rows = [
        ("4 Entries", "Standard 4-leg intersection movements (NL/NT/NR, SL/ST/SR, EL/ET/ER, WL/WT/WR)"),
        ("Extra Legs", "Extra approach or turn legs only (E2L, NL2, ...)"),
        ("4 Entries with Extra Legs", "Standard 4-leg movements plus extra-leg columns"),
    ]
    conn.execute(
        text(  # nosemgrep: avoid-sqlalchemy-text -- SQL fragments/identifiers are code-defined constants; values use bound params.
            f"""
            INSERT INTO {_qname(schema, "dim_deliv_direction")}
                (direction_name, description)
            VALUES (:direction_name, :description)
            ON CONFLICT (direction_name) DO NOTHING
            """
        ),
        [{"direction_name": name, "description": desc} for name, desc in direction_rows],
    )

    bin_rows = [
        ("class", "Class 1"),
        ("class", "Class 2"),
        ("class", "Class 3"),
        ("class", "Class 4"),
        ("class", "Class 5"),
        ("class", "Class 6"),
        ("class", "Class 7"),
        ("class", "Class 8"),
        ("class", "Class 9"),
        ("class", "Class 10"),
        ("class", "Class 11"),
        ("class", "Class 12"),
        ("class", "Class 13"),
        ("fhwa", "FHWA 1"),
        ("fhwa", "FHWA 2"),
        ("fhwa", "FHWA 3"),
        ("fhwa", "FHWA 4"),
        ("fhwa", "FHWA 5"),
        ("fhwa", "FHWA 6"),
        ("fhwa", "FHWA 7"),
        ("fhwa", "FHWA 8"),
        ("fhwa", "FHWA 9"),
        ("fhwa", "FHWA 10"),
        ("fhwa", "FHWA 11"),
        ("fhwa", "FHWA 12"),
        ("fhwa", "FHWA 13"),
        ("speed", "<10 mph"),
        ("speed", "5-15 mph"),
        ("speed", "15-20 mph"),
        ("speed", "20-25 mph"),
        ("speed", "25-30 mph"),
        ("speed", "30-35 mph"),
        ("speed", "35-40 mph"),
        ("speed", "40-45 mph"),
        ("speed", "45-50 mph"),
        ("speed", "50-55 mph"),
        ("speed", "55-60 mph"),
        ("speed", "60-65 mph"),
        ("speed", "65-70 mph"),
        ("speed", "70+ mph"),
    ]
    seen_bins = {(category, name) for category, name in bin_rows}
    desc_by_key = {
        (category, name): desc for category, name, desc in deliverable_bin_seed_rows()
    }
    for category, name, desc in deliverable_bin_seed_rows():
        key = (category, name)
        if key not in seen_bins:
            bin_rows.append(key)
            seen_bins.add(key)
            desc_by_key[key] = desc
    conn.execute(
        text(  # nosemgrep: avoid-sqlalchemy-text -- SQL fragments/identifiers are code-defined constants; values use bound params.
            f"""
            INSERT INTO {_qname(schema, "dim_deliv_bin_type")}
                (bin_category, bin_name, description)
            VALUES (:bin_category, :bin_name, :description)
            ON CONFLICT (bin_category, bin_name) DO NOTHING
            """
        ),
        [
            {
                "bin_category": category,
                "bin_name": name,
                "description": desc_by_key.get((category, name)),
            }
            for category, name in bin_rows
        ],
    )


def _seed_deliverable_dimensions(conn: Connection, *, schema: str) -> None:
    _insert_deliverable_dimension_rows(conn, schema=schema)


def seed_deliverable_dimensions(conn: Connection, *, schema: str | None = None) -> None:
    """Idempotent seed for dim_deliv_* lookup tables (safe after TRUNCATE)."""
    schema = schema or schema_name()
    _insert_deliverable_dimension_rows(conn, schema=schema)
    seed_deliverable_bin_types(conn, schema=schema)


def seed_deliverable_dimensions_for_request(conn: Connection, *, schema: str | None = None) -> None:
    """Fast dim seed for API requests; never scans or updates tbl_deliverable."""
    schema = schema or schema_name()
    if not deliverable_dimension_tables_exist(conn, schema=schema):
        return

    populated = deliverable_dimensions_have_rows(conn, schema=schema)
    if populated:
        _runtime_seed_verified.add(schema)
        return

    if schema in _runtime_seed_verified:
        _runtime_seed_verified.discard(schema)

    seed_deliverable_dimensions(conn, schema=schema)

    if deliverable_dimensions_have_rows(conn, schema=schema):
        _runtime_seed_verified.add(schema)


def ensure_deliverable_schema(
    conn: Connection,
    *,
    schema: str | None = None,
) -> None:
    """Create final-deliverable tables in the main app schema (public by default)."""
    schema = schema or schema_name()

    conn.execute(text("CREATE EXTENSION IF NOT EXISTS pgcrypto"))
    drop_legacy_deliverable_tables(conn, schema=schema)

    conn.execute(
        text(  # nosemgrep: avoid-sqlalchemy-text -- SQL fragments/identifiers are code-defined constants; values use bound params.
            f"""
            CREATE TABLE IF NOT EXISTS {_qname(schema, "dim_deliv_type")} (
                deliv_type_id SMALLSERIAL PRIMARY KEY,
                deliv_type_name TEXT NOT NULL UNIQUE,
                description TEXT
            )
            """
        )
    )

    conn.execute(
        text(  # nosemgrep: avoid-sqlalchemy-text -- SQL fragments/identifiers are code-defined constants; values use bound params.
            f"""
            CREATE TABLE IF NOT EXISTS {_qname(schema, "dim_deliv_interval_type")} (
                interval_type_id SMALLSERIAL PRIMARY KEY,
                interval_type_name TEXT NOT NULL UNIQUE
            )
            """
        )
    )

    conn.execute(
        text(  # nosemgrep: avoid-sqlalchemy-text -- SQL fragments/identifiers are code-defined constants; values use bound params.
            f"""
            CREATE TABLE IF NOT EXISTS {_qname(schema, "dim_deliv_bin_type")} (
                bin_type_id SERIAL PRIMARY KEY,
                bin_category TEXT NOT NULL,
                bin_name TEXT NOT NULL,
                description TEXT,
                UNIQUE (bin_category, bin_name)
            )
            """
        )
    )

    conn.execute(
        text(  # nosemgrep: avoid-sqlalchemy-text -- SQL fragments/identifiers are code-defined constants; values use bound params.
            f"""
            CREATE TABLE IF NOT EXISTS {_qname(schema, "dim_deliv_direction")} (
                direction_id SMALLSERIAL PRIMARY KEY,
                direction_name TEXT NOT NULL UNIQUE,
                description TEXT
            )
            """
        )
    )

    conn.execute(
        text(  # nosemgrep: avoid-sqlalchemy-text -- SQL fragments/identifiers are code-defined constants; values use bound params.
            f"""
            CREATE TABLE IF NOT EXISTS {_qname(schema, "tbl_deliverable")} (
                deliv_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
                proj_id UUID NOT NULL
                    REFERENCES {_qname(schema, "dim_proj")} (proj_id),
                proj_date_id UUID NOT NULL
                    REFERENCES {_qname(schema, "dim_proj_date")} (proj_date_id),
                deliv_type_id SMALLINT NOT NULL
                    REFERENCES {_qname(schema, "dim_deliv_type")} (deliv_type_id),
                interval TIMESTAMPTZ,
                interval_type_id SMALLINT
                    REFERENCES {_qname(schema, "dim_deliv_interval_type")} (interval_type_id),
                bin_type_id INTEGER
                    REFERENCES {_qname(schema, "dim_deliv_bin_type")} (bin_type_id),
                direction_id SMALLINT
                    REFERENCES {_qname(schema, "dim_deliv_direction")} (direction_id),
                direction_json JSONB,
                uploaded_filename TEXT,
                appendix_json JSONB NOT NULL,
                created_at TIMESTAMPTZ NOT NULL DEFAULT now()
            )
            """
        )
    )

    conn.execute(
        text(  # nosemgrep: avoid-sqlalchemy-text -- SQL fragments/identifiers are code-defined constants; values use bound params.
            f"""
            CREATE TABLE IF NOT EXISTS {_qname(schema, "cfg_deliverable_config")} (
                config_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
                deliv_id UUID NOT NULL
                    REFERENCES {_qname(schema, "tbl_deliverable")} (deliv_id)
                    ON DELETE CASCADE,
                config_name TEXT NOT NULL,
                config_json JSONB NOT NULL,
                created_at TIMESTAMPTZ NOT NULL DEFAULT now()
            )
            """
        )
    )

    conn.execute(
        text(  # nosemgrep: avoid-sqlalchemy-text -- SQL fragments/identifiers are code-defined constants; values use bound params.
            f"""
            CREATE INDEX IF NOT EXISTS idx_tbl_deliv_proj
            ON {_qname(schema, "tbl_deliverable")} (proj_id)
            """
        )
    )
    conn.execute(
        text(  # nosemgrep: avoid-sqlalchemy-text -- SQL fragments/identifiers are code-defined constants; values use bound params.
            f"""
            CREATE INDEX IF NOT EXISTS idx_tbl_deliv_proj_date
            ON {_qname(schema, "tbl_deliverable")} (proj_date_id)
            """
        )
    )
    conn.execute(
        text(  # nosemgrep: avoid-sqlalchemy-text -- SQL fragments/identifiers are code-defined constants; values use bound params.
            f"""
            CREATE INDEX IF NOT EXISTS idx_tbl_deliv_type
            ON {_qname(schema, "tbl_deliverable")} (deliv_type_id)
            """
        )
    )
    conn.execute(
        text(  # nosemgrep: avoid-sqlalchemy-text -- SQL fragments/identifiers are code-defined constants; values use bound params.
            f"""
            CREATE INDEX IF NOT EXISTS idx_tbl_deliv_interval
            ON {_qname(schema, "tbl_deliverable")} (interval)
            """
        )
    )
    conn.execute(
        text(  # nosemgrep: avoid-sqlalchemy-text -- SQL fragments/identifiers are code-defined constants; values use bound params.
            f"""
            CREATE INDEX IF NOT EXISTS idx_tbl_deliv_direction
            ON {_qname(schema, "tbl_deliverable")} (direction_id)
            """
        )
    )
    conn.execute(
        text(  # nosemgrep: avoid-sqlalchemy-text -- SQL fragments/identifiers are code-defined constants; values use bound params.
            f"""
            CREATE INDEX IF NOT EXISTS idx_tbl_deliv_bin
            ON {_qname(schema, "tbl_deliverable")} (bin_type_id)
            """
        )
    )

    _cleanup_legacy_deliverable_directions(conn, schema=schema)
    seed_deliverable_dimensions(conn, schema=schema)


def drop_legacy_json_export_chunk_tables(conn: Connection, *, schema: str | None = None) -> None:
    """Remove deprecated chunk tracking tables (state now lives in dim_job_trans.payload)."""
    schema = schema or schema_name()
    for table in ("json_export_chunk_receipt", "json_export_chunk_session"):
        if table_exists(conn, table, schema):
            conn.execute(text(f"DROP TABLE {_qname(schema, table)} CASCADE"))  # nosemgrep: avoid-sqlalchemy-text -- SQL fragments/identifiers are code-defined constants; values use bound params.
            print(f"[schema] Dropped legacy table {schema}.{table}", flush=True)


def drop_app_tables(conn: Connection, *, schema: str | None = None) -> None:
    schema = schema or schema_name()
    for table in _APP_TABLES:
        conn.execute(text(f'DROP TABLE IF EXISTS "{schema}"."{table}" CASCADE'))  # nosemgrep: avoid-sqlalchemy-text -- SQL fragments/identifiers are code-defined constants; values use bound params.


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
        row = conn.execute(text(f'SELECT COUNT(*) FROM "{schema}"."dim_vehicle_type"')).fetchone()  # nosemgrep: avoid-sqlalchemy-text -- SQL fragments/identifiers are code-defined constants; values use bound params.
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


def print_deliverable_schema_summary(
    conn: Connection,
    *,
    schema: str | None = None,
) -> None:
    schema = schema or schema_name()
    tables = [t for t in _DELIVERABLE_TABLES if table_exists(conn, t, schema)]
    print(
        f"[schema] deliverable tables in {schema} ({len(tables)}): "
        + ", ".join(tables),
        flush=True,
    )


def apply_schema_migrations(engine: Engine, *, reset: bool = False) -> None:
    schema = schema_name()
    print(f"[schema] Using search_path schema: {schema}", flush=True)

    with engine.begin() as conn:
        conn.execute(text(f'SET LOCAL search_path TO "{schema}"'))  # nosemgrep: avoid-sqlalchemy-text -- SQL fragments/identifiers are code-defined constants; values use bound params.

        if reset:
            print("[schema] --reset: dropping app tables before recreate...", flush=True)
            drop_deliverable_tables(conn, schema=schema)
            drop_app_tables(conn, schema=schema)
        else:
            print(
                "[schema] Keeping existing tables; will CREATE missing + ALTER columns.",
                flush=True,
            )

        rename_preserved_tables(conn, schema=schema)
        drop_legacy_json_export_chunk_tables(conn, schema=schema)

    print("[schema] Creating / updating tables from SQLAlchemy models...", flush=True)
    Base.metadata.create_all(bind=engine)

    with engine.begin() as conn:
        conn.execute(text(f'SET LOCAL search_path TO "{schema}"'))  # nosemgrep: avoid-sqlalchemy-text -- SQL fragments/identifiers are code-defined constants; values use bound params.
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

        print("[schema] Ensuring final deliverable schema...", flush=True)
        ensure_deliverable_schema(conn, schema=schema)

    with engine.connect() as conn:
        conn.execute(text(f'SET search_path TO "{schema}"'))  # nosemgrep: avoid-sqlalchemy-text -- SQL fragments/identifiers are code-defined constants; values use bound params.
        print_schema_summary(conn, schema=schema)
        print_deliverable_schema_summary(conn, schema=schema)

    print("[schema] Done.", flush=True)
