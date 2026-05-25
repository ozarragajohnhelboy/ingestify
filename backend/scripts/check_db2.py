from app.db import get_engine
from sqlalchemy import text

eng = get_engine()
with eng.connect() as c:
    print("=== latest 20 rows (newest first) ===")
    rows = c.execute(text(
        "SELECT source, created_by, created_at FROM dim_job_trans ORDER BY created_at DESC LIMIT 20"
    )).fetchall()
    for r in rows:
        print(r)

    print("\n=== null created_by count by source ===")
    rows = c.execute(text(
        "SELECT source, COUNT(*) as cnt FROM dim_job_trans WHERE created_by IS NULL GROUP BY source"
    )).fetchall()
    for r in rows:
        print(r)

    print("\n=== non-null created_by count by source ===")
    rows = c.execute(text(
        "SELECT source, created_by, COUNT(*) as cnt FROM dim_job_trans WHERE created_by IS NOT NULL GROUP BY source, created_by"
    )).fetchall()
    for r in rows:
        print(r)
