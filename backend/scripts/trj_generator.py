#!/usr/bin/env python3
"""
Synthetic MetroCount-style .trj (CBOR) file generator.

Requires: pip install cbor2

Usage: just set NUM_FILES below and run `python3 generate_trj.py`.

Reproduces the schema observed in real Traffic Analyzer Trajectory Files:
  { header, version, zones: [ { bounds, indices, lane_numbers,
      lane_positions, length, name, speed_limit, tracking_types,
      trajectories: [ { confs, end_frame, entry_idx, entry_name,
          exit_idx, exit_name, has_reference_speed, has_reference_wheelbase,
          has_wrong_bbox, lane_idx, speed, start_frame, to_be_determined,
          tracklets, types, wheelbase, wheels } ], verts } ] }

Produces one file per hour across a consecutive date range, named
YYYYMMDD_HHMMSSB_mp4.trj, zipped into a single archive.
"""
import cbor2
import random
import math
import os
import zipfile
from datetime import datetime, timedelta

# =====================================================================
# JUST CHANGE THIS: how many .trj files to generate. Files are always
# consecutive hourly captures starting at START_DATE (24 files/day).
# =====================================================================
NUM_FILES = 1000        # e.g. 720 = 30 days, 2160 = 90 days, 8760 = 365 days
START_DATE = "2026-08-01"  # first day, format YYYY-MM-DD
ZIP_PATH = r"C:\Users\nds-25217\Downloads\Test1000.zip" # Place output zip folder complete path here
SEED = 29                  # change/remove for different random data each run
# =====================================================================

# ---- Fixed zone geometry (reused from the reference sample) ----
BOUNDS = [{"name": "W", "type": 1}, {"name": "E", "type": 0}]
INDICES = [0, 1, 2, 3, 4, 5]
VERTS = [
    {"x": 368.164, "y": 140.392},
    {"x": 417.679, "y": 174.179},
    {"x": 486.025, "y": 223.337},
    {"x": 247.798, "y": 379.674},
    {"x": 173.014, "y": 305.250},
    {"x": 113.595, "y": 240.005},
]
LANE_NUMBERS = {"E-W": 1}
TRACKING_TYPES = 8191
VEHICLE_TYPES = ["FHWA2", "FHWA3", "FHWA4", "FHWA8"]
# rough class-distribution weights (2=passenger car dominant)
TYPE_WEIGHTS = [0.78, 0.11, 0.06, 0.05]

FPS = 12.4  # implied by reference sample (~44500 frames/hour)

# ---- Speed model (km/h) ----
# Baseline mean/sd per vehicle class, plus a chance of a "speeding" vehicle
# that gets bumped well above the pack so the dataset has genuine high-speed
# outliers rather than a flat distribution.
SPEED_PROFILE = {
    "FHWA2": {"mean": 55.0, "sd": 12.0},   # passenger car
    "FHWA3": {"mean": 50.0, "sd": 10.0},   # pickup / van
    "FHWA4": {"mean": 45.0, "sd": 9.0},    # bus
    "FHWA8": {"mean": 42.0, "sd": 8.0},    # truck
}
SPEED_MIN = 5.0
SPEED_MAX = 120.0
SPEEDING_CHANCE = 0.08       # fraction of vehicles that speed
SPEEDING_BONUS_RANGE = (20.0, 45.0)  # extra km/h added on top of baseline


def make_speed(v_type: str) -> float:
    profile = SPEED_PROFILE.get(v_type, SPEED_PROFILE["FHWA2"])
    speed = random.gauss(profile["mean"], profile["sd"])

    if random.random() < SPEEDING_CHANCE:
        speed += random.uniform(*SPEEDING_BONUS_RANGE)

    speed = max(SPEED_MIN, min(SPEED_MAX, speed))
    return round(speed, 1)


def hourly_volume(hour: int) -> int:
    """Approximate vehicle count for a given hour-of-day (rush-hour peaks)."""
    base = 8
    morning_peak = 60 * math.exp(-((hour - 7.5) ** 2) / (2 * 1.6 ** 2))
    evening_peak = 70 * math.exp(-((hour - 17.5) ** 2) / (2 * 1.8 ** 2))
    midday = 25 * math.exp(-((hour - 13) ** 2) / (2 * 4 ** 2))
    night_floor = 3 if 0 <= hour < 5 else 0
    vol = base + morning_peak + evening_peak + midday + night_floor
    vol *= random.uniform(0.85, 1.15)
    return max(1, int(round(vol)))


