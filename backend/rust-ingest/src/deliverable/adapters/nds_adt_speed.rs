//! NDS ADT Speed / Class / Volume template.
//! Port of `app.ingest.extractors.adapters.nds_adt_speed`.

use std::collections::HashSet;

use chrono::{Datelike, NaiveDate, NaiveDateTime, NaiveTime, TimeDelta};
use once_cell::sync::Lazy;
use regex::Regex;
use serde_json::json;

use crate::deliverable::canonical::{CanonicalDataset, Observation, StudyMetadata};
use crate::deliverable::config_extractor::{parse_time_only, parse_ts};
use crate::deliverable::lookups::{is_aggregate_movement_label, movement_token_from_text, sync_obs_movement};
use crate::deliverable::numeric::{is_present_obs_value, parse_decimal_cell};
use crate::deliverable::readers::{Cell, RawWorkbook, TableSheet};
use crate::deliverable::types::DeliverableExtractor;

use super::cod_form_utils::{norm_cell, norm_upper, sheet_matrix_cells};
use super::extract_util::{parse_project_code, source_basename};
use super::nds_average_daily::workbook_is_average_daily_report;

static FIFTEEN_LABEL: Lazy<Regex> = Lazy::new(|| Regex::new(r"(?i)15[\s\-]*minute").unwrap());
static HOURLY_LABEL: Lazy<Regex> = Lazy::new(|| Regex::new(r"(?i)hourly").unwrap());
static HEADER_SUFFIX_RE: Lazy<Regex> = Lazy::new(|| Regex::new(r"_\d+$").unwrap());
static STOP_SPEED_ROW: Lazy<Regex> = Lazy::new(|| {
    Regex::new(
        r"(?i)^(totals?|% of totals?|statistics|peak hour|peak volume|direction|percentiles)\b",
    )
    .unwrap()
});
static AM_PM_STOP_ROW: Lazy<Regex> = Lazy::new(|| {
    Regex::new(r"(?i)^(TOTALS?|SPLIT|DAILY|HOURLY|PEAK|MAX|ROW|PHF|COMBINED|VOLUME STATS)\b")
        .unwrap()
});
static HASH_CLASS_RE: Lazy<Regex> =
    Lazy::new(|| Regex::new(r"(?i)^#\s*(\d{1,2})(?:_\d+)?$").unwrap());
static PROJECT_RE: Lazy<Regex> = Lazy::new(|| {
    Regex::new(r"(?i)(?:[A-Za-z]+)?(\d{2})[_-](\d{6})(?:[_-](\d{1,4}))?").unwrap()
});

const DIR_HEADERS: &[&str] = &[
    "EASTBOUND", "WESTBOUND", "NORTHBOUND", "SOUTHBOUND", "EB", "WB", "NB", "SB",
];
const VOLUME_DIRS: &[&str] = &["NB", "SB", "EB", "WB"];

fn header_token(cell: &Cell) -> String {
    let upper = norm_upper(cell);
    HEADER_SUFFIX_RE.replace(&upper, "").to_string()
}

pub fn is_mph_sheet_name(name: &str) -> bool {
    let text = name.trim().to_uppercase();
    text == "MPH" || text.starts_with("MPH")
}

fn sheet_kind(sheet: &TableSheet) -> Option<&'static str> {
    if is_mph_sheet_name(&sheet.name) {
        return Some("mph");
    }
    let matrix = sheet_matrix_cells(sheet);
    for row in matrix.iter().take(12) {
        let cells: Vec<String> = row
            .iter()
            .map(norm_upper)
            .filter(|c| !c.is_empty())
            .collect();
        if cells.is_empty() {
            continue;
        }
        let head = &cells[0];
        for (label, kind) in [
            ("SPEED", "speed"),
            ("VOLUME", "volume"),
            ("CLASSIFICATION", "class"),
        ] {
            if head == label || head.starts_with(label) {
                return Some(kind);
            }
        }
    }
    let name = sheet.name.to_uppercase();
    if name.starts_with("SPD") || name.contains("SPEED") {
        return Some("speed");
    }
    if name.starts_with("CLS") || name.contains("CLASS") {
        return Some("class");
    }
    if name.starts_with("VOL") || name.contains("VOLUME") {
        return Some("volume");
    }
    None
}

struct MphCols {
    stamp: Option<usize>,
    datetime: Option<usize>,
    time: Option<usize>,
    lane: usize,
    speed: usize,
    date: Option<usize>,
}

struct MphLayout {
    header_idx: usize,
    cols: MphCols,
}

fn col_idx(headers: &[String], names: &[&str]) -> Option<usize> {
    let wanted: HashSet<String> = names.iter().map(|n| n.to_uppercase()).collect();
    headers
        .iter()
        .position(|h| wanted.contains(h))
}

