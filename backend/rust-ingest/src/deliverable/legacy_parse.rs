//! Port of the Python legacy deliverable parsing paths used by the
//! `legacy_parse_adapter` and `prn_fixed_width` adapters.
//!
//! Only the fixed-width PRN path and the shared text-decoding helpers are
//! native. The CSV / MetroCount / XLSX branches of `parse_deliverable_file`
//! remain in Python because they transitively depend on the deliverable
//! loaders (`bt_parse`, `mc_parse`, `deliverable_xlsx_parse`, …) that have
//! not been ported yet. For those, the worker returns `unsupported` and the
//! Python API runs `parse_deliverable_file` in-process.
//!
//! This module exists so the port is self-contained (unit-testable) and so
//! `prn_fixed_width` + `legacy_parse_adapter` matchers can run entirely in
//! Rust (fast, no subprocess) when deciding whether to claim a file.

use std::collections::BTreeMap;

use chrono::{Duration, NaiveDate, NaiveDateTime, NaiveTime};
use once_cell::sync::Lazy;
use regex::Regex;
use serde_json::{json, Map, Value};

/// Equivalent to `app.deliverable.deliverable_parse._PRN_DATA_ROW_RE`.
pub static PRN_DATA_ROW_RE: Lazy<Regex> = Lazy::new(|| {
    Regex::new(r"^\d{2}\s+\d{2}\s+\d\s+\d{4}(?:\s+-?\d{4})+\s*$").expect("valid PRN regex")
});

static MAX_APPENDIX_ROWS: usize = 2000;

/// Decode text payloads the way the Python helper does.
pub fn decode_deliverable_text(payload: &[u8]) -> String {
    if payload.starts_with(b"\xff\xfe") {
        let (text, _, _) = encoding_rs::UTF_16LE.decode(&payload[2..]);
        return text.into_owned();
    }
    if payload.starts_with(b"\xfe\xff") {
        let (text, _, _) = encoding_rs::UTF_16BE.decode(&payload[2..]);
        return text.into_owned();
    }
    if payload.starts_with(b"\xef\xbb\xbf") {
        return String::from_utf8_lossy(&payload[3..]).into_owned();
    }
    if payload.len() >= 2 && payload[1] == 0 {
        let (text, _, had_errors) = encoding_rs::UTF_16LE.decode(payload);
        if !had_errors {
            return text.into_owned();
        }
    }
    if let Ok(text) = std::str::from_utf8(payload) {
        return text.to_string();
    }
    let (text, _, _) = encoding_rs::WINDOWS_1252.decode(payload);
    text.into_owned()
}

/// Parse MMDDYY → naive date.
pub fn parse_prn_date_token(token: &str) -> Option<NaiveDate> {
    let text = token.trim();
    if text.len() != 6 || !text.chars().all(|c| c.is_ascii_digit()) {
        return None;
    }
    NaiveDate::parse_from_str(text, "%m%d%y").ok()
}

/// Parse `HHMM` on a base date; `2400` rolls over.
pub fn parse_prn_hhmm_on_date(base: NaiveDate, hhmm: &str) -> Option<NaiveDateTime> {
    let text = hhmm.trim();
    if text.len() != 4 || !text.chars().all(|c| c.is_ascii_digit()) {
        return None;
    }
    if text == "2400" {
        return Some((base + Duration::days(1)).and_hms_opt(0, 0, 0).unwrap());
    }
    let hour: u32 = text[..2].parse().ok()?;
    let minute: u32 = text[2..].parse().ok()?;
    if hour > 23 || minute > 59 {
        return None;
    }
    NaiveTime::from_hms_opt(hour, minute, 0).map(|t| base.and_time(t))
}

