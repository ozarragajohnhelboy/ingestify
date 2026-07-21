"""Quick check for count-data star schema objects."""
from sqlalchemy import create_engine, text

from app.config import get_settings

s = get_settings()
conn = create_engine(s.database_url).connect()

for table in (
    "tbl_ingest_log",
    "dim_deliv_type",
    "dim_study",
    "dim_movement",
    "dim_class",
    "dim_metric",
    "tbl_count_observation",
    "tbl_audit_log",
):
    reg = conn.execute(text("SELECT to_regclass(:n)"), {"n": f"public.{table}"}).scalar()
    print(f"{table}: {reg}")

for view in (
    "v_study_period",
    "v_fact_with_interval_end",
    "v_movement_parsed",
    "v_class_heavy",
    "v_fact_traceability",
):
    reg = conn.execute(text("SELECT to_regclass(:n)"), {"n": f"public.{view}"}).scalar()
    print(f"{view}: {reg}")

rows = conn.execute(
    text(
        """
        SELECT tgname FROM pg_trigger
        WHERE NOT tgisinternal AND tgname LIKE 'trg_%'
        ORDER BY 1
        """
    )
).fetchall()
print("triggers:", [r[0] for r in rows])
conn.close()
