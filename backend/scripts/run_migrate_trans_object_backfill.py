"""
Backfill trans_object from tbl_job_trans legacy columns — batched, no column drop.

Uses cursor-based batches (id > last_id) + partial index for speed on large tables.
Safe to stop/restart — only rows with trans_object_id IS NULL are processed.

Does NOT drop any columns.
"""
from __future__ import annotations

import sys
import time
from pathlib import Path

_BACKEND_ROOT = Path(__file__).resolve().parents[1]
if str(_BACKEND_ROOT) not in sys.path:
    sys.path.insert(0, str(_BACKEND_ROOT))

from sqlalchemy import text

from app.db import get_engine

BATCH_SIZE = 300_000


def _run_batch(engine, last_id: str) -> tuple[int, str]:
    """Returns (rows_updated, new_last_id). new_last_id unchanged if no rows."""
    with engine.begin() as conn:
        conn.execute(
            text(
                f"""
                CREATE TEMP TABLE _bf ON COMMIT DROP AS
                SELECT
                    t.id              AS tbl_id,
                    gen_random_uuid() AS obj_id,
                    t.trans_id,
                    t.entry_name,
                    t.exit_name,
                    t.movement,
                    t.types::text     AS types,
                    t.count_value
                FROM tbl_job_trans t
                WHERE t.trans_object_id IS NULL
                  AND t.id > CAST(:last_id AS uuid)
                ORDER BY t.id
                LIMIT {BATCH_SIZE}
                """
            ),
            {"last_id": last_id},
        )

        row = conn.execute(
            text("SELECT COUNT(*)::int, COALESCE(MAX(tbl_id::text), :last_id) FROM _bf"),
            {"last_id": last_id},
        ).one()
        count, new_last_id = int(row[0]), str(row[1])
        if not count:
            return 0, last_id

        conn.execute(
            text(
                """
                INSERT INTO tbl_trans_object
                    (trans_object_id, trans_id, entry_name, exit_name, movement, types, count_value)
                SELECT obj_id, trans_id, entry_name, exit_name, movement, types, count_value
                FROM _bf
                """
            )
        )

        conn.execute(
            text(
                """
                UPDATE tbl_job_trans t
                SET trans_object_id = b.obj_id
                FROM _bf b
                WHERE t.id = b.tbl_id
                """
            )
        )

    return count, new_last_id


def main() -> None:
    from app.config import get_settings

    get_settings.cache_clear()
    get_engine.cache_clear()

    engine = get_engine()
    if engine is None:
        raise SystemExit("DATABASE_URL not configured")

    print("Starting backfill (skipping full-table COUNT for speed)...", flush=True)
    print(f"Batch size: {BATCH_SIZE:,}", flush=True)
    print(flush=True)

    last_id = "00000000-0000-0000-0000-000000000000"
    done = 0
    batch_num = 0
    t_start = time.perf_counter()

    while True:
        updated, last_id = _run_batch(engine, last_id)
        if not updated:
            break

        done += updated
        batch_num += 1
        elapsed = time.perf_counter() - t_start
        rate = done / elapsed if elapsed > 0 else 0
        print(
            f"  batch {batch_num:>5} | +{updated:,} | session {done:,} | "
            f"{rate:>8,.0f} rows/s | last_id …{last_id[-8:]}",
            flush=True,
        )

    elapsed_total = time.perf_counter() - t_start
    print()
    print(f"Backfill session: {done:,} rows in {elapsed_total/60:.1f} min", flush=True)

    with engine.connect() as conn:
        linked = conn.execute(
            text("SELECT COUNT(*) FROM tbl_job_trans WHERE trans_object_id IS NOT NULL")
        ).scalar()
        obj_rows = conn.execute(text("SELECT COUNT(*) FROM tbl_trans_object")).scalar()
        pending = conn.execute(
            text("SELECT COUNT(*) FROM tbl_job_trans WHERE trans_object_id IS NULL")
        ).scalar()

    print(f"tbl_job_trans linked : {linked:,}")
    print(f"tbl_trans_object rows    : {obj_rows:,}")
    print(f"Still pending        : {pending:,}")
    print()
    print("Columns NOT dropped — run Phase 3 separately when ready.")


if __name__ == "__main__":
    main()
