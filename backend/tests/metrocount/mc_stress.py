#!/usr/bin/env python3
"""
MetroCount Upload Stress Tester
────────────────────────────────
Generates realistic MetroCount files and hammer-tests an upload endpoint
across five distinct stress modes with a live ANSI terminal display.

File types generated
  alg_class    – ALG/FHWA classification format  (*BEGIN / *END)
  volume_event – MetroCount Traffic Executive Event List (.txt)
  prn          – PRN compact two-direction volume file
  random       – random mix of all three (default)

Test modes
  burst      – fire every request at maximum concurrency all at once
  ramp       – increase concurrency step-by-step up to max
  sustained  – throttle throughput to a target req/s
  spike      – normal load ▶ sudden overload spike ▶ recovery
  soak       – low concurrency, long run, latency-drift detection
  all        – run every mode in sequence

Usage examples
  python mc_stress.py --mode burst     --total-requests 300 --concurrency 30
  python mc_stress.py --mode ramp      --total-requests 300 --ramp-steps 6
  python mc_stress.py --mode sustained --total-requests 200 --target-rps 15
  python mc_stress.py --mode spike     --total-requests 300 --spike-factor 6
  python mc_stress.py --mode soak      --total-requests 600 --file-type alg_class
  python mc_stress.py --mode all       --total-requests 100 --concurrency 10
"""

from __future__ import annotations

import argparse
import json
import math
import mimetypes
import os
import random
import statistics
import sys
import threading
import time
import urllib.error
import urllib.request
import uuid
from collections import deque
from concurrent.futures import ThreadPoolExecutor, as_completed
from dataclasses import dataclass, field
from datetime import date, datetime, timedelta
from typing import Callable

# ─────────────────────────────────────────────
#  Defaults  (override via env or CLI args)
# ─────────────────────────────────────────────
DEFAULT_BASE_URL        = "http://127.0.0.1:8080"
DEFAULT_TOTAL_REQUESTS  = int(os.environ.get("MC_STRESS_TOTAL",       "200"))
DEFAULT_CONCURRENCY     = int(os.environ.get("MC_STRESS_CONCURRENCY", "20"))
DEFAULT_TIMEOUT         = float(os.environ.get("MC_STRESS_TIMEOUT",   "120"))
DEFAULT_FILES_PER_REQUEST = int(os.environ.get("MC_STRESS_FILES_PER_REQUEST", "10"))
DEFAULT_UPLOAD_ENDPOINT = os.environ.get("MC_STRESS_ENDPOINT", "/api/metrocount/process/bulk/async")
DEFAULT_ACCEPTED_STATUSES = os.environ.get("MC_STRESS_ACCEPTED", "200,202")
ROLLING_WINDOW          = 60   # requests kept for rolling latency avg
DISPLAY_REFRESH_HZ      = 4    # live-display updates per second

# ─────────────────────────────────────────────
#  ANSI helpers
# ─────────────────────────────────────────────
_IS_TTY = sys.stdout.isatty()

def _a(code: str) -> str:
    return f"\033[{code}" if _IS_TTY else ""

RST   = _a("0m");  BOLD  = _a("1m");  DIM   = _a("2m")
RED   = _a("31m"); GRN   = _a("32m"); YLW   = _a("33m")
BLU   = _a("34m"); MAG   = _a("35m"); CYN   = _a("36m"); WHT = _a("37m")
CLR   = _a("2K\r"); UP1  = _a("1A")

def _lat_color(ms: float) -> str:
    if ms <  300: return GRN
    if ms < 1000: return YLW
    return RED

def _fmt_lat(ms: float) -> str:
    return f"{_lat_color(ms)}{ms:>8.1f}ms{RST}"

def _status_color(code: str) -> str:
    if code.startswith("2"): return GRN
    if code.startswith("4"): return YLW
    return RED

def _bar(filled: int, total: int, width: int = 28) -> str:
    n = int(width * filled / max(1, total))
    return GRN + "█" * n + DIM + "░" * (width - n) + RST

# ─────────────────────────────────────────────
#  Traffic profile helpers
# ─────────────────────────────────────────────
STREET_NAMES = [
    "MAIN ST", "BROADWAY", "OAK LANE", "MAPLE RD", "ELM ST",
    "CEDAR BLVD", "PINE AVE", "SUNSET DR", "RIVER RD", "HIGHLAND AVE",
    "VALLEY RD", "LINCOLN BLVD", "WASHINGTON ST", "PARK BLVD", "GROVE AVE",
]

def _hourly_volume(hour: int, peak: int = 220, off: int = 8) -> int:
    """Realistic synthetic hourly traffic count."""
    h = hour % 24
    if h in (7, 8):          return random.randint(int(peak * 0.75), peak)
    if h in (16, 17, 18):    return random.randint(int(peak * 0.70), int(peak * 0.95))
    if h in (9, 10, 11, 12, 13, 14, 15): return random.randint(int(peak * 0.35), int(peak * 0.65))
    if h in (6, 19, 20):     return random.randint(int(off * 2), int(peak * 0.35))
    return random.randint(0, off)

