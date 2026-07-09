# GCS Events — Pub/Sub Integration Guide

**Audience:** Teams sending JSON export data via Google Cloud Pub/Sub  
**System:** Ingestify — GCS Events Ingest  
**Last updated:** July 2026

---

## 1. What this is for

This guide explains how your team's data reaches our database through **Google Cloud Pub/Sub** and what you need to provide so ingestion works reliably.

You do **not** need to call our API directly. Ingestify supports **two delivery modes**:

| Mode | Best for | Summary |
|------|----------|---------|
| **Concept A (GCS + notification)** | Large exports (e.g. 200k+ trajectories) | Upload JSON to GCS → Pub/Sub sends a small notification → Ingestify downloads from GCS |
| **Concept B (inline in Pub/Sub)** | Smaller exports (up to ~7 MB recommended) | Publish the **full JSON export** directly in Pub/Sub `message.data` — no GCS download |

**Default recommendation:** Use **Concept A** for production-scale exports. Use **Concept B** when you want a single Pub/Sub publish without a GCS upload step and the export fits within size limits (see Section 6.3).

---

## 2. End-to-end flow (simple view)

### Concept A — GCS upload + Pub/Sub notification (large files)

```
┌─────────────────┐     ┌──────────────────┐     ┌─────────────────────────────┐
│  Your team      │     │  Google Cloud    │     │  Ingestify (ours)           │
│                 │     │                  │     │                             │
│  JSON export    │────▶│  GCS bucket      │     │                             │
│  file upload    │     │  (storage)       │     │                             │
└─────────────────┘     └────────┬─────────┘     │                             │
                                 │               │                             │
                                 ▼               │                             │
                        ┌──────────────────┐     │                             │
                        │  Pub/Sub topic   │     │                             │
                        │  (~0.2 KB notify)│────▶│  HTTPS push endpoint        │
                        └──────────────────┘     │  /api/gcs-events/pubsub/push│
                                                 │         │                   │
                                                 │         ▼                   │
                                                 │  Download JSON from GCS     │
                                                 │         │                   │
                                                 │         ▼                   │
                                                 │  Plot to PostgreSQL DB      │
                                                 └─────────────────────────────┘
```

**In one sentence:** Upload a valid `.json` file to GCS → Pub/Sub tells us which file → we fetch it and save to the database.

### Concept B — Full JSON export inside Pub/Sub `message.data` (smaller files)

```
┌─────────────────┐     ┌──────────────────┐     ┌─────────────────────────────┐
│  Your team      │     │  Google Cloud    │     │  Ingestify (ours)           │
│                 │     │                  │     │                             │
│  JSON export    │────▶│  Pub/Sub topic   │────▶│  HTTPS push endpoint        │
│  (full document)│     │  (up to 10 MB)   │     │  /api/gcs-events/pubsub/push│
└─────────────────┘     └──────────────────┘     │         │                   │
                                                 │         ▼                   │
                                                 │  Parse message.data inline  │
                                                 │  (no GCS download)          │
                                                 │         │                   │
                                                 │         ▼                   │
                                                 │  Plot to PostgreSQL DB      │
                                                 └─────────────────────────────┘
```

**In one sentence:** Publish the complete export JSON as `message.data` → we parse it directly and save to the database.

> **Size limit:** Google Pub/Sub messages are capped at **10 MB**. Ingestify accepts inline exports up to **7 MB** by default (`GCS_PUBSUB_DIRECT_JSON_MAX_MB`). Larger exports **must** use Concept A (GCS upload).

---

## 3. What your team is responsible for

| # | Responsibility | Notes |
|---|----------------|-------|
| 1 | **Upload JSON export files to GCS** | File must exist before or when the notification is sent |
| 2 | **Use the agreed bucket** | `ndsdata-video-auto-processing` (confirm with NDS if unsure) |
| 3 | **Use `.json` file extension** | Only `.json` files are processed as JSON exports |
| 4 | **Follow the JSON schema below** | Required fields must be present |
| 5 | **Publish correct Pub/Sub messages** | **Concept A:** GCS object notification (`bucket` + `name`). **Concept B:** full export JSON in `message.data` |
| 6 | **Choose and agree on GCS file paths** | Folder structure is **your team's decision** — coordinate with NDS (see Section 5.1) |
| 7 | **Follow the agreed JSON schema** | Based on the external dev team export format (see Section 7) |

---

## 4. What Ingestify is responsible for

- Receiving Pub/Sub push messages on our HTTPS endpoint
- **Concept A:** Downloading the JSON file from GCS
- **Concept B:** Parsing the full export JSON directly from `message.data`
- Validating and mapping data into the database
- Returning `200 OK` to acknowledge successful processing

