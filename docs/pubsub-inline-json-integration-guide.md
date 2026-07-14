# Ingestify — Pub/Sub JSON Export Integration

**For:** C Vision  
**Topic:** `projects/ndsdatawarehouse/topics/ingestify-trj-webhook-topic`  
**Endpoint:** `https://pubsub.one-nds.net/api/gcs-events/pubsub/push` *(configured by NDS — Pub/Sub pushes here)*

---

## 1. Purpose

This integration allows C Vision to send trajectory JSON export data directly to NDS through Google Cloud Pub/Sub.

When C Vision publishes a JSON export to the agreed Pub/Sub topic, Ingestify receives the message, validates the payload, and saves the data to PostgreSQL. The export is written to `dim_job_trans` (transaction header), `tbl_job_trans` (trajectory records), and `tbl_trans_object` (per-object details).

C Vision publishes the **complete JSON export document** as the Pub/Sub message payload. The full export is delivered inside `message.data` — no separate file upload step is needed on the C Vision side.

---

## 2. Flow

```mermaid
flowchart LR
    A["C Vision\nJSON export"] --> B["Google Pub/Sub\nTopic"]
    B --> C["Ingestify\npubsub/push"]
    C --> D["Decode\nmessage.data"]
    D --> E["Validate\nJSON"]
    E --> F["PostgreSQL\nsave data"]
    F --> G["200 OK"]
```

1. **C Vision publishes the export** — The complete JSON export is published to the agreed Pub/Sub topic. The document is sent inside `message.data` as base64.
2. **Pub/Sub pushes to Ingestify** — Google Pub/Sub delivers the message via HTTPS push to `https://pubsub.one-nds.net/api/gcs-events/pubsub/push`.
3. **Decode `message.data`** — Ingestify receives the push envelope and decodes `message.data` from base64 to raw JSON.
4. **Validate the JSON** — Ingestify checks the export against the expected schema (`transaction`, `trajectories`, and required fields).
5. **Save to PostgreSQL** — Valid data is mapped and written to `dim_job_trans`, `tbl_job_trans`, and `tbl_trans_object`.
6. **Return `200 OK`** — Ingestify acknowledges successful processing so Pub/Sub does not retry the message.

---

## 3. Pub/Sub message format

C Vision publishes the JSON export to the topic. Pub/Sub wraps it in a push envelope when delivering to Ingestify.

**What C Vision publishes** — the JSON export document (Section 4), encoded as the message payload.

**Push envelope** (what Ingestify receives — for reference only):

```json
{
  "message": {
    "data": "<base64-encoded JSON export>",
    "messageId": "unique-id"
  },
  "subscription": "..."
}
```

---

## 4. JSON export payload

This is the schema we accept — same format provided by C Vision:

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
    }
  ]
}
```

### Required fields

| Object | Required |
|--------|----------|
| `transaction` | `transaction_id`, `project_id`, `location_id` |
| `trajectories` | At least 1 item; each needs `transaction_id`, `trajectory_id` |
| `chunks` | Optional |

### Chunked export (multiple messages)

Add to `transaction`:

```json
"chunk_index": 0,
"total_chunks": 3
```

Use the same `transaction_id` across all messages. Each message contains only a subset of `trajectories`.