fn find_mph_input_layout(matrix: &[Vec<Cell>]) -> Option<MphLayout> {
    for (idx, row) in matrix.iter().take(40).enumerate() {
        let headers: Vec<String> = row.iter().take(9).map(header_token).collect();
        let lane_col = col_idx(&headers, &["LANE"])?;
        let speed_col = col_idx(&headers, &["SPEED"])?;
        return Some(MphLayout {
            header_idx: idx,
            cols: MphCols {
                stamp: col_idx(&headers, &["TIME STAMP", "TIMESTAMP"]),
                datetime: col_idx(&headers, &["DATE/TIME", "DATETIME", "DATE TIME"]),
                time: col_idx(&headers, &["TIME"]),
                lane: lane_col,
                speed: speed_col,
                date: col_idx(&headers, &["DATE"]),
            },
        });
    }
    None
}

pub fn workbook_has_mph_input(workbook: &RawWorkbook) -> bool {
    for sheet in &workbook.sheets {
        if sheet_kind(sheet) == Some("mph")
            && find_mph_input_layout(&sheet_matrix_cells(sheet)).is_some()
        {
            return true;
        }
    }
    false
}

fn parse_excel_serial(cell: &Cell) -> Option<NaiveDateTime> {
    let serial = match cell {
        Cell::Float(f) => Some(*f),
        Cell::Int(i) => Some(*i as f64),
        _ => cell.as_string().parse::<f64>().ok(),
    }?;
    if serial < 20000.0 || serial > 80000.0 {
        return None;
    }
    let base = NaiveDate::from_ymd_opt(1899, 12, 30)?.and_hms_opt(0, 0, 0)?;
    let whole = serial.trunc() as i64;
    let fraction = serial - whole as f64;
    Some(
        base + TimeDelta::days(whole)
            + TimeDelta::seconds((fraction * 86400.0).round() as i64),
    )
}

fn as_number(cell: &Cell) -> Option<f64> {
    parse_decimal_cell(cell)
        .and_then(|d| d.to_string().parse().ok())
}

fn bin_label(lower: &Cell, upper: &Cell) -> Option<String> {
    let lo = as_number(lower)?;
    let hi = as_number(upper)?;
    let lo_i = lo as i64;
    let hi_i = hi as i64;
    if hi_i >= 99 {
        Some(format!("{lo_i}+"))
    } else {
        Some(format!("{lo_i}-{hi_i}"))
    }
}

fn direction_token(label: &Cell) -> Option<String> {
    let key = norm_upper(label);
    if key.is_empty() || is_aggregate_movement_label(Some(&key)) {
        return None;
    }
    for (from, to) in [
        ("EASTBOUND", "EB"),
        ("WESTBOUND", "WB"),
        ("NORTHBOUND", "NB"),
        ("SOUTHBOUND", "SB"),
        ("EB", "EB"),
        ("WB", "WB"),
        ("NB", "NB"),
        ("SB", "SB"),
    ] {
        if key == from {
            return Some(to.to_string());
        }
    }
    movement_token_from_text(Some(&key))
}

fn is_dir_header(label: &str) -> bool {
    DIR_HEADERS.contains(&label)
}

fn study_date(matrix: &[Vec<Cell>]) -> Option<NaiveDate> {
    for row in matrix.iter().take(20) {
        for (idx, cell) in row.iter().enumerate() {
            if norm_upper(cell).trim_end_matches(':') != "DATE" {
                continue;
            }
            for value in row.iter().skip(idx + 1).take(3) {
                if let Some(dt) = parse_ts(value).or_else(|| parse_excel_serial(value)) {
                    if dt.year() > 1971 {
                        return Some(dt.date());
                    }
                }
            }
        }
    }
    for row in matrix.iter().take(20) {
        for cell in row {
            if let Some(dt) = parse_ts(cell).or_else(|| parse_excel_serial(cell)) {
                if dt.year() > 1971 && dt.time() == NaiveTime::from_hms_opt(0, 0, 0).unwrap() {
                    return Some(dt.date());
                }
            }
        }
    }
    None
}

fn project_from_matrix(
    matrix: &[Vec<Cell>],
    filename: &str,
    project_hint: Option<&str>,
) -> Option<String> {
    let hint = parse_project_code(project_hint).or_else(|| parse_project_code(Some(filename)));
    for row in matrix.iter().take(20) {
        for (idx, cell) in row.iter().enumerate() {
            let label = norm_upper(cell).trim_end_matches(':').to_string();
            if !["PROJECT #", "PROJECT#", "PROJECT ID", "PROJECT"].contains(&label.as_str()) {
                continue;
            }
            for value in row.iter().skip(idx + 1).take(2) {
                let text = norm_cell(value);
                if text.is_empty() {
                    continue;
                }
                let compact = text.replace(' ', "");
                if let Some(caps) = PROJECT_RE.captures(&compact) {
                    let yy = caps.get(1)?.as_str();
                    let body = caps.get(2)?.as_str();
                    let code = format!("{yy}-{body}");
                    if let Some(loc) = caps.get(3) {
                        return parse_project_code(Some(&format!("{code}-{}", loc.as_str())))
                            .or(Some(code));
                    }
                    return parse_project_code(Some(&code)).or(Some(code));
                }
                if let Some(parsed) = parse_project_code(Some(&text)) {
                    if parsed.contains('-') && parsed.len() >= 9 {
                        return Some(parsed);
                    }
                }
            }
        }
    }
    hint
}

