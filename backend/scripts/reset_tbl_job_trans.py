"""Drop and recreate tbl_job_trans (keeps dim_job_trans and other tables)."""
from __future__ import annotations

from sqlalchemy import text

import app.models.generator  # noqa: F401
from app.db import get_engine
from app.models.generator import JobTrans
from app.services.vehicle_type_seed import ensure_vehicle_type_schema


def main() -> None:
    engine = get_engine()
    if engine is None:
        raise SystemExit("DATABASE_URL not configured")

    with engine.begin() as conn:
        before = conn.execute(text("SELECT COUNT(*) FROM tbl_job_trans")).scalar()
        print(f"rows before drop: {before}")
        conn.execute(text("DROP TABLE IF EXISTS tbl_job_trans CASCADE"))
        print("dropped tbl_job_trans")

    JobTrans.__table__.create(engine, checkfirst=True)
    print("created tbl_job_trans from SQLAlchemy model")

    with engine.begin() as conn:
        ensure_vehicle_type_schema(conn)
        after = conn.execute(text("SELECT COUNT(*) FROM tbl_job_trans")).scalar()
        print(f"rows after recreate: {after}")

    print("done")


if __name__ == "__main__":
    main()
