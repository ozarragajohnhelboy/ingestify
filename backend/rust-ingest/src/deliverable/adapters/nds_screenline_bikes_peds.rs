//! NDS Screenline / Pedestrian & Bikes multi-header count grids.
//! Port of the two adapters in
//! `app.ingest.extractors.adapters.nds_screenline_bikes_peds`.

use std::collections::{BTreeMap, HashSet};

use chrono::{Datelike, NaiveDate, NaiveDateTime, NaiveTime, TimeDelta};
use once_cell::sync::Lazy;
use regex::Regex;
use serde_json::json;

use crate::deliverable::canonical::{Observation, StudyMetadata};
use crate::deliverable::config_extractor::{parse_time_only, parse_ts, parse_ts_str};
use crate::deliverable::lookups::sync_obs_movement;
use crate::deliverable::numeric::{is_present_obs_value, parse_decimal_cell};
use crate::deliverable::readers::{Cell, RawWorkbook, TableSheet};
use crate::deliverable::types::DeliverableExtractor;

use super::cod_form_utils::{label_value, matrix_contains_text, norm_cell, norm_upper, sheet_matrix_cells};
use super::extract_util::{finish_workbook_extract, parse_project_code, source_basename};

static SIDE_RE: Lazy<Regex> =
    Lazy::new(|| Regex::new(r"(?i)^(east|west|north|south)\s+side$").unwrap());
static CHANNEL_RE: Lazy<Regex> = Lazy::new(|| Regex::new(r"(?i)^[A-H]$|^\d{1,2}$").unwrap());
static INTERVAL_COL_RE: Lazy<Regex> =
    Lazy::new(|| Regex::new(r"(?i)^I(\d{1,2})-([1-4])$").unwrap());

static MODE_PED: &[&str] = &["peds", "ped", "pedestrian", "pedestrians"];
static MODE_BIKE: &[&str] = &["bikes", "bike", "bicycle", "bicycles"];
static FACILITY_TOKENS: &[&str] = &["sidewalk", "street", "bike lane", "bikelane"];
static DIR_TOKENS: &[&str] = &["NB", "SB", "EB", "WB"];
static STOP_PREFIXES: &[&str] = &[
    "TOTAL",
    "PEAK",
    "VOLUME STATS",
    "AM HOURLY",
    "PM HOURLY",
    "NOON",
    "GRAND TOTAL",
];
static SYNTHETIC_HEADER_RE: Lazy<Regex> =
    Lazy::new(|| Regex::new(r"(?i)^(col|time|total)(_\d+)?$").unwrap());

fn is_time_header(cell: &Cell) -> bool {
    norm_upper(cell) == "TIME"
}

fn mode_metric(cell: &Cell) -> Option<(&'static str, &'static str)> {
    let key = norm_cell(cell);
    if MODE_PED.iter().any(|m| **m == key) {
        return Some(("Pedestrian Count", "BT-PEDS"));
    }
    if MODE_BIKE.iter().any(|m| **m == key) {
        return Some(("Bicycle Count", "BT-BIKES"));
    }
    None
}

fn mode_row_has_ped_and_bike(row: &[Cell]) -> bool {
    let modes: HashSet<&str> = row
        .iter()
        .filter_map(|c| mode_metric(c).map(|(_, v)| v))
        .collect();
    modes.contains("BT-PEDS") && modes.contains("BT-BIKES")
}

fn dir_token(cell: &Cell) -> Option<&'static str> {
    let t = norm_upper(cell);
    DIR_TOKENS.iter().copied().find(|d| *d == t)
}