fn location_from_matrix(matrix: &[Vec<Cell>]) -> Option<String> {
    for row in matrix.iter().skip(1).take(7) {
        let cells: Vec<String> = row
            .iter()
            .map(|c| norm_cell(c))
            .filter(|s| !s.is_empty())
            .collect();
        if cells.is_empty() {
            continue;
        }
        let head = cells[0].to_uppercase();
        if [
            "SPEED",
            "VOLUME",
            "CLASSIFICATION",
            "PREPARED BY NATIONAL DATA & SURVEYING SERVICES",
        ]
        .iter()
        .any(|s| head == *s)
        {
            continue;
        }
        if head.starts_with("DAY") || head.starts_with("DATE") || head.starts_with("CITY") {
            continue;
        }
        if cells[0].len() >= 8 {
            return Some(cells[0].clone());
        }
    }
    None
}

fn mph_vehicle_timestamp(row: &[Cell], cols: &MphCols) -> Option<NaiveDateTime> {
    if let Some(dt_col) = cols.datetime {
        if dt_col < row.len() {
            if let Some(parsed) = parse_ts(&row[dt_col]).or_else(|| parse_excel_serial(&row[dt_col]))
            {
                if parsed.year() > 1971 {
                    let midnight = NaiveTime::from_hms_opt(0, 0, 0).unwrap();
                    if parsed.time() != midnight || cols.stamp.is_none() {
                        return Some(parsed);
                    }
                }
            }
        }
    }
    if let Some(stamp_col) = cols.stamp {
        if stamp_col < row.len() {
            if let Some(parsed) = parse_excel_serial(&row[stamp_col])
                .or_else(|| parse_ts(&row[stamp_col]))
            {
                if parsed.year() > 1971 {
                    return Some(parsed);
                }
            }
        }
    }
    let mut day: Option<NaiveDate> = None;
    if let Some(date_col) = cols.date {
        if date_col < row.len() {
            if let Some(parsed) = parse_ts(&row[date_col]).or_else(|| parse_excel_serial(&row[date_col]))
            {
                if parsed.year() > 1971 {
                    day = Some(parsed.date());
                }
            }
        }
    }
    let clock = cols
        .time
        .and_then(|c| row.get(c))
        .and_then(parse_time_only);
    if let (Some(d), Some(t)) = (day, clock) {
        return Some(d.and_time(t));
    }
    None
}

fn fill_sheet_meta(
    matrix: &[Vec<Cell>],
    meta: &mut StudyMetadata,
    source_file: &str,
    project_hint: Option<&str>,
) {
    if meta.study_date.is_none() {
        if let Some(d) = study_date(matrix) {
            meta.study_date = d.and_hms_opt(0, 0, 0);
        }
    }
    if meta.project_id.is_none() {
        meta.project_id = project_from_matrix(matrix, source_file, project_hint);
    }
    if meta.location_on.is_none() {
        meta.location_on = location_from_matrix(matrix);
    }
    meta.interval_min = Some(15);
}

fn harvest_metadata_from_sheets(
    sheets: &[TableSheet],
    meta: &mut StudyMetadata,
    source_file: &str,
    project_hint: Option<&str>,
) {
    for sheet in sheets {
        let kind = sheet_kind(sheet);
        if !matches!(kind, Some("speed") | Some("volume") | Some("class")) {
            continue;
        }
        fill_sheet_meta(&sheet_matrix_cells(sheet), meta, source_file, project_hint);
    }
}

fn extract_mph_sheet(
    sheet: &TableSheet,
    meta: &mut StudyMetadata,
    source_file: &str,
    project_hint: Option<&str>,
) -> Vec<Observation> {
    let matrix = sheet_matrix_cells(sheet);
    let Some(layout) = find_mph_input_layout(&matrix) else {
        return Vec::new();
    };
    let cols = &layout.cols;
    if meta.project_id.is_none() {
        meta.project_id =
            parse_project_code(project_hint).or_else(|| parse_project_code(Some(source_file)));
    }
    meta.interval_min = Some(15);

    let mut observations = Vec::new();
    for row in matrix.iter().skip(layout.header_idx + 1) {
        if !row.iter().take(9).any(|c| !norm_cell(c).is_empty()) {
            continue;
        }
        let lane_raw = row.get(cols.lane);
        let direction = lane_raw.and_then(direction_token);
        let speed_raw = row.get(cols.speed);
        let speed_val = speed_raw.and_then(parse_decimal_cell);
        if direction.is_none() || !is_present_obs_value(&speed_val) {
            continue;
        }
        let Some(vehicle_ts) = mph_vehicle_timestamp(row, cols) else {
            continue;
        };
        if meta.study_date.is_none() {
            meta.study_date = vehicle_ts.date().and_hms_opt(0, 0, 0);
        }
        let direction = direction.unwrap();
        let lane_label = lane_raw.map(norm_cell).filter(|s| !s.is_empty());
        let mut obs = Observation::new(vehicle_ts, "Speed Observation");
        obs.value = speed_val;
        obs.direction = Some(direction.clone());
        obs.movement = Some(direction);
        obs.lane = lane_label;
        obs.worksheet = Some(sheet.name.clone());
        obs.source_file = Some(source_file.to_string());
        sync_obs_movement(&mut obs);
        observations.push(obs);
    }
    observations
}

