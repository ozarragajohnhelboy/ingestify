//! Mapping schema for configuration-driven extractors.
//! Mirror of `app/ingest/extractors/config_schema.py`.

use serde::Deserialize;
use serde_json::Value;

fn lower_vec(values: &[Value]) -> Vec<String> {
    values
        .iter()
        .filter_map(|v| v.as_str())
        .map(|s| s.trim().to_lowercase())
        .collect()
}

#[derive(Debug, Clone)]
pub struct ColumnMap {
    pub obs_timestamp: Vec<String>,
    pub value: Vec<String>,
    pub metric: Vec<String>,
    pub movement: Vec<String>,
    pub direction: Vec<String>,
    pub vehicle_class: Vec<String>,
    pub lane: Vec<String>,
    pub segment: Vec<String>,

    pub wide_value_columns: Vec<String>,
    pub wide_value_prefixes: Vec<String>,
    pub wide_column_as: String,

    pub project_id: Vec<String>,
    pub station_id: Vec<String>,
    pub intersection_int_id: Vec<String>,
    pub location_on: Vec<String>,
    pub interval_min: Vec<String>,
    pub deliverable_type: Vec<String>,
}

impl Default for ColumnMap {
    fn default() -> Self {
        Self {
            obs_timestamp: vec![
                "obs_timestamp".into(),
                "timestamp".into(),
                "interval".into(),
                "date_time".into(),
                "datetime".into(),
            ],
            value: vec!["value".into(), "count".into(), "volume".into(), "total".into()],
            metric: vec!["metric".into(), "metric_name".into()],
            movement: vec!["movement".into(), "movement_code".into(), "turn".into()],
            direction: vec!["direction".into(), "dir".into(), "approach".into()],
            vehicle_class: vec![
                "class".into(),
                "class_code".into(),
                "vehicle_class".into(),
                "veh_class".into(),
            ],
            lane: vec!["lane".into(), "lane_code".into()],
            segment: vec!["segment".into(), "segment_id".into()],
            wide_value_columns: vec![],
            wide_value_prefixes: vec![],
            wide_column_as: "movement".into(),
            project_id: vec!["project_id".into(), "project".into(), "proj_id".into()],
            station_id: vec!["station_id".into(), "station".into(), "site_id".into()],
            intersection_int_id: vec![
                "intersection_int_id".into(),
                "intid".into(),
                "location_index".into(),
            ],
            location_on: vec![
                "location_on".into(),
                "location".into(),
                "site_name".into(),
            ],
            interval_min: vec!["interval_min".into(), "interval_minutes".into()],
            deliverable_type: vec!["deliverable_type".into(), "type".into()],
        }
    }
}

#[derive(Debug, Deserialize)]
#[serde(default)]
struct RawColumnMap {
    obs_timestamp: Option<Vec<Value>>,
    value: Option<Vec<Value>>,
    metric: Option<Vec<Value>>,
    movement: Option<Vec<Value>>,
    direction: Option<Vec<Value>>,
    vehicle_class: Option<Vec<Value>>,
    lane: Option<Vec<Value>>,
    segment: Option<Vec<Value>>,
    wide_value_columns: Option<Vec<Value>>,
    wide_value_prefixes: Option<Vec<Value>>,
    wide_column_as: Option<String>,
    project_id: Option<Vec<Value>>,
    station_id: Option<Vec<Value>>,
    intersection_int_id: Option<Vec<Value>>,
    location_on: Option<Vec<Value>>,
    interval_min: Option<Vec<Value>>,
    deliverable_type: Option<Vec<Value>>,
}

impl Default for RawColumnMap {
    fn default() -> Self {
        Self {
            obs_timestamp: None,
            value: None,
            metric: None,
            movement: None,
            direction: None,
            vehicle_class: None,
            lane: None,
            segment: None,
            wide_value_columns: None,
            wide_value_prefixes: None,
            wide_column_as: None,
            project_id: None,
            station_id: None,
            intersection_int_id: None,
            location_on: None,
            interval_min: None,
            deliverable_type: None,
        }
    }
}

