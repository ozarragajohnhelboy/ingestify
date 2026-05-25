#!/usr/bin/env python3
"""
BT Upload tab stress runner.

Example:
  python tests/bt-upload-stress-testing/stress_runner.py --scenario limits,diff -c 10 -n 100
"""

from __future__ import annotations

import argparse
import importlib.util
import json
import os
import statistics
import sys
import time
from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import datetime, timezone
from pathlib import Path

import httpx

_DIR = Path(__file__).resolve().parent
_SCENARIO_MODULE = "bt_upload_stress_scenarios"


def _load_scenarios_module():
    dir_str = str(_DIR)
    if dir_str not in sys.path:
        sys.path.insert(0, dir_str)
    spec = importlib.util.spec_from_file_location(_SCENARIO_MODULE, _DIR / "scenarios.py")
    mod = importlib.util.module_from_spec(spec)
    assert spec.loader is not None
    sys.modules[_SCENARIO_MODULE] = mod
    spec.loader.exec_module(mod)
    return mod


_mod = _load_scenarios_module()
SCENARIOS = _mod.SCENARIOS
SCENARIO_ALIASES = _mod.SCENARIO_ALIASES
StressResult = _mod.StressResult
stress_path_summary = _mod.stress_path_summary


def _resolve_scenarios(raw: str) -> list[str]:
    names: list[str] = []
    for part in raw.split(","):
        key = part.strip().lower()
        if not key:
            continue
        if key in SCENARIO_ALIASES:
            names.extend(SCENARIO_ALIASES[key])
        elif key in SCENARIOS:
            names.append(key)
        else:
            raise SystemExit(f"Unknown scenario: {part!r}. Choose from: {', '.join(SCENARIOS)} or all")
    return names or list(SCENARIOS.keys())


def _duration_parts(seconds: float) -> tuple[float, float, float]:
    """Return (seconds, minutes, hours) for the same wall-clock interval."""
    return seconds, seconds / 60.0, seconds / 3600.0


def _format_duration(seconds: float) -> str:
    """Human-readable primary unit + sec | min | hr breakdown."""
    sec, mins, hrs = _duration_parts(seconds)
    if hrs >= 1:
        primary = f"{hrs:.2f} hr"
    elif mins >= 1:
        primary = f"{mins:.2f} min"
    else:
        primary = f"{sec:.2f} sec"
    return f"{primary}  ({sec:.2f} sec | {mins:.2f} min | {hrs:.4f} hr)"


def _format_ms_as_time(ms: float) -> str:
    return _format_duration(ms / 1000.0)


def _iso_now() -> str:
    return datetime.now(timezone.utc).astimezone().strftime("%Y-%m-%d %H:%M:%S %Z")


def _percentile(values: list[float], pct: float) -> float:
    if not values:
        return 0.0
    ordered = sorted(values)
    idx = int(round((pct / 100.0) * (len(ordered) - 1)))
    return ordered[max(0, min(idx, len(ordered) - 1))]


def _run_pool(
    client: httpx.Client,
    scenario_names: list[str],
    *,
    concurrency: int,
    iterations: int,
) -> list[StressResult]:
    results: list[StressResult] = []

    def _task(seq: int) -> StressResult:
        name = scenario_names[seq % len(scenario_names)]
        fn = SCENARIOS[name]
        out = fn(client, seq)
        out.name = name
        return out

    with ThreadPoolExecutor(max_workers=max(1, concurrency)) as pool:
        futures = [pool.submit(_task, i) for i in range(iterations)]
        for fut in as_completed(futures):
            results.append(fut.result())
    return results


