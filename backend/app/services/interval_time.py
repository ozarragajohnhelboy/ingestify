"""Deliverable interval_start timezone convention for DB writes.

Deliverable survey times are wall-clock with no timezone. Persist them as
UTC-tagged timestamps on tbl_deliv_job_trans.interval_start so a GMT+8
Postgres session displays wall_clock + 8 hours:

  file 07:00  →  stored 07:00+00  →  session +08 shows 15:00+08

Raw BT / MetroCount / TRJ uploads are unchanged.
"""

from __future__ import annotations

from datetime import datetime, timezone
from typing import Any


def interval_start_for_db(value: Any) -> datetime | None:
    """Normalize a deliverable interval timestamp for timestamptz columns."""
    if value is None:
        return None
    if not isinstance(value, datetime):
        return value
    # Keep the wall-clock digits from the file; ignore any incoming tzinfo.
    wall = value.replace(tzinfo=None)
    return wall.replace(tzinfo=timezone.utc)
