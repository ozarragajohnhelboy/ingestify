# Ingestify App

## Authentication

**Recommended (office seamless login):** NTLM → JWT via the Express `auth-server`, then Bearer tokens on `/api/*`. Display name from LDAP becomes `created_by` on uploads.

See **[docs/user-management-ntlm.md](docs/user-management-ntlm.md)** for the full flow, JWT refresh behaviour, and hybrid access (login page + admin accounts when the client is outside the office network).

**Alternate (Apache + Kerberos/GSSAPI):** With a keytab, Apache sets `X-Remote-User` (`AUTH_METHOD=proxy`). See [docs/apache-gssapi.md](docs/apache-gssapi.md) and [deploy/apache/README.md](deploy/apache/README.md).

```bash
docker compose up -d --build
```

Useful endpoints after startup:

- App: `http://localhost`
- Backend health: `http://localhost:10010/health`
- Backend DB health: `http://localhost:10010/health/db`
- RabbitMQ management: `http://localhost:15672`
- Auth server health: `http://localhost:3001/health`

PowerShell wrapper:

```powershell
.\scripts\docker-up.ps1 -d --build
```

Shell wrapper:

```bash
./scripts/docker-up.sh up -d --build
```

If LDAP access from Docker must go through the host network, use the auth-host override:

```bash
docker compose -f docker-compose.yml -f docker-compose.auth-host.yml up -d --build
```

## Running services outside Docker

### Backend

```bash
cd backend
pip install -r requirements.txt
uvicorn app.main:app --reload --host 0.0.0.0 --port 8000
```

### Frontend

```bash
cd frontend
npm install
npm run dev
```

### Auth server

```bash
cd auth-server
npm install
npm start
```

## Key API surfaces

### Upload and ingest

- `/api/upload/*`: BT upload planning, validation, upload, diff, orphan cleanup, and plot queueing.
- `/api/metrocount/*`: MetroCount prevalidation, duplicate detection, and async ingestion.
- `/api/trj-ingest/*`: TRJ detection, async ingestion, validation, and report export.

### Browsing, analytics, and identity

- `/api/gcs/*`: browse buckets, search TRJ folders, resolve custom IDs.
- `/api/ops/*`: app info, queue health, analytics search, project locations, MetroCount raw files.
- `/api/ad/me`: current authenticated user details.

### Async job operations

- `/api/jobs/failed`: failed async jobs by type.
- `/api/jobs/{job_id}`: current job status.
- `/api/jobs/{job_id}/cancel`: cancel a queued or running job.
- `/api/jobs/{job_id}/events`: SSE status stream.

## Testing

### Backend

```bash
cd backend
pip install -r requirements.txt
python -m pytest
python scripts/coverage_report.py
```

Helper scripts (also run Rust `ingest-worker` unit tests when `cargo` is installed):

```bash
./scripts/run_tests.sh
```

```powershell
.\scripts\run_tests.ps1
```

Rust crate tests live in `backend/rust-ingest` (`cargo test --manifest-path rust-ingest/Cargo.toml`).
`tests/rust_ingest/test_rust_unit.py` invokes the same suite from pytest and skips if `cargo` is missing.

The backend coverage helper enforces the repo's 87% gate for the unit-tested business-logic scope.

### Frontend

```bash
cd frontend
npm install
npm test
```

Coverage run:

```bash
npm run test:coverage
```

### Auth server

```bash
cd auth-server
npm install
npm test
```

## Related docs

- `docs/apache-gssapi.md`: Apache, Kerberos/GSSAPI, LDAP, and local proxy-auth notes.
- `deploy/apache/README.md`: Apache deployment details.
- `backend/tests/bt-upload-stress-testing/README.md`: BT upload stress scenarios.

## Notes and constraints

- Direct calls to the backend API still require auth unless the route is explicitly public, such as `/health` and `/health/db`.
- DB-backed analytics and validation features are limited when `DATABASE_URL` is not configured.
- Async ingest and plot routes require RabbitMQ plus the worker services.
- Some UI surfaces exist behind feature flags in `frontend/src/lib/featureFlags.js`; the backend routes remain available even when a tab is hidden.