def _print_report(
    results: list[StressResult],
    *,
    elapsed_sec: float,
    started_at: str,
    finished_at: str,
    min_success_rate: float,
    report_path: str | None = None,
) -> int:
    total = len(results)
    ok = [r for r in results if r.ok]
    fail = [r for r in results if not r.ok]
    latencies = [r.latency_ms for r in results]

    by_name: dict[str, list[StressResult]] = {}
    for r in results:
        by_name.setdefault(r.name, []).append(r)

    success_rate = (len(ok) / total * 100.0) if total else 0.0
    rps = total / elapsed_sec if elapsed_sec > 0 else 0.0

    print()
    print("=" * 64)
    print("  BT Upload stress test — results")
    print("=" * 64)
    print("  Timing")
    print(f"    Started   : {started_at}")
    print(f"    Finished  : {finished_at}")
    print(f"    Duration  : {_format_duration(elapsed_sec)}")
    print(f"    Throughput: {rps:.2f} requests/sec")
    print("-" * 64)
    print(f"  Total requests : {total}")
    print(f"  Success        : {len(ok)} ({success_rate:.1f}%)")
    print(f"  Failed         : {len(fail)}")
    if latencies:
        print("  Latency per request:")
        for label, ms in (
            ("min", min(latencies)),
            ("avg", statistics.mean(latencies)),
            ("p50", _percentile(latencies, 50)),
            ("p95", _percentile(latencies, 95)),
            ("p99", _percentile(latencies, 99)),
        ):
            print(f"    {label:4}  {_format_ms_as_time(ms)}  ({ms:.0f} ms)")
    print("-" * 64)
    print("  Per scenario (request latency; not wall clock):")
    for name, rows in sorted(by_name.items()):
        sub_ok = sum(1 for r in rows if r.ok)
        sub_lat = [r.latency_ms for r in rows]
        sub_rate = sub_ok / len(rows) * 100.0 if rows else 0.0
        sum_lat_sec = sum(sub_lat) / 1000.0
        print(
            f"    {name:16}  n={len(rows):4}  ok={sub_rate:5.1f}%  "
            f"avg={_format_ms_as_time(statistics.mean(sub_lat))}  "
            f"p95={_format_ms_as_time(_percentile(sub_lat, 95))}  "
            f"sum={_format_duration(sum_lat_sec)}"
        )
    print("-" * 64)

    if fail:
        print("  Sample errors:")
        seen: set[tuple] = set()
        for r in fail[:8]:
            key = (r.name, r.status_code, (r.error or "")[:80])
            if key in seen:
                continue
            seen.add(key)
            print(f"    - [{r.name}] status={r.status_code} {r.error}")
    print("=" * 64)

    if success_rate < min_success_rate:
        print(f"  FAIL: success rate {success_rate:.1f}% < required {min_success_rate:.1f}%")
        exit_code = 1
    else:
        print(f"  PASS: success rate >= {min_success_rate:.1f}%")
        exit_code = 0

    if report_path:
        payload = {
            "started_at": started_at,
            "finished_at": finished_at,
            "duration_sec": round(elapsed_sec, 3),
            "duration_min": round(elapsed_sec / 60.0, 4),
            "duration_hr": round(elapsed_sec / 3600.0, 6),
            "duration_human": _format_duration(elapsed_sec),
            "requests_per_sec": round(rps, 3),
            "total_requests": total,
            "success_count": len(ok),
            "success_rate_pct": round(success_rate, 2),
            "latency_ms": {
                "min": min(latencies) if latencies else 0,
                "avg": round(statistics.mean(latencies), 2) if latencies else 0,
                "p50": _percentile(latencies, 50),
                "p95": _percentile(latencies, 95),
                "p99": _percentile(latencies, 99),
            },
            "by_scenario": {
                name: {
                    "count": len(rows),
                    "success_pct": round(
                        sum(1 for r in rows if r.ok) / len(rows) * 100.0 if rows else 0, 2
                    ),
                    "avg_latency_ms": round(statistics.mean([r.latency_ms for r in rows]), 2)
                    if rows
                    else 0,
                }
                for name, rows in by_name.items()
            },
        }
        out = Path(report_path)
        out.parent.mkdir(parents=True, exist_ok=True)
        out.write_text(json.dumps(payload, indent=2), encoding="utf-8")
        print(f"  Report saved : {out.resolve()}")

    print("=" * 64)
    return exit_code


