//! Decode structured TRJ files (CBOR) into DB rows.
//!
//! "Structured TRJ" means a CBOR map with a `zones` array — the common case.
//! Other TRJ shapes return `None` so Python can handle them.
//!
//! Goal: same rows Python would build in `trj_parser.py` / `upload_mappers.py`.

use std::collections::HashMap;

use anyhow::Result;
use chrono::{Duration, NaiveDateTime, Timelike};
use ciborium::value::Value as Cbor;
use rayon::prelude::*;
use regex::Regex;
use sha2::{Digest, Sha256};
use uuid::Uuid;

use crate::rows::{JobTransRow, TransObjectRow};

const FPS: f64 = 25.0;

pub struct ParsedTrj {
    pub file_hash: String,
    pub file_size_bytes: i64,
    pub trajectory_count: usize,
    pub job_rows: Vec<JobTransRow>,
    pub object_rows: Vec<TransObjectRow>,
}

/// Returns `Ok(None)` (not `Err`) when the payload isn't the structured-CBOR
/// format this decoder supports — that's a normal "fall back to Python" case,
/// not a failure.
pub fn parse_structured_trj(
    raw: &[u8],
    filename: &str,
    trans_id: Uuid,
    loc_id: Option<Uuid>,
    loc_ids_by_zone: &HashMap<String, Option<Uuid>>,
    vehicle_type_map: &HashMap<String, Uuid>,
    created_by: &str,
) -> Result<Option<ParsedTrj>> {
    if !looks_like_cbor_map(raw) {
        return Ok(None);
    }

    let value: Cbor = match ciborium::de::from_reader(raw) {
        Ok(v) => v,
        Err(_) => return Ok(None),
    };

    let zones = match get(&value, "zones").and_then(as_array) {
        Some(z) => z,
        None => return Ok(None),
    };

    let file_start = parse_start_datetime_from_filename(filename);

    // Flatten (zone_index, trajectory_index, trajectory) preserving order so
    // sequence_index matches the Python loop, then decode in parallel.
    let mut flattened: Vec<(i32, i32, &Cbor)> = Vec::new();
    for (zone_index, zone) in zones.iter().enumerate() {
        let trajectories = match get(zone, "trajectories").and_then(as_array) {
            Some(t) => t,
            None => return Ok(None),
        };
        for (trajectory_index, trajectory) in trajectories.iter().enumerate() {
            flattened.push((zone_index as i32, trajectory_index as i32, trajectory));
        }
    }

    let decoded: Vec<Result<(JobTransRow, Vec<TransObjectRow>)>> = flattened
        .par_iter()
        .enumerate()
        .map(|(sequence_index, (zone_index, trajectory_index, trajectory))| {
            build_row(
                *zone_index,
                *trajectory_index,
                sequence_index as i32,
                trajectory,
                trans_id,
                loc_id,
                loc_ids_by_zone,
                vehicle_type_map,
                file_start,
                created_by,
            )
        })
        .collect();

    let mut job_rows = Vec::with_capacity(decoded.len());
    let mut object_rows = Vec::with_capacity(decoded.len());
    for item in decoded {
        let (job_row, objects) = item?;
        job_rows.push(job_row);
        object_rows.extend(objects);
    }

    Ok(Some(ParsedTrj {
        file_hash: sha256_hex(raw),
        file_size_bytes: raw.len() as i64,
        trajectory_count: job_rows.len(),
        job_rows,
        object_rows,
    }))
}

fn looks_like_cbor_map(raw: &[u8]) -> bool {
    let stripped = raw.iter().position(|b| !b.is_ascii_whitespace());
    match stripped {
        Some(i) => {
            let b0 = raw[i];
            if b0 == b'{' || b0 == b'[' {
                return false; // JSON-encoded TRJ — not handled here.
            }
            (b0 >> 5) == 5 // CBOR major type 5 = map
        }
        None => false,
    }
}

