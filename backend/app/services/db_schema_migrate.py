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

_DELIVERABLE_TABLES = (
    "cfg_deliverable_file",
    "tbl_deliverable_data",
    "tbl_deliverable",
    "dim_deliv_direction",
    "dim_deliv_bin_type",
    "dim_deliv_interval",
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
    return (get_settings().deliverables_schema or "").strip() or "deliverables"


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


def drop_deliverable_tables(
    conn: Connection,
    *,
    deliverables_schema: str | None = None,
) -> None:
    deliverables_schema = deliverables_schema or deliverables_schema_name()
    for table in _DELIVERABLE_TABLES:
        conn.execute(text(f"DROP TABLE IF EXISTS {_qname(deliverables_schema, table)} CASCADE"))


def _seed_deliverable_dimensions(conn: Connection, *, deliverables_schema: str) -> None:
    deliv_type_rows = [
        {"type_code": "ATR-VOL", "display_name": "ATR Volume", "category": "atr", "sort_order": 10},
        {"type_code": "ATR-SPEED", "display_name": "ATR Speed", "category": "atr", "sort_order": 20},
        {"type_code": "TMC", "display_name": "Turning Movement Count", "category": "intersection", "sort_order": 30},
        {"type_code": "BIKES-PEDS", "display_name": "Bikes and Peds", "category": "multimodal", "sort_order": 40},
        {"type_code": "PARKING", "display_name": "Parking", "category": "parking", "sort_order": 50},
        {"type_code": "DRONE", "display_name": "Drone", "category": "video", "sort_order": 60},
        {"type_code": "SYNCHRO", "display_name": "Synchro", "category": "traffic_model", "sort_order": 70},
        {"type_code": "TRAFFIX", "display_name": "Traffix", "category": "traffic_model", "sort_order": 80},
        {"type_code": "PRN", "display_name": "PRN", "category": "counter_export", "sort_order": 90},
        {"type_code": "OTHER", "display_name": "Other Final Deliverable", "category": "other", "sort_order": 999},
    ]
    conn.execute(
        text(
            f"""
            INSERT INTO {_qname(deliverables_schema, "dim_deliv_type")}
                (type_code, display_name, category, sort_order)
            VALUES (:type_code, :display_name, :category, :sort_order)
            ON CONFLICT (type_code) DO NOTHING
            """
        ),
        deliv_type_rows,
    )

    direction_rows = [
        ("NB", "Northbound", "Northbound", ["NB", "N", "NT", "NL", "NR", "NU"]),
        ("SB", "Southbound", "Southbound", ["SB", "S", "ST", "SL", "SR", "SU"]),
        ("EB", "Eastbound", "Eastbound", ["EB", "E", "ET", "EL", "ER", "EU"]),
        ("WB", "Westbound", "Westbound", ["WB", "W", "WT", "WL", "WR", "WU"]),
        ("NB2", "Northbound 2", "Northbound2", ["NB2", "N2", "NT2", "NL2", "NR2", "NU2"]),
        ("SB2", "Southbound 2", "Southbound2", ["SB2", "S2", "ST2", "SL2", "SR2", "SU2"]),
        ("EB2", "Eastbound 2", "Eastbound2", ["EB2", "E2", "ET2", "EL2", "ER2", "EU2"]),
        ("WB2", "Westbound 2", "Westbound2", ["WB2", "W2", "WT2", "WL2", "WR2", "WU2"]),
    ]
    conn.execute(
        text(
            f"""
            INSERT INTO {_qname(deliverables_schema, "dim_deliv_direction")}
                (direction_code, display_name, bound_name, direction_json, sort_order)
            VALUES (
                :direction_code,
                :display_name,
                :bound_name,
                CAST(:direction_json AS JSONB),
                :sort_order
            )
            ON CONFLICT (direction_code) DO NOTHING
            """
        ),
        [
            {
                "direction_code": code,
                "display_name": display,
                "bound_name": bound,
                "direction_json": json.dumps({"movement_aliases": aliases}),
                "sort_order": idx * 10,
            }
            for idx, (code, display, bound, aliases) in enumerate(direction_rows, start=1)
        ],
    )

    bin_rows = [
        ("CLASS-01", "Class 1", "class", 1, None, None, None),
        ("CLASS-02", "Class 2", "class", 2, None, None, None),
        ("CLASS-03", "Class 3", "class", 3, None, None, None),
        ("CLASS-04", "Class 4", "class", 4, None, None, None),
        ("CLASS-05", "Class 5", "class", 5, None, None, None),
        ("CLASS-06", "Class 6", "class", 6, None, None, None),
        ("CLASS-07", "Class 7", "class", 7, None, None, None),
        ("CLASS-08", "Class 8", "class", 8, None, None, None),
        ("CLASS-09", "Class 9", "class", 9, None, None, None),
        ("CLASS-10", "Class 10", "class", 10, None, None, None),
        ("CLASS-11", "Class 11", "class", 11, None, None, None),
        ("CLASS-12", "Class 12", "class", 12, None, None, None),
        ("CLASS-13", "Class 13", "class", 13, None, None, None),
        ("FHWA1", "FHWA 1", "fhwa", 101, None, None, None),
        ("FHWA2", "FHWA 2", "fhwa", 102, None, None, None),
        ("FHWA3", "FHWA 3", "fhwa", 103, None, None, None),
        ("FHWA4", "FHWA 4", "fhwa", 104, None, None, None),
        ("FHWA5", "FHWA 5", "fhwa", 105, None, None, None),
        ("FHWA6", "FHWA 6", "fhwa", 106, None, None, None),
        ("FHWA7", "FHWA 7", "fhwa", 107, None, None, None),
        ("FHWA8", "FHWA 8", "fhwa", 108, None, None, None),
        ("FHWA9", "FHWA 9", "fhwa", 109, None, None, None),
        ("FHWA10", "FHWA 10", "fhwa", 110, None, None, None),
        ("FHWA11", "FHWA 11", "fhwa", 111, None, None, None),
        ("FHWA12", "FHWA 12", "fhwa", 112, None, None, None),
        ("FHWA13", "FHWA 13", "fhwa", 113, None, None, None),
        ("SPEED-LT-10", "<10 mph", "speed", 201, None, 10, "mph"),
        ("SPEED-5-15", "5-15 mph", "speed", 202, 5, 15, "mph"),
        ("SPEED-15-20", "15-20 mph", "speed", 203, 15, 20, "mph"),
        ("SPEED-20-25", "20-25 mph", "speed", 204, 20, 25, "mph"),
        ("SPEED-25-30", "25-30 mph", "speed", 205, 25, 30, "mph"),
        ("SPEED-30-35", "30-35 mph", "speed", 206, 30, 35, "mph"),
        ("SPEED-35-40", "35-40 mph", "speed", 207, 35, 40, "mph"),
        ("SPEED-40-45", "40-45 mph", "speed", 208, 40, 45, "mph"),
        ("SPEED-45-50", "45-50 mph", "speed", 209, 45, 50, "mph"),
        ("SPEED-50-55", "50-55 mph", "speed", 210, 50, 55, "mph"),
        ("SPEED-55-60", "55-60 mph", "speed", 211, 55, 60, "mph"),
        ("SPEED-60-65", "60-65 mph", "speed", 212, 60, 65, "mph"),
        ("SPEED-65-70", "65-70 mph", "speed", 213, 65, 70, "mph"),
        ("SPEED-70-PLUS", "70+ mph", "speed", 214, 70, None, "mph"),
    ]
    conn.execute(
        text(
            f"""
            INSERT INTO {_qname(deliverables_schema, "dim_deliv_bin_type")}
                (bin_type_code, display_name, bin_category, sort_order, bin_low, bin_high, bin_unit)
            VALUES (
                :bin_type_code,
                :display_name,
                :bin_category,
                :sort_order,
                :bin_low,
                :bin_high,
                :bin_unit
            )
            ON CONFLICT (bin_type_code) DO NOTHING
            """
        ),
        [
            {
                "bin_type_code": code,
                "display_name": display,
                "bin_category": category,
                "sort_order": sort_order,
                "bin_low": low,
                "bin_high": high,
                "bin_unit": unit,
            }
            for code, display, category, sort_order, low, high, unit in bin_rows
        ],
    )


def ensure_deliverable_schema(
    conn: Connection,
    *,
    app_schema: str | None = None,
    deliverables_schema: str | None = None,
) -> None:
    """Create final-deliverable upload schema without mixing it into raw tables."""
    app_schema = app_schema or schema_name()
    deliverables_schema = deliverables_schema or deliverables_schema_name()

    conn.execute(text("CREATE EXTENSION IF NOT EXISTS pgcrypto"))
    conn.execute(text(f"CREATE SCHEMA IF NOT EXISTS {_ident(deliverables_schema)}"))

    conn.execute(
        text(
            f"""
            CREATE TABLE IF NOT EXISTS {_qname(deliverables_schema, "dim_deliv_type")} (
                deliv_type_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
                type_code VARCHAR NOT NULL,
                display_name TEXT NOT NULL,
                category VARCHAR,
                description TEXT,
                sort_order INTEGER NOT NULL DEFAULT 0,
                is_active BOOLEAN NOT NULL DEFAULT TRUE,
                payload JSONB,
                created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
                created_by VARCHAR,
                modified_by VARCHAR,
                modified_at TIMESTAMPTZ,
                CONSTRAINT uq_dim_deliv_type_code UNIQUE (type_code)
            )
            """
        )
    )

    conn.execute(
        text(
            f"""
            CREATE TABLE IF NOT EXISTS {_qname(deliverables_schema, "dim_deliv_interval")} (
                interval_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
                interval_type VARCHAR NOT NULL,
                interval_value TIMESTAMPTZ,
                interval_value_text VARCHAR,
                interval_minutes NUMERIC(8, 2),
                payload JSONB,
                created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
                created_by VARCHAR,
                modified_by VARCHAR,
                modified_at TIMESTAMPTZ
            )
            """
        )
    )

    conn.execute(
        text(
            f"""
            CREATE TABLE IF NOT EXISTS {_qname(deliverables_schema, "dim_deliv_bin_type")} (
                bin_type_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
                bin_type_code VARCHAR NOT NULL,
                display_name TEXT NOT NULL,
                bin_category VARCHAR,
                bin_low NUMERIC(14, 4),
                bin_high NUMERIC(14, 4),
                bin_unit VARCHAR,
                sort_order INTEGER NOT NULL DEFAULT 0,
                is_active BOOLEAN NOT NULL DEFAULT TRUE,
                payload JSONB,
                created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
                created_by VARCHAR,
                modified_by VARCHAR,
                modified_at TIMESTAMPTZ,
                CONSTRAINT uq_dim_deliv_bin_type_code UNIQUE (bin_type_code)
            )
            """
        )
    )

    conn.execute(
        text(
            f"""
            CREATE TABLE IF NOT EXISTS {_qname(deliverables_schema, "dim_deliv_direction")} (
                direction_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
                direction_code VARCHAR NOT NULL,
                display_name TEXT NOT NULL,
                bound_name VARCHAR,
                direction_json JSONB,
                sort_order INTEGER NOT NULL DEFAULT 0,
                is_active BOOLEAN NOT NULL DEFAULT TRUE,
                payload JSONB,
                created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
                created_by VARCHAR,
                modified_by VARCHAR,
                modified_at TIMESTAMPTZ,
                CONSTRAINT uq_dim_deliv_direction_code UNIQUE (direction_code)
            )
            """
        )
    )

    conn.execute(
        text(
            f"""
            CREATE TABLE IF NOT EXISTS {_qname(deliverables_schema, "tbl_deliverable")} (
                deliv_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
                proj_date_id UUID REFERENCES {_qname(app_schema, "dim_proj_date")} (proj_date_id) ON DELETE SET NULL,
                proj_id UUID REFERENCES {_qname(app_schema, "dim_proj")} (proj_id) ON DELETE SET NULL,
                client_id UUID REFERENCES {_qname(app_schema, "dim_client_info")} (client_id) ON DELETE SET NULL,
                loc_id UUID REFERENCES {_qname(app_schema, "dim_loc")} (loc_id) ON DELETE SET NULL,
                deliv_type_id UUID REFERENCES {_qname(deliverables_schema, "dim_deliv_type")} (deliv_type_id) ON DELETE SET NULL,
                source_team VARCHAR,
                data_stage VARCHAR NOT NULL DEFAULT 'final',
                file_name VARCHAR,
                file_ext VARCHAR,
                content_type VARCHAR,
                content_hash VARCHAR,
                file_size_bytes BIGINT,
                parsing_method VARCHAR,
                parse_date TIMESTAMPTZ,
                ingest_status VARCHAR NOT NULL DEFAULT 'pending',
                row_count INTEGER,
                appendix_json JSONB,
                payload JSONB,
                created_by VARCHAR,
                created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
                modified_by VARCHAR,
                modified_at TIMESTAMPTZ
            )
            """
        )
    )

    conn.execute(
        text(
            f"""
            CREATE TABLE IF NOT EXISTS {_qname(deliverables_schema, "tbl_deliverable_data")} (
                deliv_data_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
                deliv_id UUID NOT NULL REFERENCES {_qname(deliverables_schema, "tbl_deliverable")} (deliv_id) ON DELETE CASCADE,
                interval_id UUID REFERENCES {_qname(deliverables_schema, "dim_deliv_interval")} (interval_id) ON DELETE SET NULL,
                bin_type_id UUID REFERENCES {_qname(deliverables_schema, "dim_deliv_bin_type")} (bin_type_id) ON DELETE SET NULL,
                direction_id UUID REFERENCES {_qname(deliverables_schema, "dim_deliv_direction")} (direction_id) ON DELETE SET NULL,
                loc_id UUID REFERENCES {_qname(app_schema, "dim_loc")} (loc_id) ON DELETE SET NULL,
                sequence_index INTEGER,
                source_sheet VARCHAR,
                source_row INTEGER,
                source_cell VARCHAR,
                count_value INTEGER,
                metric_value NUMERIC(14, 4),
                metric_unit VARCHAR,
                speed DOUBLE PRECISION,
                direction_json JSONB,
                appendix_json JSONB,
                payload JSONB,
                created_by VARCHAR,
                created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
                modified_by VARCHAR,
                modified_at TIMESTAMPTZ
            )
            """
        )
    )

    conn.execute(
        text(
            f"""
            CREATE TABLE IF NOT EXISTS {_qname(deliverables_schema, "cfg_deliverable_file")} (
                file_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
                deliv_id UUID REFERENCES {_qname(deliverables_schema, "tbl_deliverable")} (deliv_id) ON DELETE CASCADE,
                file_role VARCHAR NOT NULL,
                file_name VARCHAR NOT NULL,
                file_ext VARCHAR,
                content_type VARCHAR,
                file_size_bytes BIGINT,
                content_hash VARCHAR,
                gcs_bucket VARCHAR NOT NULL,
                gcs_object VARCHAR NOT NULL,
                gcs_generation VARCHAR,
                gcs_metageneration VARCHAR,
                appendix_json JSONB,
                payload JSONB,
                created_by VARCHAR,
                created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
                modified_by VARCHAR,
                modified_at TIMESTAMPTZ,
                CONSTRAINT uq_cfg_deliverable_file_gcs_object UNIQUE (gcs_bucket, gcs_object)
            )
            """
        )
    )

    _seed_deliverable_dimensions(conn, deliverables_schema=deliverables_schema)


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


def print_deliverable_schema_summary(
    conn: Connection,
    *,
    deliverables_schema: str | None = None,
) -> None:
    deliverables_schema = deliverables_schema or deliverables_schema_name()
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
        {"schema": deliverables_schema},
    ).fetchall()
    print(
        f"[schema] deliverables schema={deliverables_schema} tables ({len(tables)}): "
        + ", ".join(row[0] for row in tables),
        flush=True,
    )


def apply_schema_migrations(engine: Engine, *, reset: bool = False) -> None:
    schema = schema_name()
    deliverables_schema = deliverables_schema_name()
    print(f"[schema] Using search_path schema: {schema}", flush=True)
    print(f"[schema] Using deliverables schema: {deliverables_schema}", flush=True)

    with engine.begin() as conn:
        conn.execute(text(f'SET LOCAL search_path TO "{schema}"'))

        if reset:
            print("[schema] --reset: dropping app tables before recreate...", flush=True)
            drop_deliverable_tables(conn, deliverables_schema=deliverables_schema)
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

        print("[schema] Ensuring final deliverable schema...", flush=True)
        ensure_deliverable_schema(conn, app_schema=schema, deliverables_schema=deliverables_schema)

    with engine.connect() as conn:
        conn.execute(text(f'SET search_path TO "{schema}"'))
        print_schema_summary(conn, schema=schema)
        print_deliverable_schema_summary(conn, deliverables_schema=deliverables_schema)

    print("[schema] Done.", flush=True)
