from __future__ import annotations

import argparse
import json
import statistics
import time
import uuid
from concurrent.futures import ThreadPoolExecutor, as_completed
from dataclasses import dataclass
from typing import Any
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen


TERMINAL_STATUSES = {"completed", "failed"}


@dataclass
class RunResult:
    index: int
    status: str
    seconds: float
    job_id: str | None = None
    trj_file_count: int | None = None
    trajectory_count: int | None = None
    error: str | None = None


def _json_request(method: str, url: str, payload: dict[str, Any] | None = None, request_id: str | None = None) -> dict[str, Any]:
    body = None
    headers = {"Accept": "application/json"}
    if payload is not None:
        body = json.dumps(payload).encode("utf-8")
        headers["Content-Type"] = "application/json"
    if request_id:
        headers["X-Request-ID"] = request_id

    req = Request(url, data=body, headers=headers, method=method)
    try:
        with urlopen(req, timeout=30) as response:
            return json.loads(response.read().decode("utf-8"))
    except HTTPError as exc:
        detail = exc.read().decode("utf-8", errors="replace")
        raise RuntimeError(f"HTTP {exc.code} {url}: {detail}") from exc
    except URLError as exc:
        raise RuntimeError(f"Could not reach {url}: {exc}") from exc


def _safe_int(value: Any) -> int | None:
    try:
        return int(value)
    except (TypeError, ValueError):
        return None


def _run_one(
    *,
    index: int,
    base_url: str,
    project_id: str,
    location_id: str,
    source_prefix: str | None,
    poll_interval: float,
    timeout: float,
) -> RunResult:
    request_id = f"trj-stress-{uuid.uuid4()}"
    payload: dict[str, Any] = {
        "project_id": project_id,
        "location_id": location_id,
    }
    if source_prefix:
        payload["source_prefix"] = source_prefix

    started = time.perf_counter()
    try:
        accepted = _json_request("POST", f"{base_url}/trj-ingest/async", payload, request_id=request_id)
        job_id = str(accepted["job_id"])

        while True:
            elapsed = time.perf_counter() - started
            if elapsed > timeout:
                return RunResult(index=index, status="timeout", seconds=elapsed, job_id=job_id, error="Timed out waiting for job")

            status_payload = _json_request("GET", f"{base_url}/jobs/{job_id}", request_id=request_id)
            status = str(status_payload.get("status") or "unknown")
            if status in TERMINAL_STATUSES:
                result = status_payload.get("result") or {}
                return RunResult(
                    index=index,
                    status=status,
                    seconds=time.perf_counter() - started,
                    job_id=job_id,
                    trj_file_count=_safe_int(result.get("trj_file_count")),
                    trajectory_count=_safe_int(result.get("trajectory_count")),
                    error=status_payload.get("error"),
                )
            time.sleep(poll_interval)
    except Exception as exc:
        return RunResult(index=index, status="error", seconds=time.perf_counter() - started, error=str(exc))


def _print_summary(results: list[RunResult], *, wall_seconds: float, expected_files: int | None, expected_rows: int | None) -> None:
    ordered = sorted(results, key=lambda item: item.index)
    completed = [item for item in ordered if item.status == "completed"]
    durations = [item.seconds for item in completed]
    completed_count = len(completed)
    total_rows = sum(item.trajectory_count or 0 for item in completed)
    total_files = sum(item.trj_file_count or 0 for item in completed)
    file_mismatches = [
        item for item in completed
        if expected_files is not None and item.trj_file_count != expected_files
    ]
    row_mismatches = [
        item for item in completed
        if expected_rows is not None and item.trajectory_count != expected_rows
    ]

    print("\nRun results")
    for item in ordered:
        files = item.trj_file_count if item.trj_file_count is not None else "-"
        rows = item.trajectory_count if item.trajectory_count is not None else "-"
        print(f"#{item.index:03d} {item.status:<9} {item.seconds:8.2f}s files={files} rows={rows} job_id={item.job_id or '-'}")
        if item.error:
            print(f"      error={item.error}")

    print("\nSummary")
    print(f"completed={completed_count} / {len(ordered)}")
    print(f"failed={sum(1 for item in ordered if item.status == 'failed')}")
    print(f"errors={sum(1 for item in ordered if item.status == 'error')}")
    print(f"timeouts={sum(1 for item in ordered if item.status == 'timeout')}")
    print(f"total_files_reported={total_files}")
    print(f"total_rows_reported={total_rows}")
    print(f"wall_time={wall_seconds:.2f}s")
    if wall_seconds > 0:
        print(f"speed_uploads_per_min={(completed_count / wall_seconds) * 60:.2f}")
        print(f"speed_rows_per_min={(total_rows / wall_seconds) * 60:.2f}")
    if expected_files is not None:
        print(f"expected_files_per_upload={expected_files}")
        print(f"file_count_mismatches={len(file_mismatches)}")
    if expected_rows is not None:
        print(f"expected_rows_per_upload={expected_rows}")
        print(f"row_count_mismatches={len(row_mismatches)}")
    if durations:
        print(f"duration_min={min(durations):.2f}s")
        print(f"duration_avg={statistics.mean(durations):.2f}s")
        print(f"duration_max={max(durations):.2f}s")