#[allow(clippy::too_many_arguments)]
fn build_row(
    zone_index: i32,
    trajectory_index: i32,
    sequence_index: i32,
    trajectory: &Cbor,
    trans_id: Uuid,
    default_loc_id: Option<Uuid>,
    loc_ids_by_zone: &HashMap<String, Option<Uuid>>,
    vehicle_type_map: &HashMap<String, Uuid>,
    file_start: Option<NaiveDateTime>,
    created_by: &str,
) -> Result<(JobTransRow, Vec<TransObjectRow>)> {
    let start_frame = get(trajectory, "start_frame").and_then(as_i32);
    let end_frame = get(trajectory, "end_frame").and_then(as_i32);
    let entry_name = get(trajectory, "entry_name").and_then(as_string);
    let exit_name = get(trajectory, "exit_name").and_then(as_string);
    let speed = get(trajectory, "speed").and_then(as_f64);
    let lane = get(trajectory, "lane_idx").and_then(as_i32);
    let types_value = get(trajectory, "types");
    let confs_value = get(trajectory, "confs");

    let track_points_count = get(trajectory, "tracklets").and_then(count_like);
    let wheel_records_count = get(trajectory, "wheels").and_then(count_like);
    let movement = movement_code(entry_name.as_deref(), exit_name.as_deref());
    let interval_start = interval_start(file_start, start_frame, end_frame);
    // Strip keys that already live as real columns — mirrors
    // `trj_publish.py::_clean_job_payload` / `_JOB_TRANS_COLUMN_PAYLOAD_KEYS`.
    let payload_text = clean_job_payload_json(cbor_to_json(trajectory));

    let job_txn_id = Uuid::new_v4();
    let loc_id = loc_ids_by_zone
        .get(&zone_index.to_string())
        .cloned()
        .flatten()
        .or(default_loc_id);

    let job_row = JobTransRow {
        job_txn_id,
        trans_id,
        loc_id,
        zone_index: Some(zone_index),
        trajectory_index: Some(trajectory_index),
        sequence_index: Some(sequence_index),
        start_frame,
        end_frame,
        lane,
        track_points_count,
        wheel_records_count,
        interval_start,
        payload: payload_text,
        created_by: created_by.to_string(),
    };

    // One tbl_trans_object per unique type token — exact parity with
    // `upload_mappers.py::map_trj_parsed_rows` (which used to keep only the
    // first token in an earlier Rust draft and under-wrote object rows).
    let tokens = unique_type_tokens(types_value);
    let confidence_values = confidence_values(confs_value);
    let split_count = tokens.len().max(1);
    let mut object_rows = Vec::with_capacity(split_count);
    if tokens.is_empty() {
        object_rows.push(TransObjectRow {
            trans_obj_id: Uuid::new_v4(),
            job_txn_id,
            entry_name: entry_name.clone(),
            exit_name: exit_name.clone(),
            movement: movement.clone(),
            confidence_value: confidence_values.first().copied(),
            types: None,
            vehicle_type_id: None,
            count_value: Some(1),
            speed,
        });
    } else {
        for (index, token) in tokens.iter().enumerate() {
            object_rows.push(TransObjectRow {
                trans_obj_id: Uuid::new_v4(),
                job_txn_id,
                entry_name: entry_name.clone(),
                exit_name: exit_name.clone(),
                movement: movement.clone(),
                confidence_value: confidence_for_index(&confidence_values, index, tokens.len()),
                types: Some(token.clone()),
                vehicle_type_id: vehicle_type_map.get(&token.to_uppercase()).copied(),
                count_value: Some(1),
                speed,
            });
        }
    }

    Ok((job_row, object_rows))
}

/// Keys already stored as real `tbl_job_trans` / `tbl_trans_object` columns —
/// strip them from the TEXT payload so Rust matches Python's
/// `_JOB_TRANS_COLUMN_PAYLOAD_KEYS` cleaning.
const JOB_TRANS_COLUMN_PAYLOAD_KEYS: &[&str] = &[
    "loc_id",
    "zone_id",
    "proj_id",
    "source_type",
    "zone_index",
    "trajectory_index",
    "sequence_index",
    "start_frame",
    "end_frame",
    "entry_name",
    "exit_name",
    "types",
    "speed",
    "lane",
    "lane_idx",
    "track_points_count",
    "wheel_records_count",
    "confidence_values",
    "confs",
    "interval_start",
    "movement",
    "count_value",
];

