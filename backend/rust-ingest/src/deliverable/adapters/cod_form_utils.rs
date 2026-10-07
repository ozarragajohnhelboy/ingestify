//! Shared helpers for CoD / NDS form-style workbook adapters.

use std::collections::HashMap;
use std::path::Path;

use chrono::{Datelike, NaiveDate, NaiveDateTime, NaiveTime};
use once_cell::sync::Lazy;
use regex::Regex;

use crate::deliverable::config_extractor::{parse_time_only, parse_ts, parse_ts_str};
use crate::deliverable::readers::{Cell, TableSheet};

static LOCATION_BRACKET_RE: Lazy<Regex> = Lazy::new(|| Regex::new(r"\[(\d+)\]").unwrap());
static LOCATION_TAIL_RE: Lazy<Regex> =
    Lazy::new(|| Regex::new(r"[_\s-]+(\d{1,3})$").unwrap());
static DASH_LOC_RE: Lazy<Regex> = Lazy::new(|| Regex::new(r"-\s*(\d{1,3})(?!\d)").unwrap());
static PROJECT_CODE_IN_STEM: Lazy<Regex> =
    Lazy::new(|| Regex::new(r"\d{2}-\d{6}(?:-\d{1,4})?").unwrap());
static THREE_DIGIT_IN_STEM: Lazy<Regex> =
    Lazy::new(|| Regex::new(r"(?<!\d)(\d{3})(?!\d)").unwrap());
static LOC_INDEX_FULL_RE: Lazy<Regex> =
    Lazy::new(|| Regex::new(r"(?i)\b\d{2}-\d{6}-(\d{3})\b").unwrap());
static LOC_INDEX_TRAIL_RE: Lazy<Regex> = Lazy::new(|| Regex::new(r"-(\d{3})\b").unwrap());
static LOC_INDEX_DIGITS_RE: Lazy<Regex> = Lazy::new(|| Regex::new(r"\d+").unwrap());

static TMC_MOVEMENT_HEADERS: &[&str] = &[
    "NL", "NT", "NR", "NU", "SL", "ST", "SR", "SU", "EL", "ET", "ER", "EU", "WL", "WT", "WR",
    "WU", "NBL", "NBT", "NBR", "NBU", "SBL", "SBT", "SBR", "SBU", "EBL", "EBT", "EBR", "EBU",
    "WBL", "WBT", "WBR", "WBU",
];

pub fn sheet_matrix_cells(sheet: &TableSheet) -> Vec<Vec<Cell>> {
    let mut out: Vec<Vec<Cell>> = sheet.preamble_rows.clone();
    if !sheet.headers.is_empty() {
        out.push(
            sheet
                .headers
                .iter()
                .map(|h| Cell::String(h.clone()))
                .collect(),
        );
    }
    for raw in &sheet.raw_rows {
        out.push(raw.iter().map(|c| Cell::String(c.clone())).collect());
    }
    out
}

pub fn norm_cell(cell: &Cell) -> String {
    cell.as_string().to_lowercase()
}

pub fn norm_upper(cell: &Cell) -> String {
    cell.as_string().to_uppercase()
}

pub fn matrix_contains_text(matrix: &[Vec<Cell>], needle: &str) -> bool {
    let key = needle.to_lowercase();
    matrix
        .iter()
        .flat_map(|r| r.iter())
        .any(|c| norm_cell(c).contains(&key))
}

pub fn is_in_out_row(cells: &[String]) -> bool {
    let lowered: Vec<String> = cells.iter().map(|c| c.trim().to_lowercase()).collect();
    lowered.iter().any(|c| c == "in") && lowered.iter().any(|c| c == "out")
}

pub fn is_direction_row(row: &[Cell]) -> bool {
    row.iter()
        .map(norm_cell)
        .filter(|c| {
            matches!(
                c.as_str(),
                "northbound" | "southbound" | "eastbound" | "westbound" | "nb" | "sb" | "eb" | "wb"
            )
        })
        .count()
        >= 2
}