/// Extract FHWA class labels from the first few lines.
pub fn extract_prn_class_labels(lines: &[String]) -> Option<Vec<String>> {
    for line in lines.iter().take(10) {
        let tokens: Vec<&str> = line.split_whitespace().collect();
        if tokens.len() < 5 {
            continue;
        }
        if !tokens
            .iter()
            .all(|t| t.trim_start_matches('-').chars().all(|c| c.is_ascii_digit()))
        {
            continue;
        }
        let count = tokens[1].parse::<i64>().ok()?;
        let labels: Option<Vec<String>> = tokens[2..]
            .iter()
            .map(|t| t.parse::<i64>().ok().map(|n| format!("FHWA{n}")))
            .collect();
        let labels = labels?;
        if count >= 3 && labels.len() as i64 == count {
            return Some(labels);
        }
    }
    None
}

fn truncate_appendix(rows: Vec<Value>) -> (Vec<Value>, bool) {
    if rows.len() <= MAX_APPENDIX_ROWS {
        (rows, false)
    } else {
        (rows.into_iter().take(MAX_APPENDIX_ROWS).collect(), true)
    }
}

fn interval_type_name(minutes: Option<i32>) -> Option<String> {
    minutes.map(|m| match m {
        15 => "15-minute".to_string(),
        60 => "Hourly".to_string(),
        1440 => "Daily".to_string(),
        _ => "Timestamp".to_string(),
    })
}

/// Parsed-deliverable envelope returned by the fixed-width PRN path.
#[derive(Debug, Clone)]
pub struct ParsedPrn {
    pub deliv_type_name: String,
    pub study_date: Option<NaiveDateTime>,
    pub interval: Option<NaiveDateTime>,
    pub interval_minutes: i32,
    pub bin_category: Option<String>,
    pub bin_name: Option<String>,
    pub direction_json: Value,
    pub parse_summary: Value,
}