fn is_stop_row(row: &[Cell]) -> bool {
    let first = norm_upper(row.first().unwrap_or(&Cell::Empty));
    if first.is_empty() {
        return false;
    }
    STOP_PREFIXES.iter().any(|p| first.starts_with(p))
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

fn screenline_study_date(matrix: &[Vec<Cell>]) -> Option<NaiveDate> {
    if let Some(raw) = label_value(matrix, &["date", "study date"]) {
        if let Some(dt) = parse_ts_str(&raw).or_else(|| parse_excel_serial(&Cell::String(raw))) {
            if dt.year() > 1971 {
                return Some(dt.date());
            }
        }
    }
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

fn fill_preamble_meta(
    matrix: &[Vec<Cell>],
    meta: &mut StudyMetadata,
    project_hint: Option<&str>,
    source_file: &str,
) {
    if meta.project_id.is_none() {
        meta.project_id = parse_project_code(project_hint)
            .or_else(|| {
                label_value(
                    matrix,
                    &["site id", "project #", "project id", "project"],
                )
                .as_deref()
                .and_then(|s| parse_project_code(Some(s)))
            })
            .or_else(|| parse_project_code(Some(source_file)));
    }
    if meta.location_on.is_none() {
        meta.location_on = label_value(matrix, &["location", "loc description"]);
    }
    if meta.city.is_none() {
        meta.city = label_value(matrix, &["city"]);
    }
    if meta.station_id.is_none() {
        if let Some(site) = label_value(matrix, &["site id"]) {
            if let Some((_, tail)) = site.rsplit_once('-') {
                if tail.chars().all(|c| c.is_ascii_digit()) {
                    meta.station_id = Some(tail.to_string());
                }
            }
        }
    }
}

fn is_synthetic_header(cell: &Cell) -> bool {
    SYNTHETIC_HEADER_RE.is_match(cell.as_string().trim())
}

fn forward_fill(row: &[Cell]) -> Vec<Option<Cell>> {
    let mut out = Vec::with_capacity(row.len());
    let mut last: Option<Cell> = None;
    for cell in row {
        if !cell.as_string().trim().is_empty() {
            last = Some(cell.clone());
            out.push(last.clone());
        } else {
            out.push(last.clone());
        }
    }
    out
}

fn forward_fill_mode(row: &[Cell]) -> Vec<Option<Cell>> {
    let mut out = Vec::with_capacity(row.len());
    let mut last: Option<Cell> = None;
    for cell in row {
        if is_synthetic_header(cell) || cell.as_string().trim().is_empty() {
            out.push(last.clone());
            continue;
        }
        if is_time_header(cell) || norm_upper(cell) == "TOTAL" {
            last = None;
            out.push(Some(cell.clone()));
            continue;
        }
        if mode_metric(cell).is_some() {
            last = Some(cell.clone());
        }
        out.push(Some(cell.clone()));
    }
    out
}

fn pad_row(row: &[Cell], width: usize) -> Vec<Cell> {
    let mut v: Vec<Cell> = row.to_vec();
    while v.len() < width {
        v.push(Cell::Empty);
    }
    v
}

fn build_screenline_columns(
    mode_row: &[Cell],
    facility_row: &[Cell],
    side_row: &[Cell],
    dir_row: &[Cell],
) -> Vec<(usize, String, String, Option<String>)> {
    let width = mode_row
        .len()
        .max(facility_row.len())
        .max(side_row.len())
        .max(dir_row.len());
    let mode_ff = forward_fill_mode(&pad_row(mode_row, width));
    let fac_ff = forward_fill(&pad_row(facility_row, width));
    let side_ff = forward_fill(&pad_row(side_row, width));
    let mut cols = Vec::new();
    for idx in 1..width {
        if dir_row.get(idx).and_then(dir_token).is_none() {
            continue;
        }
        let mode_cell = mode_ff.get(idx).and_then(|o| o.as_ref());
        let Some((metric, vclass)) = mode_cell.and_then(mode_metric) else {
            continue;
        };
        let facility = fac_ff
            .get(idx)
            .and_then(|o| o.as_ref())
            .map(|c| c.as_string())
            .unwrap_or_default();
        let side = side_ff
            .get(idx)
            .and_then(|o| o.as_ref())
            .map(|c| c.as_string())
            .unwrap_or_default();
        let parts: Vec<String> = [side, facility]
            .into_iter()
            .filter(|p| !p.is_empty())
            .collect();
        let segment = if parts.is_empty() {
            None
        } else {
            Some(parts.join(" / "))
        };
        cols.push((idx, metric.to_string(), vclass.to_string(), segment));
    }
    cols
}

fn build_channel_columns(
    mode_row: &[Cell],
    channel_row: &[Cell],
) -> Vec<(usize, String, String, String)> {
    let width = mode_row.len().max(channel_row.len());
    let mode_ff = forward_fill_mode(&pad_row(mode_row, width));
    let mut cols = Vec::new();
    for idx in 1..width {
        let label = channel_row
            .get(idx)
            .map(|c| c.as_string())
            .unwrap_or_default();
        if label.is_empty() || label.to_uppercase() == "TOTAL" {
            continue;
        }
        if !CHANNEL_RE.is_match(&label) {
            continue;
        }
        let mode_cell = mode_ff.get(idx).and_then(|o| o.as_ref());
        let Some((metric, vclass)) = mode_cell.and_then(mode_metric) else {
            continue;
        };
        cols.push((idx, metric.to_string(), vclass.to_string(), label.to_uppercase()));
    }
    cols
}

fn row_start_time(cell: &Cell, study_date: NaiveDate) -> Option<NaiveDateTime> {
    if let Some(t) = parse_time_only(cell) {
        return Some(study_date.and_time(t));
    }
    let serial = match cell {
        Cell::Float(f) => Some(*f),
        Cell::Int(i) => Some(*i as f64),
        _ => cell.as_string().parse::<f64>().ok(),
    };
    if let Some(serial) = serial {
        if (0.0..1.5).contains(&serial) {
            let seconds = ((serial % 1.0) * 86400.0).round() as i64;
            return study_date
                .and_hms_opt(0, 0, 0)
                .map(|base| base + TimeDelta::seconds(seconds));
        }
    }
    parse_excel_serial(cell).map(|dt| study_date.and_time(dt.time()))
}

pub fn extract_nds_screenline_sheet(
    sheet: &TableSheet,
    meta: &mut StudyMetadata,
    source_file: &str,
    project_hint: Option<&str>,
) -> (Vec<Observation>, Vec<String>) {
    let matrix = sheet_matrix_cells(sheet);
    let Some(mode_idx) = find_mode_header_row(&matrix) else {
        return (Vec::new(), Vec::new());
    };

    let study_date = screenline_study_date(&matrix)
        .or_else(|| meta.study_date.map(|d| d.date()))
        .unwrap_or_else(|| NaiveDate::from_ymd_opt(2000, 1, 1).unwrap());
    if meta.study_date.is_none() {
        meta.study_date = study_date.and_hms_opt(0, 0, 0);
    }
    fill_preamble_meta(&matrix, meta, project_hint, source_file);
    if meta.interval_min.is_none() {
        meta.interval_min = Some(15);
    }

    let mode_row = &matrix[mode_idx];
    let mut facility_row: Option<&[Cell]> = None;
    let mut side_row: Option<&[Cell]> = None;
    let mut dir_row: Option<&[Cell]> = None;
    let mut channel_row: Option<&[Cell]> = None;
    let mut data_start = mode_idx + 1;

    for look in 1..5 {
        let idx = mode_idx + look;
        let Some(row) = matrix.get(idx) else {
            break;
        };
        if facility_row.is_none() && is_screenline_facility_row(row) {
            facility_row = Some(row.as_ref());
            data_start = idx + 1;
            continue;
        }
        if side_row.is_none() && is_side_row(row) {
            side_row = Some(row.as_ref());
            data_start = idx + 1;
            continue;
        }
        if dir_row.is_none() && is_direction_row(row) {
            dir_row = Some(row.as_ref());
            data_start = idx + 1;
            continue;
        }
        if channel_row.is_none() && is_channel_label_row(row) {
            channel_row = Some(row.as_ref());
            data_start = idx + 1;
        }
    }

    let (columns, use_movement, dir_row_ref): (
        Vec<(usize, String, String, Option<String>)>,
        bool,
        Option<&[Cell]>,
    ) = if facility_row.is_some() && side_row.is_some() && dir_row.is_some() {
        let cols = build_screenline_columns(
            mode_row,
            facility_row.unwrap(),
            side_row.unwrap(),
            dir_row.unwrap(),
        )
        .into_iter()
        .map(|(i, m, v, s)| (i, m, v, s))
        .collect();
        (cols, true, dir_row)
    } else if let Some(ch) = channel_row {
        let cols = build_channel_columns(mode_row, ch)
            .into_iter()
            .map(|(i, m, v, l)| (i, m, v, Some(l)))
            .collect();
        (cols, false, None)
    } else {
        return (
            Vec::new(),
            vec![format!(
                "Sheet '{}': screenline mode header found but column map incomplete",
                sheet.name
            )],
        );
    };

    if columns.is_empty() {
        return (
            Vec::new(),
            vec![format!(
                "Sheet '{}': no countable screenline columns",
                sheet.name
            )],
        );
    }

    let mut observations = Vec::new();
    for row in matrix.iter().skip(data_start) {
        if row.is_empty() {
            continue;
        }
        if is_stop_row(row) {
            if !observations.is_empty() {
                break;
            }
            continue;
        }
        if row.first().is_some_and(is_time_header)
            || is_direction_row(row)
            || is_side_row(row)
        {
            continue;
        }
        let Some(ts) = row.first().and_then(|c| row_start_time(c, study_date)) else {
            continue;
        };
        for (col_idx, metric, vclass, dim) in &columns {
            let raw = row.get(*col_idx).unwrap_or(&Cell::Empty);
            let value = parse_decimal_cell(raw);
            if !is_present_obs_value(&value) {
                continue;
            }
            let mut obs = Observation::new(ts, metric.as_str());
            obs.value = value;
            obs.vehicle_class = Some(vclass.clone());
            obs.worksheet = Some(sheet.name.clone());
            obs.source_file = Some(source_file.to_string());
            if use_movement {
                let movement = dir_row_ref
                    .and_then(|dr| dr.get(*col_idx))
                    .and_then(dir_token)
                    .map(str::to_string);
                obs.movement = movement.clone();
                obs.direction = movement;
                obs.segment = dim.clone();
            } else {
                obs.lane = dim.clone();
                obs.segment = dim.clone();
            }
            sync_obs_movement(&mut obs);
            observations.push(obs);
        }
    }

    (observations, Vec::new())
}

fn looks_like_tmc_header(row: &[Cell]) -> bool {
    let tokens: HashSet<String> = row
        .iter()
        .map(norm_cell)
        .filter(|c| !c.is_empty())
        .collect();
    let a = tokens.contains("left") && tokens.contains("thru");
    let b = tokens.contains("rgt") || tokens.contains("right");
    let c = tokens.iter().any(|t| {
        matches!(
            t.as_str(),
            "nl" | "nt" | "nr" | "nbl" | "nbt" | "nbr" | "app. total" | "app total"
        )
    });
    a || b || c
}

fn find_mode_header_row(matrix: &[Vec<Cell>]) -> Option<usize> {
    for (idx, row) in matrix.iter().enumerate() {
        if row.is_empty() {
            continue;
        }
        if !is_time_header(&row[0]) {
            continue;
        }
        if looks_like_tmc_header(row) {
            continue;
        }
        if !mode_row_has_ped_and_bike(row) {
            continue;
        }
        return Some(idx);
    }
    None
}

fn is_screenline_facility_row(row: &[Cell]) -> bool {
    row.iter()
        .filter(|c| FACILITY_TOKENS.iter().any(|t| norm_cell(c) == *t))
        .count()
        >= 2
}

fn is_side_row(row: &[Cell]) -> bool {
    row.iter().filter(|c| SIDE_RE.is_match(&c.as_string())).count() >= 2
}

fn is_direction_row(row: &[Cell]) -> bool {
    row.iter()
        .filter(|c| DIR_TOKENS.contains(&norm_upper(c).as_str()))
        .count()
        >= 2
}

fn is_channel_label_row(row: &[Cell]) -> bool {
    let labels: Vec<String> = row
        .iter()
        .skip(1)
        .map(|c| c.as_string())
        .filter(|s| !s.is_empty())
        .collect();
    if labels.len() < 3 {
        return false;
    }
    labels
        .iter()
        .filter(|lab| CHANNEL_RE.is_match(lab) || lab.to_uppercase() == "TOTAL")
        .count()
        >= 3
}

pub fn sheet_has_nds_screenline_layout(sheet: &TableSheet) -> bool {
    let matrix = sheet_matrix_cells(sheet);
    let Some(mode_idx) = find_mode_header_row(&matrix) else {
        return false;
    };
    let title_hit = matrix_contains_text(&matrix, "screenline study")
        || matrix_contains_text(&matrix, "pedestrian & bikes study")
        || matrix_contains_text(&matrix, "pedestrian and bikes study");
    let window_end = std::cmp::min(mode_idx + 5, matrix.len());
    let window = &matrix[mode_idx..window_end];
    let full_screenline = window.iter().any(|r| is_screenline_facility_row(r))
        && window.iter().any(|r| is_side_row(r))
        && window.iter().any(|r| is_direction_row(r));
    let channel_style = window.iter().any(|r| is_channel_label_row(r));
    (title_hit && (full_screenline || channel_style))
        || full_screenline
        || (title_hit && channel_style)
}

pub struct NdsScreenlineBikesPedsAdapter;

impl NdsScreenlineBikesPedsAdapter {
    pub const ID: &'static str = "nds_screenline_bikes_peds";
    pub const DELIVERABLE_TYPE: &'static str = "Bikes and Peds";
    pub const PRIORITY: i32 = 89;
    pub const MIN_CONFIDENCE: f64 = 0.55;
}

impl DeliverableExtractor for NdsScreenlineBikesPedsAdapter {
    fn id(&self) -> &str { Self::ID }
    fn deliverable_type(&self) -> &str { Self::DELIVERABLE_TYPE }
    fn priority(&self) -> i32 { Self::PRIORITY }
    fn min_confidence(&self) -> f64 { Self::MIN_CONFIDENCE }

    fn matches(&self, workbook: &RawWorkbook) -> f64 {
        if !matches!(workbook.source_kind.as_str(), "excel" | "xls") {
            return 0.0;
        }
        if workbook.sheets.iter().any(sheet_has_nds_screenline_layout) {
            0.92
        } else {
            0.0
        }
    }

    fn extract(
        &self,
        workbook: &RawWorkbook,
        project_hint: Option<&str>,
    ) -> anyhow::Result<crate::deliverable::canonical::CanonicalDataset> {
        let source_file = source_basename(&workbook.filename);
        let mut meta = StudyMetadata {
            deliverable_type: Self::DELIVERABLE_TYPE.to_string(),
            project_id: parse_project_code(project_hint),
            source_file: Some(source_file.clone()),
            interval_min: Some(15),
            ..Default::default()
        };
        let mut observations = Vec::new();
        let mut warnings = Vec::new();
        let mut sheets_used = Vec::new();
        let skip: HashSet<&str> = ["aerial", "totals", "summary", "cover"]
            .into_iter()
            .collect();

        for sheet in &workbook.sheets {
            if skip.contains(norm_cell(&Cell::String(sheet.name.clone())).as_str()) {
                continue;
            }
            let (sheet_obs, sheet_warnings) = extract_nds_screenline_sheet(
                sheet,
                &mut meta,
                &source_file,
                project_hint,
            );
            warnings.extend(sheet_warnings);
            if !sheet_obs.is_empty() {
                observations.extend(sheet_obs);
                sheets_used.push(sheet.name.clone());
            }
        }

        finish_workbook_extract(
            Self::ID,
            Self::DELIVERABLE_TYPE,
            &source_file,
            meta,
            observations,
            warnings,
            sheets_used,
        )
        .map(|mut ds| {
            ds.source_format = workbook.source_kind.clone();
            ds
        })
    }
}

pub fn sheet_has_nys_dtbpi_layout(sheet: &TableSheet) -> bool {
    let headers_lower: HashSet<String> = sheet
        .headers
        .iter()
        .map(|h| h.trim().to_lowercase())
        .collect();
    if !headers_lower.contains("site_id") && !headers_lower.contains("site id") {
        return false;
    }
    let interval_hits = sheet
        .headers
        .iter()
        .filter(|h| INTERVAL_COL_RE.is_match(h.trim()))
        .count();
    interval_hits >= 8
}

fn dtbpi_col<'a>(headers: &'a [String], aliases: &[&str]) -> Option<&'a str> {
    let wanted: HashSet<String> = aliases.iter().map(|a| a.to_lowercase()).collect();
    headers
        .iter()
        .find(|h| wanted.contains(&h.trim().to_lowercase()))
        .map(|s| s.as_str())
}

