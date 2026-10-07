//! NDS ALG ped / crosswalk-bike sheets: NORTH LEG + EB/WB column layout.
//!
//! Mirror of `app/ingest/extractors/adapters/nds_crosswalk.py` — triggers as a
//! per-sheet fallback for `nds_tmc` workbooks when the standard wide-TMC parse
//! produces no observations on this sheet (Peds/Bikes "Special" contracts).

use std::collections::HashMap;

use chrono::{Datelike, NaiveDate, NaiveDateTime, NaiveTime};
use once_cell::sync::Lazy;
use regex::Regex;

use crate::deliverable::canonical::{Observation, StudyMetadata};
use crate::deliverable::config_extractor::{
    parse_time_only, parse_ts, study_date_from_preamble,
};
use crate::deliverable::lookups::sync_obs_movement;
use crate::deliverable::numeric::{is_present_obs_value, parse_decimal};
use crate::deliverable::types::cell_to_value;
use crate::deliverable::readers::{Cell, TableSheet};

static LEG_RE: Lazy<Regex> =
    Lazy::new(|| Regex::new(r"(?i)^(NORTH|SOUTH|EAST|WEST)\s+LEG(?:\s+(\d+))?$").unwrap());
static SCRAMBLE_RE: Lazy<Regex> = Lazy::new(|| Regex::new(r"(?i)^SCRAMBLE").unwrap());

static DIR_TOKENS: Lazy<HashMap<&'static str, &'static str>> = Lazy::new(|| {
    [("EB", "EB"), ("WB", "WB"), ("NB", "NB"), ("SB", "SB")]
        .into_iter()
        .collect()
});

static STOP_ROW_PREFIXES: &[&str] =
    &["TOTAL VOLUMES", "APPROACH %", "PEAK HR", "HEADERS"];

static LEG_DIR_TO_PED: Lazy<HashMap<(&'static str, &'static str), &'static str>> = Lazy::new(|| {
    [
        (("NORTH", "EB"), "NEB"),
        (("NORTH", "WB"), "NWB"),
        (("SOUTH", "EB"), "SEB"),
        (("SOUTH", "WB"), "SWB"),
        (("EAST", "NB"), "ENB"),
        (("EAST", "SB"), "ESB"),
        (("WEST", "NB"), "WNB"),
        (("WEST", "SB"), "WSB"),
    ]
    .into_iter()
    .collect()
});

fn cells(row: &[Cell]) -> Vec<String> {
    row.iter().map(|c| c.as_string()).collect()
}

fn norm_upper(cell: &Cell) -> String {
    cell.as_string().trim().to_uppercase()
}

fn sheet_matrix(sheet: &TableSheet) -> Vec<Vec<Cell>> {
    let mut matrix: Vec<Vec<Cell>> = sheet.preamble_rows.clone();
    if !sheet.headers.is_empty() {
        matrix.push(
            sheet
                .headers
                .iter()
                .map(|h| Cell::String(h.clone()))
                .collect(),
        );
    }
    for row in &sheet.raw_rows {
        matrix.push(
            row.iter()
                .map(|v| {
                    if v.is_empty() {
                        Cell::Empty
                    } else {
                        Cell::String(v.clone())
                    }
                })
                .collect(),
        );
    }
    matrix
}

fn is_leg_header_row(row: &[Cell]) -> bool {
    cells(row)
        .iter()
        .filter(|c| LEG_RE.is_match(c) || SCRAMBLE_RE.is_match(c))
        .count()
        >= 2
}

fn is_dir_header_row(row: &[Cell]) -> bool {
    row.iter()
        .map(norm_upper)
        .filter(|c| DIR_TOKENS.contains_key(c.as_str()))
        .count()
        >= 4
}

fn is_stop_row(row: &[Cell]) -> bool {
    let first = row.first().map(norm_upper).unwrap_or_default();
    STOP_ROW_PREFIXES.iter().any(|p| first.starts_with(p))
}

fn leg_base(label: &str) -> (Option<String>, Option<String>) {
    let text = label.trim();
    if let Some(caps) = LEG_RE.captures(text) {
        let cardinal = caps.get(1).unwrap().as_str().to_uppercase();
        let suffix = caps.get(2).map(|m| m.as_str().to_string());
        return (Some(cardinal), suffix);
    }
    if SCRAMBLE_RE.is_match(text) {
        return (Some("SCRAMBLE".to_string()), Some(text.to_string()));
    }
    (None, None)
}

fn movement_for(leg_label: &str, direction: &str) -> (Option<String>, Option<String>) {
    let (cardinal, suffix) = leg_base(leg_label);
    let Some(cardinal) = cardinal else {
        return (None, None);
    };
    let direction_u = direction.trim().to_uppercase();
    if !DIR_TOKENS.contains_key(direction_u.as_str()) {
        return (None, None);
    }
    if cardinal == "SCRAMBLE" {
        return (
            Some(format!("SCRAMBLE-{direction_u}")),
            Some(
                suffix
                    .unwrap_or_else(|| leg_label.trim().to_string())
                    .trim()
                    .to_string(),
            ),
        );
    }
    let key: (&str, &str) = (cardinal.as_str(), direction_u.as_str());
    let Some(code) = LEG_DIR_TO_PED.get(&key) else {
        return (None, None);
    };
    if let Some(s) = suffix {
        return (
            Some((*code).to_string()),
            Some(format!("{cardinal} LEG {s}")),
        );
    }
    (Some((*code).to_string()), None)
}

