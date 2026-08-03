//! Job / result JSON shapes shared with Python.
//!
//! Think of this file as the "API contract":
//! - Python builds a JSON object and sends it as one line.
//! - We parse it into these structs.
//! - We answer with `IngestResult` as one JSON line.
//!
//! `format` chooses the job kind: `"trj"` or `"row_copy"`.

use serde::{Deserialize, Serialize};
use std::collections::HashMap;

#[derive(Debug, Deserialize)]
#[serde(tag = "format", rename_all = "snake_case")]
pub enum IngestJob {
    /// Download + decode a structured TRJ file, then write DB rows.
    Trj(TrjJob),
    /// Python already built the rows — we only COPY them into Postgres.
    RowCopy(RowCopyJob),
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

/// One parent row (`tbl_job_trans`) plus its child objects (`tbl_trans_object`).
/// BT/MetroCount usually have 1 child; TRJ type-split can have several.
#[derive(Debug, Deserialize)]
pub struct RawCopyParent {
    pub id: String,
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