def _fhwa_split(total: int) -> list[int]:
    """Distribute a total count across 13 FHWA classes realistically."""
    if total == 0:
        return [0] * 13
    # Dominant: class 2 (passenger cars), class 3 (4-tire SU), class 5 (2-axle 6-tire)
    weights = [0.4, 68.0, 14.0, 0.3, 5.5, 2.2, 0.2, 0.1, 4.5, 0.1, 0.1, 0.1, 0.1]
    wsum = sum(weights)
    counts = [int(total * w / wsum) for w in weights]
    rem = total - sum(counts)
    for i in range(rem):
        counts[i % 13] += 1
    return counts

def _rand_date() -> tuple[str, str]:
    """Return (yymmdd, yyyy-mm-dd) for a random recent date."""
    base = date(2025, 11, 1)
    d = base + timedelta(days=random.randint(0, 200))
    return d.strftime("%y%m%d"), d.isoformat()

def _rand_attr() -> str:
    return uuid.uuid4().hex[:8].upper()

# ─────────────────────────────────────────────
#  File generators
# ─────────────────────────────────────────────

def generate_alg_class(
    station_id: int | None = None,
    direction: str | None = None,
) -> tuple[str, bytes]:
    """
    ALG/FHWA classification format.
    Mirrors: 00011394_E.txt / 00011394_W.txt / 00019284.txt

    *BEGIN 66 01 SSSSSSSS 0060 0 X.X 0 2
    *CLASS  01 02 … 13
    YYMMDD HHMM LANE  C01 C02 … C13
    …
    *END …
    """
    sid = station_id or random.randint(10000, 99999)
    d   = direction   or random.choice(["E", "W", "N", "S"])
    sep = round(random.uniform(5.2, 5.9), 1)
    yymm, _ = _rand_date()

    hdr  = f"*BEGIN 66 01 {sid:08d} 0060 0 {sep} 0 2"
    cls_hdr = "*CLASS         01   02   03   04   05   06   07   08   09   10   11   12   13"
    rows: list[str] = [hdr, cls_hdr]

    for hour in range(1, 25):
        hstr = f"{hour:04d}"
        for lane in (1, 2):
            total = _hourly_volume(hour % 24)
            cls   = _fhwa_split(total)
            cstr  = " ".join(f"{c:04d}" for c in cls)
            rows.append(f"{yymm} {hstr} {lane} {cstr}")

    rows += [cls_hdr, f"*END   66 01 {sid:08d} 0060 0 {sep} 0 2", ""]
    return f"{sid:08d} {d}.txt", "\n".join(rows).encode()


def generate_volume_event(
    station_id: int | None = None,
    direction: str | None = None,
) -> tuple[str, bytes]:
    """
    MetroCount Traffic Executive Event List Report.
    Mirrors: 392884.txt / 403186_N.txt / 403186_S.txt
    """
    sid   = station_id or random.randint(100000, 999999)
    d_abbr = direction or random.choice(["NB", "SB", "EB", "WB"])
    street = random.choice(STREET_NAMES)
    attr   = _rand_attr()
    _, iso = _rand_date()
    dt     = datetime.fromisoformat(iso)
    dt_prev = dt - timedelta(days=1)
    dt_next = dt + timedelta(days=1)

    dir_map  = {"NB": ("North bound", 1), "SB": ("South bound", 3),
                "EB": ("East bound",  2), "WB": ("West bound",  4)}
    dir_name, dir_code = dir_map.get(d_abbr, ("North bound", 1))

    body_lines = [
        "",
        "MetroCount Traffic Executive",
        "Event List Report",
        "",
        f"EventList-{random.randint(1000,9999)} -- English (ENU)",
        "",
        "Datasets: ",
        f"Site:\t[{sid} {d_abbr}] !{street}",
        f"Attribute:\t{attr}",
        f"Input A:\t{dir_code} - {dir_name}, A trigger first. - Lane= 1, Added to totals. (/2.000)",
        "Input B:\t0 - Unused or unknown. - Lane= 0, Added to totals. (/2.000)",
        f"Survey Duration:\t14:00 {dt_prev.strftime('%A, %B %d, %Y')} => 10:00 {dt_next.strftime('%A, %B %d, %Y')},",
        "Zone:\t",
        f"File:\t{sid}.{d_abbr}.IA.PD.EC1 (Plus )",
        f"Identifier:\t{attr} MC5900-X13 (c)MetroCount 09Nov16  ",
        "Algorithm:\tEvent Count (v5.08)",
        "Data type:\tAxle sensors - Paired (Class/Speed/Count)",
        "",
        "Profile:",
        f"Filter time:\t0:00 {dt.strftime('%A, %B %d, %Y')} => 0:00 {dt_next.strftime('%A, %B %d, %Y')} (1)",
        "Separation:\tGapX > 0 sec",
        "Name:\tDefault Profile",
        "Scheme:\tCount events divided by setup divisor",
        "Units:\tNon metric (ft, mi, ft/s, mph, lb, ton)",
        "",
        "",
        "Column Legend: Date,Time,A,B",
        "",
        f"* {dt.strftime('%A, %B %d, %Y')}",
    ]

    total_in  = 0.0
    total_all = 0.0
    for hour in range(24):
        raw = _hourly_volume(hour)
        val = raw / 2.0
        total_in  += val
        total_all += val * random.uniform(1.0, 1.25)
        body_lines.append(f"{iso},{hour:02d}:00,{int(val):8d},       0")

    pct = (total_in / max(1, total_all)) * 100
    body_lines.append(f"\nIn profile:\tEvents = {total_in:.2f} / {total_all:.2f} ({pct:.2f}%)")
    dir_token = d_abbr[0]  # N/S/E/W
    return f"{sid} {dir_token}.txt", "\n".join(body_lines).encode()


