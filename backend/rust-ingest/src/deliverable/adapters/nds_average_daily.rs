//! NDS Average Daily Volume / Class / Speed summary reports.
//! Port of `app.ingest.extractors.adapters.nds_average_daily`.

use std::collections::BTreeMap;

use chrono::{Datelike, Local, NaiveDate, NaiveDateTime};
use once_cell::sync::Lazy;
use regex::Regex;
use serde_json::json;

use crate::deliverable::canonical::{Observation, StudyMetadata};
use crate::deliverable::config_extractor::{parse_time_only, parse_ts, parse_ts_str};
use crate::deliverable::lookups::sync_obs_movement;
use crate::deliverable::numeric::{is_present_obs_value, parse_decimal_cell};
use crate::deliverable::readers::{Cell, RawWorkbook, TableSheet};
use crate::deliverable::types::DeliverableExtractor;

use super::cod_form_utils::{label_value, norm_cell, norm_upper, sheet_matrix_cells};
use super::extract_util::{parse_project_code, source_basename};

static TITLE_MARKERS: &[&str] = &[
    "average daily volume",
    "classification count average",
    "speed count average",
];
static DIR_RE: Lazy<Regex> =
    Lazy::new(|| Regex::new(r"(?i)^(north|south|east|west)\s*bound$").unwrap());
static SPEED_BIN_RE: Lazy<Regex> = Lazy::new(|| {
    Regex::new(r"(?i)^\d+(\.\d+)?\s*-\s*\d+(\.\d+)?$|^\d+\s*\+$|^\d+\s*\+\s*$").unwrap()
});
static STOP_PREFIXES: &[&str] = &["TOTAL", "AVERAGE", "ADT", "PEAK", "GRAND"];

fn collapsed(text: &str) -> String {
    text.split_whitespace().collect::<Vec<_>>().join(" ").to_lowercase()
}

fn matrix_has(matrix: &[Vec<Cell>], needle: &str) -> bool {
    let key = collapsed(needle);
    matrix
        .iter()
        .flat_map(|r| r.iter())
        .any(|c| collapsed(&norm_cell(c)).contains(&key))
}

pub fn workbook_is_average_daily_report(workbook: &RawWorkbook) -> bool {
    for sheet in &workbook.sheets {
        let matrix = sheet_matrix_cells(sheet);
        if TITLE_MARKERS.iter().any(|m| matrix_has(&matrix, m)) {
            return true;
        }
    }
    false
}

fn dir_token(cell: &Cell) -> Option<String> {
    let text = cell.as_string();
    if let Some(caps) = DIR_RE.captures(&text) {
        let dir = caps.get(1).unwrap().as_str().to_lowercase();
        return Some(
            match dir.as_str() {
                "north" => "NB",
                "south" => "SB",
                "east" => "EB",
                "west" => "WB",
                _ => return None,
            }
            .to_string(),
        );
    }
    let token = norm_upper(cell);
    if ["NB", "SB", "EB", "WB"].contains(&token.as_str()) {
        Some(token)
    } else {
        None
    }
}