pub fn flow_from_header(header: &str) -> Option<&'static str> {
    let h = header.trim().to_lowercase();
    if h == "in" || h.starts_with("in_") {
        Some("IN")
    } else if h == "out" || h.starts_with("out_") {
        Some("OUT")
    } else {
        None
    }
}

pub fn approach_from_direction_label(value: &str) -> Option<&'static str> {
    let text = value.trim().to_lowercase();
    match text.as_str() {
        "northbound" | "nb" => Some("NB"),
        "southbound" | "sb" => Some("SB"),
        "eastbound" | "eb" => Some("EB"),
        "westbound" | "wb" => Some("WB"),
        _ => {
            for (label, code) in [
                ("northbound", "NB"),
                ("southbound", "SB"),
                ("eastbound", "EB"),
                ("westbound", "WB"),
            ] {
                if text.contains(label) {
                    return Some(code);
                }
            }
            None
        }
    }
}

pub fn label_value(matrix: &[Vec<Cell>], labels: &[&str]) -> Option<String> {
    let targets: Vec<String> = labels
        .iter()
        .map(|l| l.to_lowercase().trim_end_matches(':').to_string())
        .collect();
    for row in matrix {
        if row.is_empty() {
            continue;
        }
        let head = norm_cell(&row[0]).trim_end_matches(':').to_string();
        if !targets.iter().any(|t| t == &head) {
            continue;
        }
        for cell in row.iter().skip(1) {
            let text = cell.as_string();
            if !text.is_empty() {
                return Some(text);
            }
        }
    }
    None
}

pub fn study_date_from_matrix(matrix: &[Vec<Cell>]) -> Option<NaiveDate> {
    if let Some(raw) = label_value(matrix, &["date", "study date"]) {
        if let Some(dt) = parse_ts_str(&raw) {
            return Some(dt.date());
        }
    }
    for row in matrix {
        for cell in row {
            if let Some(dt) = parse_ts(cell) {
                if dt.year() > 1971 {
                    return Some(dt.date());
                }
            }
        }
    }
    None
}

pub fn parse_bracket_location_id(value: &str) -> Option<String> {
    let text = value.trim();
    if text.is_empty() {
        return None;
    }
    if let Some(caps) = LOCATION_BRACKET_RE.captures(text) {
        return Some(format!(
            "{:03}",
            caps.get(1).unwrap().as_str().parse::<i64>().unwrap_or(0)
        ));
    }
    parse_location_index(text)
}

pub fn parse_location_index(value: &str) -> Option<String> {
    let raw = value.trim();
    if raw.is_empty() {
        return None;
    }
    if let Some(caps) = LOC_INDEX_FULL_RE.captures(raw) {
        return caps.get(1).map(|m| m.as_str().to_string());
    }
    if let Some(caps) = LOC_INDEX_TRAIL_RE.captures(raw) {
        return caps.get(1).map(|m| m.as_str().to_string());
    }
    if let Some(m) = LOC_INDEX_DIGITS_RE.find(raw) {
        if let Ok(n) = m.as_str().parse::<i64>() {
            return Some(format!("{n:03}"));
        }
    }
    None
}

pub fn location_index_from_filename(filename: &str) -> Option<String> {
    let stem = Path::new(filename).file_stem()?.to_str()?;
    if stem.is_empty() {
        return None;
    }
    if let Some(caps) = LOCATION_BRACKET_RE.captures(stem) {
        return Some(format!(
            "{:03}",
            caps.get(1).unwrap().as_str().parse::<i64>().unwrap_or(0)
        ));
    }
    let dash_matches: Vec<_> = DASH_LOC_RE.captures_iter(stem).collect();
    if let Some(last) = dash_matches.last() {
        return Some(format!(
            "{:03}",
            last.get(1).unwrap().as_str().parse::<i64>().unwrap_or(0)
        ));
    }
    if let Some(caps) = LOCATION_TAIL_RE.captures(stem) {
        return Some(format!(
            "{:03}",
            caps.get(1).unwrap().as_str().parse::<i64>().unwrap_or(0)
        ));
    }
    let project_span = PROJECT_CODE_IN_STEM.find(stem).map(|m| m.range());
    for caps in THREE_DIGIT_IN_STEM.captures_iter(stem) {
        if let Some(span) = &project_span {
            if span.contains(&caps.get(0).unwrap().start()) {
                continue;
            }
        }
        return Some(caps.get(1).unwrap().as_str().to_string());
    }
    None
}