def generate_prn(
    station_id: int | None = None,
) -> tuple[str, bytes]:
    """
    PRN compact two-direction volume file.
    Mirrors: 00018040.prn
    """
    sid    = station_id or random.randint(10000, 99999)
    attr   = uuid.uuid4().hex[:8].lower()
    today  = date.today().strftime("%m%d%y")
    street = random.choice(STREET_NAMES).lower()

    pad = " " * 35
    rows = [
        f"{sid:05d}.ew.sa.pd {attr}0000 01 0000 {today} 2400 {today} 0060 02 2 100    54   210          ",
        f"0000 0000 0000 0000 0000 0000 0000 0000 0000 24000000{pad}",
        f"'                    '                    '{street:<34}",
        f"01 02        0001 0002{' ' * 50}",
        f"00 00{' ' * 67}",
        f"00 00{' ' * 67}",
    ]
    for hour in range(1, 25):
        va = _hourly_volume(hour % 24, peak=30, off=2)
        vb = _hourly_volume(hour % 24, peak=28, off=2)
        rows.append(f"01 01 2 {hour:04d} {va:04d} {vb:04d}{' ' * 55}")
    rows.append("")
    return f"{sid:08d}.prn", "\n".join(rows).encode()


# Registry
FILE_GENERATORS: dict[str, Callable[[], tuple[str, bytes]]] = {
    "alg_class":    generate_alg_class,
    "volume_event": generate_volume_event,
    "prn":          generate_prn,
}

def _pick_gen(file_type: str) -> Callable[[], tuple[str, bytes]]:
    if file_type == "random" or file_type not in FILE_GENERATORS:
        return random.choice(list(FILE_GENERATORS.values()))
    return FILE_GENERATORS[file_type]

# ─────────────────────────────────────────────
#  Request plumbing
# ─────────────────────────────────────────────

@dataclass
class Result:
    index:       int
    ok:          bool
    status:      int | None
    latency_ms:  float
    file_type:   str
    error:       str | None
    ts:          float = field(default_factory=time.perf_counter)


def _multipart(fname: str, fbytes: bytes, project_ref: str | None) -> tuple[bytes, str]:
    bnd  = f"----mcstress{uuid.uuid4().hex}"
    ct   = mimetypes.guess_type(fname)[0] or "text/plain"
    pts: list[bytes] = []
    if project_ref:
        pts += [f"--{bnd}\r\n".encode(),
                b'Content-Disposition: form-data; name="project_ref"\r\n\r\n',
                project_ref.encode(), b"\r\n"]
    pts += [f"--{bnd}\r\n".encode(),
            (f'Content-Disposition: form-data; name="file"; filename="{fname}"\r\n'
             f"Content-Type: {ct}\r\n\r\n").encode(),
            fbytes, b"\r\n",
            f"--{bnd}--\r\n".encode()]
    return b"".join(pts), bnd


def _multipart_bulk(files: list[tuple[str, bytes]], project_ref: str | None) -> tuple[bytes, str]:
    bnd = f"----mcstress{uuid.uuid4().hex}"
    pts: list[bytes] = []
    if project_ref:
        pts += [
            f"--{bnd}\r\n".encode(),
            b'Content-Disposition: form-data; name="project_ref"\r\n\r\n',
            project_ref.encode(),
            b"\r\n",
        ]
    for fname, fbytes in files:
        ct = mimetypes.guess_type(fname)[0] or "text/plain"
        pts += [
            f"--{bnd}\r\n".encode(),
            (
                f'Content-Disposition: form-data; name="files"; filename="{fname}"\r\n'
                f"Content-Type: {ct}\r\n\r\n"
            ).encode(),
            fbytes,
            b"\r\n",
        ]
    pts += [f"--{bnd}--\r\n".encode()]
    return b"".join(pts), bnd