fn study_date(matrix: &[Vec<Cell>]) -> Option<NaiveDate> {
    if let Some(raw) = label_value(matrix, &["date", "start time", "start date"]) {
        if let Some(dt) = parse_ts_str(&raw) {
            if dt.year() > 1971 {
                return Some(dt.date());
            }
        }
    }
    for row in matrix.iter().take(15) {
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

fn fill_meta(matrix: &[Vec<Cell>], meta: &mut StudyMetadata, project_hint: Option<&str>, source_file: &str) {
    if meta.project_id.is_none() {
        meta.project_id = parse_project_code(
            project_hint
                .or(label_value(matrix, &["project #", "project id", "project"]).as_deref())
                .or(Some(source_file)),
        );
    }
    if meta.city.is_none() {
        meta.city = label_value(matrix, &["city"]);
    }
    if meta.location_on.is_none() {
        for row in matrix.iter().take(8) {
            let cells: Vec<String> = row
                .iter()
                .map(|c| c.as_string())
                .filter(|s| !s.is_empty())
                .collect();
            if cells.len() == 1
                && !cells[0].contains(':')
                && !cells[0].to_lowercase().contains("average")
            {
                let lower = cells[0].to_lowercase();
                if lower.contains("prepared") || lower.contains("nds") {
                    continue;
                }
                meta.location_on = Some(cells[0].clone());
                break;
            }
        }
    }
}

fn forward_fill_row(row: &[Cell]) -> Vec<Option<String>> {
    let mut out = Vec::new();
    let mut last: Option<String> = None;
    for cell in row {
        let text = cell.as_string();
        if !text.is_empty() {
            last = Some(text);
            out.push(last.clone());
        } else {
            out.push(last.clone());
        }
    }
    out
}

fn row_time(cell: &Cell, study_date: NaiveDate) -> Option<NaiveDateTime> {
    if let Some(t) = parse_time_only(cell) {
        return Some(study_date.and_time(t));
    }
    if let Cell::Float(f) = cell {
        if (0.0..1.5).contains(f) {
            let seconds = (f * 86400.0).round() as i64;
            return study_date
                .and_hms_opt(0, 0, 0)
                .map(|base| base + chrono::Duration::seconds(seconds));
        }
    }
    None
}

fn is_stop_row(row: &[Cell]) -> bool {
    let first = norm_upper(row.first().unwrap_or(&Cell::Empty));
    if first.is_empty() {
        return false;
    }
    STOP_PREFIXES
        .iter()
        .any(|p| first.starts_with(p))
        && row_time(row.first().unwrap_or(&Cell::Empty), Local::now().date_naive()).is_none()
}

pub fn extract_average_volume_sheet(
    sheet: &TableSheet,
    meta: &mut StudyMetadata,
    source_file: &str,
    project_hint: Option<&str>,
) -> (Vec<Observation>, Vec<String>) {
    let matrix = sheet_matrix_cells(sheet);
    if !matrix_has(&matrix, "average daily volume") {
        return (Vec::new(), Vec::new());
    }

    let study_date = study_date(&matrix).unwrap_or_else(|| Local::now().date_naive());
    if meta.study_date.is_none() {
        meta.study_date = study_date.and_hms_opt(0, 0, 0);
    }
    fill_meta(&matrix, meta, project_hint, source_file);
    if meta.interval_min.is_none() {
        meta.interval_min = Some(60);
    }

    let mut dir_idx = None;
    for (idx, row) in matrix.iter().enumerate() {
        if row.iter().filter(|c| dir_token(c).is_some()).count() >= 2 {
            dir_idx = Some(idx);
            break;
        }
    }
    let Some(dir_idx) = dir_idx else {
        return (
            Vec::new(),
            vec![format!(
                "Sheet '{}': no directional headers for average daily volume",
                sheet.name
            )],
        );
    };

    let dir_row = &matrix[dir_idx];
    let day_row = if dir_idx > 0 {
        forward_fill_row(&matrix[dir_idx - 1])
    } else {
        vec![None; dir_row.len()]
    };
    let mut columns: Vec<(usize, String, Option<String>)> = Vec::new();
    for (col_idx, cell) in dir_row.iter().enumerate() {
        let Some(movement) = dir_token(cell) else {
            continue;
        };
        let day_label = day_row
            .get(col_idx)
            .and_then(|d| d.as_ref())
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty());
        columns.push((col_idx, movement, day_label));
    }

    let mut observations = Vec::new();
    for row in matrix.iter().skip(dir_idx + 1) {
        if row.is_empty() {
            continue;
        }
        let mut ts = None;
        for cell in row.iter().take(3) {
            ts = row_time(cell, study_date);
            if ts.is_some() {
                break;
            }
        }
        let Some(ts) = ts else {
            if !observations.is_empty() && is_stop_row(row) {
                break;
            }
            continue;
        };
        for (col_idx, movement, day_label) in &columns {
            let value = row.get(*col_idx).and_then(|c| parse_decimal_cell(c));
            if !is_present_obs_value(&value) {
                continue;
            }
            let mut dims = BTreeMap::new();
            if let Some(d) = day_label {
                dims.insert("day_label".into(), json!(d));
            }
            let mut obs = Observation::new(ts, "Volume Count");
            obs.value = value;
            obs.movement = Some(movement.clone());
            obs.direction = Some(movement.clone());
            obs.worksheet = Some(sheet.name.clone());
            obs.source_file = Some(source_file.to_string());
            obs.dimensions = dims;
            sync_obs_movement(&mut obs);
            observations.push(obs);
        }
    }
    (observations, Vec::new())
}

pub fn extract_average_speed_sheet(
    sheet: &TableSheet,
    meta: &mut StudyMetadata,
    source_file: &str,
    project_hint: Option<&str>,
) -> (Vec<Observation>, Vec<String>) {
    let matrix = sheet_matrix_cells(sheet);
    if !matrix_has(&matrix, "speed count average") {
        return (Vec::new(), Vec::new());
    }

    let study_date = study_date(&matrix)
        .or_else(|| meta.study_date.map(|d| d.date()))
        .unwrap_or_else(|| Local::now().date_naive());
    if meta.study_date.is_none() {
        meta.study_date = study_date.and_hms_opt(0, 0, 0);
    }
    fill_meta(&matrix, meta, project_hint, source_file);
    if meta.interval_min.is_none() {
        meta.interval_min = Some(60);
    }

    let mut header_idx = None;
    for (idx, row) in matrix.iter().enumerate() {
        let bins = row
            .iter()
            .filter(|c| SPEED_BIN_RE.is_match(&c.as_string()))
            .count();
        if bins >= 3 && row.iter().any(|c| norm_cell(c) == "time") {
            header_idx = Some(idx);
            break;
        }
    }
    let Some(header_idx) = header_idx else {
        return (Vec::new(), Vec::new());
    };

    let header = &matrix[header_idx];
    let bin_cols: Vec<(usize, String)> = header
        .iter()
        .enumerate()
        .filter_map(|(i, c)| {
            let t = c.as_string();
            if SPEED_BIN_RE.is_match(&t) {
                Some((i, t))
            } else {
                None
            }
        })
        .collect();
    let time_col = header
        .iter()
        .position(|c| norm_cell(c) == "time")
        .unwrap_or(2);

    let mut observations = Vec::new();
    for row in matrix.iter().skip(header_idx + 1) {
        if row.is_empty() {
            continue;
        }
        let mut ts = row.get(time_col).and_then(|c| row_time(c, study_date));
        if ts.is_none() {
            for cell in row.iter().take(3) {
                ts = row_time(cell, study_date);
                if ts.is_some() {
                    break;
                }
            }
        }
        let Some(ts) = ts else {
            continue;
        };
        for (col_idx, bin_label) in &bin_cols {
            let value = row.get(*col_idx).and_then(|c| parse_decimal_cell(c));
            if !is_present_obs_value(&value) {
                continue;
            }
            let mut dims = BTreeMap::new();
            dims.insert("speed_bin".into(), json!(bin_label));
            let mut obs = Observation::new(ts, "Speed Bin Count");
            obs.value = value;
            obs.lane = Some(bin_label.clone());
            obs.worksheet = Some(sheet.name.clone());
            obs.source_file = Some(source_file.to_string());
            obs.dimensions = dims;
            observations.push(obs);
        }
    }
    (observations, Vec::new())
}

fn infer_deliverable_type(workbook: &RawWorkbook) -> &'static str {
    for sheet in &workbook.sheets {
        let matrix = sheet_matrix_cells(sheet);
        if matrix_has(&matrix, "average daily volume") {
            return "ATR Volume";
        }
    }
    for sheet in &workbook.sheets {
        let matrix = sheet_matrix_cells(sheet);
        if matrix_has(&matrix, "speed count average") {
            return "ATR Speed";
        }
    }
    "ATR Volume"
}

