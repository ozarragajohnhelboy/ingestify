# bt-upload-app
An uploader application for BT’s manual count that directly uploads to GCS and automatically organizes the folder structure. The app also includes validation messages for the folder being uploaded.

## Docker + automatic Windows username (no Python install)

Uploads record `created_by` from a small **user-agent** on your PC (`127.0.0.1:9876`).
It must run on the **Windows host** (not inside a container).

| Situation | Command |
|-----------|---------|
| **First time** on this PC | `./scripts/docker-up.sh up -d --build` (installs agent + compose) |
| **After that** (agent in Startup) | `docker compose up -d --build` — OK if username already shows in the app header |
| **Want plain `docker compose` always** (WSL) | One-time: `./scripts/install-docker-compose-hook.sh` then `source ~/.bashrc` |

The user-agent runs on the Windows host (not in Docker). Use `docker-up` scripts or the WSL hook once per PC.
On Windows, if the agent fails to bind, run `ensure-user-agent.ps1` as Administrator once (see `desktop/user-agent/README.md`).

If the header has no username after `docker compose up`, run once:
`powershell.exe -File scripts/ensure-user-agent.ps1` (from repo root on Windows path).

## Live operations

- RabbitMQ Management UI: http://localhost:15672
- Queue health API: `GET /api/ops/queue-health` (3 queues: `ingest.txn`, `ingest.db`, `ingest.status`)
- Failed async jobs API: `GET /api/jobs/failed?job_type=upload_plot|trj_ingest|metrocount_process`
- Job status API: `GET /api/jobs/{job_id}`

Set `BACKEND_BASE_URL`, `TRJ_SOURCE_PREFIX`, `TRJ_PROJECT_ID`, and `TRJ_LOCATION_ID` if you want to point the run at a live environment with existing GCS/TRJ data.

Default local app ports are now `http://localhost:10010` for the backend and `http://localhost:10080` for the frontend.

## Backend unit tests & coverage (70% gate)

From `backend/`:

```bash
pip install -r requirements.txt
python -m pytest
python scripts/coverage_report.py
```

Or use the helper script:

```bash
# Linux / macOS
./scripts/run_tests.sh

# Windows PowerShell
.\scripts\run_tests.ps1
```

**What you get**

| Output | Purpose |
|--------|---------|
| Terminal | Line coverage %; fails if below **70%** |
| `.pytest_cache/coverage.json` | Stats for `coverage_report.py` (WSL-safe path) |
| `scripts/coverage_report.py` | PASS/FAIL banner vs 70% |

**Scope** (see `backend/.coveragerc` `include=` list): unit-tested business logic only — upload paths/sync, project identity, vehicle types, MetroCount processor, worker failure helpers, etc. **Not in the 70% gate:** HTTP routers, worker processes, `alg_parity`, `db_plotter`, GCS/TRJ/plot jobs (covered by separate tests but integration-heavy).

### BT Upload stress testing (optional, local)

Folder: `backend/tests/bt-upload-stress-testing/` — load tests for `/api/upload/*` only. Not part of unit-test coverage.

```bash
cd backend
pip install -r tests/bt-upload-stress-testing/requirements-stress.txt
./tests/bt-upload-stress-testing/run_stress.sh --scenario limits,diff -c 10 -n 50
```

See `backend/tests/bt-upload-stress-testing/README.md` for scenarios (`resumable_init`, `plot_async`, etc.).