pub fn extract_nys_dtbpi_sheet(
    sheet: &TableSheet,
    meta: &mut StudyMetadata,
    source_file: &str,
    project_hint: Option<&str>,
) -> (Vec<Observation>, Vec<String>) {
    if !sheet_has_nys_dtbpi_layout(sheet) {
        return (Vec::new(), Vec::new());
    }

    let headers = sheet.headers.clone();
    let mut interval_cols: Vec<(&str, NaiveTime)> = Vec::new();
    for h in &headers {
        let Some(caps) = INTERVAL_COL_RE.captures(h.trim()) else {
            continue;
        };
        let hour: u32 = caps.get(1).unwrap().as_str().parse().unwrap_or(99);
        let quarter: u32 = caps.get(2).unwrap().as_str().parse().unwrap_or(0);
        if hour > 23 || ![1, 2, 3, 4].contains(&quarter) {
            continue;
        }
        let minute = (quarter - 1) * 15;
        if let Some(t) = NaiveTime::from_hms_opt(hour, minute, 0) {
            interval_cols.push((h.as_str(), t));
        }
    }
    if interval_cols.is_empty() {
        return (Vec::new(), Vec::new());
    }

    let site_col = dtbpi_col(&headers, &["site_id", "site id"]);
    let start_col = dtbpi_col(&headers, &["count_start_time", "count start time"]);
    let year_col = dtbpi_col(&headers, &["year"]);
    let month_col = dtbpi_col(&headers, &["month"]);
    let day_col = dtbpi_col(&headers, &["day"]);
    let type_col = dtbpi_col(&headers, &["type_of_count", "type of count"]);
    let nys_dir_col = dtbpi_col(&headers, &["nys_dir", "nys dir"]);
    let road_col = dtbpi_col(&headers, &["road_name", "road name"]);
    let fac_col = dtbpi_col(&headers, &["facility type", "facility_type"]);

    let mut observations = Vec::new();
    for row in &sheet.rows {
        let year = year_col.and_then(|c| parse_decimal_cell(&Cell::String(row.get(c)?.clone())));
        let month = month_col.and_then(|c| parse_decimal_cell(&Cell::String(row.get(c)?.clone())));
        let day = day_col.and_then(|c| parse_decimal_cell(&Cell::String(row.get(c)?.clone())));
        let study_day = match (year, month, day) {
            (Some(y), Some(m), Some(d)) => NaiveDate::from_ymd_opt(
                y.try_into().unwrap_or(2000),
                m.try_into().unwrap_or(1),
                d.try_into().unwrap_or(1),
            ),
            _ => None,
        };
        let study_day = study_day
            .or_else(|| meta.study_date.map(|d| d.date()))
            .unwrap_or_else(|| NaiveDate::from_ymd_opt(2000, 1, 1).unwrap());
        if meta.study_date.is_none() {
            meta.study_date = study_day.and_hms_opt(0, 0, 0);
        }

        let site = site_col
            .and_then(|c| row.get(c))
            .map(|s| s.trim().to_string())
            .unwrap_or_default();
        if meta.project_id.is_none() {
            meta.project_id = parse_project_code(project_hint)
                .or_else(|| parse_project_code(if site.is_empty() { None } else { Some(&site) }))
                .or_else(|| parse_project_code(Some(source_file)));
        }
        if meta.location_on.is_none() {
            if let Some(c) = road_col {
                let v = row.get(c).map(|s| s.trim()).filter(|s| !s.is_empty());
                meta.location_on = v.map(str::to_string);
            }
        }

        let fac = fac_col
            .and_then(|c| row.get(c))
            .map(|s| norm_cell(&Cell::String(s.clone())))
            .unwrap_or_default();
        let count_type = type_col
            .and_then(|c| row.get(c))
            .map(|s| s.trim().to_string())
            .unwrap_or_default();
        let (metric, vclass) = if fac.contains("bike") || count_type == "2" {
            ("Bicycle Count", "BT-BIKES")
        } else {
            ("Pedestrian Count", "BT-PEDS")
        };
        let nys_dir = nys_dir_col
            .and_then(|c| row.get(c))
            .map(|s| s.trim())
            .unwrap_or("");
        let movement = match nys_dir {
            "1" => Some("NB"),
            "2" => Some("SB"),
            "3" => Some("EB"),
            "4" => Some("WB"),
            _ => None,
        }
        .map(str::to_string);

        for (header, t) in &interval_cols {
            let value = parse_decimal_cell(&Cell::String(
                row.get(*header).cloned().unwrap_or_default(),
            ));
            if !is_present_obs_value(&value) {
                continue;
            }
            let ts = study_day.and_time(*t);
            let mut dims = BTreeMap::new();
            if !site.is_empty() {
                dims.insert("site_id".into(), json!(site.clone()));
            }
            if let Some(c) = start_col {
                if let Some(v) = row.get(c) {
                    dims.insert("count_start_time".into(), json!(v));
                }
            }
            let mut obs = Observation::new(ts, metric);
            obs.value = value;
            obs.movement = movement.clone();
            obs.direction = movement.clone();
            obs.vehicle_class = Some(vclass.to_string());
            obs.worksheet = Some(sheet.name.clone());
            obs.source_file = Some(source_file.to_string());
            obs.dimensions = dims;
            sync_obs_movement(&mut obs);
            observations.push(obs);
        }
    }

    (observations, Vec::new())
}
