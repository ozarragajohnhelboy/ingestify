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

Examples:
  cd backend
  python scripts/compare_csv_to_db.py --local ../sample.csv --project-code 26-430064 --filename "26-430064 Cars-001.csv"
  python scripts/compare_csv_to_db.py --gcs-uri gs://ndsdata-video-auto-processing/moved-from-storage/26-430064/001/Manual-counts/Cars/26-430064%20Cars-001.csv --project-code 26-430064
"""
from __future__ import annotations

import argparse
import sys
from datetime import datetime
from pathlib import Path
from typing import Any

# Allow: cd backend && python scripts/compare_csv_to_db.py (no PYTHONPATH needed)
_BACKEND_ROOT = Path(__file__).resolve().parents[1]
if str(_BACKEND_ROOT) not in sys.path:
    sys.path.insert(0, str(_BACKEND_ROOT))


def _load_env_file(path: Path) -> None:
    """Load KEY=VALUE lines into os.environ (does not override existing vars)."""
    if not path.is_file():
        return
    import os

    for raw in path.read_text(encoding="utf-8").splitlines():
        line = raw.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, _, val = line.partition("=")
        key = key.strip()
        val = val.strip().strip('"').strip("'")
        if key:
            os.environ.setdefault(key, val)


_load_env_file(_BACKEND_ROOT.parent / ".env")  # repo root (docker-compose)
_load_env_file(_BACKEND_ROOT / ".env")  # optional backend/.env override

# Local/WSL: GCS_KEY_FILE points at Docker mount; use host path for GCP auth.
import os

_host_key = (os.environ.get("GCS_KEY_FILE_HOST_PATH") or "").strip()
if _host_key and Path(_host_key).is_file():
    os.environ.setdefault("GOOGLE_APPLICATION_CREDENTIALS", _host_key)

from sqlalchemy import text

from app.db import get_engine
from app.services.alg_parity import (
    get_manual_count_project_base,
    parse_csv_for_plot,
)


def _parse_gs_uri(uri: str) -> tuple[str, str]:
    """Split gs://bucket/path/to/blob into (bucket, object path)."""
    uri = uri.strip()
    if not uri.startswith("gs://"):
        raise ValueError(f"Not a gs:// URI: {uri}")
    rest = uri[5:]
    bucket, _, blob = rest.partition("/")
    if not bucket or not blob:
        raise ValueError(f"Invalid gs:// URI: {uri}")
    return bucket, blob


def _load_csv_bytes(args: argparse.Namespace) -> tuple[bytes, str, str]:
    """Load CSV bytes from --local, --gcs-uri, or --object-name. Returns (bytes, filename, object_name)."""
    if args.local:
        path = Path(args.local)
        if not path.is_file():
            raise FileNotFoundError(path)
        name = path.name
        object_name = args.object_name or name
        return path.read_bytes(), name, object_name

    if args.gcs_uri:
        from app.services.gcs_client import download_blob_bytes

        bucket, blob = _parse_gs_uri(args.gcs_uri)
        name = Path(blob).name
        object_name = args.object_name or blob
        return download_blob_bytes(bucket, blob), name, object_name

    if args.object_name:
        from app.config import get_settings
        from app.services.gcs_client import download_blob_bytes

        settings = get_settings()
        bucket = settings.gcs_bucket_name.strip()
        if not bucket:
            raise RuntimeError("Set GCS_BUCKET_NAME in .env for --object-name")
        blob = args.object_name.lstrip("/")
        name = Path(blob).name
        return download_blob_bytes(bucket, blob), name, blob

    raise ValueError("Provide --local, --gcs-uri, or --object-name")


def _key(interval_start: Any, movement: str) -> tuple[str, str]:
    """Build a comparable dict key; strip timezone so CSV and DB timestamps align."""
    if isinstance(interval_start, datetime):
        ts = interval_start.replace(microsecond=0)
        if ts.tzinfo is not None:
            ts = ts.replace(tzinfo=None)
    else:
        ts = datetime.fromisoformat(str(interval_start).replace("Z", "+00:00"))
        if ts.tzinfo:
            ts = ts.replace(tzinfo=None)
    return ts.isoformat(sep=" "), movement.strip().upper()


def _parsed_counts(
    file_bytes: bytes,
    *,
    object_name: str,
    filename: str,
) -> dict[tuple[str, str], int]:
    """Parse CSV with the same pipeline as upload plot; map (interval, movement) -> count_value."""
    _, rows = parse_csv_for_plot(file_bytes, object_name=object_name, filename=filename)
    return {_key(r["interval_start"], r["movement"]): int(r.get("count_value") or 0) for r in rows}


