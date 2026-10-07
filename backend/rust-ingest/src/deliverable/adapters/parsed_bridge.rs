//! Turn legacy parse_summary rows into `CanonicalDataset` observations.
//! Port of `app/ingest/extractors/adapters/parsed_bridge.py` +
//! `app/count_data/transformers.py` (`_from_parse_rows`, `_expand_counts_row`).

use std::collections::BTreeMap;

use chrono::{Datelike, NaiveDate, NaiveDateTime};
use once_cell::sync::Lazy;
use regex::Regex;
use serde_json::Value;

use crate::deliverable::canonical::{CanonicalDataset, Observation, StudyMetadata};
use crate::deliverable::legacy_parse::ParsedPrn;
use crate::deliverable::lookups::sync_obs_movement;
use crate::deliverable::numeric::parse_decimal;
use crate::deliverable::types::cell_str;

static FHWA_CLASS_RE: Lazy<Regex> =
    Lazy::new(|| Regex::new(r"(?i)^FHWA(\d{1,2})$").unwrap());

fn parse_ts(value: &Value) -> Option<NaiveDateTime> {
    if value.is_null() {
        return None;
    }
    let text = cell_str(value);
    if text.is_empty() {
        return None;
    }
    chrono::NaiveDateTime::parse_from_str(&text, "%Y-%m-%dT%H:%M:%S")
        .ok()
        .or_else(|| {
            chrono::NaiveDateTime::parse_from_str(&text, "%Y-%m-%dT%H:%M:%S%.f").ok()
        })
        .or_else(|| {
            chrono::NaiveDate::parse_from_str(&text, "%Y-%m-%d")
                .ok()
                .and_then(|d| d.and_hms_opt(0, 0, 0))
        })
}

fn timestamp_from_period(period: &Value, base: Option<NaiveDateTime>) -> Option<NaiveDateTime> {
    let key = cell_str(period).to_uppercase();
    if key.is_empty() {
        return None;
    }
    let hour = match key.as_str() {
        "AM" => 8,
        "NOON" | "MD" => 12,
        "PM" => 17,
        _ => return None,
    };
    let day = base
        .map(|b| b.date())
        .unwrap_or_else(|| NaiveDate::from_ymd_opt(2000, 1, 1).unwrap_or(NaiveDate::MIN));
    NaiveDate::from_ymd_opt(day.year(), day.month(), day.day())
        .and_then(|d| d.and_hms_opt(hour, 0, 0))
}

fn row_worksheet(row: &Value, default: Option<&str>) -> Option<String> {
    for key in ["worksheet", "sheet", "sheet_name"] {
        if let Some(v) = row.get(key) {
            let text = cell_str(v);
            if !text.is_empty() {
                return Some(text);
            }
        }
    }
    default.map(str::to_string)
}