struct SpeedLayout {
    bound_upper_idx: usize,
    columns: Vec<(usize, String, String)>,
}

fn find_speed_layout(matrix: &[Vec<Cell>]) -> Option<SpeedLayout> {
    for (idx, row) in matrix.iter().take(40).enumerate() {
        let cells: Vec<String> = row.iter().map(norm_upper).collect();
        let dir_hits = cells.iter().filter(|c| is_dir_header(c)).count();
        if dir_hits < 1 {
            continue;
        }
        let lower_idx = idx + 1;
        let upper_idx = idx + 2;
        if upper_idx >= matrix.len() {
            continue;
        }
        let lower = &matrix[lower_idx];
        let upper = &matrix[upper_idx];
        let mut numeric_cols = 0;
        let width = lower.len().max(upper.len());
        for col in 0..width {
            let lo = lower.get(col).unwrap_or(&Cell::Empty);
            let hi = upper.get(col).unwrap_or(&Cell::Empty);
            if bin_label(lo, hi).is_some() {
                numeric_cols += 1;
            }
        }
        if numeric_cols < 3 {
            continue;
        }

        let mut columns = Vec::new();
        let mut active_dir: Option<String> = None;
        let width = row.len().max(lower.len()).max(upper.len());
        for col in 0..width {
            let label = row
                .get(col)
                .map(norm_upper)
                .unwrap_or_default();
            if is_dir_header(&label) {
                active_dir = row.get(col).and_then(direction_token);
            } else if label == "TOTAL" || label == "TOTALS" || is_aggregate_movement_label(Some(&label))
            {
                active_dir = None;
                continue;
            } else if label == "TIME" {
                continue;
            }
            let Some(dir) = active_dir.as_ref() else {
                continue;
            };
            let lo = lower.get(col).unwrap_or(&Cell::Empty);
            let hi = upper.get(col).unwrap_or(&Cell::Empty);
            let Some(bin_name) = bin_label(lo, hi) else {
                continue;
            };
            columns.push((col, dir.clone(), bin_name));
        }
        if !columns.is_empty() {
            return Some(SpeedLayout {
                bound_upper_idx: upper_idx,
                columns,
            });
        }
    }
    None
}

fn row_time(row: &[Cell]) -> Option<NaiveTime> {
    row.iter()
        .take(4)
        .find_map(|c| parse_time_only(c))
}

fn extract_speed_sheet(
    sheet: &TableSheet,
    meta: &mut StudyMetadata,
    source_file: &str,
    project_hint: Option<&str>,
) -> Vec<Observation> {
    let matrix = sheet_matrix_cells(sheet);
    let Some(layout) = find_speed_layout(&matrix) else {
        return Vec::new();
    };
    let Some(study_day) = study_date(&matrix)
        .or_else(|| meta.study_date.map(|d| d.date()))
    else {
        return Vec::new();
    };
    fill_sheet_meta(&matrix, meta, source_file, project_hint);

    let mut observations = Vec::new();
    let mut in_fifteen = false;
    for row in matrix.iter().skip(layout.bound_upper_idx + 1) {
        let first = row.first().map(norm_cell).unwrap_or_default();
        let first_u = first.to_uppercase();
        if FIFTEEN_LABEL.is_match(&first) {
            in_fifteen = true;
        }
        if HOURLY_LABEL.is_match(&first) {
            in_fifteen = false;
            continue;
        }
        if STOP_SPEED_ROW.is_match(&first_u) {
            in_fifteen = false;
            continue;
        }
        if !in_fifteen {
            continue;
        }
        let Some(t) = row_time(row) else {
            continue;
        };
        let ts = study_day.and_time(t);
        for (col_idx, direction, bin_name) in &layout.columns {
            let value = row
                .get(*col_idx)
                .and_then(parse_decimal_cell)
                .filter(|v| is_present_obs_value(&Some(*v)));
            let Some(value) = value else {
                continue;
            };
            let mut obs = Observation::new(ts, "Speed Bin Count");
            obs.value = Some(value);
            obs.direction = Some(direction.clone());
            obs.movement = Some(direction.clone());
            obs.vehicle_class = Some("Auto".into());
            obs.lane = Some(bin_name.clone());
            obs.dimensions.insert("speed_bin".into(), json!(bin_name));
            obs.worksheet = Some(sheet.name.clone());
            obs.source_file = Some(source_file.to_string());
            sync_obs_movement(&mut obs);
            observations.push(obs);
        }
    }
    observations
}

struct ClassLayout {
    class_row_idx: usize,
    columns: Vec<(usize, String, String, i64)>,
}

