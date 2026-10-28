"""In-place PostgreSQL schema upgrades for ingestify-app (models + legacy renames)."""
from __future__ import annotations

import logging

from sqlalchemy import text
from sqlalchemy.engine import Connection, Engine
from sqlalchemy.exc import OperationalError

from app.config import get_settings
from app.db import Base
from app.models import db as _models  # noqa: F401
from app.services.job_trans_indexes import ensure_job_trans_indexes
from app.services.deliverable_bin_type import deliverable_bin_seed_rows, seed_deliverable_bin_types
from app.services.vehicle_type_seed import ensure_vehicle_types_seeded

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
    "tbl_users",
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


def index_exists(conn: Connection, index_name: str, schema: str | None = None) -> bool:
    schema = schema or schema_name()
    return bool(
        conn.execute(
            text(
                """
                SELECT 1
                FROM pg_class i
                JOIN pg_namespace n ON n.oid = i.relnamespace
                WHERE n.nspname = :schema
                  AND i.relkind = 'i'
                  AND i.relname = :name
                LIMIT 1
                """
            ),
            {"schema": schema, "name": index_name},
        ).scalar()
    )


def _is_lock_timeout(exc: OperationalError) -> bool:
    orig = getattr(exc, "orig", None)
    name = type(orig).__name__ if orig is not None else ""
    msg = str(exc).lower()
    return name == "LockNotAvailable" or "lock timeout" in msg or "locknotavailable" in msg


def _ddl_with_lock_retry(conn: Connection, sql: str, *, label: str, attempts: int = 8) -> None:
    """Run DDL that needs a table lock; retry after lock timeout without aborting the migration txn."""
    import time

    stmt = text(sql)
    for attempt in range(1, attempts + 1):
        nested = conn.begin_nested()
        try:
            conn.execute(stmt)
            nested.commit()
            return
        except OperationalError as exc:
            nested.rollback()
            if not _is_lock_timeout(exc) or attempt == attempts:
                raise
            print(
                f"[schema] {label}: lock timeout (attempt {attempt}/{attempts}), retrying...",
                flush=True,
            )
            time.sleep(min(2.0 * attempt, 10.0))