pub fn preamble_label_value(sheet: &TableSheet, labels: &[&str]) -> Option<String> {
    if let Some(v) = label_value(&sheet_matrix_cells(sheet), labels) {
        return Some(v);
    }
    let targets: Vec<String> = labels
        .iter()
        .map(|l| l.to_lowercase().trim_end_matches(':').to_string())
        .collect();
    for row in &sheet.preamble_rows {
        if row.is_empty() {
            continue;
        }
        let head = norm_cell(&row[0]).trim_end_matches(':').to_string();
        if !targets.iter().any(|t| t == &head) {
            continue;
        }
        for cell in row.iter().skip(1) {
            let text = cell.as_string();
            if !text.is_empty() {
                return Some(text);
            }
        }
    }
    None
}

pub fn timestamp_from_row(
    row: &HashMap<String, String>,
    time_col: &str,
    study_date: Option<NaiveDate>,
) -> Option<NaiveDateTime> {
    let raw = row.get(time_col)?;
    let cell = Cell::String(raw.clone());
    if let Some(parsed) = parse_ts(&cell).or_else(|| parse_ts_str(raw)) {
        if parsed.year() <= 1971 {
            if let Some(sd) = study_date {
                return Some(sd.and_time(parsed.time()));
            }
        }
        if parsed.time() == NaiveTime::from_hms_opt(0, 0, 0).unwrap() {
            if let Some(sd) = study_date {
                return Some(sd.and_time(parsed.time()));
            }
        }
        return Some(parsed);
    }
    if let (Some(t), Some(sd)) = (parse_time_only(&cell), study_date) {
        return Some(sd.and_time(t));
    }
    None
}

pub fn timestamp_from_excel_fraction(raw: &Cell, study_date: NaiveDate) -> Option<NaiveDateTime> {
    if let Cell::Time(t) = raw {
        return Some(study_date.and_time(*t));
    }
    if let Cell::DateTime(dt) = raw {
        return Some(*dt);
    }
    let fraction = match raw {
        Cell::Float(f) if (0.0..1.5).contains(f) => Some(*f),
        Cell::Int(i) if (0..2).contains(i) => Some(*i as f64),
        _ => None,
    };
    if let Some(fraction) = fraction {
        if (0.0..1.0).contains(&fraction) {
            let seconds = (fraction * 86400.0).round() as i64;
            return study_date
                .and_hms_opt(0, 0, 0)
                .map(|base| base + chrono::Duration::seconds(seconds));
        }
    }
    if raw.as_string().is_empty() {
        return None;
    }
    if let Some(parsed) = parse_ts(raw) {
        if parsed.time() != NaiveTime::from_hms_opt(0, 0, 0).unwrap() {
            return Some(study_date.and_time(parsed.time()));
        }
        return Some(parsed);
    }
    if let Some(t) = parse_time_only(raw) {
        return Some(study_date.and_time(t));
    }
    None
}

pub fn is_tmc_movement_header_row(row: &[Cell]) -> bool {
    let tokens: std::collections::HashSet<String> = row
        .iter()
        .map(|c| norm_cell(c).to_uppercase())
        .filter(|c| !c.is_empty())
        .collect();
    TMC_MOVEMENT_HEADERS
        .iter()
        .filter(|h| tokens.iter().any(|t| t == *h))
        .count()
        >= 6
}

pub fn vehicle_movement_tokens() -> &'static [&'static str] {
    TMC_MOVEMENT_HEADERS
}