**Duplicate handling:** If the same export is received again (same `transaction_id` and file content), Ingestify **appends** a new ingest run with a new internal `trans_id`. It does **not** skip or block the message.

---

## 5. Infrastructure reference (for coordination)

| Item | Value |
|------|--------|
| **Pub/Sub topic** | `projects/ndsdatawarehouse/topics/ingestify-trj-webhook-topic` |
| **Push endpoint (HTTPS)** | `https://pubsub.one-nds.net/api/gcs-events/pubsub/push` |
| **GCS bucket** | `ndsdata-video-auto-processing` |
| **Health check** | `https://pubsub.one-nds.net/api/gcs-events/health` |

> Topic, subscription, and bucket notifications are configured on the GCP side by NDS infrastructure.

### 5.1 GCS file path — your team decides

**Ingestify does not require a fixed folder path for JSON exports.** Any object path inside the agreed bucket works, as long as the file ends with `.json` and the Pub/Sub notification points to that exact path.

`project_id` and `location_id` are read from the **JSON file content** (`transaction` object), not from the GCS folder path.

#### What your team chooses

| Item | Who decides | Example |
|------|-------------|---------|
| Folder structure inside the bucket | **Your dev team** | `your-prefix/project-a/location-1/exports/` |
| File name | **Your dev team** | `export_2026-07-09.json` |
| Full GCS object path (`name` in Pub/Sub) | **Your dev team** | `your-prefix/project-a/location-1/exports/export_2026-07-09.json` |

#### Optional recommended pattern (for consistency only)

Many NDS workflows use this layout, but it is **not required** for JSON ingest:

```
moved-from-storage/{project_id}/{location_id}/exports/{your_file}.json
```

Replace `{project_id}`, `{location_id}`, and `{your_file}` with your real values. You may use a completely different prefix or folder layout if agreed with NDS.

#### What to coordinate with NDS before go-live

- [ ] **Bucket access** — your team can write to `ndsdata-video-auto-processing`
- [ ] **Upload path / prefix** — which folder(s) your team will use (your choice)
- [ ] **Pub/Sub notifications** — GCS bucket notifications must fire when your team uploads to that path
- [ ] **Service account permissions** — publish to topic and/or write to GCS as needed

> **Note:** The path `moved-from-storage/test/test/exports/sample_external_export.json` used in our internal tests is only a **sample**. Your team should define and document your own production paths.

---

## 6. Two delivery modes for `message.data` (important)

Pub/Sub always delivers a push envelope. The **decoded** content of `message.data` can be either:

1. **Concept A** — a small GCS object notification (which file to download)
2. **Concept B** — the **full JSON export document** (no GCS step)

Ingestify detects the shape automatically: if `transaction` and `trajectories` are present at the top level, it uses Concept B; otherwise it treats the payload as a GCS notification (Concept A).

Google Pub/Sub delivers the push like this:

```json
{
  "message": {
    "data": "<base64-encoded payload>",
    "messageId": "unique-message-id",
    "publishTime": "2026-07-02T12:00:00.000Z"
  },
  "subscription": "projects/ndsdatawarehouse/subscriptions/..."
}
```

### 6.1 Concept A — GCS object notification (Layer A)

This is the **default path for large exports**. `message.data` is **not** your full export file — it only says *which file* was created or updated in GCS.

The **decoded** content of `message.data` must look like this:

```json
{
  "kind": "storage#object",
  "name": "{your-team-path}/{your-export-file}.json",
  "bucket": "ndsdata-video-auto-processing",
  "contentType": "application/json"
}
```

**About `name`:** This is the **full object path your team chose** when uploading to GCS. Ingestify downloads whatever path is in this field.

| Field | Required | Description |
|-------|----------|-------------|
| `name` | **Yes** | Full object path inside the bucket (must end with `.json`) |
| `bucket` | **Yes** | Bucket name |
| `kind` | Recommended | Use `storage#object` |
| `contentType` | Recommended | `application/json` |

**Do not** wrap the Pub/Sub envelope inside `message.data` again (double wrapping).

---

### 6.2 Concept B — Full JSON export in `message.data` (Layer B inline)

For smaller exports, you may publish the **complete export document** as the decoded `message.data` (same schema as the GCS file in Section 6.3). Ingestify ingests it **without** downloading from GCS.

**Minimum shape** (must include at least one trajectory):

```json
{
  "transaction": {
    "transaction_id": "488305cb-9687-4dd8-8b6b-56b9c93a1535",
    "location_id": "077",
    "project_id": "26-040010"
  },
  "trajectories": [
    {
      "transaction_id": "488305cb-9687-4dd8-8b6b-56b9c93a1535",
      "trajectory_id": "78a1df3d-b67f-45bc-be99-b927c019cb8a"
    }
  ]
}
```

