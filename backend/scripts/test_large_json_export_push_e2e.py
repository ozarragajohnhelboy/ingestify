#!/usr/bin/env python3
"""Generate N-trajectory JSON export, upload to GCS, POST Pub/Sub push (Postman-ready).

Designed for load tests (e.g. 200k rows -> tbl_job_trans).

Examples:
  # Full e2e (generate + upload + push) — 200k trajectories:
  docker compose run --rm --no-deps \\
    -v "$(pwd)/backend:/app" \\
    backend python scripts/test_large_json_export_push_e2e.py \\
    --count 200000 \\
    --push-url http://pubsub-worker:8001/api/gcs-events/pubsub/push

  # Generate file only (for manual GCS upload + Postman):
  python scripts/test_large_json_export_push_e2e.py \\
    --count 200000 \\
    --generate-only \\
    --output /tmp/export_200k.json

  # Postman body only (file already in GCS):
  python scripts/test_large_json_export_push_e2e.py \\
    --postman-only \\
    --object-name your-prefix/load-test/export_200k.json \\
    --size-bytes 73400320
"""
from __future__ import annotations

import argparse
import json
import sys
import time
import uuid
from pathlib import Path

import httpx

_BACKEND = Path(__file__).resolve().parents[1]
_SCRIPTS = Path(__file__).resolve().parent
for path in (_BACKEND, _SCRIPTS):
    if str(path) not in sys.path:
        sys.path.insert(0, str(path))

from generate_large_json_export import stream_large_json_export  # noqa: E402


def _default_object_name(transaction_id: str) -> str:
    return f"moved-from-storage/load-test/001/exports/export_{transaction_id}.json"


def _build_envelope(*, bucket: str, object_name: str, size_bytes: int) -> dict:
    from app.gcs_events.router import envelope_from_gcs_notification_dict

    notification = {
        "kind": "storage#object",
        "name": object_name,
        "bucket": bucket,
        "contentType": "application/json",
        "size": str(size_bytes),
        "etag": f"load-test-{uuid.uuid4().hex[:12]}",
    }
    return envelope_from_gcs_notification_dict(notification).model_dump(by_alias=True)


def _build_inline_envelope(export_bytes: bytes) -> dict:
    import base64 as _b64

    # Base64-encode the raw compact bytes directly (no re-serialization overhead).
    encoded = _b64.b64encode(export_bytes).decode("ascii")
    return {
        "message": {"data": encoded, "messageId": "local-replay"},
        "subscription": "local-replay",
    }


# Headroom when generating inline Postman bodies so decoded size stays under GCS_PUBSUB_DIRECT_JSON_MAX_MB.
INLINE_TARGET_SAFETY_MB = 0.75


def _find_trajectory_count_for_target_mb(target_mb: float, *, inline: bool = False) -> int:
    """Largest trajectory count whose generated export is <= target_mb."""
    effective_mb = target_mb
    if inline:
        effective_mb = max(0.5, target_mb - INLINE_TARGET_SAFETY_MB)
    target_bytes = int(effective_mb * 1024 * 1024)
    lo, hi = 1, 500_000
    best = 1
    while lo <= hi:
        mid = (lo + hi) // 2
        probe = Path(f"/tmp/export_probe_{mid}.json")
        meta = stream_large_json_export(probe, trajectory_count=mid)
        size_bytes = int(meta["size_bytes"])
        if size_bytes <= target_bytes:
            best = mid
            lo = mid + 1
        else:
            hi = mid - 1
        probe.unlink(missing_ok=True)
    return best


def _print_postman_instructions(
    *,
    push_url: str,
    envelope: dict,
    bearer_token: str | None,
    inline: bool = False,
    envelope_path: Path | None = None,
) -> None:
    print("\n=== Postman ===")
    print(f"POST {push_url}")
    if bearer_token:
        print(f"Authorization: Bearer {bearer_token}")
    else:
        print("Authorization: (none if GCS_PUBSUB_VERIFY_JWT=false)")
    if envelope_path is not None:
        print(f"\nBody: import raw JSON from file (too large to print here):")
        print(f"  {envelope_path}")
    else:
        print("\nBody (raw JSON):")
        print(json.dumps(envelope, indent=2))
    if inline:
        print(
            "\nNote: Concept B — message.data contains the full export JSON (base64). "
            "No GCS upload required."
        )
    else:
        print(
            "\nNote: Concept A — Postman sends the GCS notification only. "
            "The large JSON must already exist in GCS at the path in message.data."
        )


