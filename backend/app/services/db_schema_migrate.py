"""In-place PostgreSQL schema upgrades for ingestify-app (models + legacy renames)."""
from __future__ import annotations

import logging
from typing import Any

from sqlalchemy import text
from sqlalchemy.engine import Connection, Engine
from sqlalchemy.exc import OperationalError

from app.config import get_settings
from app.db import Base
from app.models import db as _models  # noqa: F401
from app.deliverable.deliverable_types import deliverable_type_catalog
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


def column_udt_name(conn: Connection, table: str, column: str, schema: str | None = None) -> str | None:
    schema = schema or schema_name()
    row = conn.execute(
        text(
            """
            SELECT udt_name
            FROM information_schema.columns
            WHERE table_schema = :schema
              AND table_name = :table
              AND column_name = :column
            """
        ),
        {"schema": schema, "table": table, "column": column},
    ).first()
    return str(row[0]) if row else None


def _drop_fk_on_column(conn: Connection, *, schema: str, table: str, column: str) -> None:
    rows = conn.execute(
        text(
            """
            SELECT c.conname
            FROM pg_constraint c
            JOIN pg_class t ON t.oid = c.conrelid
            JOIN pg_namespace n ON n.oid = t.relnamespace
            JOIN pg_attribute a
              ON a.attrelid = c.conrelid
             AND a.attnum = ANY (c.conkey)
            WHERE n.nspname = :schema
              AND t.relname = :table
              AND c.contype = 'f'
              AND a.attname = :column
            """
        ),
        {"schema": schema, "table": table, "column": column},
    ).fetchall()
    qtable = _qname(schema, table)
    for (conname,) in rows:
        conn.execute(text(f"ALTER TABLE {qtable} DROP CONSTRAINT IF EXISTS {_ident(conname)}"))  # nosemgrep: avoid-sqlalchemy-text


def _drop_count_data_audit_triggers(conn: Connection, *, schema: str) -> None:
    triggers = (
        ("tbl_ingest_log", "trg_audit_tbl_ingest_log"),
        ("dim_study", "trg_audit_dim_study"),
        ("dim_movement", "trg_audit_dim_movement"),
        ("dim_class", "trg_audit_dim_class"),
        ("dim_metric", "trg_audit_dim_metric"),
        ("tbl_count_observation", "trg_audit_tbl_count_observation"),
    )
    for table, trigger_name in triggers:
        if table_exists(conn, table, schema):
            conn.execute(
                text(f"DROP TRIGGER IF EXISTS {_ident(trigger_name)} ON {_qname(schema, table)}")  # nosemgrep: avoid-sqlalchemy-text
            )


