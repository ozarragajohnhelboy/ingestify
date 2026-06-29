"""Shared helpers for compare_csv_to_db and compare_class_csv_to_db scripts."""

from __future__ import annotations

import argparse
import re
import sys
from datetime import datetime
from pathlib import Path
from typing import Any

_BACKEND_ROOT = Path(__file__).resolve().parents[1]
_REPO_ROOT = _BACKEND_ROOT.parent


def ensure_backend_on_path() -> None:
    if str(_BACKEND_ROOT) not in sys.path:
        sys.path.insert(0, str(_BACKEND_ROOT))


def load_script_env() -> None:
    """Load .env and optional GCS host credentials for local/WSL runs."""
    ensure_backend_on_path()

    def _load_env_file(path: Path) -> None:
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

    _load_env_file(_BACKEND_ROOT.parent / ".env")
    _load_env_file(_BACKEND_ROOT / ".env")

    import os

    host_key = (os.environ.get("GCS_KEY_FILE_HOST_PATH") or "").strip()
    if host_key and Path(host_key).is_file():
        os.environ.setdefault("GOOGLE_APPLICATION_CREDENTIALS", host_key)


def parse_gs_uri(uri: str) -> tuple[str, str]:
    """Split gs://bucket/path/to/blob into (bucket, object path)."""
    uri = uri.strip()
    if not uri.startswith("gs://"):
        raise ValueError(f"Not a gs:// URI: {uri}")
    rest = uri[5:]
    bucket, _, blob = rest.partition("/")
    if not bucket or not blob:
        raise ValueError(f"Invalid gs:// URI: {uri}")
    return bucket, blob


def resolve_local_csv_path(raw: str) -> Path:
    """
    Resolve --local to an existing file.

    Tries: as given, cwd-relative, repo-root-relative, and filename-only under repo.
    """
    p = Path(raw)
    tried: list[Path] = []
    candidates: list[Path] = []

    if p.is_absolute():
        candidates.append(p)
    else:
        candidates.extend([p, Path.cwd() / p, _REPO_ROOT / p])
        # If only a basename was passed, search common manual-count sample trees.
        if p.name == str(p) and "/" not in raw.replace("\\", "/"):
            for base in (
                _REPO_ROOT / "manual-counts" / "CSV",
                _REPO_ROOT / "Class",
            ):
                if base.is_dir():
                    candidates.extend(base.rglob(p.name))

    seen: set[str] = set()
    for c in candidates:
        key = str(c)
        if key in seen:
            continue
        seen.add(key)
        tried.append(c)
        if c.is_file():
            return c.resolve()

    msg = f"Local CSV not found: {raw}\n  cwd: {Path.cwd()}\n  repo: {_REPO_ROOT}\n  Tried:\n"
    msg += "\n".join(f"    - {t}" for t in tried[:12])
    if len(tried) > 12:
        msg += f"\n    ... and {len(tried) - 12} more"
    raise FileNotFoundError(msg)


def load_csv_bytes(args: argparse.Namespace) -> tuple[bytes, str, str]:
    """Load CSV from --local, --gcs-uri, or --object-name."""
    if args.local:
        path = resolve_local_csv_path(args.local)
        name = path.name
        object_name = args.object_name or name
        return path.read_bytes(), name, object_name

    if args.gcs_uri:
        from app.services.gcs_client import download_blob_bytes

        bucket, blob = parse_gs_uri(args.gcs_uri)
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


def count_key(interval_start: Any, movement: str) -> tuple[str, str]:
    """Comparable key for CSV vs DB; strip timezone for alignment."""
    if isinstance(interval_start, datetime):
        ts = interval_start.replace(microsecond=0)
        if ts.tzinfo is not None:
            ts = ts.replace(tzinfo=None)
    else:
        ts = datetime.fromisoformat(str(interval_start).replace("Z", "+00:00"))
        if ts.tzinfo:
            ts = ts.replace(tzinfo=None)
    return ts.isoformat(sep=" "), movement.strip().upper()


def parsed_csv_counts(
    file_bytes: bytes,
    *,
    object_name: str,
    filename: str,
) -> dict[tuple[str, str], int]:
    from app.bt.bt_parse import parse_csv_for_plot

    _, rows = parse_csv_for_plot(file_bytes, object_name=object_name, filename=filename)
    return {count_key(r["interval_start"], r["movement"]): int(r.get("count_value") or 0) for r in rows}


def find_trans_id(conn: Any, *, project_code: str, filename: str) -> str | None:
    from sqlalchemy import text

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