def main() -> None:
    parser = argparse.ArgumentParser(description="200k-style JSON export load test via Pub/Sub push")
    parser.add_argument("--count", type=int, help="Trajectory count (tbl_job_trans rows)")
    parser.add_argument(
        "--target-mb",
        type=float,
        help="Auto-pick trajectory count so generated JSON is <= this size (e.g. 7 for Concept B max)",
    )
    parser.add_argument(
        "--inline",
        action="store_true",
        help="Concept B: put full export JSON in Pub/Sub message.data (no GCS upload)",
    )
    parser.add_argument(
        "--output-envelope",
        type=Path,
        help="Write Postman push body JSON to this file (recommended for large inline tests)",
    )
    parser.add_argument("--output", type=Path, help="Local JSON path (default: /tmp/export_<count>.json)")
    parser.add_argument("--object-name", help="GCS object path (default: moved-from-storage/load-test/001/exports/export_<tx>.json)")
    parser.add_argument(
        "--push-url",
        default="http://127.0.0.1:8001/api/gcs-events/pubsub/push",
        help="Pub/Sub push endpoint",
    )
    parser.add_argument("--transaction-id", help="Optional fixed transaction_id")
    parser.add_argument("--project-id", default="load-test")
    parser.add_argument("--location-id", default="001")
    parser.add_argument("--generate-only", action="store_true", help="Only generate JSON file")
    parser.add_argument("--skip-upload", action="store_true", help="Skip GCS upload")
    parser.add_argument("--skip-push", action="store_true", help="Skip HTTP push (print Postman body only)")
    parser.add_argument(
        "--postman-only",
        action="store_true",
        help="Only print Postman envelope (requires --object-name and --size-bytes)",
    )
    parser.add_argument("--size-bytes", type=int, help="File size for notification (postman-only mode)")
    parser.add_argument("--bearer-token", help="Optional Bearer token for push request")
    parser.add_argument("--timeout", type=float, default=3600.0, help="HTTP push timeout seconds")
    args = parser.parse_args()

    from app.config import get_settings

    settings = get_settings()
    bucket = settings.gcs_bucket_name.strip()
    if not bucket:
        raise SystemExit("Set GCS_BUCKET_NAME in .env")

    if args.postman_only:
        if not args.object_name or args.size_bytes is None:
            raise SystemExit("--postman-only requires --object-name and --size-bytes")
        envelope = _build_envelope(
            bucket=bucket,
            object_name=args.object_name.replace("\\", "/").strip("/"),
            size_bytes=args.size_bytes,
        )
        _print_postman_instructions(
            push_url=args.push_url,
            envelope=envelope,
            bearer_token=args.bearer_token,
            inline=False,
        )
        raise SystemExit(0)

    if args.target_mb is not None:
        if args.count is not None:
            raise SystemExit("Use either --count or --target-mb, not both")
        args.count = _find_trajectory_count_for_target_mb(args.target_mb, inline=args.inline)
        if args.inline:
            print(
                f"Resolved --target-mb {args.target_mb} "
                f"(inline safety -{INLINE_TARGET_SAFETY_MB} MB) -> --count {args.count}"
            )
        else:
            print(f"Resolved --target-mb {args.target_mb} -> --count {args.count}")
    elif args.count is None:
        args.count = 200_000

    output = args.output or Path(f"/tmp/export_{args.count}.json")
    tx_id = args.transaction_id or str(uuid.uuid4())

    print(f"Generating {args.count} trajectories -> {output} ...")
    t0 = time.perf_counter()
    meta = stream_large_json_export(
        output,
        trajectory_count=args.count,
        transaction_id=tx_id,
        project_id=args.project_id,
        location_id=args.location_id,
    )
    print(f"Generated in {time.perf_counter() - t0:.1f}s: {json.dumps(meta, indent=2)}")

    if args.generate_only:
        print(
            f"\nExpected DB rows for this export:\n"
            f"  tbl_job_trans:     {args.count}\n"
            f"  tbl_trans_object:  {args.count}\n"
            f"  dim_job_trans:     1 (per ingest run)"
        )
        raise SystemExit(0)

    file_bytes = output.read_bytes()
    size_bytes = len(file_bytes)
    envelope_path: Path | None = None

    if args.inline:
        max_bytes = 7 * 1024 * 1024  # match default GCS_PUBSUB_DIRECT_JSON_MAX_MB
        if size_bytes > max_bytes:
            raise SystemExit(
                f"Generated export is {size_bytes} bytes (> {max_bytes}). "
                "Use a lower --target-mb or --count."
            )
        print(f"Inline export size check: {size_bytes} bytes (limit {max_bytes})")
        envelope = _build_inline_envelope(file_bytes)
        envelope_path = args.output_envelope
        if envelope_path is not None:
            envelope_path.parent.mkdir(parents=True, exist_ok=True)
            envelope_path.write_text(json.dumps(envelope), encoding="utf-8")
            print(f"Wrote Postman envelope ({size_bytes} byte export) -> {envelope_path}")
    else:
        object_name = (args.object_name or _default_object_name(meta["transaction_id"])).replace("\\", "/").strip("/")

        if not args.skip_upload:
            from app.services.gcs_client import upload_blob

            print(f"Uploading gs://{bucket}/{object_name} ({size_bytes} bytes) ...")
            t1 = time.perf_counter()
            uri = upload_blob(
                bucket,
                object_name,
                file_bytes,
                content_type="application/json",
                for_bt_upload=False,
            )
            print(f"Uploaded in {time.perf_counter() - t1:.1f}s: {uri}")
        else:
            print(f"Skipping upload — assuming gs://{bucket}/{object_name} exists")

        envelope = _build_envelope(bucket=bucket, object_name=object_name, size_bytes=size_bytes)

    if args.skip_push:
        _print_postman_instructions(
            push_url=args.push_url,
            envelope=envelope,
            bearer_token=args.bearer_token,
            inline=args.inline,
            envelope_path=envelope_path,
        )
        print(
            f"\nExpected DB rows after ingest:\n"
            f"  tbl_job_trans:     {args.count}\n"
            f"  tbl_trans_object:  {args.count}\n"
            f"  dim_job_trans:     1"
        )
        raise SystemExit(0)

    headers: dict[str, str] = {}
    if args.bearer_token:
        headers["Authorization"] = f"Bearer {args.bearer_token}"

    print(f"POST {args.push_url} (timeout={args.timeout}s) ...")
    t2 = time.perf_counter()
    response = httpx.post(args.push_url, json=envelope, headers=headers, timeout=args.timeout)
    elapsed = time.perf_counter() - t2
    print(f"HTTP {response.status_code} in {elapsed:.1f}s")
    try:
        body = response.json()
        print(json.dumps(body, indent=2))
    except Exception:
        print(response.text)
        body = {}

    if response.is_success:
        detail = str(body.get("detail") or "")
        print("\nVerify DB:")
        print(f"  SELECT COUNT(*) FROM tbl_job_trans WHERE trans_id = '{body.get('trans_id', '<from detail>')}';")
        print(f"  -- expected {args.count} job rows for transaction_id {meta['transaction_id']}")
        if detail.startswith(("json_ingested", "json_inline_ingested")):
            print("\nOK — ingested.")
        elif detail.startswith(("json_skipped", "json_inline_skipped")):
            print("\nSkipped — check detail reason (size limit, idempotency, etc.)")

    _print_postman_instructions(
        push_url=args.push_url,
        envelope=envelope,
        bearer_token=args.bearer_token,
        inline=args.inline,
        envelope_path=envelope_path,
    )
    print(
        f"\nExpected DB rows for this export:\n"
        f"  tbl_job_trans:     {args.count}\n"
        f"  tbl_trans_object:  {args.count}\n"
        f"  dim_job_trans:     1"
    )

    raise SystemExit(0 if response.is_success else 1)


if __name__ == "__main__":
    main()
