#!/usr/bin/env python3
"""
Compare BT Class manual-count CSV vs tbl_job_trans (same parser as upload plot).

Also checks that plotted rows use the expected vehicle type (BT-CLASS-01 … BT-CLASS-13).

CSV source (pick one):
  --local path/to/file.csv
  --gcs-uri gs://bucket/moved-from-storage/.../Manual-counts/Class N/file.csv
  --object-name moved-from-storage/26-xxx/145/Manual-counts/Class 1/file.csv

Shortcut (builds object path + optional gs:// URI from .env bucket):
  --project-code 26-120113 --location-id 145 --class-number 1
  --filename "26-120113 Class 1-145.csv"

Examples:
  cd backend
  python scripts/compare_class_csv_to_db.py \\
    --local "../manual-counts/CSV/Class 1/26-120113 Class 1-145.csv" \\
    --project-code 26-120113 \\
    --object-name-parser "moved-from-storage/26-120113/145/Manual-counts/Class 1/26-120113 Class 1-145.csv"

  python scripts/compare_class_csv_to_db.py \\
    --project-code 26-120113 --location-id 145 --class-number 2 \\
    --filename "26-120113 Class 2-145.csv"

  python scripts/compare_class_csv_to_db.py \\
    --gcs-uri "gs://ndsdata-video-auto-processing/moved-from-storage/26-120113/145/Manual-counts/Class 2/26-120113 Class 2-145.csv" \\
    --project-code 26-120113
"""
from __future__ import annotations

import argparse
import json
import re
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
from app.bt.bt_parse import (
    csv_type_code_for_folder,
    get_manual_count_project_base,
    manual_count_folder_from_object_name,
)

_CLASS_IN_NAME_RE = re.compile(r"\bclass\s+(\d{1,2})\b", re.I)
_CLASS_IN_PATH_RE = re.compile(r"/class\s+(\d{1,2})/", re.I)


def infer_class_number(*, filename: str, object_name: str) -> int | None:
    """Read class 1–13 from filename or Manual-counts/Class N/ path."""
    for text in (filename, object_name):
        m = _CLASS_IN_NAME_RE.search(text.replace("_", " "))
        if m:
            n = int(m.group(1))
            if 1 <= n <= 13:
                return n
        m = _CLASS_IN_PATH_RE.search(text.replace("\\", "/"))
        if m:
            n = int(m.group(1))
            if 1 <= n <= 13:
                return n
    return None


def expected_bt_class_type(class_number: int) -> str:
    return f"BT-CLASS-{class_number:02d}"


def build_class_object_name(project_code: str, location_id: str, class_number: int, filename: str) -> str:
    prefix = f"moved-from-storage/{project_code.strip()}/{location_id.strip()}"
    return f"{prefix}/Manual-counts/Class {class_number}/{filename}"


def resolve_sources(args: argparse.Namespace) -> tuple[argparse.Namespace, str | None]:
    """
    Apply --project-code + --location-id + --class-number shortcut.
    Returns (args with object_name/gcs_uri filled, expected BT-CLASS type code).
    """
    if not (args.project_code and args.location_id and args.class_number):
        return args, None

    fn = args.filename
    if not fn:
        raise ValueError("--filename is required with --location-id and --class-number")

    object_name = build_class_object_name(
        args.project_code, args.location_id, args.class_number, fn
    )
    args.object_name = object_name
    args.object_name_override = object_name

    if not args.gcs_uri and not args.local:
        from app.config import get_settings

        bucket = get_settings().gcs_bucket_name.strip()
        if bucket:
            args.gcs_uri = f"gs://{bucket}/{object_name}"

    return args, expected_bt_class_type(args.class_number)


def db_type_summary(conn, trans_id: str, expected_type: str) -> dict:
    from sqlalchemy import text

    rows = conn.execute(
        text("""
            SELECT o.types::text, COUNT(*)::int
            FROM tbl_job_trans t
            JOIN tbl_trans_object o ON o.job_txn_id = t.job_txn_id
            WHERE t.trans_id = CAST(:tid AS uuid)
            GROUP BY o.types::text
            ORDER BY COUNT(*) DESC
        """),
        {"tid": trans_id},
    ).fetchall()

    total = 0
    wrong = 0
    groups: list[tuple[str, int]] = []
    for types_raw, cnt in rows:
        total += cnt
        label = types_raw or "null"
        try:
            parsed = json.loads(types_raw) if types_raw else None
        except json.JSONDecodeError:
            parsed = types_raw
        if isinstance(parsed, list):
            label = str(parsed)
            if expected_type not in [str(t).upper() for t in parsed]:
                wrong += cnt
        elif parsed is None:
            wrong += cnt
        groups.append((label, cnt))

    return {"total": total, "wrong": wrong, "groups": groups}


