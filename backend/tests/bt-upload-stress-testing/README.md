# BT Upload tab — stress testing

Load tests for **BT Upload** API paths only (`/api/upload/*`). Not included in the normal `pytest` unit-test run (see `norecursedirs` in `pytest.ini`).

## Prerequisites

- Backend running (e.g. `docker compose up` or `uvicorn` on port 8010)
- For large runs (`-n` > 300): set `RATE_LIMIT_DISABLED=true` in `.env` and restart backend. Remove or set `false` when done stress testing.
- For `resumable_init` / `plot_async`: GCS (emulator or prod) + RabbitMQ workers if testing async plot
- Python deps: `pip install httpx` (or `pip install -r requirements-stress.txt`)

## Quick run

From `backend/`:

```bash
pip install httpx
python tests/bt-upload-stress-testing/stress_runner.py --help

# Light smoke (limits + diff only, no GCS session)
python tests/bt-upload-stress-testing/stress_runner.py --scenario limits,diff

# Heavier (needs GCS for resumable init)
python tests/bt-upload-stress-testing/stress_runner.py --scenario all --concurrency 20 --iterations 50

# 100 users × 100 uploads: same project, location 001–100
python tests/bt-upload-stress-testing/stress_runner.py \
  --scenario resumable_init \
  --project-id 26-430064 \
  --location-count 100 \
  --uploads-per-user 100 \
  -c 100 -n 10000
```

### Full upload with **real** manual-counts (GCS + DB)

Place your folder at repo root: `bt-upload-app/manual-counts/` (with `CSV/Cars/`, `CSV/Bikes/`, …).

The runner reads real CSV bytes, maps paths like the UI (`Manual-counts/Cars/26-430064 Cars-001.csv`), and uses location `001`/`101` from filenames.

```bash
# 10 users × 10 uploads — real Microtally CSVs (auto-detects manual-counts/)
python tests/bt-upload-stress-testing/stress_runner.py \
  --scenario bt_upload \
  --project-id 26-430064 \
  -c 10 -n 100 \
  --save-report tests/bt-upload-stress-testing/run_10u_10up_real.json

# Custom folder path
python tests/bt-upload-stress-testing/stress_runner.py \
  --scenario bt_upload \
  --data-dir /path/to/manual-counts \
  --project-id 26-430064 \
  -c 10 -n 100

# Force tiny synthetic CSV (no real files)
python tests/bt-upload-stress-testing/stress_runner.py \
  --scenario bt_upload --no-real-data -c 10 -n 100
```

Backend + **RabbitMQ workers** + **DATABASE_URL** + **GCS** must be running. Optional: `STRESS_WAIT_PLOT=1` to wait for each plot job in DB.

Windows PowerShell:

```powershell
python tests/bt-upload-stress-testing/stress_runner.py --scenario limits,diff
```

## Environment

| Variable | Default | Meaning |
|----------|---------|---------|
| `STRESS_BASE_URL` | `http://127.0.0.1:8010` | Backend root (no trailing slash) |
| `STRESS_ROOT_PREFIX` | `moved-from-storage` | GCS root (same as UI) |
| `STRESS_PROJECT_ID` | `26-stress` | **Same project** for all requests |
| `STRESS_LOCATION_COUNT` | `100` | Rotate location/custom id `001` … `100` |
| `STRESS_UPLOADS_PER_USER` | `0` | If `100`: iterations 0–99 → loc `001`, 100–199 → loc `002`, … |
| `STRESS_DESTINATION_PREFIX` | (unset) | If set, disables rotation (single fixed prefix) |
| `STRESS_PLOT_GCS_URI` | (auto) | Optional fixed `gs://` URI for plot_async |
| `STRESS_USE_REAL_DATA` | (auto) | `1` = read `manual-counts/` CSVs (see `--real-data`) |
| `STRESS_DATA_DIR` | `repo/manual-counts` | Override path to manual-counts folder |

**Path pattern (default):** `moved-from-storage/{STRESS_PROJECT_ID}/{location}`  
Example: `moved-from-storage/26-430064/001`, `…/002`, … `…/100`

## Scenarios

| Name | Endpoint(s) | Notes |
|------|-------------|--------|
| `limits` | `GET /api/upload/limits` | Safest; no GCS |
| `diff` | `POST /api/upload/diff` | Many planned paths per request |
| `resumable_init` | `POST /api/upload/resumable/init` | GCS session only (no file bytes, no DB) |
| `plot_async` | `POST /api/upload/plot/async` | Queue only if `gcs_uri` already exists |
| **`bt_upload`** | init → **PUT GCS** → plot/async | **File sa GCS + job sa DB** (needs workers) |
| `full` | alias for `bt_upload` | Same as `bt_upload` |
| `all` | limits, diff, resumable_init, plot_async | API-only mix (not full upload) |

## Output

Prints **start/finish time**, **total duration**, **requests/sec**, latency min/avg/p50/p95/p99, and sample errors. Exit code `1` if success rate is below `--min-success-rate` (default 95%).

Optional JSON report:

```bash
python tests/bt-upload-stress-testing/stress_runner.py ... --save-report tests/bt-upload-stress-testing/last_run.json
```

## Pytest (optional)

```bash
pytest tests/bt-upload-stress-testing -m stress
```

Requires `STRESS_RUN_LIVE=1` and a live backend (see `test_live_smoke.py`).