fn find_class_layout(matrix: &[Vec<Cell>]) -> Option<ClassLayout> {
    for (idx, row) in matrix.iter().take(40).enumerate() {
        let cells: Vec<String> = row.iter().map(norm_upper).collect();
        if cells.iter().filter(|c| is_dir_header(c)).count() < 1 {
            continue;
        }
        let class_idx = idx + 1;
        if class_idx >= matrix.len() {
            continue;
        }
        let class_row = &matrix[class_idx];
        let mut columns = Vec::new();
        let mut active_dir: Option<String> = None;
        let width = row.len().max(class_row.len());
        for col in 0..width {
            let label = row.get(col).map(norm_upper).unwrap_or_default();
            if is_dir_header(&label) {
                active_dir = row.get(col).and_then(direction_token);
            } else if label == "TOTAL" || label == "TOTALS" || is_aggregate_movement_label(Some(&label))
            {
                active_dir = None;
                continue;
            } else if label == "TIME" {
                continue;
            }
            let Some(dir) = active_dir.as_ref() else {
                continue;
            };
            let class_cell = class_row.get(col).map(norm_cell).unwrap_or_default();
            let Some(caps) = HASH_CLASS_RE.captures(&class_cell) else {
                continue;
            };
            let number: i64 = caps.get(1)?.as_str().parse().ok()?;
            if !(1..=15).contains(&number) {
                continue;
            }
            columns.push((col, dir.clone(), format!("FHWA{number}"), number));
        }
        if columns.len() >= 3 {
            return Some(ClassLayout {
                class_row_idx: class_idx,
                columns,
            });
        }
    }
    None
}

fn extract_class_sheet(
    sheet: &TableSheet,
    meta: &mut StudyMetadata,
    source_file: &str,
    project_hint: Option<&str>,
) -> Vec<Observation> {
    let matrix = sheet_matrix_cells(sheet);
    let Some(layout) = find_class_layout(&matrix) else {
        return Vec::new();
    };
    let Some(study_day) = study_date(&matrix)
        .or_else(|| meta.study_date.map(|d| d.date()))
    else {
        return Vec::new();
    };
    fill_sheet_meta(&matrix, meta, source_file, project_hint);

    let mut observations = Vec::new();
    let mut in_fifteen = false;
    for row in matrix.iter().skip(layout.class_row_idx + 1) {
        let first = row.first().map(norm_cell).unwrap_or_default();
        let first_u = first.to_uppercase();
        if FIFTEEN_LABEL.is_match(&first) {
            in_fifteen = true;
        }
        if HOURLY_LABEL.is_match(&first) {
            in_fifteen = false;
            continue;
        }
        if STOP_SPEED_ROW.is_match(&first_u) {
            in_fifteen = false;
            continue;
        }
        if !in_fifteen {
            continue;
        }
        let Some(t) = row_time(row) else {
            continue;
        };
        let ts = study_day.and_time(t);
        for (col_idx, direction, class_name, fhwa_number) in &layout.columns {
            let value = row
                .get(*col_idx)
                .and_then(parse_decimal_cell)
                .filter(|v| is_present_obs_value(&Some(*v)));
            let Some(value) = value else {
                continue;
            };
            let mut obs = Observation::new(ts, "Volume Count");
            obs.value = Some(value);
            obs.direction = Some(direction.clone());
            obs.movement = Some(direction.clone());
            obs.vehicle_class = Some(class_name.clone());
            obs.fhwa_class_number = Some(*fhwa_number);
            obs.worksheet = Some(sheet.name.clone());
            obs.source_file = Some(source_file.to_string());
            sync_obs_movement(&mut obs);
            observations.push(obs);
        }
    }
    observations
}

fn is_am_pm_volume_header(row: &[Cell]) -> bool {
    let cells: Vec<String> = row.iter().map(header_token).collect();
    if !cells.iter().any(|c| c == "AM PERIOD") && !cells.iter().any(|c| c == "PM PERIOD") {
        return false;
    }
    cells.iter().filter(|c| VOLUME_DIRS.contains(&c.as_str())).count() >= 2
}

fn find_am_pm_volume_layout(matrix: &[Vec<Cell>]) -> Option<(usize, Vec<(usize, Vec<(usize, String)>)>)> {
    for (idx, row) in matrix.iter().enumerate() {
        if !is_am_pm_volume_header(row) {
            continue;
        }
        let cells: Vec<String> = row.iter().map(header_token).collect();
        let period_cols: Vec<(usize, &str)> = cells
            .iter()
            .enumerate()
            .filter_map(|(i, t)| {
                if t == "AM PERIOD" || t == "PM PERIOD" {
                    Some((i, t.as_str()))
                } else {
                    None
                }
            })
            .collect();
        let mut blocks = Vec::new();
        for (period_idx, (period_col, _)) in period_cols.iter().enumerate() {
            let next_period_col = period_cols
                .get(period_idx + 1)
                .map(|(c, _)| *c)
                .unwrap_or(cells.len());
            let mut dirs = Vec::new();
            for col_idx in (*period_col + 1)..next_period_col {
                let token = cells.get(col_idx).map(String::as_str).unwrap_or("");
                if VOLUME_DIRS.contains(&token) {
                    dirs.push((col_idx, token.to_string()));
                } else if token == "TOTAL" || token == "TOTALS" {
                    break;
                }
            }
            if !dirs.is_empty() {
                blocks.push((*period_col, dirs));
            }
        }
        if !blocks.is_empty() {
            return Some((idx, blocks));
        }
    }
    None
}