`chunks` is optional. Use the same full schema as Section 7 when possible.

**Postman / local replay:** Base64-encode the export JSON and set it as `message.data` in the push envelope (same as Concept A, but the inner JSON is the export, not a GCS notification).

---

### 6.3 Size limits (Concept B only)

| Limit | Value | Notes |
|-------|-------|-------|
| Google Pub/Sub hard cap | **10 MB** | Platform maximum per message |
| Ingestify default max | **7 MB** | `GCS_PUBSUB_DIRECT_JSON_MAX_MB` (safe operating limit) |
| ~18k trajectories | ~5 MB | Comfortable inline size |
| ~25k trajectories | ~7 MB | Aggressive but within default |
| ~38k trajectories | ~10 MB | Theoretical Pub/Sub max — not recommended |
| ~200k trajectories | ~53 MB | **Must use Concept A (GCS upload)** |

If an inline message exceeds the configured max, Ingestify returns **200 OK** with `json_inline_skipped` (acknowledged, not retried) and a reason to use GCS for large exports.

**Environment variables:**

| Variable | Default | Description |
|----------|---------|-------------|
| `GCS_PUBSUB_DIRECT_JSON_ENABLED` | `true` | Set `false` to disable Concept B |
| `GCS_PUBSUB_DIRECT_JSON_MAX_MB` | `7` | Max decoded `message.data` size for inline exports |

---

### 6.4 JSON export file schema (GCS file or inline `message.data`)

> **Schema source:** This format comes from the **external dev team's JSON export schema** (studio results export). Ingestify validates against this structure before writing to PostgreSQL.

**Top-level structure:**

```json
{
  "transaction": { ... },
  "chunks": [ ... ],
  "trajectories": [ ... ]
}
```

#### `transaction` object

| Field | Required | Description |
|-------|----------|-------------|
| `transaction_id` | **Yes** | Export session ID (UUID recommended) |
| `location_id` | **Yes** | Location identifier (comma-separated OK; first value is used) |
| `project_id` | **Yes** | Project identifier |
| `instance_id` | Optional | Instance identifier |
| `storage_path` | Optional | Source workflow path |
| `export_type` | Optional | e.g. `raw` |
| `export_version` | Optional | e.g. `v1` |
| `created_at` | Optional | Export creation timestamp |
| `survey_start` | Optional | Survey start time |
| `survey_end` | Optional | Survey end time |
| `duration_hours` | Optional | Survey duration |
| `received_at` | Optional | When export was received |
| `source_service_account_email` | Optional | Source service account |
| `chunk_count` | Optional | Number of chunks |
| `status` | Optional | e.g. `stored` |

#### `chunks` array — optional

| Field | Required | Description |
|-------|----------|-------------|
| `transaction_id` | Yes (if chunk present) | Same as parent transaction |
| `chunk_index` | Optional | Chunk sequence (default `0`) |
| `object_count` | Optional | Number of objects in chunk |
| `payload_sha256` | Optional | SHA-256 hash of chunk payload |
| `received_at` | Optional | Chunk receive timestamp |

May be empty `[]` or omitted.

#### `trajectories` array — required

| Field | Required | Description |
|-------|----------|-------------|
| **Array** | **Yes** | At least **1** trajectory object |
| `transaction_id` | Yes (per item) | Same as parent transaction |
| `trajectory_id` | Yes (per item) | Unique trajectory ID |
| `class_code` | Optional | Vehicle class code (e.g. `FHWA2`) |
| `entry_time` | Optional | Entry timestamp |
| `exit_time` | Optional | Exit timestamp |
| `speed` | Optional | Speed value |
| `entry_code` | Optional | Entry direction code |
| `exit_code` | Optional | Exit direction code |
| `chunk_index` | Optional | Related chunk index |

---

## 7. Full sample JSON export file

Below is a **complete sample** based on the dev team schema. A copy is also saved at `docs/samples/gcs-json-export-sample.json`.

