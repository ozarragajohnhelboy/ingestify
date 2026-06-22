"""Drop and recreate tbl_job_trans + tbl_trans_object (keeps dim tables)."""
from __future__ import annotations

import os
import sys
from pathlib import Path

_BACKEND_ROOT = Path(__file__).resolve().parents[1]
_REPO_ROOT = _BACKEND_ROOT.parent
if str(_BACKEND_ROOT) not in sys.path:
    sys.path.insert(0, str(_BACKEND_ROOT))


def _load_env_file(path: Path) -> None:
    if not path.is_file():
        return
    for raw_line in path.read_text(encoding="utf-8").splitlines():
        line = raw_line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, _, value = line.partition("=")
        key = key.strip()
        value = value.strip().strip('"').strip("'")
        if key and key not in os.environ:
            os.environ[key] = value


for candidate in (_REPO_ROOT / ".env", _BACKEND_ROOT / ".env", Path.cwd() / ".env"):
    _load_env_file(candidate)

from sqlalchemy import text

from app.config import get_settings
from app.db import get_engine
from app.models.generator import JobTrans, TransObject
from app.services.vehicle_type_seed import ensure_vehicle_type_schema


def main() -> None:
    get_settings.cache_clear()
    get_engine.cache_clear()

    engine = get_engine()
    if engine is None:
        raise SystemExit("DATABASE_URL not configured")

    with engine.begin() as conn:
        before = conn.execute(text("SELECT COUNT(*) FROM tbl_job_trans")).scalar()
        print(f"rows before drop: {before}")
        conn.execute(text("DROP TABLE IF EXISTS tbl_trans_object CASCADE"))
        conn.execute(text("DROP TABLE IF EXISTS tbl_job_trans CASCADE"))
        print("dropped tbl_trans_object and tbl_job_trans")

    JobTrans.__table__.create(engine, checkfirst=True)
    TransObject.__table__.create(engine, checkfirst=True)
    print("recreated tbl_job_trans and tbl_trans_object from SQLAlchemy models")

    with engine.begin() as conn:
        ensure_vehicle_type_schema(conn)
        after = conn.execute(text("SELECT COUNT(*) FROM tbl_job_trans")).scalar()
        print(f"rows after recreate: {after}")

    print("done")


if __name__ == "__main__":
    main()