/// Port of `_parse_fixed_width_prn`.
pub fn parse_fixed_width_prn(filename: &str, payload: &[u8]) -> Option<ParsedPrn> {
    let text = decode_deliverable_text(payload);
    let lines: Vec<String> = text
        .split('\n')
        .map(|l| l.trim_end_matches('\r').trim_end_matches('\n').to_string())
        .filter(|l| !l.trim().is_empty())
        .collect();
    if lines.len() < 2 {
        return None;
    }

    let header_tokens: Vec<String> = lines[0].split_whitespace().map(str::to_string).collect();
    if header_tokens.len() < 8 {
        return None;
    }
    let start_date = parse_prn_date_token(&header_tokens[4])?;
    let mut interval_minutes: i32 = header_tokens[7].parse().unwrap_or(15);
    if interval_minutes <= 0 {
        interval_minutes = 15;
    }

    let class_labels = extract_prn_class_labels(&lines);

    let mut interval_rows: Vec<Value> = Vec::new();
    let mut movement_totals: BTreeMap<String, i64> = BTreeMap::new();
    let mut class_totals: BTreeMap<String, i64> = BTreeMap::new();
    let mut first_interval: Option<NaiveDateTime> = None;
    let mut current_date = start_date;
    let mut previous_end: Option<NaiveDateTime> = None;

    for (source_line_idx, line) in lines.iter().enumerate() {
        let source_line = source_line_idx + 1;
        let stripped = line.trim();
        if !PRN_DATA_ROW_RE.is_match(stripped) {
            continue;
        }
        let tokens: Vec<&str> = stripped.split_whitespace().collect();
        if tokens.len() < 5 {
            continue;
        }
        let Some(values): Option<Vec<i64>> =
            tokens[4..].iter().map(|t| t.parse::<i64>().ok()).collect()
        else {
            continue;
        };
        let Some(mut interval_end) = parse_prn_hhmm_on_date(current_date, tokens[3]) else {
            continue;
        };
        if let Some(prev) = previous_end {
            if interval_end <= prev {
                current_date = current_date + Duration::days(1);
                interval_end = parse_prn_hhmm_on_date(current_date, tokens[3])?;
            }
        }
        previous_end = Some(interval_end);
        let interval_start = interval_end - Duration::minutes(interval_minutes as i64);
        if first_interval.is_none() {
            first_interval = Some(interval_start);
        }

        if let Some(labels) = &class_labels {
            if values.len() == labels.len() {
                let mut class_counts = Map::new();
                for (name, count) in labels.iter().zip(values.iter()) {
                    class_counts.insert(name.clone(), json!(*count));
                    *class_totals.entry(name.clone()).or_insert(0) += *count;
                }
                let direction = tokens[1];
                let row_total: i64 = values.iter().sum();
                *movement_totals.entry(format!("DIR_{direction}")).or_insert(0) += row_total;
                interval_rows.push(json!({
                    "source_line": source_line,
                    "raw_text": stripped,
                    "interval": interval_start.format("%Y-%m-%dT%H:%M:%S").to_string(),
                    "interval_end": interval_end.format("%Y-%m-%dT%H:%M:%S").to_string(),
                    "time_token": tokens[3],
                    "channel": tokens[0],
                    "direction": direction,
                    "lane_code": tokens[2],
                    "class_counts": Value::Object(class_counts),
                    "row_total": row_total,
                }));
                continue;
            }
        }

        if values.len() == 1 || values.len() == 2 {
            let mut counts = Map::new();
            let mut row_total: i64 = 0;
            for (i, v) in values.iter().enumerate() {
                let key = format!("lane_{}", i + 1);
                counts.insert(key.clone(), json!(*v));
                row_total += *v;
                *movement_totals.entry(key.to_uppercase()).or_insert(0) += *v;
            }
            interval_rows.push(json!({
                "source_line": source_line,
                "raw_text": stripped,
                "interval": interval_start.format("%Y-%m-%dT%H:%M:%S").to_string(),
                "interval_end": interval_end.format("%Y-%m-%dT%H:%M:%S").to_string(),
                "time_token": tokens[3],
                "channel": tokens[0],
                "direction": tokens[1],
                "lane_code": tokens[2],
                "counts": Value::Object(counts),
                "row_total": row_total,
            }));
        }
    }

    if interval_rows.is_empty() {
        return None;
    }

    let kind = if class_totals.is_empty() { "volume" } else { "class" };
    let (rows_out, truncated) = truncate_appendix(interval_rows);

    let movements: Vec<Value> = movement_totals
        .iter()
        .map(|(code, total)| json!({"movement": code, "total_count": *total}))
        .collect();
    let movement_count = movements.len();
    let total_volume: i64 = movement_totals.values().sum();
    let direction_json = json!({
        "movements": movements,
        "approaches": [],
        "primary_direction": Value::Null,
        "approach_count": 0,
        "movement_count": movement_count,
        "total_volume": total_volume,
    });

    let bin_name = top_prn_class_bin(&class_totals);
    let header_raw: Vec<Value> = header_tokens.iter().map(|t| json!(t)).collect();
    let mut meta = Map::new();
    meta.insert("source_file".into(), json!(filename));
    meta.insert("site_id".into(), json!(header_tokens[0]));
    if header_tokens.len() > 1 {
        meta.insert("site_name".into(), json!(header_tokens[1]));
    } else {
        meta.insert("site_name".into(), Value::Null);
    }
    meta.insert("header".into(), Value::Array(header_raw));

    let class_totals_json = if class_totals.is_empty() {
        Value::Null
    } else {
        let mut sorted = Map::new();
        for (k, v) in &class_totals {
            sorted.insert(k.clone(), json!(*v));
        }
        Value::Object(sorted)
    };
    let class_labels_json = match &class_labels {
        None => Value::Null,
        Some(labels) => Value::Array(labels.iter().map(|l| json!(l)).collect()),
    };

    let parse_summary = json!({
        "format": format!("prn_fixed_width_{kind}"),
        "kind": kind,
        "meta": Value::Object(meta),
        "interval_type_name": interval_type_name(Some(interval_minutes)),
        "row_count": rows_out.len(),
        "rows": rows_out,
        "rows_truncated": truncated,
        "class_totals": class_totals_json,
        "class_column_labels": class_labels_json,
        "row_schema": prn_row_schema(kind),
    });

    Some(ParsedPrn {
        deliv_type_name: "PRN".to_string(),
        study_date: first_interval,
        interval: first_interval,
        interval_minutes,
        bin_category: if class_totals.is_empty() {
            None
        } else {
            Some("fhwa".into())
        },
        bin_name,
        direction_json,
        parse_summary,
    })
}