def _find_trans_id(conn: Any, *, project_code: str, filename: str) -> str | None:
    """Resolve the latest plotted CSV dim_job_trans.trans_id for project + filename."""
    row = conn.execute(
        text("""
            SELECT d.trans_id::text
            FROM dim_job_trans d
            JOIN dim_proj p ON p.proj_id = d.proj_id
            WHERE p.project_code = :code
              AND d.file_name = :fn
              AND d.source = 'csv'
              AND d.trans_type = 'source_file'
              AND d.payload->>'status' = 'downloaded'
            ORDER BY d.created_at DESC
            LIMIT 1
        """),
        {"code": project_code, "fn": filename},
    ).fetchone()
    return row[0] if row else None


def _db_counts(conn: Any, trans_id: str) -> dict[tuple[str, str], int]:
    """Load count_value per (interval_start, movement) from tbl_job_trans for one trans_id."""
    rows = conn.execute(
        text("""
            SELECT interval_start, movement, count_value
            FROM tbl_job_trans
            WHERE trans_id = CAST(:tid AS uuid)
        """),
        {"tid": trans_id},
    ).fetchall()
    out: dict[tuple[str, str], int] = {}
    for interval_start, movement, count_value in rows:
        if movement is None:
            continue
        out[_key(interval_start, movement)] = int(count_value or 0)
    return out


def _compare(
    csv_map: dict[tuple[str, str], int],
    db_map: dict[tuple[str, str], int],
    *,
    nonzero_only: bool,
) -> tuple[list, list, list]:
    """Diff two count maps; return (mismatches, only_csv, only_db)."""
    all_keys = set(csv_map) | set(db_map)
    mismatches: list[tuple[tuple[str, str], int, int]] = []
    only_csv: list[tuple[tuple[str, str], int]] = []
    only_db: list[tuple[tuple[str, str], int]] = []

    for key in sorted(all_keys):
        c = csv_map.get(key)
        d = db_map.get(key)
        if c is None:
            if not nonzero_only or d:
                only_db.append((key, d or 0))
            continue
        if d is None:
            if not nonzero_only or c:
                only_csv.append((key, c))
            continue
        if c != d:
            if not nonzero_only or c or d:
                mismatches.append((key, c, d))

    return mismatches, only_csv, only_db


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
        help="Only report keys where CSV or DB count is non-zero",
    )
    parser.add_argument("--limit", type=int, default=30, help="Max mismatch lines to print")
    args = parser.parse_args()

    try:
        file_bytes, filename, object_name = _load_csv_bytes(args)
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

    csv_map = _parsed_counts(file_bytes, object_name=object_name, filename=file_name)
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
            trans_id = _find_trans_id(conn, project_code=project_code, filename=file_name)
        if not trans_id:
            print(
                f"ERROR: no dim_job_trans row for project={project_code!r} file_name={file_name!r}. "
                "Upload/plot first.",
                file=sys.stderr,
            )
            return 2

        db_map = _db_counts(conn, trans_id)
        print(f"DB tbl_job_trans: {len(db_map)} rows — trans_id={trans_id} project={project_code}")

    mismatches, only_csv, only_db = _compare(csv_map, db_map, nonzero_only=args.nonzero_only)
    match_count = sum(1 for k in set(csv_map) & set(db_map) if csv_map[k] == db_map[k])

    print()
    print(f"Match:     {match_count} / {len(set(csv_map) | set(db_map))} keys")
    print(f"Mismatch:  {len(mismatches)}")
    print(f"Only CSV:  {len(only_csv)}  (parsed but missing in DB)")
    print(f"Only DB:   {len(only_db)}   (in DB but not in parse)")

    if mismatches:
        print(f"\nMismatches (count_value csv != db), showing up to {args.limit}:")
        for key, c, d in mismatches[: args.limit]:
            print(f"  {key[0]}  {key[1]:4}  csv={c}  db={d}")
        if len(mismatches) > args.limit:
            print(f"  ... and {len(mismatches) - args.limit} more")

    if only_csv and args.limit:
        print(f"\nOnly in CSV (first {min(args.limit, len(only_csv))}):")
        for key, c in only_csv[: args.limit]:
            print(f"  {key[0]}  {key[1]:4}  csv={c}")

    if only_db and args.limit:
        print(f"\nOnly in DB (first {min(args.limit, len(only_db))}):")
        for key, c in only_db[: args.limit]:
            print(f"  {key[0]}  {key[1]:4}  db={c}")

    if not mismatches and not only_csv and not only_db:
        print("\nOK — CSV counts match tbl_job_trans for this trans_id.")
        return 0
    return 1


if __name__ == "__main__":
    raise SystemExit(main())
