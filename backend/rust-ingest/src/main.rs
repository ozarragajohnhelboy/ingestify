//! Ingest worker — the long-running Rust helper Python talks to.
//!
//! How to picture it (if you are new to Rust):
//! - This program starts once and stays alive.
//! - Python sends one JSON job per line on stdin.
//! - We do the work, then print one JSON result per line on stdout.
//!
//! Two job kinds (see `job.rs`):
//! - `trj`      → download TRJ from GCS, decode it, write all tables
//! - `row_copy` → Python already built the rows; we only COPY them to Postgres
//!
//! Keeping one process alive (instead of starting a new one per file) is the
//! main speed win: DB connection + GCS client are reused across jobs.

mod deliverable;
mod gcs;
mod job;
mod pg_copy;
mod rows;
mod trj;

use std::collections::HashMap;
use std::sync::Arc;

use chrono::Utc;
use gcs::GcsClient;
use job::{
    DeliverableCopyJob, IngestJob, IngestResult, RawCopyObject, RawCopyParent,
    RawDelivJobTrans, RawDelivObject, RowCopyJob, TrjJob,
};
use rows::{DelivJobTransRow, DelivTransObjectRow, JobTransRow, TransObjectRow};
use serde_json::json;
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
use tokio_postgres::Client;
use uuid::Uuid;

struct WorkerState {
    store: Option<(String, Arc<GcsClient>)>,
    pg: Option<(String, Client)>,
    vehicle_type_map: Option<HashMap<String, Uuid>>,
}

impl WorkerState {
    fn new() -> Self {
        Self {
            store: None,
            pg: None,
            vehicle_type_map: None,
        }
    }

    fn store_for(&mut self, bucket: &str) -> anyhow::Result<Arc<GcsClient>> {
        if let Some((cached_bucket, store)) = &self.store {
            if cached_bucket == bucket {
                return Ok(store.clone());
            }
        }
        let store = Arc::new(gcs::build_store(bucket)?);
        self.store = Some((bucket.to_string(), store.clone()));
        Ok(store)
    }

    async fn pg_for(&mut self, database_url: &str, schema: &str) -> anyhow::Result<&Client> {
        let needs_reconnect = match &self.pg {
            Some((cached_url, client)) => cached_url != database_url || client.is_closed(),
            None => true,
        };
        if needs_reconnect {
            let client = pg_copy::connect(database_url, schema).await?;
            self.vehicle_type_map = None; // reload against the (possibly new) connection
            self.pg = Some((database_url.to_string(), client));
        }
        Ok(&self.pg.as_ref().unwrap().1)
    }

    async fn vehicle_type_map(&mut self, database_url: &str, schema: &str) -> anyhow::Result<HashMap<String, Uuid>> {
        self.pg_for(database_url, schema).await?;
        if let Some(map) = &self.vehicle_type_map {
            return Ok(map.clone());
        }
        let client = &self.pg.as_ref().unwrap().1;
        let map = pg_copy::load_vehicle_type_map(client).await.unwrap_or_default();
        self.vehicle_type_map = Some(map.clone());
        Ok(map)
    }
}

/// Share CPU cores fairly across all worker processes.
///
/// Python starts N helpers. Each helper also has an internal thread pool
/// (rayon) for TRJ decode. Without this, every helper would try to use *all*
/// cores and they would fight each other. So we divide cores by N.
fn configure_rayon_pool() {
    let total_workers: usize = std::env::var("RUST_INGEST_TOTAL_WORKERS")
        .ok()
        .and_then(|v| v.parse().ok())
        .filter(|&n| n > 0)
        .unwrap_or(1);
    let cores = std::thread::available_parallelism().map(|n| n.get()).unwrap_or(1);
    let threads = (cores / total_workers).max(1);
    let _ = rayon::ThreadPoolBuilder::new().num_threads(threads).build_global();
}

