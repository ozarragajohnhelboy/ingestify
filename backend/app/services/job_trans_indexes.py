from __future__ import annotations

from sqlalchemy import text
from sqlalchemy.engine import Connection


def _ident(value: str) -> str:
    return '"' + value.replace('"', '""') + '"'

# MetroCount lookups on dim_job_trans. A plain CREATE INDEX takes ShareLock and
# waits behind live writes; that is the deploy lock timeout.
JOB_TRANS_INDEXES: tuple[tuple[str, str], ...] = (
    (
        "idx_dim_job_trans_mc_idem_created_at",
        """
        CREATE INDEX IF NOT EXISTS idx_dim_job_trans_mc_idem_created_at
        ON dim_job_trans (((payload->>'idempotency_key')), created_at DESC)
        WHERE source = 'mc'
        """,
    ),
    (
        "idx_dim_job_trans_mc_status_created_at",
        """
        CREATE INDEX IF NOT EXISTS idx_dim_job_trans_mc_status_created_at
        ON dim_job_trans (((payload->>'status')), created_at DESC)
        WHERE source = 'mc'
        """,
    ),
    (
        "idx_dim_job_trans_mc_source_created_at",
        """
        CREATE INDEX IF NOT EXISTS idx_dim_job_trans_mc_source_created_at
        ON dim_job_trans (source, created_at DESC)
        WHERE source = 'mc'
        """,
    ),
    (
        "idx_tbl_job_trans_trans_interval",
        """
        CREATE INDEX IF NOT EXISTS idx_tbl_job_trans_trans_interval
        ON tbl_job_trans (trans_id, interval_start)
        """,
    ),
)


def _index_is_valid(conn: Connection, name: str, schema: str) -> bool | None:
    """True when the index is usable, False when a failed build left it invalid, None when absent."""
    return conn.execute(
        text(  # nosemgrep: avoid-sqlalchemy-text -- SQL is static; schema and index name use bound params.
            """
            SELECT x.indisvalid
            FROM pg_class i
            JOIN pg_namespace n ON n.oid = i.relnamespace
            JOIN pg_index x ON x.indexrelid = i.oid
            WHERE n.nspname = :schema
              AND i.relname = :name
              AND i.relkind = 'i'
            """
        ),
        {"schema": schema, "name": name},
    ).scalar()


def ensure_job_trans_indexes(conn: Connection, *, concurrent: bool = False, schema: str | None = None) -> int:
    """Indexes for dim_job_trans lookups (MetroCount idempotency/status).

    ``concurrent`` builds with CREATE INDEX CONCURRENTLY and must run outside
    a transaction. Existing valid indexes are left alone so a busy table is
    not locked just to no-op.
    """
    if schema is None:
        schema = conn.execute(
            text("SELECT current_schema()")  # nosemgrep: avoid-sqlalchemy-text -- SQL is static.
        ).scalar() or "public"
    created = 0
    for name, ddl in JOB_TRANS_INDEXES:
        state = _index_is_valid(conn, name, schema)
        if state is True:
            print(f"[schema] dim_job_trans: {name} already present", flush=True)
            continue
        if state is False:
            drop = "DROP INDEX CONCURRENTLY" if concurrent else "DROP INDEX"
            qualified = f'{_ident(schema)}.{_ident(name)}'
            conn.execute(
                text(f"{drop} IF EXISTS {qualified}")  # nosemgrep: avoid-sqlalchemy-text -- identifiers are code-defined index names and the current schema, quoted before use.
            )
        sql = ddl
        if concurrent:
            sql = sql.replace("CREATE INDEX IF NOT EXISTS", "CREATE INDEX CONCURRENTLY IF NOT EXISTS", 1)
        conn.execute(
            text(sql)  # nosemgrep: avoid-sqlalchemy-text -- SQL is a fixed index definition from JOB_TRANS_INDEXES.
        )
        created += 1
        print(f"[schema] dim_job_trans: created {name}", flush=True)
    return created