impl RawColumnMap {
    fn into_column_map(self) -> ColumnMap {
        let def = ColumnMap::default();
        fn maybe(opt: Option<Vec<Value>>, fallback: Vec<String>) -> Vec<String> {
            match opt {
                Some(v) => lower_vec(&v),
                None => fallback,
            }
        }
        ColumnMap {
            obs_timestamp: maybe(self.obs_timestamp, def.obs_timestamp),
            value: maybe(self.value, def.value),
            metric: maybe(self.metric, def.metric),
            movement: maybe(self.movement, def.movement),
            direction: maybe(self.direction, def.direction),
            vehicle_class: maybe(self.vehicle_class, def.vehicle_class),
            lane: maybe(self.lane, def.lane),
            segment: maybe(self.segment, def.segment),
            wide_value_columns: self.wide_value_columns.map(|v| lower_vec(&v)).unwrap_or_default(),
            wide_value_prefixes: self.wide_value_prefixes.map(|v| lower_vec(&v)).unwrap_or_default(),
            wide_column_as: self.wide_column_as.unwrap_or_else(|| "movement".into()),
            project_id: maybe(self.project_id, def.project_id),
            station_id: maybe(self.station_id, def.station_id),
            intersection_int_id: maybe(self.intersection_int_id, def.intersection_int_id),
            location_on: maybe(self.location_on, def.location_on),
            interval_min: maybe(self.interval_min, def.interval_min),
            deliverable_type: maybe(self.deliverable_type, def.deliverable_type),
        }
    }
}

#[derive(Debug, Clone)]
pub struct ExtractorConfig {
    pub id: String,
    pub deliverable_type: String,
    pub priority: i64,
    pub required_headers: Vec<String>,
    pub any_of_headers: Vec<String>,
    pub forbidden_headers: Vec<String>,
    pub default_metric: String,
    pub columns: ColumnMap,
    pub min_confidence: f64,
    pub time_wide: bool,
}

#[derive(Debug, Deserialize)]
struct RawExtractorConfig {
    id: String,
    deliverable_type: String,
    #[serde(default = "default_priority")]
    priority: i64,
    #[serde(default)]
    required_headers: Vec<Value>,
    #[serde(default)]
    any_of_headers: Vec<Value>,
    #[serde(default)]
    forbidden_headers: Vec<Value>,
    #[serde(default)]
    default_metric: Option<String>,
    #[serde(default)]
    columns: RawColumnMap,
    #[serde(default = "default_min_confidence")]
    min_confidence: f64,
    #[serde(default)]
    time_wide: bool,
}

fn default_priority() -> i64 {
    50
}

fn default_min_confidence() -> f64 {
    0.55
}

/// `config_from_dict` in Python — parse a single JSON config file.
pub fn config_from_json_str(src: &str) -> Result<ExtractorConfig, String> {
    let raw: RawExtractorConfig =
        serde_json::from_str(src).map_err(|e| format!("parse config json: {e}"))?;
    let columns = raw.columns.into_column_map();
    Ok(ExtractorConfig {
        id: raw.id,
        deliverable_type: raw.deliverable_type,
        priority: raw.priority,
        required_headers: lower_vec(&raw.required_headers),
        any_of_headers: lower_vec(&raw.any_of_headers),
        forbidden_headers: lower_vec(&raw.forbidden_headers),
        default_metric: raw.default_metric.unwrap_or_else(|| "Volume Count".into()),
        columns,
        min_confidence: raw.min_confidence,
        time_wide: raw.time_wide,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_minimal_config() {
        let raw = r#"{"id":"x","deliverable_type":"T","columns":{}}"#;
        let cfg = config_from_json_str(raw).unwrap();
        assert_eq!(cfg.id, "x");
        assert_eq!(cfg.priority, 50);
        assert!((cfg.min_confidence - 0.55).abs() < 1e-9);
    }

    #[test]
    fn lowers_required_and_any_of() {
        let raw = r#"{
            "id":"x","deliverable_type":"T",
            "required_headers":["NB","Date"],
            "any_of_headers":["NL"]
        }"#;
        let cfg = config_from_json_str(raw).unwrap();
        assert_eq!(cfg.required_headers, vec!["nb", "date"]);
        assert_eq!(cfg.any_of_headers, vec!["nl"]);
    }
}