#[tokio::main(flavor = "multi_thread")]
async fn main() -> anyhow::Result<()> {
    configure_rayon_pool();
    let stdin = tokio::io::stdin();
    let mut lines = BufReader::new(stdin).lines();
    let mut stdout = tokio::io::stdout();
    let mut state = WorkerState::new();

    while let Some(line) = lines.next_line().await? {
        if line.trim().is_empty() {
            continue;
        }
        let result = run_job(&mut state, &line).await;
        let mut out = serde_json::to_string(&result).unwrap_or_else(|_| {
            r#"{"status":"error","reason":"failed to serialize result"}"#.to_string()
        });
        out.push('\n');
        stdout.write_all(out.as_bytes()).await?;
        stdout.flush().await?;
    }
    Ok(())
}

async fn run_job(state: &mut WorkerState, line: &str) -> IngestResult {
    let job: IngestJob = match serde_json::from_str(line) {
        Ok(job) => job,
        Err(err) => return IngestResult::error(format!("invalid job input: {err}")),
    };
    match job {
        IngestJob::Trj(job) => run_trj_job(state, job).await,
        IngestJob::RowCopy(job) => run_row_copy_job(state, job).await,
        IngestJob::DeliverableCopy(job) => run_deliverable_copy_job(state, job).await,
        IngestJob::DeliverableExtract(job) => deliverable::run_deliverable_extract(job).await,
    }
}

async fn run_trj_job(state: &mut WorkerState, job: TrjJob) -> IngestResult {
    let trans_id = match Uuid::parse_str(&job.trans_id) {
        Ok(id) => id,
        Err(err) => return IngestResult::error(format!("invalid trans_id: {err}")),
    };
    let parent_trans_id = match parse_optional_uuid(&job.parent_trans_id) {
        Ok(v) => v,
        Err(err) => return IngestResult::error(err),
    };
    let proj_id = match parse_optional_uuid(&job.proj_id) {
        Ok(v) => v,
        Err(err) => return IngestResult::error(err),
    };
    let loc_id = match parse_optional_uuid(&job.loc_id) {
        Ok(v) => v,
        Err(err) => return IngestResult::error(err),
    };
    let mut loc_ids_by_zone: HashMap<String, Option<Uuid>> = HashMap::new();
    for (zone_index, raw) in &job.loc_ids_by_zone {
        match parse_optional_uuid(raw) {
            Ok(v) => {
                loc_ids_by_zone.insert(zone_index.clone(), v);
            }
            Err(err) => return IngestResult::error(err),
        }
    }

    let raw_bytes = if let Some(path) = job.raw_path.as_deref().filter(|p| !p.is_empty()) {
        match tokio::fs::read(path).await {
            Ok(bytes) => bytes,
            Err(err) => return IngestResult::error(format!("local TRJ read failed ({path}): {err:#}")),
        }
    } else if !job.object_name.is_empty() {
        let store = match state.store_for(&job.bucket) {
            Ok(store) => store,
            Err(err) => return IngestResult::error(format!("GCS client init failed: {err:#}")),
        };
        match gcs::fetch_object(&store, &job.object_name).await {
            Ok(bytes) => bytes.to_vec(),
            Err(err) => return IngestResult::error(format!("GCS fetch failed: {err:#}")),
        }
    } else {
        return IngestResult::error("missing raw_path or object_name");
    };
    if raw_bytes.is_empty() {
        return IngestResult::unsupported("empty file");
    }

    let vehicle_type_map = match state.vehicle_type_map(&job.database_url, &job.db_schema).await {
        Ok(map) => map,
        Err(err) => return IngestResult::error(format!("Postgres connect failed: {err:#}")),
    };

    let parsed = match trj::parse_structured_trj(
        &raw_bytes,
        &job.filename,
        trans_id,
        loc_id,
        &loc_ids_by_zone,
        &vehicle_type_map,
        &job.created_by,
    ) {
        Ok(Some(parsed)) => parsed,
        Ok(None) => return IngestResult::unsupported("payload is not structured-CBOR TRJ"),
        Err(err) => return IngestResult::error(format!("TRJ decode failed: {err:#}")),
    };

    let mut header_payload = json!({
        "status": "downloaded",
        "file_size_bytes": parsed.file_size_bytes,
        "trajectory_count": parsed.trajectory_count,
        "file_hash": parsed.file_hash,
        "detected_format": "structured_trj",
    });
    if let (Some(map), Some(code)) = (header_payload.as_object_mut(), &job.project_code) {
        map.insert("project_code".to_string(), json!(code));
        map.insert("project_name".to_string(), json!(code));
    }

    let header = rows::DimJobTransRow {
        trans_id,
        parent_trans_id,
        trans_type: "source_file".to_string(),
        proj_id,
        source: "trj".to_string(),
        capture_date: trj::parse_capture_date(&job.filename),
        file_name: job.filename.clone(),
        parsing_method: "trj_upload_form_v1".to_string(),
        parse_date: Utc::now(),
        payload: header_payload,
        created_by: job.created_by.clone(),
    };

    let job_rows = parsed.job_rows.len() as u32;
    let object_rows = parsed.object_rows.len() as u32;

    // Ensure the connection is live (reconnects if needed), then take a
    // mutable borrow for the COPY transaction below.
    if let Err(err) = state.pg_for(&job.database_url, &job.db_schema).await {
        return IngestResult::error(format!("Postgres connect failed: {err:#}"));
    }
    let client = &mut state.pg.as_mut().expect("connection just ensured live").1;
    if let Err(err) =
        pg_copy::write_file_batch(client, &job.db_schema, &header, &parsed.job_rows, &parsed.object_rows).await
    {
        return IngestResult::error(format!("Postgres COPY failed: {err:#}"));
    }

    IngestResult::Ok {
        trans_id: job.trans_id,
        header_rows: 1,
        job_rows,
        object_rows,
        confidence: None,
        extractor_id: None,
        dataset: None,
        engine: None,
    }
}

