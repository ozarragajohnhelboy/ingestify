"""Skip TRJ files already plotted for the same GCS object + content hash."""
from __future__ import annotations

from sqlalchemy import text
from sqlalchemy.orm import Session


def is_already_ingested(
    session: Session,
    *,
    object_name: str,
    file_hash: str,
) -> bool:
    row = session.execute(
        text(
            """
            SELECT 1
            FROM dim_job_trans
            WHERE file_name = :object_name
              AND payload->>'file_hash' = :file_hash
            LIMIT 1
            """
        ),
        {"object_name": object_name, "file_hash": file_hash},
    ).scalar()
    return row is not None
