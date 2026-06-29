"""One-off: link tbl_job_trans.loc_id for BT CSV rows after Locations List is plotted."""

from __future__ import annotations

import argparse
import logging
import sys

from app.bt.bt_persist import backfill_bt_csv_loc_ids, refresh_dim_loc_schema_cache
from app.db import get_engine

logging.basicConfig(level=logging.INFO, format="%(levelname)s %(message)s")
logger = logging.getLogger(__name__)


def main() -> int:
    parser = argparse.ArgumentParser(description="Backfill BT CSV loc_id links for one project.")
    parser.add_argument("project_code", help="Project code e.g. 26-450017")
    args = parser.parse_args()

    engine = get_engine()
    if engine is None:
        logger.error("Database is not configured.")
        return 1

    refresh_dim_loc_schema_cache()
    with engine.begin() as conn:
        stats = backfill_bt_csv_loc_ids(conn, project_code=args.project_code.strip())

    logger.info(
        "Backfill complete for %s: linked_trans_ids=%d linked_rows=%d unresolved_trans_ids=%d",
        args.project_code,
        stats["linked_trans_ids"],
        stats["linked_rows"],
        stats["unresolved_trans_ids"],
    )
    return 0


if __name__ == "__main__":
    sys.exit(main())
