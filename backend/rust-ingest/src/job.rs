//! Job / result JSON shapes shared with Python.
//!
//! Think of this file as the "API contract":
//! - Python builds a JSON object and sends it as one line.
//! - We parse it into these structs.
//! - We answer with `IngestResult` as one JSON line.
//!
//! `format` chooses the job kind: `"trj"`, `"row_copy"`, or `"deliverable_copy"`.

use serde::{Deserialize, Serialize};
use std::collections::HashMap;

#[derive(Debug, Deserialize)]
#[serde(tag = "format", rename_all = "snake_case")]
pub enum IngestJob {
    /// Download + decode a structured TRJ file, then write DB rows.
    Trj(TrjJob),
    /// Python already built the rows — we only COPY them into Postgres.
    RowCopy(RowCopyJob),
    /// Deliverable tbl_deliv_* facts (Python parsed the workbook).
    DeliverableCopy(DeliverableCopyJob),
    /// Parse deliverable bytes → canonical dataset JSON.
    DeliverableExtract(DeliverableExtractJob),
}

#[derive(Debug, Deserialize)]
pub struct TrjJob {
    pub database_url: String,
    pub db_schema: String,
    #[serde(default)]
    pub bucket: String,
    #[serde(default)]
    pub object_name: String,
    /// When set, read TRJ bytes from this local path instead of GCS.
    #[serde(default)]
    pub raw_path: Option<String>,
    pub filename: String,
    pub trans_id: String,
    pub parent_trans_id: Option<String>,
    pub created_by: String,
    pub loc_id: Option<String>,
    #[serde(default)]
    pub loc_ids_by_zone: HashMap<String, Option<String>>,
    pub proj_id: Option<String>,
    pub project_code: Option<String>,
}

#[derive(Debug, Deserialize)]
pub struct RowCopyJob {
    pub database_url: String,
    pub db_schema: String,
    pub trans_id: String,
    pub rows: Vec<RawCopyParent>,
}

#[derive(Debug, Deserialize)]
pub struct DeliverableExtractJob {
    pub filename: String,
    pub payload_b64: String,
    #[serde(default)]
    pub project_hint: String,
    #[serde(default)]
    pub deliv_type_override: String,
    #[serde(default)]
    pub extractor_hints: Vec<String>,
    #[serde(default)]
    pub python_module: String,
    #[serde(default)]
    pub timeout_seconds: Option<f64>,
}

#[derive(Debug, Deserialize)]
pub struct DeliverableCopyJob {
    pub database_url: String,
    pub db_schema: String,
    #[serde(default)]
    pub job_trans: Vec<RawDelivJobTrans>,
    #[serde(default)]
    pub objects: Vec<RawDelivObject>,
}

#[derive(Debug, Deserialize)]
pub struct RawDelivJobTrans {
    pub job_txn_id: String,
    pub trans_id: String,
    #[serde(default)]
    pub loc_id: Option<String>,
    #[serde(default)]
    pub interval_start: Option<String>,
    #[serde(default)]
    pub payload: Option<String>,
    #[serde(default)]
    pub created_by: Option<String>,
}

#[derive(Debug, Deserialize)]
pub struct RawDelivObject {
    pub trans_obj_id: String,
    pub job_txn_id: String,
    #[serde(default)]
    pub entry_name: Option<String>,
    #[serde(default)]
    pub exit_name: Option<String>,
    #[serde(default)]
    pub movement: Option<String>,
    #[serde(default)]
    pub vehicle_type_id: Option<String>,
    #[serde(default)]
    pub count_value: Option<i32>,
    #[serde(default)]
    pub speed: Option<f64>,
}

/// One parent row (`tbl_job_trans`) plus its child objects (`tbl_trans_object`).
/// BT/MetroCount usually have 1 child; TRJ type-split can have several.
#[derive(Debug, Deserialize)]
pub struct RawCopyParent {
    pub id: String,
    /// Per-row source trans_id. When set, overrides the job-level `trans_id`
    /// so one COPY can cover many BT files in a plot chunk.
    #[serde(default)]
    pub trans_id: Option<String>,
    pub loc_id: Option<String>,
    #[serde(default)]
    pub zone_index: Option<i32>,
    #[serde(default)]
    pub trajectory_index: Option<i32>,
    pub sequence_index: Option<i32>,
    #[serde(default)]
    pub start_frame: Option<i32>,
    #[serde(default)]
    pub end_frame: Option<i32>,
    #[serde(default)]
    pub lane: Option<i32>,
    #[serde(default)]
    pub track_points_count: Option<i32>,
    #[serde(default)]
    pub wheel_records_count: Option<i32>,
    pub interval_start: Option<String>,
    pub payload: Option<String>,
    pub created_by: Option<String>,
    #[serde(default)]
    pub objects: Vec<RawCopyObject>,
}