def main() -> int:
    parser = argparse.ArgumentParser(description="Stress-test BT Upload API endpoints.")
    parser.add_argument(
        "--base-url",
        default=os.environ.get("STRESS_BASE_URL", "http://127.0.0.1:8010"),
        help="Backend base URL (default: STRESS_BASE_URL or http://127.0.0.1:8010)",
    )
    parser.add_argument(
        "-s",
        "--scenario",
        default="limits,diff",
        help="Comma-separated: limits, diff, resumable_init, plot_async, bt_upload, full, all",
    )
    parser.add_argument("-c", "--concurrency", type=int, default=10, help="Parallel workers")
    parser.add_argument("-n", "--iterations", type=int, default=50, help="Total requests to send")
    parser.add_argument(
        "--min-success-rate",
        type=float,
        default=95.0,
        help="Exit 1 if success %% is below this (default 95)",
    )
    parser.add_argument(
        "--project-id",
        default=None,
        help="Same as STRESS_PROJECT_ID (default: 26-stress)",
    )
    parser.add_argument(
        "--location-count",
        type=int,
        default=None,
        help="How many location/custom ids to rotate (001..N). Default 100.",
    )
    parser.add_argument(
        "--uploads-per-user",
        type=int,
        default=None,
        help="Uploads per location before next id (e.g. 100 for 100 users × 100 files). Default: per request.",
    )
    parser.add_argument(
        "--save-report",
        default=None,
        metavar="PATH",
        help="Write JSON timing summary (e.g. tests/bt-upload-stress-testing/last_run.json)",
    )
    parser.add_argument(
        "--data-dir",
        default=None,
        metavar="PATH",
        help="manual-counts folder (default: repo manual-counts/)",
    )
    parser.add_argument(
        "--real-data",
        action=argparse.BooleanOptionalAction,
        default=None,
        help="Upload real CSVs from manual-counts/ (default: on if folder exists)",
    )
    args = parser.parse_args()

    repo_root = _DIR.parents[3]
    use_real = args.real_data
    if use_real is None:
        candidates = []
        if args.data_dir:
            candidates.append(Path(args.data_dir).expanduser())
        candidates.extend(
            [
                repo_root / "manual-counts",
                Path.cwd() / "manual-counts",
                Path.cwd().parent / "manual-counts",
            ]
        )
        use_real = any(p.resolve().is_dir() for p in candidates)
    if use_real:
        os.environ["STRESS_USE_REAL_DATA"] = "1"
    else:
        os.environ.pop("STRESS_USE_REAL_DATA", None)
    if args.data_dir:
        os.environ["STRESS_DATA_DIR"] = str(Path(args.data_dir).expanduser().resolve())

    if args.project_id:
        os.environ["STRESS_PROJECT_ID"] = args.project_id
    if args.location_count is not None:
        os.environ["STRESS_LOCATION_COUNT"] = str(max(1, args.location_count))
    if args.uploads_per_user is not None:
        os.environ["STRESS_UPLOADS_PER_USER"] = str(max(0, args.uploads_per_user))
    global SCENARIOS, SCENARIO_ALIASES, stress_path_summary
    _mod = _load_scenarios_module()
    SCENARIOS = _mod.SCENARIOS
    SCENARIO_ALIASES = _mod.SCENARIO_ALIASES
    stress_path_summary = _mod.stress_path_summary
    if hasattr(_mod, "get_real_upload_files"):
        _mod.get_real_upload_files(reload=True)

    scenario_names = _resolve_scenarios(args.scenario)
    base = args.base_url.rstrip("/")

    print(f"Target: {base}")
    print(f"Paths: {stress_path_summary()}")
    if "bt_upload" in scenario_names and not os.environ.get("STRESS_USE_REAL_DATA"):
        print("Note: using synthetic CSV (pass --real-data or add manual-counts/ folder)")
    print(f"Scenarios: {', '.join(scenario_names)}")
    print(f"Concurrency: {args.concurrency}  Iterations: {args.iterations}")

    started_at = _iso_now()
    print(f"Started: {started_at}")
    t0 = time.perf_counter()
    with httpx.Client(base_url=base, timeout=httpx.Timeout(120.0)) as client:
        try:
            health = client.get("/health", timeout=5.0)
            if health.status_code >= 500:
                print(f"Warning: /health returned {health.status_code}")
        except Exception as exc:
            print(f"Warning: could not reach /health: {exc}")
        results = _run_pool(client, scenario_names, concurrency=args.concurrency, iterations=args.iterations)
    elapsed = time.perf_counter() - t0
    finished_at = _iso_now()

    return _print_report(
        results,
        elapsed_sec=elapsed,
        started_at=started_at,
        finished_at=finished_at,
        min_success_rate=args.min_success_rate,
        report_path=args.save_report,
    )


if __name__ == "__main__":
    sys.exit(main())