fn forward_fill_legs(leg_row: &[Cell]) -> Vec<Option<String>> {
    let mut filled: Vec<Option<String>> = Vec::with_capacity(leg_row.len());
    let mut last: Option<String> = None;
    for cell in leg_row {
        let text = cell.as_string();
        if !text.is_empty() && (LEG_RE.is_match(&text) || SCRAMBLE_RE.is_match(&text)) {
            last = Some(text);
        }
        filled.push(last.clone());
    }
    filled
}

fn column_map(leg_row: &[Cell], dir_row: &[Cell]) -> Vec<(usize, String, Option<String>)> {
    let legs = forward_fill_legs(leg_row);
    let width = legs.len().max(dir_row.len());
    let mut mapped: Vec<(usize, String, Option<String>)> = Vec::new();
    for idx in 1..width {
        let Some(Some(leg)) = legs.get(idx) else {
            continue;
        };
        let dir = dir_row.get(idx).map(|c| c.as_string()).unwrap_or_default();
        let (movement, segment) = movement_for(leg, &dir);
        if let Some(m) = movement {
            mapped.push((idx, m, segment));
        }
    }
    mapped
}

fn study_date_from_matrix(matrix: &[Vec<Cell>], sheet: &TableSheet) -> Option<NaiveDate> {
    if let Some(sd) = study_date_from_preamble(sheet) {
        return Some(sd);
    }
    for row in matrix.iter().take(40) {
        for (idx, cell) in row.iter().enumerate() {
            let label = norm_upper(cell);
            let label = label.trim_end_matches(':');
            if label == "DATE" {
                for value in row.iter().skip(idx + 1) {
                    if let Some(parsed) = parse_ts(value) {
                        if parsed.year() > 1971 {
                            return Some(parsed.date());
                        }
                    }
                }
            }
        }
        for cell in row {
            if let Some(parsed) = parse_ts(cell) {
                if parsed.year() > 1971
                    && parsed.time() == NaiveTime::from_hms_opt(0, 0, 0).unwrap()
                {
                    return Some(parsed.date());
                }
            }
        }
    }
    None
}

fn metric_for_sheet(name: &str) -> &'static str {
    let key = name.to_lowercase();
    if key.contains("bike") {
        "Bike Count"
    } else if key.contains("scooter") {
        "Scooter Count"
    } else if key.contains("other") {
        "Other Count"
    } else {
        "Pedestrian Count"
    }
}

/// Returns `true` when the sheet contains a NORTH LEG + EB/WB layout.
pub fn sheet_has_nds_crosswalk_layout(sheet: &TableSheet) -> bool {
    let matrix = sheet_matrix(sheet);
    for (idx, row) in matrix.iter().enumerate() {
        if !is_leg_header_row(row) {
            continue;
        }
        if matrix.get(idx + 1).map(|r| is_dir_header_row(r)).unwrap_or(false) {
            return true;
        }
    }
    false
}

/// Extract observations from an NDS crosswalk layout sheet.
pub fn extract_nds_crosswalk_sheet(
    sheet: &TableSheet,
    meta: &mut StudyMetadata,
    source_file: &str,
) -> (Vec<Observation>, Vec<String>) {
    if !sheet_has_nds_crosswalk_layout(sheet) {
        return (Vec::new(), Vec::new());
    }
    let matrix = sheet_matrix(sheet);
    let mut study_date = study_date_from_matrix(&matrix, sheet);
    if study_date.is_none() {
        if let Some(dt) = meta.study_date.as_ref() {
            study_date = Some(dt.date());
        }
    }
    let Some(study_date) = study_date else {
        return (
            Vec::new(),
            vec![format!(
                "Sheet '{}': crosswalk layout found but no resolvable study date",
                sheet.name
            )],
        );
    };
    if meta.study_date.is_none() {
        meta.study_date = Some(study_date.and_hms_opt(0, 0, 0).unwrap());
    }
    let metric = metric_for_sheet(&sheet.name);
    let mut observations: Vec<Observation> = Vec::new();

    let mut idx = 0usize;
    while idx < matrix.len() {
        let row = &matrix[idx];
        if !is_leg_header_row(row) {
            idx += 1;
            continue;
        }
        let dir_row_opt = matrix.get(idx + 1);
        let dir_row = match dir_row_opt {
            Some(r) if is_dir_header_row(r) => r,
            _ => {
                idx += 1;
                continue;
            }
        };
        let col_map = column_map(row, dir_row);
        if col_map.is_empty() {
            idx += 2;
            continue;
        }

        let mut data_idx = idx + 2;
        while data_idx < matrix.len() {
            let data_row = &matrix[data_idx];
            if is_leg_header_row(data_row) || is_stop_row(data_row) {
                break;
            }
            if is_dir_header_row(data_row) {
                data_idx += 1;
                continue;
            }
            let first = data_row.first().cloned().unwrap_or(Cell::Empty);
            let Some(t) = parse_time_only(&first) else {
                data_idx += 1;
                continue;
            };
            let ts: NaiveDateTime = study_date.and_time(t);
            for (col_idx, movement, segment) in &col_map {
                let raw = data_row.get(*col_idx).cloned().unwrap_or(Cell::Empty);
                let value = parse_decimal(&cell_to_value(&raw));
                if !is_present_obs_value(&value) {
                    continue;
                }
                if let Some(v) = value {
                    if v.is_sign_negative() {
                        continue;
                    }
                    let mut obs = Observation::new(ts, metric);
                    obs.value = Some(v);
                    obs.movement = Some(movement.clone());
                    obs.segment = segment.clone();
                    obs.worksheet = Some(sheet.name.clone());
                    obs.source_file = Some(source_file.to_string());
                    sync_obs_movement(&mut obs);
                    observations.push(obs);
                }
            }
            data_idx += 1;
        }
        idx = data_idx;
    }

    (observations, Vec::new())
}