fn clean_job_payload_json(value: serde_json::Value) -> Option<String> {
    let cleaned = match value {
        serde_json::Value::Object(mut map) => {
            for key in JOB_TRANS_COLUMN_PAYLOAD_KEYS {
                map.remove(*key);
            }
            if map.is_empty() {
                return None;
            }
            serde_json::Value::Object(map)
        }
        other => other,
    };
    serde_json::to_string(&cleaned).ok()
}

// --- CBOR value helpers -----------------------------------------------------

fn get<'a>(value: &'a Cbor, key: &str) -> Option<&'a Cbor> {
    match value {
        Cbor::Map(entries) => entries.iter().find_map(|(k, v)| {
            if k.as_text() == Some(key) {
                Some(v)
            } else {
                None
            }
        }),
        _ => None,
    }
}

fn as_array(value: &Cbor) -> Option<&Vec<Cbor>> {
    match value {
        Cbor::Array(items) => Some(items),
        _ => None,
    }
}

fn as_i32(value: &Cbor) -> Option<i32> {
    match value {
        Cbor::Integer(i) => i128::from(*i).try_into().ok(),
        Cbor::Float(f) => Some(*f as i32),
        Cbor::Text(s) => s.parse().ok(),
        _ => None,
    }
}

fn as_f64(value: &Cbor) -> Option<f64> {
    match value {
        Cbor::Float(f) => Some(*f),
        Cbor::Integer(i) => Some(i128::from(*i) as f64),
        Cbor::Text(s) => s.parse().ok(),
        _ => None,
    }
}

fn as_string(value: &Cbor) -> Option<String> {
    match value {
        Cbor::Text(s) => Some(s.clone()),
        Cbor::Integer(i) => Some(i128::from(*i).to_string()),
        Cbor::Float(f) => Some(f.to_string()),
        Cbor::Bool(b) => Some(b.to_string()),
        _ => None,
    }
}

fn count_like(value: &Cbor) -> Option<i32> {
    match value {
        Cbor::Array(items) => Some(items.len() as i32),
        other => as_i32(other),
    }
}

/// Mirrors `_decode_cbor_value` in `trj_parse.py`: bytes decode as UTF-8 or
/// become a `<binary:N bytes>` placeholder; CBOR tags keep Python's
/// `{"__cbor_tag__": tag, "__value__": ...}` shape.
fn cbor_to_json(value: &Cbor) -> serde_json::Value {
    match value {
        Cbor::Null => serde_json::Value::Null,
        Cbor::Bool(b) => serde_json::Value::Bool(*b),
        Cbor::Integer(i) => serde_json::json!(i128::from(*i)),
        Cbor::Float(f) => serde_json::json!(f),
        Cbor::Text(s) => serde_json::Value::String(s.clone()),
        Cbor::Bytes(b) => match std::str::from_utf8(b) {
            Ok(s) => serde_json::Value::String(s.to_string()),
            Err(_) => serde_json::Value::String(format!("<binary:{}bytes>", b.len())),
        },
        Cbor::Array(items) => serde_json::Value::Array(items.iter().map(cbor_to_json).collect()),
        Cbor::Map(entries) => {
            let mut map = serde_json::Map::new();
            for (k, v) in entries {
                let key = as_string(k).unwrap_or_else(|| "null".to_string());
                map.insert(key, cbor_to_json(v));
            }
            serde_json::Value::Object(map)
        }
        Cbor::Tag(tag, inner) => {
            let mut map = serde_json::Map::new();
            map.insert("__cbor_tag__".to_string(), serde_json::json!(tag));
            map.insert("__value__".to_string(), cbor_to_json(inner));
            serde_json::Value::Object(map)
        }
        _ => serde_json::Value::Null,
    }
}

// --- Type / confidence splitting (mirrors upload_mappers.py) ---------------

