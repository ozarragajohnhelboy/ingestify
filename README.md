# bt-upload-app
An uploader application for BT’s manual count that directly uploads to GCS and automatically organizes the folder structure. The app also includes validation messages for the folder being uploaded.

## Authentication (Apache + Kerberos/GSSAPI + LDAP)

**Apache runs in Docker** (`apache` service on port 80). With a keytab from IT, users get domain SSO; the API receives `X-Remote-User` and resolves **display name** via LDAP into `created_by`.

See [docs/apache-gssapi.md](docs/apache-gssapi.md) and [deploy/apache/README.md](deploy/apache/README.md).

```bash
docker compose up -d --build
# App URL: http://localhost (apache) — not :10000
```

Without keytab (local): set `WINDOWS_USER` in `.env`. Direct `http://localhost:10010/api/...` without auth still returns **401**.

## Live operations

- RabbitMQ Management UI: http://localhost:15672
- Queue health API: `GET /api/ops/queue-health` (3 queues: `ingest.txn`, `ingest.db`, `ingest.status`)
- Failed async jobs API: `GET /api/jobs/failed?job_type=upload_plot|trj_ingest|metrocount_process`
- Job status API: `GET /api/jobs/{job_id}`

Set `BACKEND_BASE_URL`, `TRJ_SOURCE_PREFIX`, `TRJ_PROJECT_ID`, and `TRJ_LOCATION_ID` if you want to point the run at a live environment with existing GCS/TRJ data.

Default ports: **`http://localhost`** (apache → frontend + API), backend debug `http://localhost:10010`.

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
