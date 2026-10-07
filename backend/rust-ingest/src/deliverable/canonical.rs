//! Canonical dataset shape — mirrors `app/ingest/model/canonical.py`.
//!
//! Serialized form matches `app/services/canonical_json.canonical_dataset_to_dict`
//! so the Python ingest pipeline can accept Rust output verbatim.

use std::collections::BTreeMap;

use chrono::NaiveDateTime;
use rust_decimal::Decimal;
use serde::Serialize;
use serde_json::Value;

#[derive(Debug, Clone, Default, Serialize)]
pub struct StudyMetadata {
    pub deliverable_type: String,
    pub project_id: Option<String>,
    pub segment_id: Option<String>,
    pub node_id: Option<String>,
    pub station_id: Option<String>,
    pub intersection_int_id: Option<String>,
    pub location_on: Option<String>,
    pub location_from: Option<String>,
    pub location_to: Option<String>,
    pub city: Option<String>,
    pub borough_code: Option<i64>,
    pub fhwa_code: Option<i64>,
    pub control_type: Option<String>,
    #[serde(serialize_with = "ser_decimal_opt")]
    pub latitude: Option<Decimal>,
    #[serde(serialize_with = "ser_decimal_opt")]
    pub longitude: Option<Decimal>,
    pub interval_min: Option<i64>,
    pub machine_number: Option<String>,
    #[serde(serialize_with = "ser_datetime_opt")]
    pub study_date: Option<NaiveDateTime>,
    pub notes: Option<String>,
    pub source_file: Option<String>,
    pub worksheet: Option<String>,
    pub extras: BTreeMap<String, Value>,
}

#[derive(Debug, Clone, Serialize)]
pub struct Observation {
    #[serde(serialize_with = "ser_datetime")]
    pub obs_timestamp: NaiveDateTime,
    pub metric: String,
    #[serde(serialize_with = "ser_decimal_opt")]
    pub value: Option<Decimal>,
    pub movement: Option<String>,
    pub direction: Option<String>,
    pub vehicle_class: Option<String>,
    pub fhwa_class_number: Option<i64>,
    pub lane: Option<String>,
    pub segment: Option<String>,
    pub approach: Option<String>,
    pub entry_name: Option<String>,
    pub exit_name: Option<String>,
    pub worksheet: Option<String>,
    pub source_file: Option<String>,
    pub dimensions: BTreeMap<String, Value>,
}

impl Observation {
    pub fn new(obs_timestamp: NaiveDateTime, metric: impl Into<String>) -> Self {
        Self {
            obs_timestamp,
            metric: metric.into(),
            value: None,
            movement: None,
            direction: None,
            vehicle_class: None,
            fhwa_class_number: None,
            lane: None,
            segment: None,
            approach: None,
            entry_name: None,
            exit_name: None,
            worksheet: None,
            source_file: None,
            dimensions: BTreeMap::new(),
        }
    }
}

#[derive(Debug, Clone, Serialize)]
pub struct CanonicalDataset {
    pub metadata: StudyMetadata,
    pub observations: Vec<Observation>,
    pub source_format: String,
    pub extractor_id: String,
    pub warnings: Vec<String>,
}

fn ser_datetime<S>(value: &NaiveDateTime, s: S) -> Result<S::Ok, S::Error>
where
    S: serde::Serializer,
{
    s.serialize_str(&value.format("%Y-%m-%dT%H:%M:%S%.f").to_string())
}

fn ser_datetime_opt<S>(value: &Option<NaiveDateTime>, s: S) -> Result<S::Ok, S::Error>
where
    S: serde::Serializer,
{
    match value {
        Some(v) => ser_datetime(v, s),
        None => s.serialize_none(),
    }
}

fn ser_decimal_opt<S>(value: &Option<Decimal>, s: S) -> Result<S::Ok, S::Error>
where
    S: serde::Serializer,
{
    match value {
        Some(v) => s.serialize_str(&v.to_string()),
        None => s.serialize_none(),
    }
}
