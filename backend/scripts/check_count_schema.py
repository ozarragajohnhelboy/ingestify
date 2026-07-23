"""Quick check for deliverable star schema."""
from sqlalchemy import create_engine, text

from app.config import get_settings

s = get_settings()
conn = create_engine(s.database_url).connect()

for table in (
    "dim_deliv_job_trans",
    "dim_deliv_type",
    "dim_deliv_proj",
    "dim_deliv_zone",
    "dim_deliv_loc",
    "tbl_deliv_job_trans",
    "tbl_deliv_object",
):
    reg = conn.execute(text("SELECT to_regclass(:n)"), {"n": f"public.{table}"}).scalar()
    print(f"{table}: {reg}")

for table in (
    "dim_deliv_proj",
    "dim_deliv_zone",
    "dim_deliv_loc",
    "dim_deliv_job_trans",
    "tbl_deliv_job_trans",
    "tbl_deliv_object",
):
    cols = conn.execute(
        text(
            """
            SELECT column_name FROM information_schema.columns
            WHERE table_schema='public' AND table_name=:t
            ORDER BY ordinal_position
            """
        ),
        {"t": table},
    ).fetchall()
    print(f"{table}:", [r[0] for r in cols])

conn.close()