async fn run_deliverable_copy_job(state: &mut WorkerState, job: DeliverableCopyJob) -> IngestResult {
    if job.job_trans.is_empty() && job.objects.is_empty() {
        return IngestResult::unsupported("no deliverable rows");
    }

    let mut job_rows = Vec::with_capacity(job.job_trans.len());
    for raw in &job.job_trans {
        match build_deliv_job_trans(raw) {
            Ok(row) => job_rows.push(row),
            Err(err) => return IngestResult::error(err),
        }
    }

    let mut object_rows = Vec::with_capacity(job.objects.len());
    for raw in &job.objects {
        match build_deliv_object(raw) {
            Ok(row) => object_rows.push(row),
            Err(err) => return IngestResult::error(err),
        }
    }

    if let Err(err) = state.pg_for(&job.database_url, &job.db_schema).await {
        return IngestResult::error(format!("Postgres connect failed: {err:#}"));
    }
    let client = &mut state.pg.as_mut().expect("connection just ensured live").1;
    if let Err(err) = pg_copy::write_deliverable_facts(client, &job.db_schema, &job_rows, &object_rows).await {
        return IngestResult::error(format!("Postgres COPY failed: {err:#}"));
    }

    let trans_id = job
        .job_trans
        .first()
        .map(|row| row.trans_id.clone())
        .unwrap_or_else(|| "deliverable".into());

    IngestResult::Ok {
        trans_id,
        header_rows: 0,
        job_rows: job_rows.len() as u32,
        object_rows: object_rows.len() as u32,
        confidence: None,
        extractor_id: None,
        dataset: None,
        engine: None,
    }
}

fn build_deliv_job_trans(raw: &RawDelivJobTrans) -> Result<DelivJobTransRow, String> {
    let job_txn_id =
        Uuid::parse_str(&raw.job_txn_id).map_err(|err| format!("invalid job_txn_id '{}': {err}", raw.job_txn_id))?;
    let trans_id =
        Uuid::parse_str(&raw.trans_id).map_err(|err| format!("invalid trans_id '{}': {err}", raw.trans_id))?;
    let loc_id = parse_optional_uuid(&raw.loc_id)?;
    let interval_start = match &raw.interval_start {
        Some(v) if !v.is_empty() => Some(parse_iso_datetime_utc(v)?),
        _ => None,
    };
    Ok(DelivJobTransRow {
        job_txn_id,
        trans_id,
        loc_id,
        interval_start,
        payload: raw.payload.clone(),
        created_by: raw.created_by.clone(),
    })
}