fn expand_counts_row(
    row: &Value,
    default_metric: &str,
    default_class: Option<&str>,
    default_worksheet: Option<&str>,
    source_file: Option<&str>,
    default_timestamp: Option<NaiveDateTime>,
) -> Vec<Observation> {
    let ts = parse_ts(row.get("interval").unwrap_or(&Value::Null))
        .or_else(|| parse_ts(row.get("obs_timestamp").unwrap_or(&Value::Null)))
        .or_else(|| {
            timestamp_from_period(
                row.get("period").unwrap_or(&Value::Null),
                default_timestamp,
            )
        });
    let Some(ts) = ts else {
        return Vec::new();
    };
    let worksheet = row_worksheet(row, default_worksheet);
    let mut out = Vec::new();

    if let Some(counts) = row.get("counts").and_then(|v| v.as_object()) {
        for (code, raw) in counts {
            let Some(val) = parse_decimal(raw) else {
                continue;
            };
            let mut obs = Observation::new(ts, default_metric);
            obs.value = Some(val);
            obs.movement = Some(code.to_uppercase());
            obs.direction = obs.movement.clone();
            obs.worksheet = worksheet.clone();
            obs.source_file = source_file.map(str::to_string);
            sync_obs_movement(&mut obs);
            out.push(obs);
        }
        return out;
    }

    if let Some(class_counts) = row.get("class_counts").and_then(|v| v.as_object()) {
        let movement = row
            .get("direction")
            .or_else(|| row.get("movement"))
            .map(cell_str);
        for (code, raw) in class_counts {
            let Some(val) = parse_decimal(raw) else {
                continue;
            };
            let fhwa = FHWA_CLASS_RE
                .captures(&code.to_uppercase())
                .and_then(|c| c.get(1))
                .and_then(|m| m.as_str().parse::<i64>().ok());
            let mut obs = Observation::new(ts, default_metric);
            obs.value = Some(val);
            if let Some(m) = &movement {
                if !m.is_empty() {
                    obs.movement = Some(m.to_uppercase());
                }
            }
            obs.vehicle_class = Some(code.clone());
            obs.fhwa_class_number = fhwa;
            obs.worksheet = worksheet.clone();
            obs.source_file = source_file.map(str::to_string);
            sync_obs_movement(&mut obs);
            out.push(obs);
        }
        return out;
    }

    if let Some(values) = row.get("values").and_then(|v| v.as_object()) {
        let channel = row.get("channel").map(cell_str);
        for (code, raw) in values {
            let Some(val) = parse_decimal(raw) else {
                continue;
            };
            let label = code.to_uppercase();
            let (movement, class_code) = if label == "VOLUME" {
                (
                    channel
                        .as_ref()
                        .filter(|c| !c.is_empty())
                        .map(|c| format!("CH_{c}")),
                    default_class.map(str::to_string),
                )
            } else if label.starts_with("CLASS_") {
                (
                    channel
                        .as_ref()
                        .filter(|c| !c.is_empty())
                        .map(|c| format!("CH_{c}")),
                    Some(label.clone()),
                )
            } else {
                (Some(label.clone()), default_class.map(str::to_string))
            };
            let mut obs = Observation::new(ts, default_metric);
            obs.value = Some(val);
            obs.movement = movement;
            obs.vehicle_class = class_code;
            obs.worksheet = worksheet.clone();
            obs.source_file = source_file.map(str::to_string);
            sync_obs_movement(&mut obs);
            out.push(obs);
        }
        return out;
    }

    let movement = row
        .get("movement")
        .or_else(|| row.get("movement_code"))
        .map(cell_str);
    let raw_count = row
        .get("count")
        .or_else(|| row.get("value"))
        .unwrap_or(&Value::Null);
    if let Some(count) = parse_decimal(raw_count) {
        let class_code = row
            .get("class_code")
            .map(cell_str)
            .filter(|s| !s.is_empty())
            .or_else(|| default_class.map(str::to_string));
        let metric = row
            .get("metric_name")
            .map(cell_str)
            .filter(|s| !s.is_empty())
            .unwrap_or_else(|| default_metric.to_string());
        let mut obs = Observation::new(ts, metric);
        obs.value = Some(count);
        if let Some(m) = movement {
            if !m.is_empty() {
                obs.movement = Some(m.to_uppercase());
            }
        }
        obs.vehicle_class = class_code;
        obs.worksheet = worksheet;
        obs.source_file = source_file.map(str::to_string);
        sync_obs_movement(&mut obs);
        out.push(obs);
    }
    out
}

fn summary_defaults(summary: &Value) -> (Option<String>, Option<String>) {
    let worksheet = summary
        .get("worksheet")
        .or_else(|| summary.get("sheet"))
        .map(cell_str)
        .filter(|s| !s.is_empty());
    let source_file = summary
        .get("source_file")
        .or_else(|| summary.get("filename"))
        .map(cell_str)
        .filter(|s| !s.is_empty());
    (worksheet, source_file)
}

fn observations_from_speed_rows(summary: &Value, default_ts: Option<NaiveDateTime>) -> Vec<Observation> {
    let (default_ws, source_file) = summary_defaults(summary);
    let mut observations = Vec::new();
    let rows = summary.get("rows").and_then(|v| v.as_array());
    let Some(rows) = rows else {
        return observations;
    };
    for row in rows {
        let Some(row) = row.as_object() else {
            continue;
        };
        let row_val = Value::Object(row.clone());
        let ts = parse_ts(row_val.get("interval").unwrap_or(&Value::Null))
            .or_else(|| parse_ts(row_val.get("obs_timestamp").unwrap_or(&Value::Null)));
        let Some(ts) = ts else {
            continue;
        };
        let speed = row_val
            .get("speed")
            .or_else(|| row_val.get("speed_mph"))
            .or_else(|| row_val.get("value"))
            .and_then(parse_decimal);
        let Some(speed) = speed else {
            continue;
        };
        let movement = row_val
            .get("movement")
            .or_else(|| row_val.get("lane"))
            .map(cell_str);
        let class_code = row_val
            .get("class_code")
            .map(cell_str)
            .filter(|s| !s.is_empty())
            .unwrap_or_else(|| "Auto".to_string());
        let mut obs = Observation::new(ts, "Speed Observation");
        obs.value = Some(speed);
        if let Some(m) = movement {
            if !m.is_empty() {
                obs.movement = Some(m);
            }
        }
        obs.vehicle_class = Some(class_code);
        obs.worksheet = row_worksheet(&row_val, default_ws.as_deref());
        obs.source_file = source_file.clone();
        sync_obs_movement(&mut obs);
        observations.push(obs);
    }
    let _ = default_ts;
    observations
}