fn am_pm_volume_stop_row(row: &[Cell], time_col: usize) -> bool {
    let text = row.get(time_col).map(norm_upper).unwrap_or_default();
    if text.is_empty() {
        return false;
    }
    AM_PM_STOP_ROW.is_match(&text)
}

fn extract_volume_am_pm_sheet(
    sheet: &TableSheet,
    meta: &mut StudyMetadata,
    source_file: &str,
    project_hint: Option<&str>,
) -> Vec<Observation> {
    let matrix = sheet_matrix_cells(sheet);
    let Some((header_idx, blocks)) = find_am_pm_volume_layout(&matrix) else {
        return Vec::new();
    };
    let Some(study_day) = study_date(&matrix)
        .or_else(|| meta.study_date.map(|d| d.date()))
    else {
        return Vec::new();
    };
    fill_sheet_meta(&matrix, meta, source_file, project_hint);

    let mut observations = Vec::new();
    let primary_time_col = blocks[0].0;
    for row in matrix.iter().skip(header_idx + 1) {
        if am_pm_volume_stop_row(row, primary_time_col) {
            break;
        }
        for (time_col, dir_cols) in &blocks {
            if am_pm_volume_stop_row(row, *time_col) {
                continue;
            }
            let Some(t) = row.get(*time_col).and_then(parse_time_only) else {
                continue;
            };
            let ts = study_day.and_time(t);
            for (col_idx, direction) in dir_cols {
                let value = row
                    .get(*col_idx)
                    .and_then(parse_decimal_cell)
                    .filter(|v| is_present_obs_value(&Some(*v)));
                let Some(value) = value else {
                    continue;
                };
                let mut obs = Observation::new(ts, "Volume Count");
                obs.value = Some(value);
                obs.direction = Some(direction.clone());
                obs.movement = Some(direction.clone());
                obs.worksheet = Some(sheet.name.clone());
                obs.source_file = Some(source_file.to_string());
                sync_obs_movement(&mut obs);
                observations.push(obs);
            }
        }
    }
    observations
}

fn find_volume_header(matrix: &[Vec<Cell>]) -> Option<(usize, Vec<(usize, String)>)> {
    for (idx, row) in matrix.iter().enumerate() {
        let cells: Vec<String> = row.iter().map(header_token).collect();
        if !cells.iter().any(|c| c == "TIME") {
            continue;
        }
        let mut mapped = Vec::new();
        let mut i = 0;
        while i < cells.len() {
            if cells[i] != "TIME" {
                i += 1;
                continue;
            }
            let next_cell = cells.get(i + 1).map(String::as_str).unwrap_or("");
            if !VOLUME_DIRS.contains(&next_cell) {
                i += 1;
                continue;
            }
            for j in (i + 1)..cells.len().min(i + 6) {
                let token = cells[j].as_str();
                if VOLUME_DIRS.contains(&token) {
                    mapped.push((j, token.to_string()));
                } else if token == "TOTAL" || token == "TOTALS" {
                    break;
                } else if !token.is_empty() {
                    break;
                }
            }
            i += 1;
        }
        if !mapped.is_empty() {
            return Some((idx, mapped));
        }
    }
    None
}

fn volume_section_is_fifteen(matrix: &[Vec<Cell>], header_idx: usize) -> bool {
    let start = header_idx.saturating_sub(5);
    for row in matrix.iter().take(header_idx + 1).skip(start) {
        let text: String = row
            .iter()
            .map(norm_cell)
            .filter(|s| !s.is_empty())
            .collect::<Vec<_>>()
            .join(" ");
        if FIFTEEN_LABEL.is_match(&text) {
            return true;
        }
        if HOURLY_LABEL.is_match(&text) && !text.to_uppercase().contains("15") {
            return false;
        }
    }
    true
}