def column_is_nullable(conn: Connection, table: str, column: str, schema: str | None = None) -> bool | None:
    schema = schema or schema_name()
    value = conn.execute(
        text(
            """
            SELECT is_nullable
            FROM information_schema.columns
            WHERE table_schema = :schema
              AND table_name = :table
              AND column_name = :column
            """
        ),
        {"schema": schema, "table": table, "column": column},
    ).scalar()
    if value is None:
        return None
    return str(value).upper() == "YES"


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
        ("dim_deliv_job_trans", "trg_audit_dim_deliv_job_trans"),
        ("tbl_deliv_job_trans", "trg_audit_tbl_deliv_job_trans"),
        ("dim_deliv_movement", "trg_audit_dim_deliv_movement"),
        ("dim_deliv_class", "trg_audit_dim_deliv_class"),
        ("dim_deliv_metric", "trg_audit_dim_deliv_metric"),
        ("tbl_deliv_object", "trg_audit_tbl_deliv_object"),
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
    qfact = _qname(schema, "tbl_deliv_object")
    tmp_pk = f"{pk_col}_uuid"
    print(f"[schema] Upgrading {dim_table}.{pk_col} to UUID", flush=True)

    conn.execute(text(f"ALTER TABLE {qdim} ADD COLUMN IF NOT EXISTS {_ident(tmp_pk)} UUID"))  # nosemgrep: avoid-sqlalchemy-text
    conn.execute(text(f"UPDATE {qdim} SET {_ident(tmp_pk)} = gen_random_uuid() WHERE {_ident(tmp_pk)} IS NULL"))  # nosemgrep: avoid-sqlalchemy-text

    if table_exists(conn, "tbl_deliv_object", schema) and column_exists(
        conn, "tbl_deliv_object", pk_col, schema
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
        _drop_fk_on_column(conn, schema=schema, table="tbl_deliv_object", column=pk_col)
        conn.execute(text(f"ALTER TABLE {qfact} DROP COLUMN IF EXISTS {_ident(pk_col)}"))  # nosemgrep: avoid-sqlalchemy-text
        conn.execute(text(f"ALTER TABLE {qfact} RENAME COLUMN {_ident(tmp_pk)} TO {_ident(pk_col)}"))  # nosemgrep: avoid-sqlalchemy-text

    conn.execute(text(f"ALTER TABLE {qdim} DROP CONSTRAINT IF EXISTS {_ident(f'{dim_table}_pkey')}"))  # nosemgrep: avoid-sqlalchemy-text
    conn.execute(text(f"ALTER TABLE {qdim} DROP COLUMN IF EXISTS {_ident(pk_col)}"))  # nosemgrep: avoid-sqlalchemy-text
    conn.execute(text(f"ALTER TABLE {qdim} RENAME COLUMN {_ident(tmp_pk)} TO {_ident(pk_col)}"))  # nosemgrep: avoid-sqlalchemy-text
    conn.execute(text(f"ALTER TABLE {qdim} ALTER COLUMN {_ident(pk_col)} SET DEFAULT gen_random_uuid()"))  # nosemgrep: avoid-sqlalchemy-text
    conn.execute(text(f"ALTER TABLE {qdim} ALTER COLUMN {_ident(pk_col)} SET NOT NULL"))  # nosemgrep: avoid-sqlalchemy-text
    conn.execute(text(f"ALTER TABLE {qdim} ADD PRIMARY KEY ({_ident(pk_col)})"))  # nosemgrep: avoid-sqlalchemy-text

    if table_exists(conn, "tbl_deliv_object", schema) and column_exists(
        conn, "tbl_deliv_object", pk_col, schema
    ):
        conn.execute(
            text(  # nosemgrep: avoid-sqlalchemy-text
                f"""
                ALTER TABLE {qfact}
                ADD CONSTRAINT {_ident(f'tbl_deliv_object_{pk_col}_fkey')}
                FOREIGN KEY ({_ident(pk_col)}) REFERENCES {qdim} ({_ident(pk_col)})
                """
            )
        )


def _upgrade_fact_pk_to_uuid(conn: Connection, *, schema: str) -> None:
    table = "tbl_deliv_object"
    if not table_exists(conn, table, schema):
        return
    pk_col = "trans_obj_id" if column_exists(conn, table, "trans_obj_id", schema) else "fact_id"
    if column_udt_name(conn, table, pk_col, schema) == "uuid":
        return

    qfact = _qname(schema, table)
    print(f"[schema] Upgrading tbl_deliv_object.{pk_col} to UUID", flush=True)
    tmp = f"{pk_col}_uuid"
    conn.execute(text(f"ALTER TABLE {qfact} ADD COLUMN IF NOT EXISTS {_ident(tmp)} UUID"))  # nosemgrep: avoid-sqlalchemy-text
    conn.execute(text(f"UPDATE {qfact} SET {_ident(tmp)} = gen_random_uuid() WHERE {_ident(tmp)} IS NULL"))  # nosemgrep: avoid-sqlalchemy-text
    conn.execute(text(f"ALTER TABLE {qfact} DROP CONSTRAINT IF EXISTS {_ident('tbl_deliv_object_pkey')}"))  # nosemgrep: avoid-sqlalchemy-text
    conn.execute(text(f"ALTER TABLE {qfact} DROP COLUMN IF EXISTS {_ident(pk_col)}"))  # nosemgrep: avoid-sqlalchemy-text
    conn.execute(text(f"ALTER TABLE {qfact} RENAME COLUMN {_ident(tmp)} TO {_ident(pk_col)}"))  # nosemgrep: avoid-sqlalchemy-text
    conn.execute(text(f"ALTER TABLE {qfact} ALTER COLUMN {_ident(pk_col)} SET DEFAULT gen_random_uuid()"))  # nosemgrep: avoid-sqlalchemy-text
    conn.execute(text(f"ALTER TABLE {qfact} ALTER COLUMN {_ident(pk_col)} SET NOT NULL"))  # nosemgrep: avoid-sqlalchemy-text
    conn.execute(text(f"ALTER TABLE {qfact} ADD PRIMARY KEY ({_ident(pk_col)})"))  # nosemgrep: avoid-sqlalchemy-text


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


def _drop_deliv_audit_log(conn: Connection, *, schema: str) -> None:
    """Remove deliverable audit log + triggers (no longer used)."""
    _drop_count_data_audit_triggers(conn, schema=schema)
    for table in ("tbl_deliv_audit_log", "tbl_audit_log", "audit_log"):
        if table_exists(conn, table, schema):
            conn.execute(text(f"DROP TABLE {_qname(schema, table)} CASCADE"))  # nosemgrep: avoid-sqlalchemy-text
            print(f"[schema] Dropped {schema}.{table}", flush=True)
    # Audit helper functions are unused after audit log removal
    for fn in ("fn_audit_trigger",):
        conn.execute(text(f"DROP FUNCTION IF EXISTS {_qname(schema, fn)}() CASCADE"))  # nosemgrep: avoid-sqlalchemy-text


def _migrate_count_data_integer_ids_to_uuid(conn: Connection, *, schema: str) -> None:
    movement_table = "dim_deliv_movement" if table_exists(conn, "dim_deliv_movement", schema) else "dim_movement"
    if not table_exists(conn, movement_table, schema):
        return
    if column_udt_name(conn, movement_table, "movement_id", schema) == "uuid":
        return

    print("[schema] Migrating count-data integer/bigint IDs to UUID...", flush=True)
    _drop_count_data_views(conn, schema=schema)
    _drop_count_data_audit_triggers(conn, schema=schema)

    for dim_table, pk_col in (
        ("dim_deliv_metric", "metric_id"),
        ("dim_deliv_movement", "movement_id"),
        ("dim_deliv_class", "class_id"),
    ):
        _upgrade_dim_pk_to_uuid(conn, schema=schema, dim_table=dim_table, pk_col=pk_col)

    _upgrade_fact_pk_to_uuid(conn, schema=schema)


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

    trans_id_nullable = column_is_nullable(conn, table, "trans_id", schema)
    if trans_id_nullable is True:
        conn.execute(text(f'ALTER TABLE "{schema}"."{table}" ALTER COLUMN trans_id SET NOT NULL'))  # nosemgrep: avoid-sqlalchemy-text -- SQL fragments/identifiers are code-defined constants; values use bound params.
        changes.append(f"{table}: set trans_id NOT NULL")
    else:
        changes.append(f"{table}: trans_id already NOT NULL")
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
    """BT Locations List: payload + loc_index on dim_loc.

    Skip ALTER/CREATE when objects already exist. ``ADD COLUMN IF NOT EXISTS`` still
    takes ACCESS EXCLUSIVE and fails under lock_timeout on a busy live ``dim_loc``.
    """
    schema = schema or schema_name()
    if not table_exists(conn, "dim_loc", schema):
        return
    qtable = _qname(schema, "dim_loc")
    for column, ddl in (("payload", "JSONB"), ("loc_index", "VARCHAR")):
        if column_exists(conn, "dim_loc", column, schema):
            print(f"[schema] dim_loc: {column} already present", flush=True)
            continue
        _ddl_with_lock_retry(
            conn,
            f"ALTER TABLE {qtable} ADD COLUMN IF NOT EXISTS {_ident(column)} {ddl}",  # nosemgrep: avoid-sqlalchemy-text -- SQL fragments/identifiers are code-defined constants; values use bound params.
            label=f"dim_loc ADD {column}",
        )
        print(f"[schema] dim_loc: added {column}", flush=True)

    indexes: tuple[tuple[str, str], ...] = (
        (
            "idx_dim_loc_loc_index",
            f"CREATE INDEX IF NOT EXISTS idx_dim_loc_loc_index ON {qtable} (loc_index)",
        ),
        (
            "idx_dim_loc_payload_location_index",
            f"CREATE INDEX IF NOT EXISTS idx_dim_loc_payload_location_index "
            f"ON {qtable} ((payload->>'location_index'))",
        ),
    )
    for index_name, sql in indexes:
        if index_exists(conn, index_name, schema):
            print(f"[schema] dim_loc: {index_name} already present", flush=True)
            continue
        _ddl_with_lock_retry(conn, sql, label=f"dim_loc {index_name}")  # nosemgrep: avoid-sqlalchemy-text -- SQL fragments/identifiers are code-defined constants; values use bound params.
        print(f"[schema] dim_loc: created {index_name}", flush=True)


def ensure_vehicle_type_schema(conn: Connection) -> None:
    """dim_vehicle_type + tbl_trans_object vehicle_type / job_txn columns, FKs, indexes."""
    schema = schema_name()
    if not table_exists(conn, "dim_vehicle_type", schema):
        conn.execute(
            text(  # nosemgrep: avoid-sqlalchemy-text -- SQL fragments/identifiers are code-defined constants; values use bound params.
                """
                CREATE TABLE IF NOT EXISTS dim_vehicle_type (
                    vehicle_type_id UUID PRIMARY KEY,
                    type_code VARCHAR(32) NOT NULL UNIQUE,
                    display_name TEXT NOT NULL,
                    source_system VARCHAR(16) NOT NULL,
                    category VARCHAR(32),
                    fhwa_number INTEGER,
                    manual_count_folder VARCHAR(32),
                    legacy_codes JSONB,
                    sort_order INTEGER NOT NULL DEFAULT 0,
                    is_active BOOLEAN NOT NULL DEFAULT true,
                    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
                )
                """
            )
        )

    # ADD COLUMN IF NOT EXISTS still takes ACCESS EXCLUSIVE; skip when present
    # so migrate can finish on a busy live tbl_trans_object.
    trans_cols: tuple[tuple[str, str], ...] = (
        ("job_txn_id", "UUID"),
        ("speed", "DOUBLE PRECISION"),
        ("confidence_value", "DOUBLE PRECISION"),
        ("vehicle_type_id", "UUID"),
    )
    if table_exists(conn, "tbl_trans_object", schema):
        for column, ddl in trans_cols:
            if column_exists(conn, "tbl_trans_object", column, schema):
                print(f"[schema] tbl_trans_object: {column} already present", flush=True)
                continue
            _ddl_with_lock_retry(
                conn,
                f'ALTER TABLE "{schema}"."tbl_trans_object" '
                f"ADD COLUMN IF NOT EXISTS {column} {ddl}",
                label=f"tbl_trans_object ADD {column}",
            )
            print(f"[schema] tbl_trans_object: added {column}", flush=True)

    has_vehicle_type_fk = conn.execute(
        text(
            """
            SELECT 1
            FROM pg_constraint con
            JOIN pg_class rel ON rel.oid = con.conrelid
            JOIN pg_attribute att
              ON att.attrelid = rel.oid
             AND att.attnum = ANY (con.conkey)
            WHERE rel.relname = 'tbl_trans_object'
              AND con.contype = 'f'
              AND att.attname = 'vehicle_type_id'
            LIMIT 1
            """
        )
    ).scalar()
    if not has_vehicle_type_fk:
        _ddl_with_lock_retry(
            conn,
            """
            ALTER TABLE tbl_trans_object
                ADD CONSTRAINT fk_tbl_trans_object_vehicle_type_id
                FOREIGN KEY (vehicle_type_id)
                REFERENCES dim_vehicle_type(vehicle_type_id)
                ON DELETE SET NULL
                NOT VALID
            """,
            label="tbl_trans_object FK vehicle_type_id",
        )

    needs_validate = conn.execute(
        text(
            """
            SELECT 1
            FROM pg_constraint
            WHERE conname = 'fk_tbl_trans_object_vehicle_type_id'
              AND NOT convalidated
            LIMIT 1
            """
        )
    ).scalar()
    if needs_validate:
        _ddl_with_lock_retry(
            conn,
            "ALTER TABLE tbl_trans_object VALIDATE CONSTRAINT fk_tbl_trans_object_vehicle_type_id",
            label="tbl_trans_object VALIDATE FK vehicle_type_id",
        )

    has_job_txn_fk = conn.execute(
        text(
            """
            SELECT 1
            FROM pg_constraint
            WHERE conname = 'fk_tbl_trans_object_job_txn_id'
            LIMIT 1
            """
        )
    ).scalar()
    if not has_job_txn_fk:
        _ddl_with_lock_retry(
            conn,
            """
            ALTER TABLE tbl_trans_object
                ADD CONSTRAINT fk_tbl_trans_object_job_txn_id
                FOREIGN KEY (job_txn_id)
                REFERENCES tbl_job_trans(job_txn_id)
                ON DELETE CASCADE
                NOT VALID
            """,
            label="tbl_trans_object FK job_txn_id",
        )
    indexes: tuple[tuple[str, str], ...] = (
        (
            "idx_tbl_trans_object_job_txn_id",
            'CREATE INDEX IF NOT EXISTS idx_tbl_trans_object_job_txn_id '
            f'ON "{schema}"."tbl_trans_object" (job_txn_id)',
        ),
        (
            "idx_tbl_trans_object_vehicle_type_id",
            'CREATE INDEX IF NOT EXISTS idx_tbl_trans_object_vehicle_type_id '
            f'ON "{schema}"."tbl_trans_object" (vehicle_type_id)',
        ),
    )
    for index_name, sql in indexes:
        if index_exists(conn, index_name, schema):
            print(f"[schema] tbl_trans_object: {index_name} already present", flush=True)
            continue
        _ddl_with_lock_retry(conn, sql, label=f"tbl_trans_object {index_name}")
        print(f"[schema] tbl_trans_object: created {index_name}", flush=True)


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
        {"deliv_type_name": "Supporting file", "description": "category: supporting"},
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
        ("class", "Class 14"),
        ("class", "Class 15"),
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
        ("fhwa", "FHWA 14"),
        ("fhwa", "FHWA 15"),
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
    "tbl_deliv_assets",
    "tbl_deliv_object",
    "tbl_deliv_job_trans",
)