def _do_request(
    *,
    index:            int,
    base_url:         str,
    timeout:          float,
    file_type:        str,
    files_per_request: int,
    project_ref:      str | None,
    accepted:         set[int],
    upload_endpoint:  str,
) -> Result:
    names = []
    files = []
    for _ in range(max(1, files_per_request)):
        gen = _pick_gen(file_type)
        fname, fbytes = gen()
        names.append({
            generate_alg_class: "alg_class",
            generate_volume_event: "volume_event",
            generate_prn: "prn",
        }.get(gen, file_type))
        files.append((fname, fbytes))

    actual_ft = "mixed" if len(set(names)) > 1 else names[0]

    body, bnd = _multipart_bulk(files, project_ref)

    endpoints = [upload_endpoint]
    if upload_endpoint.endswith("/bulk/async"):
        endpoints.append(upload_endpoint[: -len("/async")])

    t0 = time.perf_counter()
    for idx, endpoint in enumerate(endpoints):
        url = base_url.rstrip("/") + endpoint
        req = urllib.request.Request(
            url=url,
            method="POST",
            data=body,
            headers={"Content-Type": f"multipart/form-data; boundary={bnd}"},
        )
        try:
            with urllib.request.urlopen(req, timeout=timeout) as r:
                code = int(r.getcode())
                ok = code in accepted
                err_msg: str | None = None
                if ok:
                    try:
                        raw = r.read()
                        if raw:
                            payload = json.loads(raw.decode("utf-8", errors="replace"))
                            if isinstance(payload, dict) and "total_files" in payload and (
                                "queued_files" in payload or "failed_files" in payload
                            ):
                                total = int(payload.get("total_files") or 0)
                                queued = int(payload.get("queued_files") or 0)
                                failed = int(payload.get("failed_files") or 0)
                                if total > 0 and (failed > 0 or queued < total):
                                    ok = False
                                    err_msg = f"partial queue acceptance queued={queued}/{total} failed={failed}"
                    except Exception:
                        # If body isn't JSON (e.g., sync endpoint), preserve HTTP-status-based result.
                        pass
                return Result(
                    index,
                    ok,
                    code,
                    (time.perf_counter() - t0) * 1000,
                    actual_ft,
                    None if ok else (err_msg or f"unexpected {code}"),
                )
        except urllib.error.HTTPError as e:
            code = int(e.code)
            is_last = idx == len(endpoints) - 1
            if code == 404 and not is_last:
                continue
            ok = code in accepted
            return Result(
                index,
                ok,
                code,
                (time.perf_counter() - t0) * 1000,
                actual_ft,
                None if ok else f"HTTPError {code}",
            )
        except Exception as e:
            return Result(
                index,
                False,
                None,
                (time.perf_counter() - t0) * 1000,
                actual_ft,
                f"{type(e).__name__}: {e}",
            )

    return Result(
        index,
        False,
        None,
        (time.perf_counter() - t0) * 1000,
        actual_ft,
        "No endpoint candidate succeeded",
    )

# ─────────────────────────────────────────────
#  Live monitor
# ─────────────────────────────────────────────

def _pct(vals: list[float], p: float) -> float:
    if not vals: return 0.0
    s    = sorted(vals)
    rank = p * (len(s) - 1)
    lo, hi = math.floor(rank), math.ceil(rank)
    if lo == hi: return s[lo]
    w = rank - lo
    return s[lo] * (1 - w) + s[hi] * w