fn extract_volume_sheet(
    sheet: &TableSheet,
    meta: &mut StudyMetadata,
    source_file: &str,
    project_hint: Option<&str>,
) -> Vec<Observation> {
    let am_pm = extract_volume_am_pm_sheet(sheet, meta, source_file, project_hint);
    if !am_pm.is_empty() {
        return am_pm;
    }

    let matrix = sheet_matrix_cells(sheet);
    let Some((header_idx, columns)) = find_volume_header(&matrix) else {
        return Vec::new();
    };
    if !volume_section_is_fifteen(&matrix, header_idx) {
        return Vec::new();
    }
    let Some(study_day) = study_date(&matrix)
        .or_else(|| meta.study_date.map(|d| d.date()))
    else {
        return Vec::new();
    };
    fill_sheet_meta(&matrix, meta, source_file, project_hint);

    let header_cells: Vec<String> = matrix[header_idx].iter().map(header_token).collect();
    let mut observations = Vec::new();
    for row in matrix.iter().skip(header_idx + 1) {
        let first = row.first().map(norm_upper).unwrap_or_default();
        if first.starts_with("DAILY") || HOURLY_LABEL.is_match(&first) || first.starts_with("AM PERIOD") {
            break;
        }
        if STOP_SPEED_ROW.is_match(&first) {
            break;
        }

        let mut time_by_group: Vec<Option<NaiveTime>> = Vec::new();
        let mut group_id: isize = -1;
        for (col_idx, cell) in row.iter().enumerate() {
            if header_cells.get(col_idx).is_some_and(|h| h == "TIME") {
                group_id += 1;
                let slot_time = parse_time_only(cell);
                if time_by_group.len() <= group_id as usize {
                    time_by_group.resize(group_id as usize + 1, None);
                }
                time_by_group[group_id as usize] = slot_time;
            }
        }

        let mut group_of_col: std::collections::HashMap<usize, usize> = std::collections::HashMap::new();
        let mut group_id: isize = -1;
        for (col_idx, label) in header_cells.iter().enumerate() {
            if label == "TIME" {
                group_id += 1;
            } else if VOLUME_DIRS.contains(&label.as_str()) && group_id >= 0 {
                group_of_col.insert(col_idx, group_id as usize);
            }
        }

        for (col_idx, direction) in &columns {
            let Some(gid) = group_of_col.get(col_idx) else {
                continue;
            };
            let Some(t) = time_by_group.get(*gid).and_then(|t| *t) else {
                continue;
            };
            let value = row
                .get(*col_idx)
                .and_then(parse_decimal_cell)
                .filter(|v| is_present_obs_value(&Some(*v)));
            let Some(value) = value else {
                continue;
            };
            let ts = study_day.and_time(t);
            let mut obs = Observation::new(ts, "Volume Count");
            obs.value = Some(value);
            obs.direction = Some(direction.clone());
            obs.movement = Some(direction.clone());
            obs.worksheet = Some(sheet.name.clone());
            obs.source_file = Some(source_file.to_string());
            sync_obs_movement(&mut obs);
            observations.push(obs);
        }
    }
    observations
}

fn class_sheet_is_nds_fifteen(sheet: &TableSheet) -> bool {
    let matrix = sheet_matrix_cells(sheet);
    if find_class_layout(&matrix).is_none() {
        return false;
    }
    matrix.iter().any(|row| {
        row.iter()
            .take(3)
            .any(|c| FIFTEEN_LABEL.is_match(&norm_cell(c)))
    })
}

fn volume_sheet_is_am_pm_period(sheet: &TableSheet) -> bool {
    sheet_kind(sheet) == Some("volume")
        && find_am_pm_volume_layout(&sheet_matrix_cells(sheet)).is_some()
}

fn volume_sheet_is_nds_fifteen(sheet: &TableSheet) -> bool {
    if volume_sheet_is_am_pm_period(sheet) {
        return true;
    }
    let matrix = sheet_matrix_cells(sheet);
    if !matrix
        .iter()
        .flat_map(|r| r.iter())
        .any(|c| FIFTEEN_LABEL.is_match(&norm_cell(c)))
    {
        return false;
    }
    let Some((header_idx, _)) = find_volume_header(&matrix) else {
        return false;
    };
    volume_section_is_fifteen(&matrix, header_idx)
}