def _upgrade_dim_pk_to_uuid(
    conn: Connection,
    *,
    schema: str,
    dim_table: str,
    pk_col: str,
) -> None:
    if not table_exists(conn, dim_table, schema):
        return
    if column_udt_name(conn, dim_table, pk_col, schema) == "uuid":
        return

    qdim = _qname(schema, dim_table)
    qfact = _qname(schema, "tbl_count_observation")
    tmp_pk = f"{pk_col}_uuid"
    print(f"[schema] Upgrading {dim_table}.{pk_col} to UUID", flush=True)

    conn.execute(text(f"ALTER TABLE {qdim} ADD COLUMN IF NOT EXISTS {_ident(tmp_pk)} UUID"))  # nosemgrep: avoid-sqlalchemy-text
    conn.execute(text(f"UPDATE {qdim} SET {_ident(tmp_pk)} = gen_random_uuid() WHERE {_ident(tmp_pk)} IS NULL"))  # nosemgrep: avoid-sqlalchemy-text

    if table_exists(conn, "tbl_count_observation", schema) and column_exists(
        conn, "tbl_count_observation", pk_col, schema
    ):
        conn.execute(text(f"ALTER TABLE {qfact} ADD COLUMN IF NOT EXISTS {_ident(tmp_pk)} UUID"))  # nosemgrep: avoid-sqlalchemy-text
        conn.execute(
            text(  # nosemgrep: avoid-sqlalchemy-text
                f"""
                UPDATE {qfact} f
                SET {_ident(tmp_pk)} = d.{_ident(tmp_pk)}
                FROM {qdim} d
                WHERE f.{_ident(pk_col)} = d.{_ident(pk_col)}
                """
            )
        )
        _drop_fk_on_column(conn, schema=schema, table="tbl_count_observation", column=pk_col)
        conn.execute(text(f"ALTER TABLE {qfact} DROP COLUMN IF EXISTS {_ident(pk_col)}"))  # nosemgrep: avoid-sqlalchemy-text
        conn.execute(text(f"ALTER TABLE {qfact} RENAME COLUMN {_ident(tmp_pk)} TO {_ident(pk_col)}"))  # nosemgrep: avoid-sqlalchemy-text

    conn.execute(text(f"ALTER TABLE {qdim} DROP CONSTRAINT IF EXISTS {_ident(f'{dim_table}_pkey')}"))  # nosemgrep: avoid-sqlalchemy-text
    conn.execute(text(f"ALTER TABLE {qdim} DROP COLUMN IF EXISTS {_ident(pk_col)}"))  # nosemgrep: avoid-sqlalchemy-text
    conn.execute(text(f"ALTER TABLE {qdim} RENAME COLUMN {_ident(tmp_pk)} TO {_ident(pk_col)}"))  # nosemgrep: avoid-sqlalchemy-text
    conn.execute(text(f"ALTER TABLE {qdim} ALTER COLUMN {_ident(pk_col)} SET DEFAULT gen_random_uuid()"))  # nosemgrep: avoid-sqlalchemy-text
    conn.execute(text(f"ALTER TABLE {qdim} ALTER COLUMN {_ident(pk_col)} SET NOT NULL"))  # nosemgrep: avoid-sqlalchemy-text
    conn.execute(text(f"ALTER TABLE {qdim} ADD PRIMARY KEY ({_ident(pk_col)})"))  # nosemgrep: avoid-sqlalchemy-text

    if table_exists(conn, "tbl_count_observation", schema) and column_exists(
        conn, "tbl_count_observation", pk_col, schema
    ):
        conn.execute(
            text(  # nosemgrep: avoid-sqlalchemy-text
                f"""
                ALTER TABLE {qfact}
                ADD CONSTRAINT {_ident(f'tbl_count_observation_{pk_col}_fkey')}
                FOREIGN KEY ({_ident(pk_col)}) REFERENCES {qdim} ({_ident(pk_col)})
                """
            )
        )


def _upgrade_fact_pk_to_uuid(conn: Connection, *, schema: str) -> None:
    table = "tbl_count_observation"
    if not table_exists(conn, table, schema):
        return
    if column_udt_name(conn, table, "fact_id", schema) == "uuid":
        return

    qfact = _qname(schema, table)
    print("[schema] Upgrading tbl_count_observation.fact_id to UUID", flush=True)
    conn.execute(text(f"ALTER TABLE {qfact} ADD COLUMN IF NOT EXISTS fact_id_uuid UUID"))  # nosemgrep: avoid-sqlalchemy-text
    conn.execute(text(f"UPDATE {qfact} SET fact_id_uuid = gen_random_uuid() WHERE fact_id_uuid IS NULL"))  # nosemgrep: avoid-sqlalchemy-text
    conn.execute(text(f"ALTER TABLE {qfact} DROP CONSTRAINT IF EXISTS {_ident('tbl_count_observation_pkey')}"))  # nosemgrep: avoid-sqlalchemy-text
    conn.execute(text(f"ALTER TABLE {qfact} DROP COLUMN IF EXISTS fact_id"))  # nosemgrep: avoid-sqlalchemy-text
    conn.execute(text(f"ALTER TABLE {qfact} RENAME COLUMN fact_id_uuid TO fact_id"))  # nosemgrep: avoid-sqlalchemy-text
    conn.execute(text(f"ALTER TABLE {qfact} ALTER COLUMN fact_id SET DEFAULT gen_random_uuid()"))  # nosemgrep: avoid-sqlalchemy-text
    conn.execute(text(f"ALTER TABLE {qfact} ALTER COLUMN fact_id SET NOT NULL"))  # nosemgrep: avoid-sqlalchemy-text
    conn.execute(text(f"ALTER TABLE {qfact} ADD PRIMARY KEY (fact_id)"))  # nosemgrep: avoid-sqlalchemy-text