def db_counts(conn: Any, trans_id: str) -> dict[tuple[str, str], int]:
    from sqlalchemy import text

    rows = conn.execute(
        text("""
            SELECT t.interval_start, o.movement, o.count_value
            FROM tbl_job_trans t
            LEFT JOIN tbl_trans_object o ON o.job_txn_id = t.job_txn_id
            WHERE t.trans_id = CAST(:tid AS uuid)
        """),
        {"tid": trans_id},
    ).fetchall()
    out: dict[tuple[str, str], int] = {}
    for interval_start, movement, count_value in rows:
        if movement is None:
            continue
        out[count_key(interval_start, movement)] = int(count_value or 0)
    return out


def compare_count_maps(
    csv_map: dict[tuple[str, str], int],
    db_map: dict[tuple[str, str], int],
    *,
    nonzero_only: bool,
) -> tuple[list, list, list]:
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


_MOVEMENT_ORDER = ("NL", "NT", "NR", "SL", "ST", "SR", "EL", "ET", "ER", "WL", "WT", "WR")


def _movement_sort_key(movement: str) -> tuple:
    m = movement.strip().upper()
    if m in _MOVEMENT_ORDER:
        return (0, _MOVEMENT_ORDER.index(m))
    return (1, m)


def build_compare_rows(
    csv_map: dict[tuple[str, str], int],
    db_map: dict[tuple[str, str], int],
    *,
    nonzero_only: bool,
) -> list[dict]:
    """One row per (interval, movement) with csv/db counts and status."""
    rows: list[dict] = []
    for key in sorted(set(csv_map) | set(db_map), key=lambda k: (k[0], _movement_sort_key(k[1]))):
        csv_val = csv_map.get(key)
        db_val = db_map.get(key)
        if nonzero_only and not (csv_val or db_val):
            continue
        if csv_val is None:
            status = "DB only"
        elif db_val is None:
            status = "CSV only"
        elif csv_val == db_val:
            status = "OK"
        else:
            status = "MISMATCH"
        rows.append(
            {
                "interval": key[0],
                "movement": key[1],
                "csv": csv_val if csv_val is not None else "",
                "db": db_val if db_val is not None else "",
                "status": status,
            }
        )
    return rows


def print_compare_report(
    *,
    csv_map: dict[tuple[str, str], int],
    db_map: dict[tuple[str, str], int],
    mismatches: list,
    only_csv: list,
    only_db: list,
    limit: int,
    diff_only: bool = False,
    summary_only: bool = False,
    nonzero_only: bool = False,
) -> None:
    """Print full side-by-side table (default) or compact summary (--summary-only)."""
    detail_rows = build_compare_rows(csv_map, db_map, nonzero_only=nonzero_only)
    if diff_only:
        detail_rows = [r for r in detail_rows if r["status"] != "OK"]

    match_count = sum(1 for k in set(csv_map) & set(db_map) if csv_map[k] == db_map[k])
    total_keys = len(set(csv_map) | set(db_map))

    print()
    print(f"Summary:  match {match_count} / {total_keys}  |  mismatch {len(mismatches)}  |  "
          f"csv-only {len(only_csv)}  |  db-only {len(only_db)}")

    if summary_only:
        if mismatches:
            print(f"\nMismatches (showing up to {limit or 'all'}):")
            cap = len(mismatches) if not limit else min(limit, len(mismatches))
            for key, c, d in mismatches[:cap]:
                print(f"  {key[0]}  {key[1]:4}  csv={c}  db={d}")
            if limit and len(mismatches) > limit:
                print(f"  ... and {len(mismatches) - limit} more")
        return

    shown = detail_rows if not limit else detail_rows[:limit]
    omitted = len(detail_rows) - len(shown)

    print()
    title = "Comparison (CSV vs DB)" + (" — differences only" if diff_only else "")
    print(title)
    print(f"{'interval_start':<22}  {'mov':^4}  {'csv':>5}  {'db':>5}  status")
    print("-" * 22 + "  " + "-" * 4 + "  " + "-" * 5 + "  " + "-" * 5 + "  " + "-" * 10)
    for row in shown:
        print(
            f"{row['interval']:<22}  {row['movement']:^4}  "
            f"{str(row['csv']):>5}  {str(row['db']):>5}  {row['status']}"
        )
    if omitted > 0:
        print(f"... {omitted} more row(s) not shown (use --limit 0 for all)")
    print(f"\nRows shown: {len(shown)} / {len(detail_rows)}")