# Parallel dim mirrors retired when deliverables share raw upload dims / dim_job_trans.
_DELIV_PARALLEL_DIM_TABLES = (
    "dim_deliv_job_trans",
    "dim_deliv_loc",
    "dim_deliv_proj",
    "dim_deliv_client_info",
    "dim_deliv_zone",
    "dim_deliv_vehicle_type",
)

# Legacy / previous count-data names → deliv_ parallel naming (safe rename when old tables still exist).
_COUNT_DATA_RENAMES = (
    ("ingest_log", "dim_deliv_job_trans"),
    ("tbl_ingest_log", "dim_deliv_job_trans"),
    ("dim_study", "tbl_deliv_job_trans"),
    ("fact_count_observation", "tbl_deliv_object"),
    ("tbl_count_observation", "tbl_deliv_object"),
    ("tbl_deliv_trans_object", "tbl_deliv_object"),
    ("dim_movement", "dim_deliv_movement"),
    ("dim_class", "dim_deliv_class"),
    ("dim_metric", "dim_deliv_metric"),
    ("audit_log", "tbl_deliv_audit_log"),
    ("tbl_audit_log", "tbl_deliv_audit_log"),
    ("tbl_deliv_supplemental", "tbl_deliv_assets"),
    ("dim_deliv_assets", "tbl_deliv_assets"),
)


