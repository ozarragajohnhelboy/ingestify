//! Deliverable file extract — native Rust registry with optional Python fallback.

use base64::{engine::general_purpose::STANDARD as BASE64, Engine as _};
use serde_json::{json, Value};

use crate::job::{DeliverableExtractJob, IngestResult};

pub mod adapters;
pub mod canonical;
pub mod config_extractor;
pub mod config_schema;
pub mod legacy_parse;
pub mod lookups;
pub mod numeric;
pub mod readers;
pub mod registry;
pub mod types;
pub mod upload_safety;

mod python_extract;

/// Run the native deliverable extractor pipeline.
pub async fn run_deliverable_extract(job: DeliverableExtractJob) -> IngestResult {
    match try_native_extract(&job) {
        Ok(Some(result)) => result,
        Ok(None) => {
            if python_extract::allow_python_fallback() {
                match python_extract::extract_via_python(&job) {
                    Ok(result) => result,
                    Err(reason) => IngestResult::error(reason),
                }
            } else {
                IngestResult::unsupported(
                    "no native deliverable extractor matched; enable RUST_DELIVERABLE_ALLOW_PYTHON=1 for Python parity",
                )
            }
        }
        Err(reason) => IngestResult::error(reason),
    }
}

fn try_native_extract(job: &DeliverableExtractJob) -> Result<Option<IngestResult>, String> {
    let payload = BASE64
        .decode(job.payload_b64.as_bytes())
        .map_err(|e| format!("payload base64 decode failed: {e}"))?;
    let mut workbook = readers::read_any(&job.filename, &payload)
        .map_err(|e| format!("read workbook: {e:#}"))?;
    workbook.payload = Some(payload);

    let project_hint = if job.project_hint.is_empty() {
        None
    } else {
        Some(job.project_hint.as_str())
    };
    let registry = registry::Registry::global();
    let hints = job.extractor_hints.clone();
    let Some((dataset, confidence, extractor_id)) =
        registry.detect_and_extract(&workbook, project_hint, &hints)
    else {
        return Ok(None);
    };

    let mut dataset = dataset;
    let override_str = job.deliv_type_override.trim();
    if !override_str.is_empty() {
        let extractor = registry.get(&extractor_id);
        let static_type = extractor.map(|e| e.deliverable_type()).unwrap_or("");
        if override_str != static_type {
            dataset.metadata.deliverable_type = override_str.to_string();
        }
    }

    let object_rows = dataset.observations.len() as u32;
    let dataset_value = serde_json::to_value(&dataset).unwrap_or(Value::Null);
    Ok(Some(IngestResult::Ok {
        trans_id: extractor_id.clone(),
        header_rows: 0,
        job_rows: 0,
        object_rows,
        confidence: Some(confidence),
        extractor_id: Some(extractor_id),
        dataset: Some(dataset_value),
        engine: Some("rust_native".into()),
    }))
}

#[allow(dead_code)]
pub fn deliverable_ok_payload(
    dataset: Value,
    confidence: f64,
    extractor_id: &str,
    engine: &str,
) -> Value {
    json!({
        "status": "ok",
        "confidence": confidence,
        "extractor_id": extractor_id,
        "engine": engine,
        "dataset": dataset,
    })
}