```json
{
  "transaction": {
    "transaction_id": "488305cb-9687-4dd8-8b6b-56b9c93a1535",
    "instance_id": "f71cce5f-baf3-5940-92fb-58edcdaa1144",
    "location_id": "test",
    "project_id": "test",
    "storage_path": "/home/lapin/projects/nds-traffic-analyzer/workflow/2026-04-14-app-crash",
    "export_type": "raw",
    "export_version": "v1",
    "created_at": "2026-06-11T11:02:43.997Z",
    "survey_start": "2026-04-12T16:20:01Z",
    "survey_end": "2026-04-12T16:50:01Z",
    "duration_hours": "0.500",
    "received_at": "2026-06-11T11:04:23.73933Z",
    "source_service_account_email": "traffic-viewer-cloud@videoprocessing-359714.iam.gserviceaccount.com",
    "chunk_count": "1",
    "status": "stored"
  },
  "chunks": [
    {
      "transaction_id": "488305cb-9687-4dd8-8b6b-56b9c93a1535",
      "chunk_index": 0,
      "object_count": 139,
      "payload_sha256": "65c8c3bb059452f0b2586108b5b73774f394ccc878c843a5b06eef4e44e36c94",
      "received_at": "2026-06-11T11:04:23.73933Z"
    }
  ],
  "trajectories": [
    {
      "transaction_id": "488305cb-9687-4dd8-8b6b-56b9c93a1535",
      "trajectory_id": "78a1df3d-b67f-45bc-be99-b927c019cb8a",
      "class_code": "FHWA3",
      "entry_time": "2026-04-12T16:20:02.68Z",
      "exit_time": "2026-04-12T16:20:03.2Z",
      "speed": 0.0,
      "entry_code": "W",
      "exit_code": "E",
      "chunk_index": 0
    },
    {
      "transaction_id": "488305cb-9687-4dd8-8b6b-56b9c93a1535",
      "trajectory_id": "40a07fb8-2c5e-41d2-8651-06148b43b1be",
      "class_code": "FHWA2",
      "entry_time": "2026-04-12T16:20:04.88Z",
      "exit_time": "2026-04-12T16:20:05.44Z",
      "speed": 0.0,
      "entry_code": "W",
      "exit_code": "E",
      "chunk_index": 0
    }
  ]
}
```

### GCS notification sample (inside Pub/Sub `message.data`)

Use the **actual path** where your team uploaded the file. Example only — replace with your real path:

```json
{
  "kind": "storage#object",
  "name": "your-prefix/project-a/location-1/exports/export_2026-07-09.json",
  "bucket": "ndsdata-video-auto-processing",
  "contentType": "application/json"
}
```

---

## 8. What happens after we receive a message

| Step | What happens |
|------|----------------|
| 1 | Pub/Sub POSTs to our endpoint with JWT authentication |
| 2 | We decode `message.data` → read `bucket` and `name` |
| 3 | If file is not `.json` → ignored or handled by another file type handler |
| 4 | We download the JSON file from GCS |
| 5 | We validate the export schema |
| 6 | If same export received again | **Appended** as new ingest (new internal trans_id) |
| 7 | If valid | Rows written to `dim_job_trans`, `tbl_job_trans`, `tbl_trans_object` |
| 8 | We return **200 OK** so Pub/Sub does not retry |

---

## 9. Common mistakes to avoid

| Mistake | Result |
|---------|--------|
| Sending full export JSON in Pub/Sub `message.data` | Validation error |
| Double-wrapping Pub/Sub envelope inside `message.data` | Validation error |
| File path in notification but file missing in GCS | Download fails |
| Missing `transaction_id`, `project_id`, or `location_id` | Invalid export / not ingested |
| Empty `trajectories` array | Invalid export / not ingested |
| Non-`.json` file path | Ignored for JSON export ingest |
| Opening push URL in a browser (GET) | `405 Method Not Allowed` — expected; use POST only |

---

## 10. Checklist before go-live

- [ ] JSON export files upload to the correct GCS bucket
- [ ] Upload path/prefix agreed and documented with NDS (Section 5.1)
- [ ] Pub/Sub notifications fire for your team's upload location
- [ ] File paths end with `.json`
- [ ] `transaction`, `location_id`, `project_id`, and at least one `trajectory` are present
- [ ] JSON structure matches the dev team export schema (see Section 7 sample)
- [ ] Pub/Sub topic publishes GCS notifications (not raw export bodies)
- [ ] Push subscription points to `https://pubsub.one-nds.net/api/gcs-events/pubsub/push`
- [ ] Health check returns `200 OK`: `/api/gcs-events/health`

---

## 11. Who to contact

For GCP topic, subscription, bucket access, or firewall issues — contact **NDS infrastructure / your project lead**.

For JSON schema questions or ingestion errors — contact the **Ingestify / GCS Events development team**.

---

## 12. Quick reference card

```
UPLOAD  →  GCS bucket: ndsdata-video-auto-processing (path is your team's choice)
NOTIFY  →  Pub/Sub topic: ingestify-trj-webhook-topic
PUSH    →  https://pubsub.one-nds.net/api/gcs-events/pubsub/push
FILE    →  Any .json path; must match transaction + trajectories schema
RESULT  →  Data appended to PostgreSQL on each valid ingest
```
