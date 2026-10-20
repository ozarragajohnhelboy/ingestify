#!/usr/bin/env python3
"""Upload a local folder or file to the GCS emulator (recursive, scp -r style).

Set LOCAL_PATH below and run:  python scripts/upload_trj_folder.py

GCS bucket/emulator host come from the repo `.env`. Objects are stored as:
  gs://<bucket>/<GCS_DEST_PREFIX>/<basename(LOCAL_PATH)>/...   (when LOCAL_PATH is a folder)
  gs://<bucket>/<GCS_DEST_PREFIX>/<filename>                    (when LOCAL_PATH is a file)

Leave GCS_DEST_PREFIX empty to use GCS_MOVED_FROM_PREFIX from `.env`.
"""
from __future__ import annotations

import mimetypes
import sys
import time
from pathlib import Path

# =====================================================================
# Set the local path to upload (folder or single file), then run the script.
# =====================================================================
LOCAL_PATH = r""  # e.g. C:\data\26-040010\001
# Optional parent prefix on the bucket (no leading/trailing slashes required).
# Example: moved-from-storage/26-040010  →  .../26-040010/001/child.trj
GCS_DEST_PREFIX = ""
DRY_RUN = False
# =====================================================================

_BACKEND = Path(__file__).resolve().parents[1]
if str(_BACKEND) not in sys.path:
    sys.path.insert(0, str(_BACKEND))


def _object_relative_path(file_path: Path, source: Path) -> str:
    """scp -r <source> dest/  →  dest/<source.name>/..."""
    if source.is_file():
        return source.name
    inner = file_path.relative_to(source).as_posix()
    return f"{source.name}/{inner}" if inner else source.name


def _content_type(path: Path) -> str:
    guessed, _ = mimetypes.guess_type(path.name)
    return guessed or "application/octet-stream"


def _log(message: str = "", *, err: bool = False) -> None:
    stream = sys.stderr if err else sys.stdout
    print(message, file=stream, flush=True)


def _fmt_bytes(n: int) -> str:
    if n < 1024:
        return f"{n} B"
    if n < 1024**2:
        return f"{n / 1024:.1f} KiB"
    if n < 1024**3:
        return f"{n / 1024**2:.1f} MiB"
    return f"{n / 1024**3:.2f} GiB"


def _collect_local_files(root: Path) -> list[Path]:
    if root.is_file():
        return [root]
    _log("Scanning local files...")
    files: list[Path] = []
    for path in root.rglob("*"):
        if not path.is_file():
            continue
        files.append(path)
        if len(files) % 250 == 0:
            _log(f"  ... {len(files)} files found so far")
    files.sort(key=lambda p: str(p).lower())
    _log(f"  scan complete: {len(files)} file(s)")
    return files


def main() -> int:
    if hasattr(sys.stdout, "reconfigure"):
        try:
            sys.stdout.reconfigure(line_buffering=True)
        except Exception:
            pass
    if not (LOCAL_PATH or "").strip():
        print("Set LOCAL_PATH at the top of upload_trj_folder.py", file=sys.stderr)
        return 1

    source = Path(LOCAL_PATH).expanduser().resolve()
    if not source.exists():
        print(f"LOCAL_PATH not found: {source}", file=sys.stderr)
        return 1

    from app.config import get_settings
    from app.services.gcs_client import ensure_bucket_exists, upload_blob
    from app.services.upload_paths import blob_name_for_upload, unsafe_relative_path

    settings = get_settings()
    bucket = settings.gcs_bucket_name.strip()
    if not bucket:
        print("Set GCS_BUCKET_NAME in .env", file=sys.stderr)
        return 1

    dest_prefix = (GCS_DEST_PREFIX or settings.gcs_moved_from_prefix or "").replace("\\", "/").strip("/")

    files = _collect_local_files(source)
    if not files:
        _log(f"No files under {source}")
        return 1

    _log("Mapping local paths to GCS object names...")
    planned: list[tuple[Path, str, str]] = []
    for index, file_path in enumerate(files, start=1):
        rel = _object_relative_path(file_path, source).replace("\\", "/").lstrip("/")
        if unsafe_relative_path(rel):
            _log(f"Skipping unsafe relative path: {rel}", err=True)
            continue
        object_name = blob_name_for_upload(dest_prefix, rel)
        planned.append((file_path, object_name, rel))
        if index % 500 == 0 or index == len(files):
            _log(f"  ... mapped {index}/{len(files)}")

    if not planned:
        _log("Nothing to upload after path checks.")
        return 1

    total_bytes = sum(p.stat().st_size for p, _, _ in planned)
    emulator = (settings.gcs_emulator_host or "").strip()
    _log(f"Source: {source}")
    _log(f"Target: gs://{bucket}/  (emulator: {emulator or 'n/a'})")
    if dest_prefix:
        _log(f"GCS prefix: {dest_prefix}/")
    _log(f"Files: {len(planned)}  |  total size: {_fmt_bytes(total_bytes)}")
    _log("")

    if DRY_RUN:
        for file_path, object_name, rel in planned:
            size = file_path.stat().st_size
            _log(f"  {rel} ({_fmt_bytes(size)}) -> gs://{bucket}/{object_name}")
        return 0

    _log("Ensuring bucket exists...")
    ensure_bucket_exists(bucket, for_bt_upload=False)
    _log("Starting upload...\n")

    uploaded = 0
    bytes_done = 0
    run_start = time.perf_counter()
    for file_path, object_name, rel in planned:
        size = file_path.stat().st_size
        uploaded += 1
        _log(f"[{uploaded}/{len(planned)}] uploading {rel} ({_fmt_bytes(size)}) ...")
        t0 = time.perf_counter()
        data = file_path.read_bytes()
        uri = upload_blob(
            bucket,
            object_name,
            data,
            content_type=_content_type(file_path),
            for_bt_upload=False,
        )
        file_sec = time.perf_counter() - t0
        bytes_done += size
        elapsed = time.perf_counter() - run_start
        pct = (100.0 * bytes_done / total_bytes) if total_bytes else 100.0
        rate = bytes_done / elapsed if elapsed > 0 else 0.0
        _log(
            f"[{uploaded}/{len(planned)}] OK {rel}  "
            f"{_fmt_bytes(bytes_done)}/{_fmt_bytes(total_bytes)} ({pct:.1f}%)  "
            f"{_fmt_bytes(int(rate))}/s  file {file_sec:.2f}s"
        )
        _log(f"         -> {uri}\n")

    elapsed = time.perf_counter() - run_start
    avg_rate = bytes_done / elapsed if elapsed > 0 else 0.0
    _log(
        f"Done. Uploaded {uploaded} object(s) in {elapsed:.1f}s "
        f"({_fmt_bytes(int(avg_rate))}/s average)."
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