fn infer_deliverable_type(kinds: &HashSet<&'static str>) -> &'static str {
    if kinds.contains("speed") || kinds.contains("mph") {
        "ATR Speed"
    } else {
        "ATR Volume"
    }
}

pub struct NdsAdtSpeedAdapter;

impl NdsAdtSpeedAdapter {
    pub const ID: &'static str = "nds_adt_speed";
    pub const DELIVERABLE_TYPE: &'static str = "ATR Speed";
    pub const PRIORITY: i32 = 96;
    pub const MIN_CONFIDENCE: f64 = 0.55;
}

impl DeliverableExtractor for NdsAdtSpeedAdapter {
    fn id(&self) -> &str {
        Self::ID
    }
    fn deliverable_type(&self) -> &str {
        Self::DELIVERABLE_TYPE
    }
    fn priority(&self) -> i32 {
        Self::PRIORITY
    }
    fn min_confidence(&self) -> f64 {
        Self::MIN_CONFIDENCE
    }

    fn matches(&self, workbook: &RawWorkbook) -> f64 {
        if !matches!(workbook.source_kind.as_str(), "excel" | "xls") {
            return 0.0;
        }
        if workbook_is_average_daily_report(workbook) {
            return 0.0;
        }
        let mut kinds: HashSet<&'static str> = HashSet::new();
        for sheet in &workbook.sheets {
            if let Some(k) = sheet_kind(sheet) {
                kinds.insert(k);
            }
        }
        let has_mph_input = workbook_has_mph_input(workbook);
        if has_mph_input && (kinds.contains("speed") || kinds.contains("volume")) {
            return 0.97;
        }
        if has_mph_input {
            return 0.96;
        }
        if kinds.contains("speed") && kinds.contains("volume") {
            return 0.95;
        }
        if kinds.contains("class") && kinds.contains("volume") {
            for sheet in &workbook.sheets {
                if sheet_kind(sheet) == Some("class") && class_sheet_is_nds_fifteen(sheet) {
                    return 0.94;
                }
            }
        }
        if kinds.contains("speed") {
            for sheet in &workbook.sheets {
                if sheet_kind(sheet) != Some("speed") {
                    continue;
                }
                let matrix = sheet_matrix_cells(sheet);
                let has_fifteen = matrix.iter().any(|row| {
                    row.iter()
                        .take(3)
                        .any(|c| FIFTEEN_LABEL.is_match(&norm_cell(c)))
                });
                if has_fifteen && find_speed_layout(&matrix).is_some() {
                    return 0.9;
                }
            }
        }
        if kinds.contains("class") {
            for sheet in &workbook.sheets {
                if sheet_kind(sheet) == Some("class") && class_sheet_is_nds_fifteen(sheet) {
                    return 0.93;
                }
            }
        }
        if kinds.contains("volume") {
            for sheet in &workbook.sheets {
                if sheet_kind(sheet) == Some("volume") && volume_sheet_is_nds_fifteen(sheet) {
                    return 0.92;
                }
            }
        }
        0.0
    }

    fn extract(
        &self,
        workbook: &RawWorkbook,
        project_hint: Option<&str>,
    ) -> anyhow::Result<CanonicalDataset> {
        let source_file = source_basename(&workbook.filename);
        let mut kinds: HashSet<&'static str> = HashSet::new();
        for sheet in &workbook.sheets {
            if let Some(k) = sheet_kind(sheet) {
                kinds.insert(k);
            }
        }
        let deliverable = infer_deliverable_type(&kinds);
        let mut meta = StudyMetadata {
            deliverable_type: deliverable.to_string(),
            source_file: Some(source_file.clone()),
            project_id: parse_project_code(project_hint),
            interval_min: Some(15),
            ..Default::default()
        };
        let mut observations = Vec::new();
        let mut sheets_used = Vec::new();
        let mut warnings = Vec::new();
        let has_mph_input = workbook_has_mph_input(workbook);

        let mut mph_obs: Vec<Observation> = Vec::new();
        for sheet in &workbook.sheets {
            if sheet_kind(sheet) != Some("mph") {
                continue;
            }
            mph_obs = extract_mph_sheet(sheet, &mut meta, &source_file, project_hint);
            if !mph_obs.is_empty() {
                observations.extend(mph_obs.clone());
                sheets_used.push(sheet.name.clone());
                harvest_metadata_from_sheets(&workbook.sheets, &mut meta, &source_file, project_hint);
                warnings.push(format!(
                    "Sheet '{}': using Input Data (A-I) for per-vehicle speed; \
                     SPD/VOL/CLS and derived volume rollups skipped",
                    sheet.name
                ));
                break;
            }
        }

        if mph_obs.is_empty() {
            if has_mph_input {
                anyhow::bail!(
                    "{}: MPH Input Data present but produced no observations in {source_file}; \
                     refusing to plot derived SPD/VOL/CLS sheets",
                    Self::ID
                );
            }
            for sheet in &workbook.sheets {
                let kind = sheet_kind(sheet);
                let sheet_obs = match kind {
                    Some("mph") => {
                        warnings.push(format!(
                            "Sheet '{}': skipped (no Input Data Lane/Speed table)",
                            sheet.name
                        ));
                        continue;
                    }
                    Some("speed") => {
                        extract_speed_sheet(sheet, &mut meta, &source_file, project_hint)
                    }
                    Some("class") => {
                        extract_class_sheet(sheet, &mut meta, &source_file, project_hint)
                    }
                    Some("volume") => {
                        extract_volume_sheet(sheet, &mut meta, &source_file, project_hint)
                    }
                    _ => continue,
                };
                if !sheet_obs.is_empty() {
                    observations.extend(sheet_obs);
                    sheets_used.push(sheet.name.clone());
                }
            }
        }

        if observations.is_empty() {
            anyhow::bail!(
                "{}: no SPD/CLS/VOL/MPH observations in {source_file}",
                Self::ID
            );
        }

        if sheets_used.len() == 1 {
            meta.worksheet = Some(sheets_used[0].clone());
        }
        meta.extras.insert("worksheets".into(), json!(sheets_used));
        let all_sheet_names: Vec<String> = workbook.sheets.iter().map(|s| s.name.clone()).collect();
        meta.extras.insert(
            "workbook_sheets".into(),
            json!(if mph_obs.is_empty() {
                all_sheet_names.clone()
            } else {
                sheets_used.clone()
            }),
        );
        meta.extras
            .insert("workbook_sheet_names".into(), json!(all_sheet_names));
        meta.extras
            .insert("granularity".into(), json!("15-minute"));
        meta.extras.insert(
            "source_mode".into(),
            json!(if mph_obs.is_empty() {
                "summary_15min"
            } else {
                "mph_input"
            }),
        );

        Ok(CanonicalDataset {
            metadata: meta,
            observations,
            source_format: workbook.source_kind.clone(),
            extractor_id: Self::ID.to_string(),
            warnings,
        })
    }
}