class LiveMonitor:
    HEIGHT = 7   # console lines the live block occupies

    def __init__(self, total: int, mode: str, phase: str = ""):
        self.total   = total
        self.mode    = mode
        self.phase   = phase
        self._lock   = threading.Lock()
        self._all:   list[Result]  = []
        self._roll:  deque[Result] = deque(maxlen=ROLLING_WINDOW)
        self._t0     = time.perf_counter()
        self._stop   = threading.Event()
        self._drawn  = 0
        self._thread = threading.Thread(target=self._loop, daemon=True)

    def start(self)  -> None: self._thread.start()
    def stop(self)   -> None:
        self._stop.set()
        self._thread.join()
        self._render(final=True)

    def record(self, r: Result) -> None:
        with self._lock:
            self._all.append(r)
            self._roll.append(r)

    def _snapshot(self):
        with self._lock:
            return list(self._all), list(self._roll)

    def _loop(self) -> None:
        interval = 1.0 / DISPLAY_REFRESH_HZ
        while not self._stop.is_set():
            self._render()
            time.sleep(interval)

    def _render(self, final: bool = False) -> None:
        all_r, roll_r = self._snapshot()
        elapsed  = max(0.001, time.perf_counter() - self._t0)
        done     = len(all_r)
        ok_cnt   = sum(1 for r in all_r if r.ok)
        fail_cnt = done - ok_cnt
        rps      = done / elapsed

        lat_all  = [r.latency_ms for r in all_r]  or [0.0]
        lat_roll = [r.latency_ms for r in roll_r] or [0.0]
        p50  = _pct(lat_all, .50)
        p95  = _pct(lat_all, .95)
        p99  = _pct(lat_all, .99)
        roll = statistics.fmean(lat_roll)

        eta_str = ""
        if rps > 0 and done < self.total:
            eta_str = f"  ETA {int((self.total - done) / rps)}s"

        status_counts: dict[str, int] = {}
        for r in all_r:
            k = str(r.status) if r.status else "err"
            status_counts[k] = status_counts.get(k, 0) + 1
        type_counts: dict[str, int] = {}
        for r in all_r:
            type_counts[r.file_type] = type_counts.get(r.file_type, 0) + 1

        phase_str = f"  {YLW}[{self.phase}]{RST}" if self.phase else ""

        lines = [
            (f"{BOLD}{CYN}◉ MetroCount Stress{RST}"
             f"  mode={YLW}{self.mode}{RST}{phase_str}"
             f"  {DIM}elapsed={elapsed:.1f}s{eta_str}{RST}"),

            (f"  {_bar(done, self.total)}"
             f" {done}/{self.total} ({done/max(1,self.total):.0%})"
             f"  {GRN}{ok_cnt} ok{RST}"
             f"  {(RED if fail_cnt else DIM)}{fail_cnt} fail{RST}"
             f"  {rps:.1f} req/s"),

            (f"  Latency   "
             f"p50={_fmt_lat(p50)}"
             f"  p95={_fmt_lat(p95)}"
             f"  p99={_fmt_lat(p99)}"
             f"  roll={_fmt_lat(roll)}"),

            (f"  Status    " + "  ".join(
                f"{_status_color(k)}{k}:{v}{RST}"
                for k, v in sorted(status_counts.items())
            ) or f"  Status    {DIM}—{RST}"),

            (f"  Files     " + "  ".join(
                f"{CYN}{k.replace('_', ' ')}:{v}{RST}"
                for k, v in sorted(type_counts.items())
            ) or f"  Files     {DIM}—{RST}"),

            f"  {DIM}{'─' * 62}{RST}",
        ]

        if _IS_TTY and self._drawn > 0 and not final:
            sys.stdout.write(UP1 * self._drawn)
        for line in lines:
            sys.stdout.write(CLR + line + "\n")
        self._drawn = len(lines)
        sys.stdout.flush()

    def update_phase(self, phase: str) -> None:
        with self._lock:
            self.phase = phase

# ─────────────────────────────────────────────
#  Final summary
# ─────────────────────────────────────────────

def _summary(results: list[Result], elapsed: float, mode: str) -> None:
    ok   = [r for r in results if r.ok]
    fail = [r for r in results if not r.ok]
    lats = [r.latency_ms for r in results]
    ok_l = [r.latency_ms for r in ok]

    sc: dict[str, int] = {}
    tc: dict[str, int] = {}
    for r in results:
        k = str(r.status) if r.status else "error"
        sc[k] = sc.get(k, 0) + 1
        tc[r.file_type] = tc.get(r.file_type, 0) + 1

    W = 64
    sep = f"{DIM}{'─' * W}{RST}"

    print(f"\n{sep}")
    print(f"{BOLD}  Summary — {mode.upper()}{RST}")
    print(sep)

    def row(label: str, val: str) -> None:
        print(f"  {label:<26}{val}")

    row("Duration",       f"{elapsed:.3f}s")
    row("Throughput",     f"{len(results)/max(0.001,elapsed):.2f} req/s")
    row("Total",          str(len(results)))
    row("Successful",     f"{GRN}{len(ok)}{RST}")
    row("Failed",         f"{(RED if fail else DIM)}{len(fail)}{RST}")
    row("Success rate",   f"{len(ok)/max(1,len(results)):.2%}")

    print(sep)
    print(f"{BOLD}  Latency{RST}")
    if lats:
        row("  min",   _fmt_lat(min(lats)))
        row("  avg",   _fmt_lat(statistics.fmean(lats)))
        row("  p50",   _fmt_lat(_pct(lats, .50)))
        row("  p75",   _fmt_lat(_pct(lats, .75)))
        row("  p90",   _fmt_lat(_pct(lats, .90)))
        row("  p95",   _fmt_lat(_pct(lats, .95)))
        row("  p99",   _fmt_lat(_pct(lats, .99)))
        row("  max",   _fmt_lat(max(lats)))
    if ok_l:
        row("  success avg", _fmt_lat(statistics.fmean(ok_l)))

    print(sep)
    print(f"{BOLD}  Status codes{RST}")
    for code in sorted(sc, key=lambda x: (x == "error", x)):
        color = _status_color(code) if code != "error" else RED
        row(f"  {code}", f"{color}{sc[code]}{RST}")

    print(sep)
    print(f"{BOLD}  File types uploaded{RST}")
    for ft, cnt in sorted(tc.items()):
        row(f"  {ft}", f"{CYN}{cnt}{RST}")

    if fail:
        print(sep)
        print(f"{BOLD}{RED}  Sample failures (first 10){RST}")
        for r in fail[:10]:
            print(f"    #{r.index:<5}  status={r.status}  "
                  f"lat={r.latency_ms:.1f}ms  {r.error}")
    print(sep + "\n")