fn build_deliv_object(raw: &RawDelivObject) -> Result<DelivTransObjectRow, String> {
    let trans_obj_id = Uuid::parse_str(&raw.trans_obj_id)
        .map_err(|err| format!("invalid trans_obj_id '{}': {err}", raw.trans_obj_id))?;
    let job_txn_id =
        Uuid::parse_str(&raw.job_txn_id).map_err(|err| format!("invalid job_txn_id '{}': {err}", raw.job_txn_id))?;
    let vehicle_type_id = parse_optional_uuid(&raw.vehicle_type_id)?;
    Ok(DelivTransObjectRow {
        trans_obj_id,
        job_txn_id,
        entry_name: raw.entry_name.clone(),
        exit_name: raw.exit_name.clone(),
        movement: raw.movement.clone(),
        vehicle_type_id,
        count_value: raw.count_value,
        speed: raw.speed,
    })
}

fn parse_iso_datetime_utc(value: &str) -> Result<chrono::DateTime<Utc>, String> {
    if let Ok(dt) = chrono::DateTime::parse_from_rfc3339(value) {
        return Ok(dt.with_timezone(&Utc));
    }
    let naive = chrono::NaiveDateTime::parse_from_str(value, "%Y-%m-%dT%H:%M:%S%.f")
        .or_else(|_| chrono::NaiveDateTime::parse_from_str(value, "%Y-%m-%d %H:%M:%S%.f"))
        .map_err(|err| format!("invalid interval_start '{value}': {err}"))?;
    Ok(naive.and_utc())
}

async fn run_row_copy_job(state: &mut WorkerState, job: RowCopyJob) -> IngestResult {
    if job.rows.is_empty() {
        return IngestResult::unsupported("no rows");
    }
    let trans_id = match Uuid::parse_str(&job.trans_id) {
        Ok(id) => id,
        Err(err) => return IngestResult::error(format!("invalid trans_id: {err}")),
    };

    let mut job_rows = Vec::with_capacity(job.rows.len());
    let mut object_rows = Vec::with_capacity(job.rows.len());
    for raw in &job.rows {
        match build_copy_parent(raw, trans_id) {
            Ok((job_row, objects)) => {
                job_rows.push(job_row);
                object_rows.extend(objects);
            }
            Err(err) => return IngestResult::error(err),
        }
    }

    if let Err(err) = state.pg_for(&job.database_url, &job.db_schema).await {
        return IngestResult::error(format!("Postgres connect failed: {err:#}"));
    }
    let client = &mut state.pg.as_mut().expect("connection just ensured live").1;
    if let Err(err) = pg_copy::write_job_object_rows(client, &job.db_schema, &job_rows, &object_rows).await {
        return IngestResult::error(format!("Postgres COPY failed: {err:#}"));
    }

    IngestResult::Ok {
        trans_id: job.trans_id,
        header_rows: 0,
        job_rows: job_rows.len() as u32,
        object_rows: object_rows.len() as u32,
        confidence: None,
        extractor_id: None,
        dataset: None,
        engine: None,
    }
}

fn build_copy_parent(raw: &RawCopyParent, fallback_trans_id: Uuid) -> Result<(JobTransRow, Vec<TransObjectRow>), String> {
    if raw.objects.is_empty() {
        return Err(format!("row {} has no objects", raw.id));
    }
    let trans_id = match &raw.trans_id {
        Some(value) if !value.is_empty() => {
            Uuid::parse_str(value).map_err(|err| format!("invalid row trans_id '{value}': {err}"))?
        }
        _ => fallback_trans_id,
    };
    let job_txn_id = Uuid::parse_str(&raw.id).map_err(|err| format!("invalid row id '{}': {err}", raw.id))?;
    let loc_id = match &raw.loc_id {
        Some(v) if !v.is_empty() => {
            Some(Uuid::parse_str(v).map_err(|err| format!("invalid loc_id '{v}': {err}"))?)
        }
        _ => None,
    };
    let interval_start = match &raw.interval_start {
        Some(v) if !v.is_empty() => Some(parse_iso_naive_datetime(v)?),
        _ => None,
    };

    let job_row = JobTransRow {
        job_txn_id,
        trans_id,
        loc_id,
        zone_index: raw.zone_index,
        trajectory_index: raw.trajectory_index,
        sequence_index: raw.sequence_index,
        start_frame: raw.start_frame,
        end_frame: raw.end_frame,
        lane: raw.lane,
        track_points_count: raw.track_points_count,
        wheel_records_count: raw.wheel_records_count,
        interval_start,
        payload: raw.payload.clone(),
        created_by: raw.created_by.clone().unwrap_or_default(),
    };

    let mut objects = Vec::with_capacity(raw.objects.len());
    for obj in &raw.objects {
        objects.push(build_copy_object(obj, job_txn_id)?);
    }
    Ok((job_row, objects))
}