_COUNT_DATA_VIEW_NAMES = (
    "v_fact_traceability",
    "v_fact_with_interval_end",
    "v_study_period",
    "v_movement_parsed",
    "v_class_heavy",
)


def _drop_count_data_views(conn: Connection, *, schema: str) -> None:
    for view_name in _COUNT_DATA_VIEW_NAMES:
        conn.execute(text(f"DROP VIEW IF EXISTS {_qname(schema, view_name)} CASCADE"))  # nosemgrep: avoid-sqlalchemy-text


def _ensure_count_data_views(conn: Connection, *, schema: str) -> None:
    _drop_count_data_views(conn, schema=schema)
    conn.execute(
        text(  # nosemgrep: avoid-sqlalchemy-text
            f"""
            CREATE OR REPLACE VIEW {_qname(schema, "v_fact_traceability")} AS
            SELECT
                f.fact_id,
                f.obs_timestamp,
                f.value,
                s.study_id,
                s.deliverable_type,
                s.project_id,
                s.source_file,
                s.worksheet,
                i.ingest_id,
                i.file_name,
                i.file_hash,
                i.storage_path,
                m.movement_code,
                c.class_code,
                met.metric_name
            FROM {_qname(schema, "tbl_count_observation")} f
            JOIN {_qname(schema, "dim_study")} s ON s.study_id = f.study_id
            JOIN {_qname(schema, "tbl_ingest_log")} i ON i.ingest_id = f.ingest_id
            LEFT JOIN {_qname(schema, "dim_movement")} m ON m.movement_id = f.movement_id
            LEFT JOIN {_qname(schema, "dim_class")} c ON c.class_id = f.class_id
            JOIN {_qname(schema, "dim_metric")} met ON met.metric_id = f.metric_id
            """
        )
    )
    conn.execute(
        text(  # nosemgrep: avoid-sqlalchemy-text
            f"""
            CREATE OR REPLACE VIEW {_qname(schema, "v_fact_with_interval_end")} AS
            SELECT
                f.fact_id,
                f.study_id,
                f.ingest_id,
                f.movement_id,
                f.class_id,
                f.metric_id,
                f.obs_timestamp,
                f.value,
                f.created_at,
                f.created_by,
                f.obs_timestamp + (s.interval_min || ' minutes')::interval AS interval_end
            FROM {_qname(schema, "tbl_count_observation")} f
            JOIN {_qname(schema, "dim_study")} s ON s.study_id = f.study_id
            """
        )
    )
    conn.execute(
        text(  # nosemgrep: avoid-sqlalchemy-text
            f"""
            CREATE OR REPLACE VIEW {_qname(schema, "v_study_period")} AS
            SELECT
                study_id,
                MIN(obs_timestamp)::date AS start_date,
                MAX(obs_timestamp)::date AS end_date,
                MIN(obs_timestamp)::time AS start_time,
                MAX(obs_timestamp)::time AS end_time,
                TO_CHAR(MIN(obs_timestamp), 'Day') AS day_of_week
            FROM {_qname(schema, "tbl_count_observation")}
            GROUP BY study_id
            """
        )
    )
    conn.execute(
        text(  # nosemgrep: avoid-sqlalchemy-text
            f"""
            CREATE OR REPLACE VIEW {_qname(schema, "v_movement_parsed")} AS
            SELECT
                movement_id,
                movement_code,
                CASE
                    WHEN movement_code LIKE 'PED-%' THEN NULL
                    ELSE REGEXP_REPLACE(movement_code, '-[LTRU]$', '')
                END AS approach_direction,
                CASE
                    WHEN movement_code LIKE 'PED-%' THEN NULL
                    ELSE REGEXP_REPLACE(movement_code, '^.*-', '')
                END AS turn_type,
                CASE
                    WHEN movement_code LIKE 'PED-%' THEN SPLIT_PART(movement_code, '-', 2)::smallint
                    ELSE NULL
                END AS leg_number
            FROM {_qname(schema, "dim_movement")}
            """
        )
    )
    conn.execute(
        text(  # nosemgrep: avoid-sqlalchemy-text
            f"""
            CREATE OR REPLACE VIEW {_qname(schema, "v_class_heavy")} AS
            SELECT
                class_id,
                class_code,
                fhwa_class_number,
                CASE
                    WHEN fhwa_class_number >= 4 THEN TRUE
                    WHEN class_code IN (
                        'Medium Truck', 'Heavy Truck', 'Commercial Vehicle',
                        'Other Bus', 'School Bus'
                    ) THEN TRUE
                    ELSE FALSE
                END AS is_heavy
            FROM {_qname(schema, "dim_class")}
            """
        )
    )