def main() -> int:
    parser = argparse.ArgumentParser(
        description=(
            "Stress test TRJ async ingest. Each completed run inserts another copy "
            "of the detected TRJ rows into the database."
        )
    )
    parser.add_argument("--base-url", default="http://localhost:8010/api", help="API base URL including /api")
    parser.add_argument("--project-id", required=True)
    parser.add_argument("--location-id", required=True)
    parser.add_argument("--source-prefix", default=None)
    parser.add_argument("--runs", type=int, default=None, help="Total TRJ process jobs. Defaults to users * uploads-per-user.")
    parser.add_argument("--concurrency", type=int, default=None, help="Concurrent jobs. Defaults to users.")
    parser.add_argument("--users", type=int, default=1, help="Number of simulated concurrent users.")
    parser.add_argument("--uploads-per-user", type=int, default=3, help="TRJ process jobs submitted by each simulated user.")
    parser.add_argument("--poll-interval", type=float, default=1.5)
    parser.add_argument("--timeout", type=float, default=900)
    parser.add_argument("--expected-files", type=int, default=None, help="Expected TRJ file count per completed upload")
    parser.add_argument("--expected-rows", type=int, default=None, help="Expected trajectory row count per completed upload")
    parser.add_argument("--yes", action="store_true", help="Confirm that this may add rows to the database")
    args = parser.parse_args()

    runs = args.runs if args.runs is not None else args.users * args.uploads_per_user
    concurrency = args.concurrency if args.concurrency is not None else args.users

    if args.users < 1:
        raise SystemExit("--users must be at least 1")
    if args.uploads_per_user < 1:
        raise SystemExit("--uploads-per-user must be at least 1")
    if runs < 1:
        raise SystemExit("--runs must be at least 1")
    if concurrency < 1:
        raise SystemExit("--concurrency must be at least 1")
    if not args.yes:
        print("This stress test will insert TRJ rows for every completed run.")
        print("Re-run with --yes to confirm.")
        return 2

    base_url = str(args.base_url).rstrip("/")
    estimated_jobs = runs
    estimated_rows = runs * args.expected_rows if args.expected_rows is not None else None
    print(
        f"Starting TRJ stress test: users={args.users} uploads_per_user={args.uploads_per_user} "
        f"runs={estimated_jobs} concurrency={concurrency} project={args.project_id} location={args.location_id}"
    )
    if estimated_rows is not None:
        print(f"Estimated new DB rows if all runs complete: {estimated_rows}")

    test_started = time.perf_counter()
    with ThreadPoolExecutor(max_workers=concurrency) as executor:
        futures = [
            executor.submit(
                _run_one,
                index=index,
                base_url=base_url,
                project_id=args.project_id,
                location_id=args.location_id,
                source_prefix=args.source_prefix,
                poll_interval=args.poll_interval,
                timeout=args.timeout,
            )
            for index in range(1, runs + 1)
        ]
        results: list[RunResult] = []
        for finished_count, future in enumerate(as_completed(futures), start=1):
            result = future.result()
            results.append(result)
            files = result.trj_file_count if result.trj_file_count is not None else "-"
            rows = result.trajectory_count if result.trajectory_count is not None else "-"
            print(
                f"[{finished_count}/{runs}] run #{result.index:03d} finished: "
                f"status={result.status} seconds={result.seconds:.2f} files={files} rows={rows} job_id={result.job_id or '-'}",
                flush=True,
            )
            if result.error:
                print(f"    error={result.error}", flush=True)
    wall_seconds = time.perf_counter() - test_started

    _print_summary(results, wall_seconds=wall_seconds, expected_files=args.expected_files, expected_rows=args.expected_rows)
    return 0 if all(item.status == "completed" for item in results) else 1


if __name__ == "__main__":
    raise SystemExit(main())
