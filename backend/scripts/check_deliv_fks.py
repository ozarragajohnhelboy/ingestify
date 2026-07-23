import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from sqlalchemy import create_engine, text

from app.config import get_settings

conn = create_engine(get_settings().database_url).connect()
rows = conn.execute(
    text(
        """
        SELECT conrelid::regclass::text AS tbl, a.attname AS col, confrelid::regclass::text AS ref
        FROM pg_constraint
        JOIN pg_attribute a ON a.attrelid = conrelid AND a.attnum = ANY (conkey)
        WHERE contype = 'f'
          AND conrelid::regclass::text LIKE '%deliv%'
        ORDER BY 1, 2
        """
    )
).all()
for tbl, col, ref in rows:
    print(f"{tbl}.{col} -> {ref}")
conn.close()
