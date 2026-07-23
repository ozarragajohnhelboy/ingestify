"""Quick check for deliverable star schema (shared dim_job_trans + deliv facts)."""
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from sqlalchemy import create_engine, text

from app.config import get_settings

s = get_settings()
conn = create_engine(s.database_url).connect()

for table in (
    "dim_job_trans",
    "dim_proj",
    "dim_loc",
    "dim_vehicle_type",
    "tbl_proj_details",
    "tbl_deliv_job_trans",
    "tbl_deliv_object",
    "dim_deliv_assets",
):
    reg = conn.execute(text("SELECT to_regclass(:n)"), {"n": f"public.{table}"}).scalar()
    print(f"{table}: {reg}")

for retired in ("dim_deliv_type", "dim_deliv_job_trans"):
    gone = conn.execute(text("SELECT to_regclass(:n)"), {"n": f"public.{retired}"}).scalar()
    print(f"{retired} (should be None): {gone}")

rows = conn.execute(
    text(
        """
        SELECT conrelid::regclass::text AS tbl, a.attname AS col, confrelid::regclass::text AS ref
        FROM pg_constraint
        JOIN pg_attribute a ON a.attrelid = conrelid AND a.attnum = ANY (conkey)
        WHERE contype = 'f'
          AND (
            conrelid::regclass::text LIKE '%deliv%'
            OR confrelid::regclass::text LIKE '%deliv%'
          )
        ORDER BY 1, 2
        """
    )
).all()
print("--- deliverable FKs ---")
for tbl, col, ref in rows:
    print(f"{tbl}.{col} -> {ref}")

conn.close()