# ─────────────────────────────────────────────
#  Shared request kwargs builder
# ─────────────────────────────────────────────

def _rq(args: argparse.Namespace, file_type_override: str | None = None) -> dict:
    return dict(
        base_url    = args.base_url,
        timeout     = args.timeout_seconds,
        file_type   = file_type_override or args.file_type,
        files_per_request = args.files_per_request,
        project_ref = args.project_ref,
        accepted    = {int(s.strip()) for s in args.accepted_statuses.split(",") if s.strip()},
        upload_endpoint = args.endpoint,
    )


def _section(title: str) -> None:
    W = 64
    print(f"\n{BOLD}{CYN}{'━' * W}{RST}")
    print(f"{BOLD}{CYN}  {title}{RST}")
    print(f"{BOLD}{CYN}{'━' * W}{RST}\n")


# ─────────────────────────────────────────────
#  Mode: BURST
# ─────────────────────────────────────────────

def run_burst(args: argparse.Namespace) -> int:
    """Fire all N requests simultaneously at max concurrency."""
    _section(f"BURST  —  {args.total_requests} req @ concurrency {args.concurrency}")
    mon = LiveMonitor(args.total_requests, "burst")
    res: list[Result] = []
    mon.start()
    t0 = time.perf_counter()

    with ThreadPoolExecutor(max_workers=args.concurrency) as pool:
        futures = [pool.submit(_do_request, index=i, **_rq(args))
                   for i in range(args.total_requests)]
        for f in as_completed(futures):
            r = f.result()
            res.append(r)
            mon.record(r)

    elapsed = time.perf_counter() - t0
    mon.stop()
    _summary(res, elapsed, "burst")
    return 0 if all(r.ok for r in res) else 1


# ─────────────────────────────────────────────
#  Mode: RAMP
# ─────────────────────────────────────────────

def run_ramp(args: argparse.Namespace) -> int:
    """Step concurrency from 1 worker up to max in N equal steps."""
    steps = args.ramp_steps
    _section(f"RAMP  —  {args.total_requests} req in {steps} steps up to concurrency {args.concurrency}")
    rq = _rq(args)
    all_res: list[Result] = []
    idx = 0
    mon = LiveMonitor(args.total_requests, "ramp")
    mon.start()
    t0 = time.perf_counter()

    base_n = args.total_requests // steps
    for step in range(1, steps + 1):
        conc = max(1, int(args.concurrency * step / steps))
        n    = base_n if step < steps else (args.total_requests - idx)
        if n <= 0:
            break
        mon.update_phase(f"step {step}/{steps}  conc={conc}")
        with ThreadPoolExecutor(max_workers=conc) as pool:
            futures = [pool.submit(_do_request, index=idx + i, **rq) for i in range(n)]
            for f in as_completed(futures):
                r = f.result()
                all_res.append(r)
                mon.record(r)
        idx += n

    elapsed = time.perf_counter() - t0
    mon.stop()
    _summary(all_res, elapsed, "ramp")
    return 0 if all(r.ok for r in all_res) else 1


# ─────────────────────────────────────────────
#  Mode: SUSTAINED
# ─────────────────────────────────────────────

def run_sustained(args: argparse.Namespace) -> int:
    """Throttle request dispatch to a fixed req/s target."""
    rps = args.target_rps
    _section(f"SUSTAINED  —  {args.total_requests} req @ {rps} req/s  (concurrency cap {args.concurrency})")
    rq   = _rq(args)
    res: list[Result] = []
    lock = threading.Lock()
    mon  = LiveMonitor(args.total_requests, "sustained")
    mon.start()
    t0 = time.perf_counter()

    def _do(i: int) -> None:
        r = _do_request(index=i, **rq)
        with lock:
            res.append(r)
        mon.record(r)

    interval = 1.0 / rps
    with ThreadPoolExecutor(max_workers=args.concurrency) as pool:
        futures = []
        for i in range(args.total_requests):
            futures.append(pool.submit(_do, i))
            time.sleep(interval)
        for f in as_completed(futures):
            f.result()   # surface exceptions

    elapsed = time.perf_counter() - t0
    mon.stop()
    _summary(res, elapsed, "sustained")
    return 0 if all(r.ok for r in res) else 1