def make_trajectory(start_frame: int) -> dict:
    n_frames = random.randint(8, 34)
    end_frame = start_frame + n_frames - 1

    # simple linear approach-to-exit motion across the zone bbox
    x0, y0 = 480.0, 220.0
    x1, y1 = 150.0, 260.0
    w0, h0 = 30.0, 42.0
    w1, h1 = 22.0, 30.0

    tracklet = []
    wheels = []
    for i in range(n_frames):
        t = i / max(1, n_frames - 1)
        jitter = lambda s: random.uniform(-s, s)
        x = x0 + (x1 - x0) * t + jitter(3)
        y = y0 + (y1 - y0) * t + jitter(3)
        w = w0 + (w1 - w0) * t + jitter(1.5)
        h = h0 + (h1 - h0) * t + jitter(1.5)
        frame = start_frame + i
        tracklet.extend([frame, round(x, 1), round(y, 1), round(w, 1), round(h, 1)])

        wx1 = x - w * 0.3 + jitter(2)
        wy1 = y + h * 0.4 + jitter(2)
        ww1 = max(3, w * 0.12 + jitter(1))
        wh1 = max(3, h * 0.12 + jitter(1))
        wx2 = x + w * 0.3 + jitter(2)
        wy2 = y + h * 0.4 + jitter(2)
        ww2 = max(3, w * 0.12 + jitter(1))
        wh2 = max(3, h * 0.12 + jitter(1))
        wheels.append([
            frame, round(wx1, 1), round(wy1, 1), round(ww1, 1), round(wh1, 1),
            frame, round(wx2, 1), round(wy2, 1), round(ww2, 1), round(wh2, 1),
        ])

    v_type = random.choices(VEHICLE_TYPES, weights=TYPE_WEIGHTS, k=1)[0]
    conf = round(random.uniform(82.0, 99.4), 4)
    speed = make_speed(v_type)

    return {
        "confs": [conf],
        "end_frame": end_frame,
        "entry_idx": 1,
        "entry_name": "E",
        "exit_idx": 0,
        "exit_name": "W",
        "has_reference_speed": True,
        "has_reference_wheelbase": False,
        "has_wrong_bbox": False,
        "lane_idx": -1,
        "speed": speed,
        "start_frame": start_frame,
        "to_be_determined": False,
        "tracklets": [tracklet],
        "types": [v_type],
        "wheelbase": 0,
        "wheels": wheels,
    }


def make_hour_file(hour: int) -> dict:
    n_vehicles = hourly_volume(hour)
    max_frame = int(FPS * 3600) - 40
    starts = sorted(random.randint(50, max_frame) for _ in range(n_vehicles))
    trajectories = [make_trajectory(s) for s in starts]

    zone = {
        "bounds": BOUNDS,
        "indices": INDICES,
        "lane_numbers": LANE_NUMBERS,
        "lane_positions": {},
        "length": 0,
        "name": "0",
        "speed_limit": 0,
        "tracking_types": TRACKING_TYPES,
        "trajectories": trajectories,
        "verts": VERTS,
    }

    return {
        "header": "Traffic Analyzer Trajectory File",
        "version": "0.2.0",
        "zones": [zone],
    }


def filename_for(dt: datetime) -> str:
    sec = min(59, 57 + random.randint(0, 2))
    minute = min(59, 10 + random.randint(0, 1))
    stamp = dt.replace(minute=minute, second=sec)
    return f"{stamp.strftime('%Y%m%d_%H%M%S')}B_mp4.trj"


def main():
    random.seed(SEED)

    start = datetime.strptime(START_DATE, "%Y-%m-%d")
    total = 0
    total_bytes = 0

    with zipfile.ZipFile(ZIP_PATH, "w", compression=zipfile.ZIP_DEFLATED, compresslevel=6) as zf:
        hour_cursor = 0
        while total < NUM_FILES:
            day = hour_cursor // 24
            hour = hour_cursor % 24
            dt = (start + timedelta(days=day)).replace(hour=hour)

            fname = filename_for(dt)
            payload = cbor2.dumps(make_hour_file(hour))
            zf.writestr(fname, payload)

            total += 1
            total_bytes += len(payload)
            hour_cursor += 1

            if total % 720 == 0 or total == NUM_FILES:
                print(f"{total}/{NUM_FILES} files done")

    zip_size = os.path.getsize(ZIP_PATH)
    print(f"\nGenerated {total} files -> {ZIP_PATH}")
    print(f"Uncompressed total: {total_bytes/1e6:.1f} MB")
    print(f"Zip size: {zip_size/1e6:.1f} MB")


if __name__ == "__main__":
    main()