def _migrate_count_data_integer_ids_to_uuid(conn: Connection, *, schema: str) -> None:
    if not table_exists(conn, "dim_movement", schema):
        return
    if column_udt_name(conn, "dim_movement", "movement_id", schema) == "uuid":
        return

    print("[schema] Migrating count-data integer/bigint IDs to UUID...", flush=True)
    _drop_count_data_views(conn, schema=schema)
    _drop_count_data_audit_triggers(conn, schema=schema)

    for dim_table, pk_col in (
        ("dim_metric", "metric_id"),
        ("dim_movement", "movement_id"),
        ("dim_class", "class_id"),
    ):
        _upgrade_dim_pk_to_uuid(conn, schema=schema, dim_table=dim_table, pk_col=pk_col)

    _upgrade_fact_pk_to_uuid(conn, schema=schema)


def _upgrade_dim_deliv_type_table(conn: Connection, *, schema: str) -> None:
    """Replace legacy smallint dim_deliv_type with UUID-backed count-data catalog."""
    if not table_exists(conn, "dim_deliv_type", schema):
        return
    if column_udt_name(conn, "dim_deliv_type", "deliv_type_id", schema) == "uuid":
        return
    print("[schema] Replacing legacy dim_deliv_type (integer PK) with UUID catalog", flush=True)
    conn.execute(text(f"DROP TABLE {_qname(schema, 'dim_deliv_type')} CASCADE"))  # nosemgrep: avoid-sqlalchemy-text