pub struct NdsAverageDailyAdapter;

impl NdsAverageDailyAdapter {
    pub const ID: &'static str = "nds_average_daily";
    pub const DELIVERABLE_TYPE: &'static str = "ATR Volume";
    pub const PRIORITY: i32 = 91;
    pub const MIN_CONFIDENCE: f64 = 0.55;
}

impl DeliverableExtractor for NdsAverageDailyAdapter {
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
            0.96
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
            deliverable_type: infer_deliverable_type(workbook).to_string(),
            project_id: parse_project_code(project_hint),
            source_file: Some(source_file.clone()),
            interval_min: Some(60),
            ..Default::default()
        };
        let mut observations = Vec::new();
        let mut warnings = Vec::new();
        let mut sheets_used = Vec::new();

        for sheet in &workbook.sheets {
            for extractor in [extract_average_volume_sheet, extract_average_speed_sheet] {
                let (sheet_obs, sheet_warnings) =
                    extractor(sheet, &mut meta, &source_file, project_hint);
                warnings.extend(sheet_warnings);
                if !sheet_obs.is_empty() {
                    observations.extend(sheet_obs);
                    if !sheets_used.contains(&sheet.name) {
                        sheets_used.push(sheet.name.clone());
                    }
                }
            }
        }

        if observations.is_empty() {
            anyhow::bail!("{}: no observations produced for {source_file}", Self::ID);
        }
        if sheets_used.len() == 1 {
            meta.worksheet = Some(sheets_used[0].clone());
        }
        meta.extras.insert("worksheets".into(), json!(sheets_used));

        Ok(crate::deliverable::canonical::CanonicalDataset {
            metadata: meta,
            observations,
            source_format: workbook.source_kind.clone(),
            extractor_id: Self::ID.to_string(),
            warnings,
        })
    }
}