# ─────────────────────────────────────────────
#  Mode: SPIKE
# ─────────────────────────────────────────────

def run_spike(args: argparse.Namespace) -> int:
    """
    Three phases:
      normal    – low concurrency warm-up
      spike     – sudden concurrency burst
      recovery  – back to normal to observe tail latency
    """
    factor  = args.spike_factor
    n_each  = args.total_requests // 3
    n_rec   = args.total_requests - 2 * n_each
    c_norm  = max(1, args.concurrency // factor)
    c_spike = args.concurrency

    _section(
        f"SPIKE  —  normal(c={c_norm}×{n_each})  "
        f"▶  spike(c={c_spike}×{n_each})  "
        f"▶  recovery(c={c_norm}×{n_rec})"
    )
    rq  = _rq(args)
    all_res: list[Result] = []
    idx = 0
    mon = LiveMonitor(args.total_requests, "spike")
    mon.start()
    t0 = time.perf_counter()

    def _phase(n: int, conc: int, label: str) -> None:
        nonlocal idx
        mon.update_phase(label)
        with ThreadPoolExecutor(max_workers=conc) as pool:
            futures = [pool.submit(_do_request, index=idx + i, **rq) for i in range(n)]
            for f in as_completed(futures):
                r = f.result()
                all_res.append(r)
                mon.record(r)
        idx += n

    _phase(n_each, c_norm,  "normal")
    _phase(n_each, c_spike, "⚡ spike")
    _phase(n_rec,  c_norm,  "recovery")

    elapsed = time.perf_counter() - t0
    mon.stop()
    _summary(all_res, elapsed, "spike")
    return 0 if all(r.ok for r in all_res) else 1


# ─────────────────────────────────────────────
#  Mode: SOAK
# ─────────────────────────────────────────────

def run_soak(args: argparse.Namespace) -> int:
    """
    Low concurrency, full request run.
    After completion prints a per-window latency drift table to surface
    memory leaks or connection-pool exhaustion over time.
    """
    conc = max(1, args.concurrency // 4)
    _section(f"SOAK  —  {args.total_requests} req @ low concurrency {conc}  (degradation analysis)")
    rq   = _rq(args)
    res: list[Result] = []
    mon  = LiveMonitor(args.total_requests, "soak")
    mon.start()
    t0 = time.perf_counter()

    window     = max(10, args.total_requests // 10)
    win_buf:   list[float] = []
    windows:   list[tuple[int, float]] = []
    win_idx    = 0

    with ThreadPoolExecutor(max_workers=conc) as pool:
        futures = [pool.submit(_do_request, index=i, **rq)
                   for i in range(args.total_requests)]
        for f in as_completed(futures):
            r = f.result()
            res.append(r)
            mon.record(r)
            win_buf.append(r.latency_ms)
            if len(win_buf) >= window:
                windows.append((win_idx, statistics.fmean(win_buf)))
                win_idx += 1
                win_buf.clear()
    if win_buf:
        windows.append((win_idx, statistics.fmean(win_buf)))

    elapsed = time.perf_counter() - t0
    mon.stop()
    _summary(res, elapsed, "soak")

    # ── Degradation table ──────────────────────────────────────
    if len(windows) >= 2:
        first_avg = windows[0][1]
        print(f"{BOLD}  Degradation analysis  (window size = {window} req){RST}")
        print(f"  {'Win':>4}  {'Avg latency':>12}  {'Δ from win 0':>14}  {'Trend':>6}")
        print(f"  {'─'*4}  {'─'*12}  {'─'*14}  {'─'*6}")
        for i, (wi, avg) in enumerate(windows):
            delta = avg - first_avg
            if delta <= 0:
                sym, col = "▼", GRN
            elif delta < 50:
                sym, col = "▲", YLW
            else:
                sym, col = "▲▲", RED
            print(f"  {wi:>4}  {_fmt_lat(avg)}  "
                  f"{col}{delta:>+12.1f}ms{RST}  {col}{sym}{RST}")
        overall = windows[-1][1] - first_avg
        col = GRN if overall <= 0 else (YLW if overall < 100 else RED)
        print(f"\n  Overall latency drift: {col}{overall:+.1f}ms{RST}\n")

    return 0 if all(r.ok for r in res) else 1


# ─────────────────────────────────────────────
#  Mode: ALL
# ─────────────────────────────────────────────

def run_all(args: argparse.Namespace) -> int:
    """Run every mode sequentially (useful for a full baseline sweep)."""
    _section("ALL MODES — sequential sweep")
    exit_codes: list[int] = []
    for mode_name, fn in MODES.items():
        if mode_name == "all":
            continue
        print(f"\n{BOLD}{MAG}  ▶ Starting {mode_name.upper()}{RST}")
        exit_codes.append(fn(args))
        time.sleep(0.5)
    rc = 0 if all(c == 0 for c in exit_codes) else 1
    status_str = f"{GRN}PASS{RST}" if rc == 0 else f"{RED}FAIL{RST}"
    print(f"\n{BOLD}  Full sweep complete  →  {status_str}{RST}\n")
    return rc


MODES: dict[str, Callable[[argparse.Namespace], int]] = {
    "burst":     run_burst,
    "ramp":      run_ramp,
    "sustained": run_sustained,
    "spike":     run_spike,
    "soak":      run_soak,
    "all":       run_all,
}

# ─────────────────────────────────────────────
#  CLI
# ─────────────────────────────────────────────

def _parse() -> argparse.Namespace:
    p = argparse.ArgumentParser(
        prog="mc_stress",
        description="MetroCount upload stress tester",
        formatter_class=argparse.RawDescriptionHelpFormatter,
        epilog="""
modes:
  burst      fire all requests at max concurrency at once
  ramp       step concurrency from 1 up to --concurrency in --ramp-steps
  sustained  throttle to --target-rps requests per second
  spike      normal load ▶ sudden spike ▶ recovery
  soak       low concurrency + latency-drift detection table
  all        run every mode sequentially

file types:
  alg_class    ALG/FHWA classification (*BEGIN/*END)
  volume_event MetroCount Event List volume report
  prn          PRN compact two-direction volume
  random       random mix of all three (default)

examples:
  python mc_stress.py --mode burst     --total-requests 500 --concurrency 50
  python mc_stress.py --mode ramp      --total-requests 300 --ramp-steps 6
  python mc_stress.py --mode sustained --total-requests 300 --target-rps 20
  python mc_stress.py --mode spike     --total-requests 300 --spike-factor 8
  python mc_stress.py --mode soak      --total-requests 800 --file-type alg_class
  python mc_stress.py --mode all       --total-requests 100 --concurrency 10
""",
    )
    p.add_argument("--base-url",          default=DEFAULT_BASE_URL)
    p.add_argument("--endpoint",          default=DEFAULT_UPLOAD_ENDPOINT,
                   help="Upload endpoint path (default /api/metrocount/process/bulk/async)")
    p.add_argument("--mode",              default="burst",  choices=list(MODES))
    p.add_argument("--total-requests",    type=int,   default=DEFAULT_TOTAL_REQUESTS)
    p.add_argument("--concurrency",       type=int,   default=DEFAULT_CONCURRENCY)
    p.add_argument("--timeout-seconds",   type=float, default=DEFAULT_TIMEOUT)
    p.add_argument("--file-type",         default="random",
                   choices=list(FILE_GENERATORS) + ["random"])
    p.add_argument("--files-per-request", type=int, default=DEFAULT_FILES_PER_REQUEST,
                   help="Number of files per /process/bulk HTTP request (default 10)")
    p.add_argument("--project-ref",       default=None)
    p.add_argument("--accepted-statuses", default=DEFAULT_ACCEPTED_STATUSES,
                   help="Comma-separated HTTP codes treated as success (e.g. '200,202')")
    # Mode-specific
    p.add_argument("--ramp-steps",   type=int,   default=5,
                   help="[ramp]  number of concurrency steps (default 5)")
    p.add_argument("--target-rps",   type=float, default=10.0,
                   help="[sustained]  target requests per second (default 10)")
    p.add_argument("--spike-factor", type=int,   default=5,
                   help="[spike]  spike concurrency = max / factor for normal phase (default 5)")
    return p.parse_args()


def main() -> int:
    args = _parse()

    # Print startup banner
    W = 64
    print(f"\n{BOLD}{CYN}{'━' * W}{RST}")
    print(f"{BOLD}{CYN}  MetroCount Upload Stress Tester{RST}")
    print(f"{BOLD}{CYN}{'━' * W}{RST}")
    print(f"  base_url          {CYN}{args.base_url}{RST}")
    print(f"  endpoint          {CYN}{args.endpoint}{RST}")
    print(f"  mode              {YLW}{args.mode}{RST}")
    print(f"  total_requests    {args.total_requests}")
    print(f"  concurrency       {args.concurrency}")
    print(f"  timeout           {args.timeout_seconds}s")
    print(f"  file_type         {args.file_type}")
    print(f"  files_per_request {args.files_per_request}")
    print(f"  accepted_statuses {args.accepted_statuses}")
    if args.project_ref:
        print(f"  project_ref       {args.project_ref}")
    if args.mode in ("ramp", "all"):
        print(f"  ramp_steps        {args.ramp_steps}")
    if args.mode in ("sustained", "all"):
        print(f"  target_rps        {args.target_rps}")
    if args.mode in ("spike", "all"):
        print(f"  spike_factor      {args.spike_factor}")
    print()

    return MODES[args.mode](args)


if __name__ == "__main__":
    raise SystemExit(main())