fn unique_type_tokens(value: Option<&Cbor>) -> Vec<String> {
    let mut tokens = Vec::new();
    collect_type_tokens(value, &mut tokens);
    let mut unique = Vec::new();
    for token in tokens {
        if !unique.contains(&token) {
            unique.push(token);
        }
    }
    unique
}

fn collect_type_tokens(value: Option<&Cbor>, out: &mut Vec<String>) {
    let Some(value) = value else { return };
    match value {
        Cbor::Array(items) => {
            for item in items {
                collect_type_tokens(Some(item), out);
            }
        }
        Cbor::Null => {}
        other => {
            if let Some(s) = as_string(other) {
                if !s.trim().is_empty() {
                    out.push(s.trim().to_string());
                }
            }
        }
    }
}

fn confidence_values(value: Option<&Cbor>) -> Vec<f64> {
    let Some(value) = value else { return Vec::new() };
    match value {
        Cbor::Array(items) => items.iter().filter_map(as_f64).collect(),
        other => as_f64(other).into_iter().collect(),
    }
}

fn confidence_for_index(values: &[f64], index: usize, split_count: usize) -> Option<f64> {
    if values.is_empty() {
        return None;
    }
    if split_count == 1 {
        return Some(values[0]);
    }
    if index < values.len() {
        return Some(values[index]);
    }
    if values.len() == 1 {
        return Some(values[0]);
    }
    None
}

// --- Movement / interval helpers (mirrors trj_parse.py) ---------------------

fn movement_code(entry: Option<&str>, exit: Option<&str>) -> Option<String> {
    let entry = entry.unwrap_or("").trim().to_uppercase();
    let exit = exit.unwrap_or("").trim().to_uppercase();
    let code = match (entry.as_str(), exit.as_str()) {
        ("N", "S") => "ST",
        ("S", "N") => "NT",
        ("E", "W") => "WT",
        ("W", "E") => "ET",
        ("N", "E") => "NL",
        ("S", "W") => "SL",
        ("E", "S") => "EL",
        ("W", "N") => "WL",
        ("N", "W") => "NR",
        ("S", "E") => "SR",
        ("E", "N") => "ER",
        ("W", "S") => "WR",
        ("N", "N") => "NU",
        ("S", "S") => "SU",
        ("E", "E") => "EU",
        ("W", "W") => "WU",
        _ => return None,
    };
    Some(code.to_string())
}

/// Public wrapper used for the `dim_job_trans.capture_date` header field —
/// same source-of-truth as the per-row `interval_start` calculation below.
pub fn parse_capture_date(filename: &str) -> Option<NaiveDateTime> {
    parse_start_datetime_from_filename(filename)
}

fn parse_start_datetime_from_filename(filename: &str) -> Option<NaiveDateTime> {
    let re = Regex::new(r"(\d{8})_(\d{6})").ok()?;
    let name = filename.rsplit(['/', '\\']).next().unwrap_or(filename);
    let caps = re.captures(name)?;
    let combined = format!("{}_{}", &caps[1], &caps[2]);
    NaiveDateTime::parse_from_str(&combined, "%Y%m%d_%H%M%S").ok()
}

fn floor_to_15_min(dt: NaiveDateTime) -> NaiveDateTime {
    let floored_minute = (dt.minute() / 15) * 15;
    dt.date()
        .and_hms_opt(dt.hour(), floored_minute, 0)
        .unwrap_or(dt)
}

fn interval_start(
    file_start: Option<NaiveDateTime>,
    start_frame: Option<i32>,
    end_frame: Option<i32>,
) -> Option<NaiveDateTime> {
    let file_start = file_start?;
    let frame = end_frame.or(start_frame)?;
    let seconds = frame as f64 / FPS;
    let shifted = file_start + Duration::milliseconds((seconds * 1000.0).round() as i64);
    Some(floor_to_15_min(shifted))
}

fn sha256_hex(raw: &[u8]) -> String {
    let mut hasher = Sha256::new();
    hasher.update(raw);
    format!("{:x}", hasher.finalize())
}