def _seed_dim_deliv_types(conn: Connection, *, schema: str) -> None:
    rows = [
        {
            "deliv_type_id": item["deliv_type_id"],
            "deliv_type_name": item["deliv_type_name"],
            "description": item["description"],
        }
        for item in deliverable_type_catalog()
    ]
    conn.execute(
        text(  # nosemgrep: avoid-sqlalchemy-text
            f"""
            INSERT INTO {_qname(schema, "dim_deliv_type")} (deliv_type_id, deliv_type_name, description)
            VALUES (CAST(:deliv_type_id AS uuid), :deliv_type_name, :description)
            ON CONFLICT (deliv_type_name) DO NOTHING
            """
        ),
        rows,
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


_COUNT_DATA_TABLES = (
    "tbl_count_observation",
    "dim_study",
    "tbl_ingest_log",
    "dim_movement",
    "dim_class",
    "dim_metric",
    "tbl_audit_log",
)

# Legacy names → current tbl_/dim_ convention (safe rename when old tables still exist).
_COUNT_DATA_RENAMES = (
    ("ingest_log", "tbl_ingest_log"),
    ("fact_count_observation", "tbl_count_observation"),
    ("audit_log", "tbl_audit_log"),
)


def _rename_count_data_legacy_tables(conn: Connection, *, schema: str) -> None:
    """Rename legacy count-data fact/log tables to tbl_* names.

    SQLAlchemy create_all may create empty target tables first; if so, drop the empty
    target and rename the legacy table that still holds data.
    """
    for old_name, new_name in _COUNT_DATA_RENAMES:
        old_exists = table_exists(conn, old_name, schema)
        new_exists = table_exists(conn, new_name, schema)
        if not old_exists:
            continue
        if new_exists:
            new_count = conn.execute(text(f'SELECT COUNT(*) FROM {_qname(schema, new_name)}')).scalar()  # nosemgrep: avoid-sqlalchemy-text
            old_count = conn.execute(text(f'SELECT COUNT(*) FROM {_qname(schema, old_name)}')).scalar()  # nosemgrep: avoid-sqlalchemy-text
            if int(new_count or 0) == 0 and int(old_count or 0) >= 0:
                # Drop empty new table (and dependent views) so rename can proceed.
                _drop_count_data_views(conn, schema=schema)
                conn.execute(text(f'DROP TABLE {_qname(schema, new_name)} CASCADE'))  # nosemgrep: avoid-sqlalchemy-text
                print(f"[schema] Dropped empty {schema}.{new_name} to allow rename from {old_name}", flush=True)
            else:
                print(
                    f"[schema] Keeping {schema}.{new_name} (rows={new_count}); "
                    f"legacy {old_name} still present (rows={old_count}) - drop manually if unused.",
                    flush=True,
                )
                continue
        conn.execute(
            text(f'ALTER TABLE {_qname(schema, old_name)} RENAME TO "{new_name}"')  # nosemgrep: avoid-sqlalchemy-text
        )
        print(f"[schema] Renamed {schema}.{old_name} -> {new_name}", flush=True)


def ensure_count_data_schema(conn: Connection, *, schema: str | None = None) -> None:
    """Star schema for queryable deliverable count observations."""
    schema = schema or schema_name()
    conn.execute(text("CREATE EXTENSION IF NOT EXISTS pgcrypto"))
    _rename_count_data_legacy_tables(conn, schema=schema)

    conn.execute(
        text(  # nosemgrep: avoid-sqlalchemy-text
            f"""
            CREATE TABLE IF NOT EXISTS {_qname(schema, "tbl_ingest_log")} (
                ingest_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
                file_name VARCHAR(255) NOT NULL,
                file_hash VARCHAR(64) NOT NULL UNIQUE,
                file_size_bytes BIGINT,
                storage_path VARCHAR(500),
                deliverable_type_detected VARCHAR(40),
                status VARCHAR(20) NOT NULL DEFAULT 'PENDING',
                error_message TEXT,
                row_count INT,
                ingested_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
                ingested_by VARCHAR(80) NOT NULL DEFAULT CURRENT_USER
            )
            """
        )
    )
    conn.execute(
        text(  # nosemgrep: avoid-sqlalchemy-text
            f"""
            CREATE TABLE IF NOT EXISTS {_qname(schema, "dim_study")} (
                study_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
                ingest_id UUID NOT NULL REFERENCES {_qname(schema, "tbl_ingest_log")} (ingest_id),
                deliverable_type VARCHAR(40) NOT NULL,
                project_id VARCHAR(40),
                segment_id VARCHAR(40),
                node_id VARCHAR(40),
                station_id VARCHAR(40),
                intersection_int_id VARCHAR(40),
                location_on VARCHAR(120),
                location_from VARCHAR(120),
                location_to VARCHAR(120),
                city VARCHAR(80),
                borough_code SMALLINT,
                fhwa_code SMALLINT,
                control_type VARCHAR(30),
                latitude DECIMAL(9,6),
                longitude DECIMAL(9,6),
                interval_min SMALLINT,
                machine_number VARCHAR(40),
                source_file VARCHAR(255),
                worksheet VARCHAR(120),
                notes TEXT,
                created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
                created_by VARCHAR(80) NOT NULL DEFAULT CURRENT_USER,
                updated_at TIMESTAMP,
                updated_by VARCHAR(80)
            )
            """
        )
    )
    # Existing DBs created before source_file/worksheet existed
    for col_sql in (
        f'ALTER TABLE {_qname(schema, "dim_study")} ADD COLUMN IF NOT EXISTS source_file VARCHAR(255)',
        f'ALTER TABLE {_qname(schema, "dim_study")} ADD COLUMN IF NOT EXISTS worksheet VARCHAR(120)',
    ):
        conn.execute(text(col_sql))  # nosemgrep: avoid-sqlalchemy-text
    _upgrade_dim_deliv_type_table(conn, schema=schema)
    conn.execute(
        text(  # nosemgrep: avoid-sqlalchemy-text
            f"""
            CREATE TABLE IF NOT EXISTS {_qname(schema, "dim_deliv_type")} (
                deliv_type_id UUID PRIMARY KEY,
                deliv_type_name VARCHAR(40) NOT NULL UNIQUE,
                description VARCHAR(200)
            )
            """
        )
    )
    _seed_dim_deliv_types(conn, schema=schema)
    conn.execute(
        text(  # nosemgrep: avoid-sqlalchemy-text
            f"""
            CREATE TABLE IF NOT EXISTS {_qname(schema, "dim_movement")} (
                movement_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
                movement_code VARCHAR(20) NOT NULL UNIQUE,
                description VARCHAR(120),
                created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
                created_by VARCHAR(80) NOT NULL DEFAULT CURRENT_USER
            )
            """
        )
    )
    conn.execute(
        text(  # nosemgrep: avoid-sqlalchemy-text
            f"""
            CREATE TABLE IF NOT EXISTS {_qname(schema, "dim_class")} (
                class_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
                class_code VARCHAR(40) NOT NULL UNIQUE,
                fhwa_class_number SMALLINT,
                created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
                created_by VARCHAR(80) NOT NULL DEFAULT CURRENT_USER
            )
            """
        )
    )
    conn.execute(
        text(  # nosemgrep: avoid-sqlalchemy-text
            f"""
            CREATE TABLE IF NOT EXISTS {_qname(schema, "dim_metric")} (
                metric_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
                metric_name VARCHAR(40) NOT NULL UNIQUE,
                unit VARCHAR(20) NOT NULL
            )
            """
        )
    )
    conn.execute(
        text(  # nosemgrep: avoid-sqlalchemy-text
            f"""
            CREATE TABLE IF NOT EXISTS {_qname(schema, "tbl_count_observation")} (
                fact_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
                study_id UUID NOT NULL REFERENCES {_qname(schema, "dim_study")} (study_id),
                ingest_id UUID NOT NULL REFERENCES {_qname(schema, "tbl_ingest_log")} (ingest_id),
                movement_id UUID REFERENCES {_qname(schema, "dim_movement")} (movement_id),
                class_id UUID REFERENCES {_qname(schema, "dim_class")} (class_id),
                metric_id UUID NOT NULL REFERENCES {_qname(schema, "dim_metric")} (metric_id),
                obs_timestamp TIMESTAMP NOT NULL,
                value DECIMAL(12,3) NOT NULL,
                created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
                created_by VARCHAR(80) NOT NULL DEFAULT CURRENT_USER
            )
            """
        )
    )
    conn.execute(
        text(  # nosemgrep: avoid-sqlalchemy-text
            f"""
            CREATE TABLE IF NOT EXISTS {_qname(schema, "tbl_audit_log")} (
                audit_id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
                table_name VARCHAR(60) NOT NULL,
                record_pk VARCHAR(40) NOT NULL,
                action VARCHAR(10) NOT NULL,
                changed_by VARCHAR(80) NOT NULL DEFAULT CURRENT_USER,
                changed_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
                old_data JSONB,
                new_data JSONB
            )
            """
        )
    )

    _migrate_count_data_integer_ids_to_uuid(conn, schema=schema)

    for stmt in (
        f"CREATE INDEX IF NOT EXISTS idx_tbl_count_obs_study ON {_qname(schema, 'tbl_count_observation')} (study_id)",
        f"CREATE INDEX IF NOT EXISTS idx_tbl_count_obs_ingest ON {_qname(schema, 'tbl_count_observation')} (ingest_id)",
        f"CREATE INDEX IF NOT EXISTS idx_tbl_count_obs_timestamp ON {_qname(schema, 'tbl_count_observation')} (obs_timestamp)",
        f"CREATE INDEX IF NOT EXISTS idx_tbl_count_obs_movement ON {_qname(schema, 'tbl_count_observation')} (movement_id)",
        f"CREATE INDEX IF NOT EXISTS idx_tbl_count_obs_class ON {_qname(schema, 'tbl_count_observation')} (class_id)",
        f"CREATE INDEX IF NOT EXISTS idx_tbl_count_obs_metric ON {_qname(schema, 'tbl_count_observation')} (metric_id)",
        f"CREATE INDEX IF NOT EXISTS idx_study_ingest ON {_qname(schema, 'dim_study')} (ingest_id)",
        f"CREATE INDEX IF NOT EXISTS idx_study_source_file ON {_qname(schema, 'dim_study')} (source_file)",
        f"CREATE INDEX IF NOT EXISTS idx_study_worksheet ON {_qname(schema, 'dim_study')} (worksheet)",
        f"CREATE INDEX IF NOT EXISTS idx_tbl_audit_table_pk ON {_qname(schema, 'tbl_audit_log')} (table_name, record_pk)",
        f"CREATE INDEX IF NOT EXISTS idx_tbl_audit_changed_at ON {_qname(schema, 'tbl_audit_log')} (changed_at)",
    ):
        conn.execute(text(stmt))  # nosemgrep: avoid-sqlalchemy-text

    _ensure_count_data_views(conn, schema=schema)

    metric_rows = [
        {"metric_name": "Volume Count", "unit": "vehicles"},
        {"metric_name": "Pedestrian Count", "unit": "peds"},
        {"metric_name": "Bike Count", "unit": "bikes"},
        {"metric_name": "Speed Observation", "unit": "mph"},
        {"metric_name": "Speed Bin Count", "unit": "vehicles"},
    ]
    conn.execute(
        text(  # nosemgrep: avoid-sqlalchemy-text
            f"""
            INSERT INTO {_qname(schema, "dim_metric")} (metric_id, metric_name, unit)
            VALUES (gen_random_uuid(), :metric_name, :unit)
            ON CONFLICT (metric_name) DO NOTHING
            """
        ),
        metric_rows,
    )

    _ensure_count_data_audit_triggers(conn, schema=schema)


def _ensure_count_data_audit_triggers(conn: Connection, *, schema: str) -> None:
    conn.execute(
        text(  # nosemgrep: avoid-sqlalchemy-text
            f"""
            CREATE OR REPLACE FUNCTION {_qname(schema, "fn_audit_trigger")}()
            RETURNS TRIGGER AS $$
            DECLARE
                pk_col TEXT := TG_ARGV[0];
                pk_value TEXT;
            BEGIN
                IF TG_OP = 'INSERT' THEN
                    EXECUTE format('SELECT ($1).%I::TEXT', pk_col) INTO pk_value USING NEW;
                    INSERT INTO {_qname(schema, "tbl_audit_log")} (table_name, record_pk, action, new_data)
                    VALUES (TG_TABLE_NAME, pk_value, 'INSERT', to_jsonb(NEW));
                    RETURN NEW;
                ELSIF TG_OP = 'UPDATE' THEN
                    EXECUTE format('SELECT ($1).%I::TEXT', pk_col) INTO pk_value USING NEW;
                    INSERT INTO {_qname(schema, "tbl_audit_log")} (table_name, record_pk, action, old_data, new_data)
                    VALUES (TG_TABLE_NAME, pk_value, 'UPDATE', to_jsonb(OLD), to_jsonb(NEW));
                    RETURN NEW;
                ELSIF TG_OP = 'DELETE' THEN
                    EXECUTE format('SELECT ($1).%I::TEXT', pk_col) INTO pk_value USING OLD;
                    INSERT INTO {_qname(schema, "tbl_audit_log")} (table_name, record_pk, action, old_data)
                    VALUES (TG_TABLE_NAME, pk_value, 'DELETE', to_jsonb(OLD));
                    RETURN OLD;
                END IF;
                RETURN NULL;
            END;
            $$ LANGUAGE plpgsql
            """
        )
    )
    conn.execute(
        text(  # nosemgrep: avoid-sqlalchemy-text
            f"""
            CREATE OR REPLACE FUNCTION {_qname(schema, "fn_set_updated_at")}()
            RETURNS TRIGGER AS $$
            BEGIN
                NEW.updated_at := CURRENT_TIMESTAMP;
                NEW.updated_by := CURRENT_USER;
                RETURN NEW;
            END;
            $$ LANGUAGE plpgsql
            """
        )
    )
    triggers = (
        ("tbl_ingest_log", "ingest_id", "trg_audit_tbl_ingest_log"),
        ("dim_study", "study_id", "trg_audit_dim_study"),
        ("dim_movement", "movement_id", "trg_audit_dim_movement"),
        ("dim_class", "class_id", "trg_audit_dim_class"),
        ("dim_metric", "metric_id", "trg_audit_dim_metric"),
        ("tbl_count_observation", "fact_id", "trg_audit_tbl_count_observation"),
    )
    for table, pk_col, trigger_name in triggers:
        conn.execute(
            text(  # nosemgrep: avoid-sqlalchemy-text
                f"""
                DO $$
                BEGIN
                    IF NOT EXISTS (
                        SELECT 1 FROM pg_trigger
                        WHERE tgname = '{trigger_name}'
                    ) THEN
                        CREATE TRIGGER {trigger_name}
                            AFTER INSERT OR UPDATE OR DELETE ON {_qname(schema, table)}
                            FOR EACH ROW EXECUTE FUNCTION {_qname(schema, "fn_audit_trigger")}('{pk_col}');
                    END IF;
                END $$;
                """
            )
        )
    conn.execute(
        text(  # nosemgrep: avoid-sqlalchemy-text
            f"""
            DO $$
            BEGIN
                IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'trg_dim_study_updated_at') THEN
                    CREATE TRIGGER trg_dim_study_updated_at
                        BEFORE UPDATE ON {_qname(schema, "dim_study")}
                        FOR EACH ROW EXECUTE FUNCTION {_qname(schema, "fn_set_updated_at")}();
                END IF;
            END $$;
            """
        )
    )


def drop_legacy_tbl_deliverable_schema(conn: Connection, *, schema: str | None = None) -> None:
    """Remove superseded tbl_deliverable / dim_deliv_* tables (replaced by count-data star schema)."""
    schema = schema or schema_name()
    for table in _DELIVERABLE_TABLES:
        if table_exists(conn, table, schema):
            conn.execute(text(f"DROP TABLE {_qname(schema, table)} CASCADE"))  # nosemgrep: avoid-sqlalchemy-text
            print(f"[schema] Dropped legacy deliverable table {schema}.{table}", flush=True)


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
    count_tables = [
        t
        for t in (
            "tbl_ingest_log",
            "dim_deliv_type",
            "dim_study",
            "dim_movement",
            "dim_class",
            "dim_metric",
            "tbl_count_observation",
            "tbl_audit_log",
        )
        if table_exists(conn, t, schema)
    ]
    print(
        f"[schema] count-data tables in {schema} ({len(count_tables)}): "
        + ", ".join(count_tables),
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
        # Rename count-data tables before create_all so models don't create empty tbl_* shells.
        _rename_count_data_legacy_tables(conn, schema=schema)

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

        print("[schema] Ensuring count-data star schema...", flush=True)
        ensure_count_data_schema(conn, schema=schema)
        drop_legacy_tbl_deliverable_schema(conn, schema=schema)

    with engine.connect() as conn:
        conn.execute(text(f'SET search_path TO "{schema}"'))  # nosemgrep: avoid-sqlalchemy-text -- SQL fragments/identifiers are code-defined constants; values use bound params.
        print_schema_summary(conn, schema=schema)
        print_deliverable_schema_summary(conn, schema=schema)

    print("[schema] Done.", flush=True)