pub fn observations_from_parse_summary(
    summary: &Value,
    default_ts: Option<NaiveDateTime>,
) -> Vec<Observation> {
    let fmt = cell_str(summary.get("format").unwrap_or(&Value::Null)).to_lowercase();
    if fmt == "xlsx_speed" {
        return observations_from_speed_rows(summary, default_ts);
    }

    let (default_ws, source_file) = summary_defaults(summary);
    let mut default_ts = default_ts;
    if default_ts.is_none() {
        if let Some(period) = summary.get("period") {
            default_ts = timestamp_from_period(period, None);
        }
    }

    let kind = cell_str(summary.get("kind").unwrap_or(&Value::Null)).to_lowercase();
    let is_class_prn = kind == "class" || fmt.ends_with("_class") || fmt.contains("class");
    let (default_metric, default_class): (&str, Option<&str>) =
        if fmt == "xlsx_nyc_peds_masterlist" {
            ("Pedestrian Count", Some("BT-PEDS"))
        } else if is_class_prn {
            ("Class Count", None)
        } else {
            ("Volume Count", None)
        };

    let mut observations = Vec::new();
    let Some(rows) = summary.get("rows").and_then(|v| v.as_array()) else {
        return observations;
    };
    for row in rows {
        if let Some(obj) = row.as_object() {
            observations.extend(expand_counts_row(
                &Value::Object(obj.clone()),
                default_metric,
                default_class,
                default_ws.as_deref(),
                source_file.as_deref(),
                default_ts,
            ));
        }
    }
    observations
}

pub fn canonical_from_parsed_prn(
    parsed: &ParsedPrn,
    filename: &str,
    extractor_id: &str,
    project_hint: Option<&str>,
) -> anyhow::Result<CanonicalDataset> {
    let summary = &parsed.parse_summary;
    let source_file = std::path::Path::new(filename)
        .file_name()
        .and_then(|s| s.to_str())
        .unwrap_or(filename)
        .to_string();

    let meta_obj = summary.get("meta").and_then(|v| v.as_object());
    let station_id = meta_obj
        .and_then(|m| m.get("site_id"))
        .map(cell_str)
        .filter(|s| !s.is_empty());
    let location_on = meta_obj
        .and_then(|m| m.get("site_name"))
        .map(cell_str)
        .filter(|s| !s.is_empty());

    let mut meta = StudyMetadata {
        deliverable_type: parsed.deliv_type_name.clone(),
        project_id: project_hint.map(str::to_string),
        intersection_int_id: None,
        interval_min: Some(parsed.interval_minutes as i64),
        study_date: parsed.study_date,
        station_id,
        location_on,
        source_file: Some(source_file.clone()),
        worksheet: summary
            .get("worksheet")
            .or_else(|| summary.get("sheet"))
            .map(cell_str)
            .filter(|s| !s.is_empty()),
        extras: BTreeMap::new(),
        ..Default::default()
    };

    let observations = observations_from_parse_summary(summary, parsed.study_date);
    if observations.is_empty() {
        anyhow::bail!(
            "{extractor_id}: no observations produced for {source_file} \
             (parsed format={:?})",
            summary.get("format")
        );
    }

    let mut worksheets = std::collections::BTreeSet::new();
    for obs in &observations {
        if let Some(ws) = &obs.worksheet {
            worksheets.insert(ws.clone());
        }
    }
    if worksheets.len() == 1 {
        meta.worksheet = worksheets.iter().next().cloned();
    }
    if !worksheets.is_empty() {
        meta.extras.insert(
            "worksheets".into(),
            Value::Array(
                worksheets
                    .into_iter()
                    .map(Value::String)
                    .collect(),
            ),
        );
    }

    let source_format = cell_str(summary.get("format").unwrap_or(&Value::Null));
    let source_format = if source_format.is_empty() {
        "unknown".to_string()
    } else {
        source_format
    };

    Ok(CanonicalDataset {
        metadata: meta,
        observations,
        source_format,
        extractor_id: extractor_id.to_string(),
        warnings: Vec::new(),
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::deliverable::legacy_parse::parse_fixed_width_prn;

    #[test]
    fn prn_class_expands_to_observations() {
        let sample = "\
000000011394 000000011394 01 0100 111925 2400 111925 0060 02 1 100    24   200\n\
0000 0000 0000 0000 0000 0000 0000 0000 0000 10000000\n\
'                    '                    '\n\
02 13        0001 0002 0003 0004 0005 0006 0007 0008 0009 0010 0011 0012 0013\n\
01 01        0001\n\
00 00\n\
01 01 1 0100 0000 0024 0002 0000 0001 0000 0000 0000 0001 0000 0000 0000 0000\n\
01 01 1 0200 0001 0023 0002 0000 0000 0001 0000 0000 0000 0000 0000 0000 0000\n";
        let parsed = parse_fixed_width_prn("11394E1.PRN", sample.as_bytes()).expect("parse");
        let dataset =
            canonical_from_parsed_prn(&parsed, "11394E1.PRN", "prn_fixed_width", None).unwrap();
        assert!(!dataset.observations.is_empty());
        assert!(dataset
            .observations
            .iter()
            .all(|o| o.metric == "Class Count"));
    }
}
