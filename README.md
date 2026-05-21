# bt-upload-app
An uploader application for BT’s manual count that directly uploads to GCS and automatically organizes the folder structure. The app also includes validation messages for the folder being uploaded.

## Live operations

- RabbitMQ Management UI: http://localhost:15672
- Queue health API: `GET /api/ops/queue-health` (3 queues: `ingest.txn`, `ingest.db`, `ingest.status`)
- Failed async jobs API: `GET /api/jobs/failed?job_type=upload_plot|trj_ingest|metrocount_process`
- Job status API: `GET /api/jobs/{job_id}`

Set `BACKEND_BASE_URL`, `TRJ_SOURCE_PREFIX`, `TRJ_PROJECT_ID`, and `TRJ_LOCATION_ID` if you want to point the run at a live environment with existing GCS/TRJ data.
