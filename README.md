# Ingestify App

Ingestify is an internal traffic-data ingestion app. It combines a React frontend, a FastAPI backend, an Express auth gateway, Apache proxying, and optional RabbitMQ workers to support upload, validation, ingestion, and analysis workflows for multiple traffic data sources.

## What the app actually does

### BT manual count upload

- Uploads full BT manual count folders to GCS.
- Builds and validates the expected `Manual-counts/...` and `Supporting-files/...` structure.
- Supports resumable uploads, overwrite detection, append-on-reupload naming, and orphan cleanup.
- Validates CSV payloads before and after upload.
- Can run BT job transaction checks and generate data-visual payloads from uploaded CSVs.
- Can enqueue async plot jobs when RabbitMQ-backed workers are enabled.

### MetroCount upload

- Accepts MetroCount `.txt` and `.prn` files.
- Pre-validates filenames and file contents before ingestion.
- Detects existing files by filename and file hash.
- Queues async MetroCount ingest jobs into the database.
- Exposes stored MetroCount data back to the analytics layer.

### TRJ ingest

- Detects TRJ files under a configured GCS prefix.
- Rejects empty or invalid TRJ payloads during detection.
- Queues async TRJ ingestion jobs into the database.
- Validates the latest TRJ job transaction set.
- Exports TRJ reports for volume, speed, and class outputs.

### Analytics and operations

- Returns the authenticated AD user profile to the UI.
- Searches available upload types and source data for a project/location pair.
- Serves project location lookups and MetroCount raw-file reads.
- Reports queue health, app/database environment info, failed jobs, live job status, and cancellation.
- Streams async job status events over server-sent events.

## Repo layout

- `frontend/`: React + Vite UI.
- `backend/`: FastAPI API, business logic, DB access, and worker code.
- `auth-server/`: Express NTLM/LDAP/JWT auth gateway.
- `deploy/apache/`: Apache config for public entry and GSSAPI proxying.
- `docs/`: environment-specific setup notes.
- `scripts/`: wrapper scripts for Docker and test helpers.

## Runtime architecture

### Main services

- `frontend`: user interface served behind Apache in Docker.
- `backend`: FastAPI API for upload, ingest, analytics, and ops routes.
- `auth-server`: exchanges NTLM or username/password login for JWTs and enriches users from LDAP.
- `apache`: public entry point on port 80; proxies `/` to the frontend and `/api` and `/auth` to backend services.
- `rabbitmq`: required for async plot, MetroCount ingest, and TRJ ingest jobs.
- `worker-transaction`, `worker-db`, `worker-db-2`, `worker-status`: async processing pipeline.

### Auth modes

The backend supports three auth modes via `AUTH_METHOD`:

- `proxy`: Apache forwards `X-Remote-User` from GSSAPI or local proxy auth.
- `jwt`: FastAPI trusts JWTs issued by `auth-server`.
- `ntlm`: FastAPI performs pure-Python NTLM directly.

The default Docker flow uses Apache as the public entry and includes `auth-server` for JWT bootstrap and refresh.

## Local startup

This repo expects a root `.env` file. The exact values depend on whether you are using a GCS emulator, production GCS, optional database features, and local versus domain auth.

### Minimum env for a local Docker run

```env
GCS_BUCKET_NAME=your-bucket
GCS_ENV=emulator
GCS_EMULATOR_HOST=host.docker.internal:4443

AUTH_METHOD=proxy
WINDOWS_USER=your-sam-account-name

JWT_SECRET=replace-me
AD_DC=samba-ad.ad.one-nds.net
AD_DOMAIN=ONE-NDS
AD_BASE_DN=DC=ad,DC=one-nds,DC=net
AD_BIND_USER=sa_app_ldap@ad.one-nds.net
AD_BIND_PASSWORD=replace-me
```

### Optional env depending on features you need

- `DATABASE_URL` or `DB_SECRET_NAME`: required for DB-backed analytics and validation features.
- `GCS_KEY_FILE_HOST_PATH`: mounts a service account JSON into containers.
- `ASYNC_JOBS_ENABLED=true`: enables RabbitMQ-backed async jobs.
- `TRJ_SOURCE_PREFIX`, `TRJ_PROJECT_ID`, `TRJ_LOCATION_ID`: useful for TRJ runs against existing data.
- `APACHE_SERVER_NAME`, `KRB5_REALM`: required for Kerberos/GSSAPI deployments.

### Start the full stack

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

Helper scripts:

```bash
./scripts/run_tests.sh
```

```powershell
.\scripts\run_tests.ps1
```

The backend coverage helper enforces the repo's 70% gate for the unit-tested business-logic scope.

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