fn top_prn_class_bin(class_totals: &BTreeMap<String, i64>) -> Option<String> {
    if class_totals.is_empty() {
        return None;
    }
    let (top_key, _) = class_totals.iter().max_by_key(|(_, v)| **v).expect("non-empty");
    let re = Regex::new(r"^FHWA(\d{1,2})$").unwrap();
    if let Some(cap) = re.captures(&top_key.to_uppercase()) {
        if let Ok(n) = cap[1].parse::<i32>() {
            return Some(format!("FHWA {n}"));
        }
    }
    Some(top_key.clone())
}

fn prn_row_schema(kind: &str) -> Value {
    let mut common = Map::new();
    common.insert("source_line".into(), json!("1-based source line number when captured"));
    common.insert("raw_text".into(), json!("Original PRN source row text when captured"));
    common.insert("interval".into(), json!("ISO timestamp for the normalized interval start"));
    common.insert(
        "interval_end".into(),
        json!("ISO timestamp for the normalized interval end when captured"),
    );
    common.insert("time_token".into(), json!("Original PRN HHMM token when captured"));
    common.insert("channel".into(), json!("PRN channel token when captured"));
    common.insert("direction".into(), json!("PRN direction code when captured"));
    common.insert("lane_code".into(), json!("PRN lane code when captured"));
    common.insert("row_total".into(), json!("Sum of row count fields"));
    if kind == "class" {
        common.insert("class_counts".into(), json!("FHWA class count map"));
    } else {
        common.insert("counts".into(), json!("PRN lane/channel count map"));
    }
    Value::Object(common)
}

/// Heuristic check used by `PrnFixedWidthAdapter` — "does this payload look
/// like a MetroCount/Louisiana PRN?"
pub fn looks_like_fixed_width_prn(filename: &str, payload: &[u8]) -> bool {
    if !filename.to_lowercase().ends_with(".prn") {
        return false;
    }
    let text = decode_deliverable_text(payload);
    let lines: Vec<&str> = text
        .split('\n')
        .map(|l| l.trim_end_matches('\r'))
        .filter(|l| !l.trim().is_empty())
        .collect();
    if lines.len() < 2 {
        return false;
    }
    let header_tokens: Vec<&str> = lines[0].split_whitespace().collect();
    if header_tokens.len() < 8 {
        return false;
    }
    let hits = lines
        .iter()
        .take(120)
        .filter(|l| PRN_DATA_ROW_RE.is_match(l.trim()))
        .count();
    hits >= 2
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_class_prn_header() {
        assert_eq!(
            parse_prn_date_token("010226"),
            Some(NaiveDate::from_ymd_opt(2026, 1, 2).unwrap())
        );
        assert!(parse_prn_date_token("abcdef").is_none());
    }

    #[test]
    fn parses_hhmm_rollover() {
        let base = NaiveDate::from_ymd_opt(2026, 1, 2).unwrap();
        let dt = parse_prn_hhmm_on_date(base, "2400").unwrap();
        assert_eq!(dt.date(), NaiveDate::from_ymd_opt(2026, 1, 3).unwrap());
    }

    #[test]
    fn detects_prn_body() {
        let sample = b"SITE SITENAME CHA DIR LN 010226 00 15\n\
                       3 13 1 2 3 4 5 6 7 8 9 10 11 12 13\n\
                       01 02 1 0015 0001 0002 0003 0004\n\
                       01 02 1 0030 0001 0002 0003 0004\n";
        assert!(looks_like_fixed_width_prn("sample.prn", sample));
    }

    #[test]
    fn decodes_utf16_bom() {
        let text = "hello";
        let mut bytes = vec![0xff, 0xfe];
        for ch in text.encode_utf16() {
            bytes.extend_from_slice(&ch.to_le_bytes());
        }
        assert_eq!(decode_deliverable_text(&bytes), "hello");
    }
}
