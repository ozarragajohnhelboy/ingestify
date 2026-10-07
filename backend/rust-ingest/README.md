# ingest-worker — Rust helper for file upload (simple guide)

This folder is a small Rust program that helps Python write upload data into
Postgres faster. You do **not** need to set anything in `.env` — the Docker
image already installs the binary and turns it on by default.

If you are new to Rust, think of this program like a helper process:

1. Python starts a few copies of `ingest-worker` and keeps them running.
2. For each file (or batch of rows), Python sends one line of JSON into the
   helper's **stdin** (standard input).
3. The helper does the heavy work, then prints one line of JSON on **stdout**
   (standard output).
4. Python reads that answer and continues.

That is the whole conversation: one JSON line in → one JSON line out.

---

## Why use Rust here?

Python already understands our business rules (CSV columns, MetroCount
formats, re-uploads, etc.). What was slow was:

- starting a new process for every file, and/or
- writing thousands of rows through a slow queue

Rust is good at fast CPU work and fast database COPY. So we keep the
"thinking" in Python and move the "heavy lifting" into this helper.

---

## What does Rust do vs Python?

| Upload type | Rust does | Python still does |
|---|---|---|
| **TRJ** (structured CBOR) | Decode file (GCS or local path), build rows, write to DB | Project/location setup, API, UI; non-CBOR formats stay in Python |
| **BT CSV** | Write ready-made rows to DB (`tbl_job_trans` + `tbl_trans_object`) | Parse CSV, movements, vehicle types, `dim_job_trans` |
| **MetroCount** (tube counts) | Same — write ready-made rows to DB | Parse TXT/PRN, directions, `dim_job_trans` |
| **Deliverable** (final Excel/CSV/PRN) | COPY `tbl_deliv_job_trans` + `tbl_deliv_object` | Parse workbooks, extractors, `dim_job_trans` |

So:

- For **TRJ**, Rust does almost the whole hot path (fetch → decode → write).
- For **BT / MetroCount**, Python parses the file, then asks Rust only to
  **write** the finished rows (faster COPY).

---

## The two job types (simple)

Every JSON job has a `"format"` field.

### 1) `"format": "trj"`

Used for TRJ files in cloud storage.

```
Python → "please ingest this GCS object"
Rust  → fetch bytes → decode CBOR → build rows → COPY into Postgres
Rust  → {"status":"ok", ...}  (or unsupported / error)
```

### 2) `"format": "deliverable_copy"`

Used after Python parses a deliverable workbook into interval + fact rows.

```
Python → "COPY these tbl_deliv_* rows"
Rust  → binary COPY into tbl_deliv_job_trans + tbl_deliv_object
Rust  → {"status":"ok", ...}
```

### 3) `"format": "deliverable_extract"` (opt-in)

Parse deliverable uploads into canonical dataset JSON via the worker’s **native Rust**
registry. **Disabled by default** (`DELIVERABLE_RUST_EXTRACT_ENABLED=false`): the API
uses in-process Python `ExtractorRegistry` under `app/ingest/extractors/`. Enable only
for experiments or parity testing; production ingest keeps Rust for **row COPY** jobs
(`row_copy`, deliverable fact COPY), not parsing.

### 4) `"format": "row_copy"`

Used for BT and MetroCount (and some TRJ paths where Python already parsed).

```
Python → "here are the finished rows — please COPY them"
Rust  → binary COPY into tbl_job_trans + tbl_trans_object
Rust  → {"status":"ok", ...}
```

If Rust cannot handle a TRJ file (wrong format), it returns
`{"status":"unsupported", ...}` and Python can use its older parse path for
that rare case.

---

## How the worker stays fast (important idea)

Bad (old) design: start a new Rust process for every file.  
That paid startup cost every time (new DB connection, new GCS client, etc.).

Good (current) design: start the process **once**, then feed it many jobs.

```
start ingest-worker
  ↓
keep reusing:
  - GCS client
  - Postgres connection
  - vehicle-type lookup cache
  ↓
for each job line on stdin:
  do the work
  print one result line
```

Python (`app/services/rust_ingest_bridge.py`) keeps a **pool** of these
workers (about as many as the server has CPU cores). Jobs are handed to a
free worker. No per-file process spawn.

---

## Folder map (what each Rust file is for)

| File | In plain words |
|---|---|
| `src/main.rs` | The front door. Reads jobs, picks TRJ vs row_copy, prints results. |
| `src/job.rs` | The JSON "shape" of a job and a result (like a contract with Python). |
| `src/trj.rs` | Understands structured TRJ CBOR files and builds DB rows. |
| `src/rows.rs` | Shared row structs (the fields we write to Postgres). |
| `src/pg_copy.rs` | Talks to Postgres and does fast binary COPY. |
| `src/gcs.rs` | Downloads objects from real GCS or the local GCS emulator. |
| `Cargo.toml` | Rust project settings and dependencies (like `package.json`). |

---

## Defaults (no .env needed)

These are built into the backend image / Python defaults:

| Setting | Default | Meaning |
|---|---|---|
| Binary path | `/usr/local/bin/ingest-worker` | Where Docker puts the program |
| TRJ Rust decode | **on** | Structured TRJ uses Rust when the frontend asks for `engine: "rust"` |
| Worker count | CPU cores (auto) | How many helpers stay alive |

You only override these if you are debugging. Deployed servers should not
need any Rust lines in `.env`.

Frontend still sends `engine: "rust"` via
`frontend/src/lib/featureFlags.js` → `TRJ_RUST_INGEST_ENABLED = true`
(already on in this repo).

---

## Build (usually automatic)

When you run `docker compose build backend`, Docker:

1. Compiles this Rust project for Linux
2. Copies `ingest-worker` into the Python image at `/usr/local/bin/ingest-worker`

A Windows `.exe` built on your laptop **cannot** run inside the Linux
container — that is why the image builds Rust itself.

Local compile (optional, for developers only):

```powershell
cd backend/rust-ingest
cargo build --release
```

Unit tests (same crate; also run via `backend/scripts/run_tests.*` / pytest when `cargo` is available):

```powershell
cd backend/rust-ingest
cargo test
```

---

## Tiny example conversation

**Python sends (one line):**

```json
{"format":"row_copy","database_url":"...","db_schema":"public","trans_id":"...","rows":[...]}
```

**Rust answers (one line):**

```json
{"status":"ok","trans_id":"...","header_rows":0,"job_rows":120,"object_rows":120}
```

Or, if something went wrong:

```json
{"status":"error","reason":"Postgres COPY failed: ..."}
```

---

## Mental model (one sentence)

**Python decides what the data means; Rust writes it to the database quickly.**