fn build_copy_object(raw: &RawCopyObject, job_txn_id: Uuid) -> Result<TransObjectRow, String> {
    let vehicle_type_id = match &raw.vehicle_type_id {
        Some(v) if !v.is_empty() => {
            Some(Uuid::parse_str(v).map_err(|err| format!("invalid vehicle_type_id '{v}': {err}"))?)
        }
        _ => None,
    };
    Ok(TransObjectRow {
        trans_obj_id: Uuid::new_v4(),
        job_txn_id,
        entry_name: raw.entry_name.clone(),
        exit_name: raw.exit_name.clone(),
        movement: raw.movement.clone(),
        confidence_value: raw.confidence_value,
        types: raw.types.clone(),
        vehicle_type_id,
        count_value: raw.count_value,
        speed: raw.speed,
    })
}

fn parse_iso_naive_datetime(value: &str) -> Result<chrono::NaiveDateTime, String> {
    if let Ok(dt) = chrono::DateTime::parse_from_rfc3339(value) {
        return Ok(dt.naive_utc());
    }
    chrono::NaiveDateTime::parse_from_str(value, "%Y-%m-%dT%H:%M:%S%.f")
        .or_else(|_| chrono::NaiveDateTime::parse_from_str(value, "%Y-%m-%d %H:%M:%S%.f"))
        .map_err(|err| format!("invalid interval_start '{value}': {err}"))
}

fn parse_optional_uuid(value: &Option<String>) -> Result<Option<Uuid>, String> {
    match value {
        None => Ok(None),
        Some(raw) if raw.is_empty() => Ok(None),
        Some(raw) => Uuid::parse_str(raw)
            .map(Some)
            .map_err(|err| format!("invalid UUID '{raw}': {err}")),
    }
}

#[cfg(test)]
mod copy_parent_tests {
    use super::*;
    use crate::job::{RawCopyObject, RawCopyParent};

    fn sample_parent(trans_id: Option<&str>) -> RawCopyParent {
        RawCopyParent {
            id: "33333333-3333-3333-3333-333333333333".into(),
            trans_id: trans_id.map(str::to_string),
            loc_id: None,
            zone_index: None,
            trajectory_index: None,
            sequence_index: Some(0),
            start_frame: None,
            end_frame: None,
            lane: None,
            track_points_count: None,
            wheel_records_count: None,
            interval_start: None,
            payload: None,
            created_by: None,
            objects: vec![RawCopyObject {
                entry_name: None,
                exit_name: None,
                movement: Some("NT".into()),
                confidence_value: None,
                types: Some("car".into()),
                vehicle_type_id: None,
                count_value: Some(1),
                speed: None,
            }],
        }
    }

    #[test]
    fn prefers_row_trans_id() {
        let fallback = Uuid::parse_str("11111111-1111-1111-1111-111111111111").unwrap();
        let row_id = "22222222-2222-2222-2222-222222222222";
        let (job_row, _) = build_copy_parent(&sample_parent(Some(row_id)), fallback).unwrap();
        assert_eq!(job_row.trans_id, Uuid::parse_str(row_id).unwrap());
    }

    #[test]
    fn falls_back_to_job_trans_id() {
        let fallback = Uuid::parse_str("11111111-1111-1111-1111-111111111111").unwrap();
        let (job_row, _) = build_copy_parent(&sample_parent(None), fallback).unwrap();
        assert_eq!(job_row.trans_id, fallback);
    }
}
