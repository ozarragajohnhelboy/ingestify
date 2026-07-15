# bt-upload-app
An uploader application for BT’s manual count that directly uploads to GCS and automatically organizes the folder structure. The app also includes validation messages for the folder being uploaded.

## Authentication

**Recommended (office seamless login):** NTLM → JWT via the Express `auth-server`, then Bearer tokens on `/api/*`. Display name from LDAP becomes `created_by` on uploads.

See **[docs/user-management-ntlm.md](docs/user-management-ntlm.md)** for the full flow, JWT refresh behaviour, and hybrid access (login page + admin accounts when the client is outside the office network).

**Alternate (Apache + Kerberos/GSSAPI):** With a keytab, Apache sets `X-Remote-User` (`AUTH_METHOD=proxy`). See [docs/apache-gssapi.md](docs/apache-gssapi.md) and [deploy/apache/README.md](deploy/apache/README.md).

```bash
docker compose up -d --build
# App URL: http://localhost (apache) — not :10000
```

Without keytab (local): set `WINDOWS_USER` in `.env`. Direct `http://localhost:10010/api/...` without auth still returns **401**.

## Live operations

- Health: `GET /api/health`, `GET /health/db`
- App info: `GET /api/ops/app-info`
- Ingest (TRJ / BT / MetroCount) runs in-process via InsertPubSub inside the `backend` service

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

**Scope** (see `backend/.coveragerc` `include=` list): unit-tested business logic only — upload paths/sync, project identity, vehicle types, MetroCount processor, etc. **Not in the 70% gate:** HTTP routers, ingestify runtime, GCS/TRJ/plot integration modules.

### BT Upload stress testing (optional, local)

Folder: `backend/tests/bt-upload-stress-testing/` — load tests for `/api/upload/*` only. Not part of unit-test coverage.

```bash
cd backend
pip install -r tests/bt-upload-stress-testing/requirements-stress.txt
./tests/bt-upload-stress-testing/run_stress.sh --scenario limits,diff -c 10 -n 50
```

See `backend/tests/bt-upload-stress-testing/README.md` for scenarios (`resumable_init`, `plot_bulk`, etc.).
