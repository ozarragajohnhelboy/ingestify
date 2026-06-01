from app.db import get_engine
from sqlalchemy import text

eng = get_engine()
with eng.connect() as c:
    # Check columns
    rows = c.execute(text("SELECT column_name FROM information_schema.columns WHERE table_name='dim_job_trans' ORDER BY ordinal_position")).fetchall()
    print("=== dim_job_trans columns ===")
    for r in rows:
        print(" ", r[0])

    # Check last 10 rows
    print("\n=== latest rows ===")
    rows = c.execute(text("SELECT trans_id, source, created_by, payload->>'status' as status FROM dim_job_trans ORDER BY created_at DESC LIMIT 10")).fetchall()
    for r in rows:
        print(r)
