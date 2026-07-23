"""Diagnostic: run every sample deliverable file through read+extract (no DB).

Driver mode (default): iterates sample files, running each in a worker subprocess
with a hard timeout so one pathological parser cannot stall the whole survey.
Worker mode (--one <path>): read+extract a single file, print JSON to stdout.
"""
from __future__ import annotations

import json
import subprocess
import sys
from collections import Counter
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

SAMPLE_ROOT = Path(r"C:\Users\nds-25217\Documents\Sample Deliverable Files")
PRIMARY_EXT = {".xlsx", ".xls", ".xlsm", ".csv", ".txt", ".prn"}
MAX_BYTES = 25 * 1024 * 1024
PER_FILE_TIMEOUT = 25  # seconds


def is_primary(p: Path) -> bool:
    if p.suffix.lower() not in PRIMARY_EXT:
        return False
    if p.name.lower().startswith("~$"):
        return False
    return True


def type_key(p: Path) -> str:
    parts = p.relative_to(SAMPLE_ROOT).parts
    return " / ".join(parts[:-1][:4])


def run_worker(path: Path) -> dict:
    from app.ingest.pipeline import get_pipeline

    pipe = get_pipeline(reload=True)
    payload = path.read_bytes()
    wb = pipe.read(path.name, payload)
    ds, conf, ext_id = pipe.extract(wb, project_hint=None)
    obs = ds.observations
    m = ds.metadata
    return {
        "status": "OK",
        "extractor": ext_id,
        "conf": round(conf, 2),
        "n": len(obs),
        "metrics": dict(Counter(o.metric for o in obs)),
        "movements": sorted({str(o.movement) for o in obs if o.movement})[:8],
        "classes": sorted({str(o.vehicle_class) for o in obs if o.vehicle_class})[:15],
        "fhwa": sorted({o.fhwa_class_number for o in obs if o.fhwa_class_number is not None}),
        "has_speed": any("speed" in (o.metric or "").lower() for o in obs),
        "project": m.project_id,
        "loc": m.intersection_int_id or m.station_id or m.location_on,
        "interval": m.interval_min,
        "date": str(m.study_date) if m.study_date else None,
    }


def driver() -> None:
    only = sys.argv[1].lower() if len(sys.argv) > 1 and not sys.argv[1].startswith("--") else None
    files = sorted(p for p in SAMPLE_ROOT.rglob("*") if p.is_file() and is_primary(p))
    if only:
        files = [f for f in files if only in str(f).lower()]
    report = Path(__file__).resolve().parent / "_sample_report.txt"
    out = report.open("w", encoding="utf-8")
    by_type: dict[str, list] = {}
    for i, f in enumerate(files):
        print(f"[{i + 1}/{len(files)}] {f.name}", file=sys.stderr, flush=True)
        if f.stat().st_size > MAX_BYTES:
            by_type.setdefault(type_key(f), []).append((f.name, {"status": "SKIP-BIG"}))
            continue
        try:
            proc = subprocess.run(
                [sys.executable, __file__, "--one", str(f)],
                capture_output=True, text=True, timeout=PER_FILE_TIMEOUT,
            )
            if proc.returncode == 0 and proc.stdout.strip():
                info = json.loads(proc.stdout.strip().splitlines()[-1])
            else:
                err = (proc.stderr or proc.stdout or "").strip().replace("\n", " ")
                info = {"status": "FAIL", "error": err[-300:]}
        except subprocess.TimeoutExpired:
            info = {"status": "TIMEOUT"}
        except Exception as exc:  # noqa: BLE001
            info = {"status": "DRIVER-ERR", "error": str(exc)}
        by_type.setdefault(type_key(f), []).append((f.name, info))

    for tkey in sorted(by_type):
        out.write("\n" + "=" * 100 + f"\n### {tkey}\n")
        for name, info in by_type[tkey]:
            st = info.get("status")
            if st != "OK":
                out.write(f"\n  [{st}] {name}\n      {info.get('error', '')[:280]}\n")
                continue
            out.write(f"\n  [OK] {name}\n")
            out.write(f"      extractor={info['extractor']} conf={info['conf']} n_obs={info['n']}\n")
            out.write(f"      metrics={info['metrics']} has_speed={info['has_speed']}\n")
            if info["movements"]:
                out.write(f"      movements={info['movements']}\n")
            if info["classes"]:
                out.write(f"      classes={info['classes']}\n")
            if info["fhwa"]:
                out.write(f"      fhwa={info['fhwa']}\n")
            out.write(f"      project={info['project']} loc={info['loc']} interval={info['interval']} date={info['date']}\n")
    out.close()
    print(f"\nWROTE {report}", file=sys.stderr, flush=True)


def main() -> None:
    if len(sys.argv) >= 3 and sys.argv[1] == "--one":
        try:
            print(json.dumps(run_worker(Path(sys.argv[2]))))
        except Exception as exc:  # noqa: BLE001
            print(json.dumps({"status": "FAIL", "error": f"{type(exc).__name__}: {exc}"}))
        return
    driver()


if __name__ == "__main__":
    main()
