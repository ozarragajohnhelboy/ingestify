#!/usr/bin/env python3
"""
Compare manual-count CSV counts vs tbl_job_trans rows (same parser as upload plot).

CSV source (pick one):
  --local path/to/file.csv
  --gcs-uri gs://bucket/moved-from-storage/.../file.csv
  --object-name moved-from-storage/26-xxx/Manual-counts/Cars/file.csv  (uses GCS_BUCKET_NAME from .env)

DB lookup:
  --project-code 26-430064  +  --filename "26-430064 Cars-001.csv"
  or  --trans-id <uuid>

For BT Class CSVs use compare_class_csv_to_db.py instead (checks BT-CLASS-* types).

Examples:
  cd backend
  python scripts/compare_csv_to_db.py --local ../sample.csv --project-code 26-430064 --filename "26-430064 Cars-001.csv"
  python scripts/compare_csv_to_db.py --gcs-uri gs://ndsdata-video-auto-processing/moved-from-storage/26-430064/001/Manual-counts/Cars/26-430064%20Cars-001.csv --project-code 26-430064
"""
from __future__ import annotations

import argparse
import sys
from pathlib import Path

_SCRIPTS_DIR = Path(__file__).resolve().parent
if str(_SCRIPTS_DIR) not in sys.path:
    sys.path.insert(0, str(_SCRIPTS_DIR))

from plot_compare_lib import (
    compare_count_maps,
    db_counts,
    find_trans_id,
    load_csv_bytes,
    load_script_env,
    parsed_csv_counts,
    print_compare_report,
)

load_script_env()

from app.db import get_engine
from app.services.alg_parity import get_manual_count_project_base


def main() -> int:
    """CLI entry: load CSV, fetch DB rows, print match/mismatch summary. Exit 0 if identical."""
    parser = argparse.ArgumentParser(description="Diff CSV counts vs tbl_job_trans plot.")
    src = parser.add_mutually_exclusive_group(required=True)
    src.add_argument("--local", help="Path to CSV on disk")
    src.add_argument("--gcs-uri", help="Full gs://bucket/path/to/file.csv")
    src.add_argument(
        "--object-name",
        help="Blob path in GCS_BUCKET_NAME (e.g. moved-from-storage/26-xxx/.../file.csv)",
    )
    parser.add_argument("--filename", help="CSV basename for dim_job_trans lookup (default: from path)")
    parser.add_argument("--object-name-parser", dest="object_name_override", help="GCS path for folder/type inference")
    parser.add_argument("--project-code", help="dim_proj.project_code (e.g. 26-430064)")
    parser.add_argument("--trans-id", help="Skip lookup; use this dim_job_trans.trans_id")
    parser.add_argument(
        "--nonzero-only",
        action="store_true",
        help="Only include rows where CSV or DB count is non-zero in the table",
    )
    parser.add_argument(
        "--diff-only",
        action="store_true",
        help="Only print rows that differ (skip OK rows)",
    )
    parser.add_argument(
        "--summary-only",
        action="store_true",
        help="Compact output (counts + mismatches only, no full table)",
    )
    parser.add_argument(
        "--limit",
        type=int,
        default=0,
        help="Max table rows to print (0 = show all)",
    )
    args = parser.parse_args()

    try:
        file_bytes, filename, object_name = load_csv_bytes(args)
    except Exception as exc:
        print(f"ERROR loading CSV: {exc}", file=sys.stderr)
        return 2

    if args.object_name_override:
        object_name = args.object_name_override

    file_name = args.filename or filename
    project_code = args.project_code
    if not project_code:
        project_code = get_manual_count_project_base(file_name) or get_manual_count_project_base(object_name)
    if not project_code and not args.trans_id:
        print("ERROR: set --project-code or use a filename containing 26-NNNNNN", file=sys.stderr)
        return 2

    engine = get_engine()
    if engine is None:
        print("ERROR: DATABASE_URL not configured (.env or DB_SECRET_NAME)", file=sys.stderr)
        return 2

    csv_map = parsed_csv_counts(file_bytes, object_name=object_name, filename=file_name)
    print(f"CSV parsed: {len(csv_map)} (interval, movement) pairs — source: ", end="")
    if args.local:
        print(f"local file {args.local}")
    elif args.gcs_uri:
        print(f"GCS {args.gcs_uri}")
    else:
        print(f"GCS object {args.object_name}")

    with engine.connect() as conn:
        trans_id = args.trans_id
        if not trans_id:
            trans_id = find_trans_id(conn, project_code=project_code, filename=file_name)
        if not trans_id:
            print(
                f"ERROR: no dim_job_trans row for project={project_code!r} file_name={file_name!r}. "
                "Upload/plot first.",
                file=sys.stderr,
            )
            return 2

        db_map = db_counts(conn, trans_id)
        print(f"DB tbl_job_trans: {len(db_map)} rows — trans_id={trans_id} project={project_code}")

    mismatches, only_csv, only_db = compare_count_maps(
        csv_map, db_map, nonzero_only=args.nonzero_only
    )
    print_compare_report(
        csv_map=csv_map,
        db_map=db_map,
        mismatches=mismatches,
        only_csv=only_csv,
        only_db=only_db,
        limit=args.limit,
        diff_only=args.diff_only,
        summary_only=args.summary_only,
        nonzero_only=args.nonzero_only,
    )

    if not mismatches and not only_csv and not only_db:
        print("\nOK — CSV counts match tbl_job_trans for this trans_id.")
        return 0
    return 1


if __name__ == "__main__":
    raise SystemExit(main())