def main() -> int:
    parser = argparse.ArgumentParser(
        description="Diff BT Class CSV counts vs tbl_job_trans; verify BT-CLASS-* types.",
    )
    src = parser.add_mutually_exclusive_group(required=False)
    src.add_argument("--local", help="Path to CSV on disk")
    src.add_argument("--gcs-uri", help="Full gs://bucket/.../Manual-counts/Class N/file.csv")
    src.add_argument("--object-name", help="Blob path under GCS_BUCKET_NAME")

    parser.add_argument("--filename", help="CSV basename for dim_job_trans lookup")
    parser.add_argument(
        "--object-name-parser",
        dest="object_name_override",
        help="GCS path for folder/type inference (Manual-counts/Class N/...)",
    )
    parser.add_argument("--project-code", help="dim_proj.project_code (e.g. 26-120113)")
    parser.add_argument("--location-id", help="Location folder under moved-from-storage (e.g. 145)")
    parser.add_argument(
        "--class-number",
        type=int,
        choices=range(1, 14),
        metavar="N",
        help="FHWA class 1–13; with --location-id builds Manual-counts/Class N/ path",
    )
    parser.add_argument("--trans-id", help="Skip lookup; use this dim_job_trans.trans_id")
    parser.add_argument(
        "--nonzero-only",
        action="store_true",
        help="Only include rows where CSV or DB count is non-zero in the table",
    )
    parser.add_argument("--diff-only", action="store_true", help="Only print differing rows")
    parser.add_argument("--summary-only", action="store_true", help="Compact output, no full table")
    parser.add_argument("--limit", type=int, default=0, help="Max table rows (0 = all)")
    args = parser.parse_args()

    try:
        args, shortcut_type = resolve_sources(args)
    except Exception as exc:
        print(f"ERROR: {exc}", file=sys.stderr)
        return 2

    if not args.local and not args.gcs_uri and not args.object_name:
        print(
            "ERROR: provide --local, --gcs-uri, --object-name, or "
            "--project-code + --location-id + --class-number + --filename",
            file=sys.stderr,
        )
        return 2

    try:
        file_bytes, filename, object_name = load_csv_bytes(args)
    except FileNotFoundError as exc:
        print(f"ERROR loading CSV:\n{exc}", file=sys.stderr)
        print(
            "\nHint: sample files may live under:\n"
            "  ../manual-counts/CSV/Class N/<file>.csv\n"
            "  ../Class/Counted Data .../CSV/Class N/<file>.csv\n"
            "Or use --gcs-uri / --project-code + --location-id + --class-number + --filename",
            file=sys.stderr,
        )
        return 2
    except Exception as exc:
        print(f"ERROR loading CSV: {exc}", file=sys.stderr)
        return 2

    if args.object_name_override:
        object_name = args.object_name_override

    file_name = args.filename or filename
    class_n = args.class_number or infer_class_number(filename=file_name, object_name=object_name)
    expected_type = shortcut_type or (expected_bt_class_type(class_n) if class_n else None)

    folder_key = manual_count_folder_from_object_name(object_name)
    folder_type = csv_type_code_for_folder(folder_key) if folder_key else None

    project_code = args.project_code
    if not project_code:
        project_code = get_manual_count_project_base(file_name) or get_manual_count_project_base(
            object_name
        )
    if not project_code and not args.trans_id:
        print("ERROR: set --project-code or use a filename containing 26-NNNNNN", file=sys.stderr)
        return 2

    print(f"Class CSV: {file_name}  |  project={project_code}  |  trans lookup path:")
    print(f"  {object_name}")
    if class_n and expected_type:
        print(f"  class {class_n}  →  expected types: {expected_type}")

    if class_n and folder_type and expected_type and folder_type != expected_type:
        print(
            f"WARNING: path maps to {folder_type} but filename/path imply {expected_type}",
            file=sys.stderr,
        )

    if "Manual-counts/Class" not in object_name.replace("\\", "/"):
        print(
            "WARNING: object_name is not under Manual-counts/Class N/ — "
            "parser may not assign BT-CLASS-* types correctly.",
            file=sys.stderr,
        )

    engine = get_engine()
    if engine is None:
        print("ERROR: DATABASE_URL not configured", file=sys.stderr)
        return 2

    csv_map = parsed_csv_counts(file_bytes, object_name=object_name, filename=file_name)
    print(f"CSV parsed: {len(csv_map)} (interval, movement) pairs")

    with engine.connect() as conn:
        trans_id = args.trans_id
        if not trans_id:
            trans_id = find_trans_id(conn, project_code=project_code, filename=file_name)
        if not trans_id:
            print(
                f"ERROR: no dim_job_trans for project={project_code!r} file_name={file_name!r}. "
                "Upload/plot the class CSV first.",
                file=sys.stderr,
            )
            return 2

        db_map = db_counts(conn, trans_id)
        print(f"DB tbl_job_trans: {len(db_map)} rows — trans_id={trans_id}")

        type_ok = True
        if expected_type:
            summary = db_type_summary(conn, trans_id, expected_type)
            type_labels = ", ".join(f"{label} ({cnt})" for label, cnt in summary["groups"])
            print(f"DB types: {type_labels}")
            if summary["wrong"]:
                type_ok = False
                print(
                    f"TYPE MISMATCH: {summary['wrong']} / {summary['total']} rows "
                    f"are not {expected_type!r}",
                    file=sys.stderr,
                )
            else:
                print(f"Types OK — all {summary['total']} rows use {expected_type!r}")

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

    counts_ok = not mismatches and not only_csv and not only_db
    if counts_ok and type_ok:
        print("\nOK — Class CSV counts and BT-CLASS types match tbl_job_trans.")
        return 0
    if counts_ok:
        print("\nCounts match but types check failed.")
        return 1
    return 1


if __name__ == "__main__":
    raise SystemExit(main())
