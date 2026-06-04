"""One-off script: reset stress-test backlog jobs to failed."""
from app.db import get_session_factory
from sqlalchemy import text

session = get_session_factory()()

sql = text(
    "UPDATE dim_job_trans "
    "SET payload = jsonb_set("
    "    jsonb_set(payload, '{status}', '\"failed\"'),"
    "    '{error_message}', '\"stress-test backlog cleared\"'"
    ") "
    "WHERE source IN ('async_job', 'mc') "
    "AND payload->>'status' IN ('queued','db_queued','db_processing')"
)

r = session.execute(sql)
session.commit()
print(f"{r.rowcount} stuck jobs reset to failed")
session.close()