#[derive(Debug, Deserialize)]
pub struct RawCopyObject {
    pub entry_name: Option<String>,
    pub exit_name: Option<String>,
    pub movement: Option<String>,
    #[serde(default)]
    pub confidence_value: Option<f64>,
    pub types: Option<String>,
    pub vehicle_type_id: Option<String>,
    pub count_value: Option<i32>,
    #[serde(default)]
    pub speed: Option<f64>,
}

#[derive(Debug, Serialize)]
#[serde(tag = "status", rename_all = "snake_case")]
pub enum IngestResult {
    Ok {
        trans_id: String,
        header_rows: u32,
        job_rows: u32,
        object_rows: u32,
        #[serde(skip_serializing_if = "Option::is_none")]
        confidence: Option<f64>,
        #[serde(skip_serializing_if = "Option::is_none")]
        extractor_id: Option<String>,
        #[serde(skip_serializing_if = "Option::is_none")]
        dataset: Option<serde_json::Value>,
        #[serde(skip_serializing_if = "Option::is_none")]
        engine: Option<String>,
    },
    /// "I cannot handle this file/format" — Python may use another path.
    Unsupported {
        reason: String,
    },
    Error {
        reason: String,
    },
}

impl IngestResult {
    pub fn unsupported(reason: impl Into<String>) -> Self {
        IngestResult::Unsupported { reason: reason.into() }
    }

    pub fn error(reason: impl Into<String>) -> Self {
        IngestResult::Error { reason: reason.into() }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn deserializes_trj_job() {
        let raw = r#"{
            "format": "trj",
            "database_url": "postgres://db",
            "db_schema": "public",
            "bucket": "b",
            "object_name": "o.trj",
            "filename": "o.trj",
            "trans_id": "11111111-1111-1111-1111-111111111111",
            "created_by": "tester",
            "loc_ids_by_zone": {"0": "22222222-2222-2222-2222-222222222222"}
        }"#;
        let job: IngestJob = serde_json::from_str(raw).expect("trj job");
        match job {
            IngestJob::Trj(j) => {
                assert_eq!(j.filename, "o.trj");
                assert_eq!(j.db_schema, "public");
                assert_eq!(
                    j.loc_ids_by_zone.get("0").and_then(|v| v.as_deref()),
                    Some("22222222-2222-2222-2222-222222222222")
                );
            }
            other => panic!("expected Trj, got {other:?}"),
        }
    }

    #[test]
    fn deserializes_row_copy_job() {
        let raw = r#"{
            "format": "row_copy",
            "database_url": "postgres://db",
            "db_schema": "public",
            "trans_id": "11111111-1111-1111-1111-111111111111",
            "rows": [{
                "id": "33333333-3333-3333-3333-333333333333",
                "trans_id": "11111111-1111-1111-1111-111111111111",
                "sequence_index": 0,
                "objects": [{"movement": "NT", "types": "car", "count_value": 1}]
            }]
        }"#;
        let job: IngestJob = serde_json::from_str(raw).expect("row_copy job");
        match job {
            IngestJob::RowCopy(j) => {
                assert_eq!(j.rows.len(), 1);
                assert_eq!(
                    j.rows[0].trans_id.as_deref(),
                    Some("11111111-1111-1111-1111-111111111111")
                );
                assert_eq!(j.rows[0].objects.len(), 1);
                assert_eq!(j.rows[0].objects[0].movement.as_deref(), Some("NT"));
            }
            other => panic!("expected RowCopy, got {other:?}"),
        }
    }

    #[test]
    fn serializes_result_variants() {
        let ok = serde_json::to_value(IngestResult::Ok {
            trans_id: "t".into(),
            header_rows: 1,
            job_rows: 2,
            object_rows: 3,
            confidence: None,
            extractor_id: None,
            dataset: None,
            engine: None,
        })
        .unwrap();
        assert_eq!(ok["status"], "ok");
        assert_eq!(ok["job_rows"], 2);

        let unsupported = serde_json::to_value(IngestResult::unsupported("not cbor")).unwrap();
        assert_eq!(unsupported["status"], "unsupported");
        assert_eq!(unsupported["reason"], "not cbor");

        let err = serde_json::to_value(IngestResult::error("boom")).unwrap();
        assert_eq!(err["status"], "error");
        assert_eq!(err["reason"], "boom");
    }
}