def _rename_count_data_legacy_tables(conn: Connection, *, schema: str) -> None:
    """Rename legacy/previous deliverable tables to dim_deliv_* / tbl_deliv_* names.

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


def _deliv_core_tables_need_rebuild(conn: Connection, *, schema: str) -> bool:
    """True when deliverable tables still use retired dim_deliv_* or wrong FKs."""
    for legacy_table in (
        "dim_deliv_movement",
        "dim_deliv_class",
        "dim_deliv_metric",
        *_DELIV_PARALLEL_DIM_TABLES,
    ):
        if table_exists(conn, legacy_table, schema):
            return True

    for table, audit_col in (
        ("tbl_deliv_job_trans", "modified_at"),
        ("tbl_deliv_job_trans", "modified_by"),
    ):
        if table_exists(conn, table, schema) and column_exists(conn, table, audit_col, schema):
            return True

    if table_exists(conn, "tbl_deliv_job_trans", schema):
        for trj_col in (
            "zone_index",
            "trajectory_index",
            "sequence_index",
            "start_frame",
            "end_frame",
            "track_points_count",
            "wheel_records_count",
        ):
            if column_exists(conn, "tbl_deliv_job_trans", trj_col, schema):
                return True
        # Must point at shared dim_job_trans (not retired dim_deliv_job_trans).
        if _fk_targets_table(
            conn, schema=schema, table="tbl_deliv_job_trans", column="trans_id", ref_table="dim_deliv_job_trans"
        ):
            return True
        if _fk_targets_table(
            conn, schema=schema, table="tbl_deliv_job_trans", column="loc_id", ref_table="dim_deliv_loc"
        ):
            return True
        if not _fk_targets_table(
            conn, schema=schema, table="tbl_deliv_job_trans", column="trans_id", ref_table="dim_job_trans"
        ):
            # Missing/wrong FK — rebuild once dim_job_trans exists.
            if table_exists(conn, "dim_job_trans", schema):
                return True

    if table_exists(conn, "tbl_deliv_object", schema):
        for legacy_col in ("obs_timestamp", "metric_id", "class_id", "movement_id", "confidence_value"):
            if column_exists(conn, "tbl_deliv_object", legacy_col, schema):
                return True
        if column_exists(conn, "tbl_deliv_object", "vehicle_type_id", schema) and _fk_targets_table(
            conn,
            schema=schema,
            table="tbl_deliv_object",
            column="vehicle_type_id",
            ref_table="dim_deliv_vehicle_type",
        ):
            return True

    return False


def _fk_targets_table(
    conn: Connection,
    *,
    schema: str,
    table: str,
    column: str,
    ref_table: str,
) -> bool:
    return bool(
        conn.execute(
            text(
                """
                SELECT 1
                FROM pg_constraint c
                JOIN pg_class t ON t.oid = c.conrelid
                JOIN pg_namespace n ON n.oid = t.relnamespace
                JOIN pg_attribute a
                  ON a.attrelid = c.conrelid
                 AND a.attnum = ANY (c.conkey)
                JOIN pg_class rt ON rt.oid = c.confrelid
                WHERE n.nspname = :schema
                  AND t.relname = :table
                  AND c.contype = 'f'
                  AND a.attname = :column
                  AND rt.relname = :ref_table
                LIMIT 1
                """
            ),
            {
                "schema": schema,
                "table": table,
                "column": column,
                "ref_table": ref_table,
            },
        ).scalar()
    )


def _drop_deliv_core_tables(conn: Connection, *, schema: str) -> None:
    """Drop deliverable fact/dim tables (children first)."""
    _drop_count_data_views(conn, schema=schema)
    _drop_count_data_audit_triggers(conn, schema=schema)
    for table in (
        "tbl_deliv_assets",
        "dim_deliv_assets",
        "tbl_deliv_supplemental",
        "tbl_deliv_object",
        "tbl_deliv_job_trans",
        "dim_deliv_type",
        "dim_deliv_job_trans",
        "dim_deliv_loc",
        "dim_deliv_proj",
        "dim_deliv_client_info",
        "dim_deliv_zone",
        "dim_deliv_vehicle_type",
        "dim_deliv_movement",
        "dim_deliv_class",
        "dim_deliv_metric",
        "tbl_deliv_audit_log",
        "tbl_count_observation",
        "dim_study",
        "tbl_ingest_log",
        "dim_movement",
        "dim_class",
        "dim_metric",
        "tbl_audit_log",
        "tbl_deliv_trans_object",
    ):
        if table_exists(conn, table, schema):
            conn.execute(text(f"DROP TABLE {_qname(schema, table)} CASCADE"))  # nosemgrep: avoid-sqlalchemy-text
            print(f"[schema] Dropped deliverable table {schema}.{table} for rebuild", flush=True)


def _upgrade_deliv_assets_columns(conn: Connection, *, schema: str) -> None:
    """Migrate tbl_deliv_assets (formerly dim_deliv_assets / tbl_deliv_supplemental) in place.

    - Rename legacy PK column supplemental_id -> asset_id.
    - Add proj_id (linked to dim_proj) and file_data (BYTEA, downloadable bytes).
    - Drop the file_size_bytes column (size is now computed from file_data).
    - Relax trans_id to nullable so standalone (no primary-in-batch) uploads work.
    - Rename leftover dim_deliv_assets indexes/constraints to tbl_deliv_assets_*.
    """
    table = "tbl_deliv_assets"
    if not table_exists(conn, table, schema):
        return
    qtable = _qname(schema, table)

    if column_exists(conn, table, "supplemental_id", schema) and not column_exists(conn, table, "asset_id", schema):
        conn.execute(text(f"ALTER TABLE {qtable} RENAME COLUMN supplemental_id TO asset_id"))  # nosemgrep: avoid-sqlalchemy-text
        print(f"[schema] Renamed {schema}.{table}.supplemental_id -> asset_id", flush=True)

    if not column_exists(conn, table, "proj_id", schema):
        conn.execute(
            text(  # nosemgrep: avoid-sqlalchemy-text
                f"""
                ALTER TABLE {qtable} ADD COLUMN IF NOT EXISTS proj_id UUID
                REFERENCES {_qname(schema, "dim_proj")} (proj_id) ON DELETE SET NULL
                """
            )
        )
        print(f"[schema] Added {schema}.{table}.proj_id", flush=True)

    if not column_exists(conn, table, "file_data", schema):
        conn.execute(text(f"ALTER TABLE {qtable} ADD COLUMN IF NOT EXISTS file_data BYTEA"))  # nosemgrep: avoid-sqlalchemy-text
        print(f"[schema] Added {schema}.{table}.file_data", flush=True)

    if column_exists(conn, table, "file_size_bytes", schema):
        conn.execute(text(f"ALTER TABLE {qtable} DROP COLUMN IF EXISTS file_size_bytes"))  # nosemgrep: avoid-sqlalchemy-text
        print(f"[schema] Dropped {schema}.{table}.file_size_bytes", flush=True)

    if column_exists(conn, table, "trans_id", schema):
        conn.execute(text(f"ALTER TABLE {qtable} ALTER COLUMN trans_id DROP NOT NULL"))  # nosemgrep: avoid-sqlalchemy-text

    # Backfill proj_id from the linked dim_job_trans row where possible.
    if column_exists(conn, table, "trans_id", schema) and table_exists(conn, "dim_job_trans", schema):
        conn.execute(
            text(  # nosemgrep: avoid-sqlalchemy-text
                f"""
                UPDATE {qtable} AS a
                SET proj_id = j.proj_id
                FROM {_qname(schema, "dim_job_trans")} AS j
                WHERE a.trans_id = j.trans_id AND a.proj_id IS NULL
                """
            )
        )

    for old_idx, new_idx in (
        ("idx_dim_deliv_assets_trans_id", "idx_tbl_deliv_assets_trans_id"),
        ("idx_dim_deliv_assets_proj_id", "idx_tbl_deliv_assets_proj_id"),
        ("idx_dim_deliv_assets_file_hash", "idx_tbl_deliv_assets_file_hash"),
    ):
        old_exists = conn.execute(
            text(
                """
                SELECT 1
                FROM pg_class i
                JOIN pg_namespace n ON n.oid = i.relnamespace
                WHERE n.nspname = :schema
                  AND i.relkind = 'i'
                  AND i.relname = :name
                LIMIT 1
                """
            ),
            {"schema": schema, "name": old_idx},
        ).scalar()
        if not old_exists:
            continue
        new_exists = conn.execute(
            text(
                """
                SELECT 1
                FROM pg_class i
                JOIN pg_namespace n ON n.oid = i.relnamespace
                WHERE n.nspname = :schema
                  AND i.relkind = 'i'
                  AND i.relname = :name
                LIMIT 1
                """
            ),
            {"schema": schema, "name": new_idx},
        ).scalar()
        if new_exists:
            conn.execute(text(f"DROP INDEX IF EXISTS {_qname(schema, old_idx)}"))  # nosemgrep: avoid-sqlalchemy-text
            print(f"[schema] Dropped duplicate legacy index {schema}.{old_idx}", flush=True)
            continue
        conn.execute(
            text(f'ALTER INDEX {_qname(schema, old_idx)} RENAME TO {_ident(new_idx)}')  # nosemgrep: avoid-sqlalchemy-text
        )
        print(f"[schema] Renamed index {schema}.{old_idx} -> {new_idx}", flush=True)

    for old_con, new_con in (
        ("dim_deliv_assets_trans_id_fkey", "tbl_deliv_assets_trans_id_fkey"),
        ("dim_deliv_assets_proj_id_fkey", "tbl_deliv_assets_proj_id_fkey"),
        ("tbl_deliv_supplemental_trans_id_fkey", "tbl_deliv_assets_trans_id_fkey"),
        ("tbl_deliv_supplemental_proj_id_fkey", "tbl_deliv_assets_proj_id_fkey"),
    ):
        old_exists = conn.execute(
            text(
                """
                SELECT 1
                FROM pg_constraint c
                JOIN pg_namespace n ON n.oid = c.connamespace
                WHERE n.nspname = :schema
                  AND c.conname = :name
                LIMIT 1
                """
            ),
            {"schema": schema, "name": old_con},
        ).scalar()
        if not old_exists:
            continue
        new_exists = conn.execute(
            text(
                """
                SELECT 1
                FROM pg_constraint c
                JOIN pg_namespace n ON n.oid = c.connamespace
                WHERE n.nspname = :schema
                  AND c.conname = :name
                LIMIT 1
                """
            ),
            {"schema": schema, "name": new_con},
        ).scalar()
        if new_exists:
            continue
        conn.execute(
            text(  # nosemgrep: avoid-sqlalchemy-text
                f"ALTER TABLE {qtable} RENAME CONSTRAINT {_ident(old_con)} TO {_ident(new_con)}"
            )
        )
        print(f"[schema] Renamed constraint {schema}.{old_con} -> {new_con}", flush=True)


def _upgrade_deliv_fact_columns(conn: Connection, *, schema: str) -> None:
    """Add missing deliverable fact columns; FKs target shared raw dims."""
    q_vehicle = _qname(schema, "dim_vehicle_type")

    if table_exists(conn, "tbl_deliv_object", schema) and column_exists(conn, "tbl_deliv_object", "types", schema):
        conn.execute(text(f"ALTER TABLE {_qname(schema, 'tbl_deliv_object')} DROP COLUMN IF EXISTS types"))  # nosemgrep: avoid-sqlalchemy-text
        print(f"[schema] Dropped {schema}.tbl_deliv_object.types", flush=True)

    column_defs: list[tuple[str, str, str]] = [
        ("tbl_deliv_job_trans", "payload", "TEXT"),
        ("tbl_deliv_job_trans", "created_by", "TEXT"),
        ("tbl_deliv_job_trans", "created_at", "TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP"),
        ("tbl_deliv_object", "entry_name", "TEXT"),
        ("tbl_deliv_object", "exit_name", "TEXT"),
        ("tbl_deliv_object", "movement", "TEXT"),
        ("tbl_deliv_object", "speed", "DOUBLE PRECISION"),
    ]
    for table, column, ddl in column_defs:
        if table_exists(conn, table, schema) and not column_exists(conn, table, column, schema):
            conn.execute(
                text(f"ALTER TABLE {_qname(schema, table)} ADD COLUMN IF NOT EXISTS {_ident(column)} {ddl}")  # nosemgrep: avoid-sqlalchemy-text
            )
            print(f"[schema] Added {schema}.{table}.{column}", flush=True)

    if (
        table_exists(conn, "tbl_deliv_object", schema)
        and table_exists(conn, "dim_vehicle_type", schema)
        and not column_exists(conn, "tbl_deliv_object", "vehicle_type_id", schema)
    ):
        conn.execute(
            text(  # nosemgrep: avoid-sqlalchemy-text
                f"""
                ALTER TABLE {_qname(schema, "tbl_deliv_object")}
                ADD COLUMN IF NOT EXISTS vehicle_type_id UUID
                REFERENCES {q_vehicle} (vehicle_type_id) ON DELETE SET NULL
                """
            )
        )
        print(f"[schema] Added {schema}.tbl_deliv_object.vehicle_type_id -> dim_vehicle_type", flush=True)


def ensure_count_data_schema(conn: Connection, *, schema: str | None = None) -> None:
    """Deliverable facts sharing dim_job_trans + raw dims (proj/loc/vehicle_type)."""
    schema = schema or schema_name()
    conn.execute(text("CREATE EXTENSION IF NOT EXISTS pgcrypto"))
    _rename_count_data_legacy_tables(conn, schema=schema)

    _drop_count_data_views(conn, schema=schema)
    _drop_deliv_audit_log(conn, schema=schema)

    if _deliv_core_tables_need_rebuild(conn, schema=schema):
        print(
            "[schema] Rebuilding deliverable tables onto shared dim_job_trans",
            flush=True,
        )
        _drop_deliv_core_tables(conn, schema=schema)

    # Drop any leftover parallel dim mirrors (including retired dim_deliv_job_trans / type catalog).
    for table in (*_DELIV_PARALLEL_DIM_TABLES, "dim_deliv_type"):
        if table_exists(conn, table, schema):
            conn.execute(text(f"DROP TABLE {_qname(schema, table)} CASCADE"))  # nosemgrep: avoid-sqlalchemy-text
            print(f"[schema] Dropped retired parallel dim {schema}.{table}", flush=True)

    conn.execute(
        text(  # nosemgrep: avoid-sqlalchemy-text
            f"""
            CREATE TABLE IF NOT EXISTS {_qname(schema, "tbl_deliv_job_trans")} (
                job_txn_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
                trans_id UUID NOT NULL REFERENCES {_qname(schema, "dim_job_trans")} (trans_id) ON DELETE CASCADE,
                loc_id UUID REFERENCES {_qname(schema, "dim_loc")} (loc_id) ON DELETE SET NULL,
                interval_start TIMESTAMPTZ,
                payload TEXT,
                created_by TEXT,
                created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
            )
            """
        )
    )
    conn.execute(
        text(  # nosemgrep: avoid-sqlalchemy-text
            f"""
            CREATE TABLE IF NOT EXISTS {_qname(schema, "tbl_deliv_object")} (
                trans_obj_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
                job_txn_id UUID NOT NULL REFERENCES {_qname(schema, "tbl_deliv_job_trans")} (job_txn_id) ON DELETE CASCADE,
                entry_name TEXT,
                exit_name TEXT,
                movement TEXT,
                vehicle_type_id UUID REFERENCES {_qname(schema, "dim_vehicle_type")} (vehicle_type_id) ON DELETE SET NULL,
                count_value INT,
                speed DOUBLE PRECISION
            )
            """
        )
    )
    conn.execute(
        text(  # nosemgrep: avoid-sqlalchemy-text
            f"""
            CREATE TABLE IF NOT EXISTS {_qname(schema, "tbl_deliv_assets")} (
                asset_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
                proj_id UUID REFERENCES {_qname(schema, "dim_proj")} (proj_id) ON DELETE SET NULL,
                trans_id UUID REFERENCES {_qname(schema, "dim_job_trans")} (trans_id) ON DELETE CASCADE,
                file_name TEXT NOT NULL,
                file_ext TEXT,
                content_type TEXT,
                file_hash TEXT,
                file_data BYTEA,
                payload JSONB,
                created_by TEXT,
                created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
            )
            """
        )
    )

    _upgrade_deliv_fact_columns(conn, schema=schema)
    _upgrade_deliv_assets_columns(conn, schema=schema)

    for stmt in (
        f"CREATE INDEX IF NOT EXISTS idx_tbl_deliv_job_trans_trans_id ON {_qname(schema, 'tbl_deliv_job_trans')} (trans_id)",
        f"CREATE INDEX IF NOT EXISTS idx_tbl_deliv_job_trans_loc_id ON {_qname(schema, 'tbl_deliv_job_trans')} (loc_id)",
        f"CREATE INDEX IF NOT EXISTS idx_tbl_deliv_job_trans_interval ON {_qname(schema, 'tbl_deliv_job_trans')} (interval_start)",
        f"CREATE INDEX IF NOT EXISTS idx_tbl_deliv_object_job_txn_id ON {_qname(schema, 'tbl_deliv_object')} (job_txn_id)",
        f"CREATE INDEX IF NOT EXISTS idx_tbl_deliv_object_movement ON {_qname(schema, 'tbl_deliv_object')} (movement)",
        f"CREATE INDEX IF NOT EXISTS idx_tbl_deliv_object_vehicle_type_id ON {_qname(schema, 'tbl_deliv_object')} (vehicle_type_id)",
        f"CREATE INDEX IF NOT EXISTS idx_tbl_deliv_assets_trans_id ON {_qname(schema, 'tbl_deliv_assets')} (trans_id)",
        f"CREATE INDEX IF NOT EXISTS idx_tbl_deliv_assets_proj_id ON {_qname(schema, 'tbl_deliv_assets')} (proj_id)",
        f"CREATE INDEX IF NOT EXISTS idx_tbl_deliv_assets_file_hash ON {_qname(schema, 'tbl_deliv_assets')} (file_hash)",
    ):
        conn.execute(text(stmt))  # nosemgrep: avoid-sqlalchemy-text

    _ensure_deliv_shared_dim_fks(conn, schema=schema)


def _fk_on_column_exists(conn: Connection, *, schema: str, table: str, column: str) -> bool:
    return bool(
        conn.execute(
            text(
                """
                SELECT 1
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
                LIMIT 1
                """
            ),
            {"schema": schema, "table": table, "column": column},
        ).scalar()
    )


def _ensure_deliv_shared_dim_fks(conn: Connection, *, schema: str) -> None:
    """Wire deliverable fact tables to shared dim_job_trans / dim_loc / dim_vehicle_type."""
    fks = (
        (
            "tbl_deliv_job_trans",
            "trans_id",
            "tbl_deliv_job_trans_trans_id_fkey",
            "dim_job_trans",
            "trans_id",
            "CASCADE",
        ),
        (
            "tbl_deliv_job_trans",
            "loc_id",
            "tbl_deliv_job_trans_loc_id_fkey",
            "dim_loc",
            "loc_id",
            "SET NULL",
        ),
        (
            "tbl_deliv_object",
            "vehicle_type_id",
            "tbl_deliv_object_vehicle_type_id_fkey",
            "dim_vehicle_type",
            "vehicle_type_id",
            "SET NULL",
        ),
        (
            "tbl_deliv_assets",
            "trans_id",
            "tbl_deliv_assets_trans_id_fkey",
            "dim_job_trans",
            "trans_id",
            "CASCADE",
        ),
        (
            "tbl_deliv_assets",
            "proj_id",
            "tbl_deliv_assets_proj_id_fkey",
            "dim_proj",
            "proj_id",
            "SET NULL",
        ),
    )
    for table, column, constraint, ref_table, ref_column, on_delete in fks:
        if not table_exists(conn, table, schema):
            continue
        if not table_exists(conn, ref_table, schema):
            continue
        if not column_exists(conn, table, column, schema):
            continue
        if _fk_targets_table(conn, schema=schema, table=table, column=column, ref_table=ref_table):
            continue
        if _fk_on_column_exists(conn, schema=schema, table=table, column=column):
            _drop_fk_on_column(conn, schema=schema, table=table, column=column)
        print(
            f"[schema] Adding FK {table}.{column} -> {ref_table}.{ref_column}",
            flush=True,
        )
        conn.execute(
            text(  # nosemgrep: avoid-sqlalchemy-text
                f"""
                ALTER TABLE {_qname(schema, table)}
                ADD CONSTRAINT {_ident(constraint)}
                FOREIGN KEY ({_ident(column)})
                REFERENCES {_qname(schema, ref_table)} ({_ident(ref_column)})
                ON DELETE {on_delete}
                """
            )
        )


def drop_legacy_tbl_deliverable_schema(conn: Connection, *, schema: str | None = None) -> None:
    """Remove superseded tbl_deliverable / dim_deliv_* tables (replaced by count-data star schema)."""
    schema = schema or schema_name()
    for table in (
        *_DELIVERABLE_TABLES,
        "dim_deliv_type",
        "dim_deliv_interval_type",
        "dim_deliv_direction",
        "dim_deliv_bin_type",
        "dim_deliv_interval",
    ):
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


def ensure_tbl_users_schema(conn: Connection, *, schema: str | None = None) -> None:
    """External partner accounts only — never used for AD/NTLM staff identities."""
    schema = schema or schema_name()
    # Optional: hand INSERT with crypt(..., gen_salt('bf')) when pgcrypto is available.
    try:
        conn.execute(text("CREATE EXTENSION IF NOT EXISTS pgcrypto"))  # nosemgrep: avoid-sqlalchemy-text -- fixed DDL
    except Exception as exc:  # noqa: BLE001 — managed DBs may deny CREATE EXTENSION
        logger.info("pgcrypto unavailable for tbl_users: %s", exc)

    conn.execute(
        text(  # nosemgrep: avoid-sqlalchemy-text -- identifiers from schema_name / fixed table name
            f"""
            CREATE TABLE IF NOT EXISTS {_qname(schema, "tbl_users")} (
                username TEXT PRIMARY KEY CHECK (username = lower(username)),
                password_hash TEXT NOT NULL,
                display_name TEXT NOT NULL
            )
            """
        )
    )

    # Drop legacy last_login_at if an earlier migrate created it.
    if column_exists(conn, "tbl_users", "last_login_at", schema):
        conn.execute(
            text(f"DROP INDEX IF EXISTS {_qname(schema, 'ix_tbl_users_last_login')}")  # nosemgrep: avoid-sqlalchemy-text -- fixed identifiers
        )
        conn.execute(
            text(f"ALTER TABLE {_qname(schema, 'tbl_users')} DROP COLUMN last_login_at")  # nosemgrep: avoid-sqlalchemy-text -- fixed identifiers
        )
        print(f"[schema] Dropped {schema}.tbl_users.last_login_at", flush=True)

    print(f"[schema] Ensured {schema}.tbl_users", flush=True)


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
            "dim_job_trans",
            "tbl_deliv_job_trans",
            "tbl_deliv_object",
            "tbl_deliv_assets",
            "dim_proj",
            "dim_loc",
            "dim_zone",
            "dim_client_info",
            "dim_vehicle_type",
            "tbl_proj_details",
        )
        if table_exists(conn, t, schema)
    ]
    print(
        f"[schema] deliverable + shared dims in {schema} ({len(count_tables)}): "
        + ", ".join(count_tables),
        flush=True,
    )


def _ensure_dim_job_trans_indexes(engine: Engine, schema: str) -> None:
    """Build dim_job_trans indexes without blocking live writes.

    A normal CREATE INDEX takes ShareLock and loses to ingest writes under
    lock_timeout, which aborts the whole migrate. CONCURRENTLY only needs a
    lock that writes do not hold, and it cannot run inside the schema transaction.
    """
    import time

    print("[schema] Ensuring dim_job_trans indexes...", flush=True)
    attempts = 8
    for attempt in range(1, attempts + 1):
        try:
            with engine.execution_options(isolation_level="AUTOCOMMIT").connect() as conn:
                conn.execute(text(f'SET search_path TO "{schema}"'))  # nosemgrep: avoid-sqlalchemy-text -- SQL fragments/identifiers are code-defined constants; values use bound params.
                conn.execute(text("SET lock_timeout = '30s'"))
                conn.execute(text("SET statement_timeout = '0'"))
                created = ensure_job_trans_indexes(conn, concurrent=True, schema=schema)
            print(f"[schema] Ensured {created} dim_job_trans index(es).", flush=True)
            return
        except OperationalError as exc:
            if not _is_lock_timeout(exc) or attempt == attempts:
                raise
            print(
                f"[schema] dim_job_trans indexes: lock timeout (attempt {attempt}/{attempts}), retrying...",
                flush=True,
            )
            time.sleep(min(2.0 * attempt, 10.0))


def apply_schema_migrations(engine: Engine, *, reset: bool = False) -> None:
    schema = schema_name()
    print(f"[schema] Using search_path schema: {schema}", flush=True)

    with engine.begin() as conn:
        conn.execute(text(f'SET LOCAL search_path TO "{schema}"'))  # nosemgrep: avoid-sqlalchemy-text -- SQL fragments/identifiers are code-defined constants; values use bound params.

        if reset:
            print("[schema] --reset: dropping app tables before recreate...", flush=True)
            # Drop large count/deliverable facts first (metadata-only DROP; much faster than TRUNCATE).
            _drop_deliv_core_tables(conn, schema=schema)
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

        seeded = ensure_vehicle_types_seeded(conn)
        print(f"[schema] Seeded {seeded} new dim_vehicle_type row(s).", flush=True)

        print("[schema] Ensuring count-data star schema...", flush=True)
        ensure_count_data_schema(conn, schema=schema)
        drop_legacy_tbl_deliverable_schema(conn, schema=schema)

        print("[schema] Ensuring tbl_users (external accounts)...", flush=True)
        ensure_tbl_users_schema(conn, schema=schema)

    _ensure_dim_job_trans_indexes(engine, schema)

    with engine.connect() as conn:
        conn.execute(text(f'SET search_path TO "{schema}"'))  # nosemgrep: avoid-sqlalchemy-text -- SQL fragments/identifiers are code-defined constants; values use bound params.
        print_schema_summary(conn, schema=schema)
        print_deliverable_schema_summary(conn, schema=schema)

    print("[schema] Done.", flush=True)
