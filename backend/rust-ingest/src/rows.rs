//! Shared row shapes we write to Postgres.
//!
//! These match the Python dataclasses in
//! `app/trj/ingestify/copy_models.py` (same columns for TRJ, BT, MetroCount).

use chrono::{DateTime, NaiveDateTime, Utc};
use uuid::Uuid;

/// One header row in `dim_job_trans` (file-level metadata).
pub struct DimJobTransRow {
    pub trans_id: Uuid,
    pub parent_trans_id: Option<Uuid>,
    pub trans_type: String,
    pub proj_id: Option<Uuid>,
    pub source: String,
    pub capture_date: Option<NaiveDateTime>,
    pub file_name: String,
    pub parsing_method: String,
    pub parse_date: DateTime<Utc>,
    pub payload: serde_json::Value,
    pub created_by: String,
}

/// One fact row in `tbl_job_trans`.
pub struct JobTransRow {
    pub job_txn_id: Uuid,
    pub trans_id: Uuid,
    pub loc_id: Option<Uuid>,
    /// Set for TRJ; usually `None` for BT/MetroCount.
    pub zone_index: Option<i32>,
    pub trajectory_index: Option<i32>,
    pub sequence_index: Option<i32>,
    pub start_frame: Option<i32>,
    pub end_frame: Option<i32>,
    pub lane: Option<i32>,
    pub track_points_count: Option<i32>,
    pub wheel_records_count: Option<i32>,
    pub interval_start: Option<NaiveDateTime>,
    pub payload: Option<String>,
    pub created_by: String,
}

/// One child row in `tbl_trans_object` (movement / type / count).
pub struct TransObjectRow {
    pub trans_obj_id: Uuid,
    pub job_txn_id: Uuid,
    pub entry_name: Option<String>,
    pub exit_name: Option<String>,
    pub movement: Option<String>,
    pub confidence_value: Option<f64>,
    pub types: Option<String>,
    pub vehicle_type_id: Option<Uuid>,
    pub count_value: Option<i32>,
    pub speed: Option<f64>,
}

/// One interval row in `tbl_deliv_job_trans`.
pub struct DelivJobTransRow {
    pub job_txn_id: Uuid,
    pub trans_id: Uuid,
    pub loc_id: Option<Uuid>,
    pub interval_start: Option<DateTime<Utc>>,
    pub payload: Option<String>,
    pub created_by: Option<String>,
}

/// One fact row in `tbl_deliv_object`.
pub struct DelivTransObjectRow {
    pub trans_obj_id: Uuid,
    pub job_txn_id: Uuid,
    pub entry_name: Option<String>,
    pub exit_name: Option<String>,
    pub movement: Option<String>,
    pub vehicle_type_id: Option<Uuid>,
    pub count_value: Option<i32>,
    pub speed: Option<f64>,
}
