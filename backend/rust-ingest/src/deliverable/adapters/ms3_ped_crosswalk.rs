//! MS3 pedestrian crosswalk deliverables (NB/SB/EB/WB + named crosswalk row).
//! Port of `app.ingest.extractors.adapters.ms3_ped_crosswalk`.

use chrono::{Datelike, NaiveDate, NaiveTime};
use once_cell::sync::Lazy;
use regex::Regex;

use crate::deliverable::canonical::{Observation, StudyMetadata};
use crate::deliverable::config_extractor::{parse_time_only, parse_time_only_str, parse_ts, study_date_from_preamble};
use crate::deliverable::lookups::sync_obs_movement;
use crate::deliverable::numeric::{is_present_obs_value, parse_decimal_cell};
use crate::deliverable::readers::{Cell, RawWorkbook, TableSheet};
use crate::deliverable::types::DeliverableExtractor;

use super::cod_form_utils::{matrix_contains_text, norm_cell, sheet_matrix_cells, study_date_from_matrix};
use super::extract_util::{finish_workbook_extract, parse_project_code, source_basename};

const CROSSWALK_MARKERS: &[&str] = &[
    "northern crosswalk",
    "southern crosswalk",
    "eastern crosswalk",
    "western crosswalk",
];

static INTERVAL_RE: Lazy<Regex> =
    Lazy::new(|| Regex::new(r"(?i)^(\d{1,2}:\d{2}(?::\d{2})?)\s*-\s*\d{1,2}:\d{2}").unwrap());

const STOP_ROW_PREFIXES: &[&str] = &[
    "VOLUME STATS",
    "TOTAL:",
    "TOTAL",
    "PEAK HOUR",
    "AM HOURLY",
    "NOON HOURLY",
    "PM HOURLY",
    "(1) PEAK",
    "(2) NOON",
    "(3) PM",
];

fn norm_upper(cell: &Cell) -> String {
    cell.as_string().to_uppercase()
}

fn direction_token(cell: &Cell) -> Option<&'static str> {
    match norm_cell(cell).as_str() {
        "northbound" => Some("NB"),
        "southbound" => Some("SB"),
        "eastbound" => Some("EB"),
        "westbound" => Some("WB"),
        "nb" => Some("NB"),
        "sb" => Some("SB"),
        "eb" => Some("EB"),
        "wb" => Some("WB"),
        _ => None,
    }
}

fn is_direction_row(row: &[Cell]) -> bool {
    row.iter()
        .filter_map(direction_token)
        .filter(|t| matches!(*t, "NB" | "SB" | "EB" | "WB"))
        .count()
        >= 2
}

fn is_crosswalk_row(row: &[Cell]) -> bool {
    let text: String = row.iter().map(norm_cell).collect::<Vec<_>>().join(" ");
    CROSSWALK_MARKERS.iter().filter(|m| text.contains(*m)).count() >= 2
}

fn is_stop_row(row: &[Cell]) -> bool {
    let first = norm_upper(row.first().unwrap_or(&Cell::Empty));
    if first.is_empty() {
        return false;
    }
    STOP_ROW_PREFIXES.iter().any(|p| first.starts_with(p))
}

fn parse_interval_start(raw: &Cell) -> Option<NaiveTime> {
    let text = raw.as_string();
    if text.is_empty() {
        return None;
    }
    if let Some(caps) = INTERVAL_RE.captures(&text) {
        return parse_time_only_str(caps.get(1)?.as_str());
    }
    parse_time_only(raw)
}

fn crosswalk_row_after(matrix: &[Vec<Cell>], direction_idx: usize) -> (Option<usize>, usize) {
    for look in 1..4 {
        let candidate_idx = direction_idx + look;
        let Some(candidate) = matrix.get(candidate_idx) else {
            break;
        };
        if is_crosswalk_row(candidate) {
            return (Some(candidate_idx), candidate_idx + 1);
        }
    }
    (None, direction_idx + 1)
}

fn column_map(
    direction_row: &[Cell],
    crosswalk_row: Option<&[Cell]>,
) -> Vec<(usize, String, Option<String>)> {
    let width = direction_row
        .len()
        .max(crosswalk_row.map(|r| r.len()).unwrap_or(0));
    let mut mapped = Vec::new();
    for idx in 1..width {
        let movement = direction_row.get(idx).and_then(direction_token);
        if !matches!(movement, Some("NB" | "SB" | "EB" | "WB")) {
            continue;
        }
        let movement = movement.unwrap().to_string();
        let mut segment = None;
        if let Some(row) = crosswalk_row {
            if let Some(cell) = row.get(idx) {
                let label = cell.as_string();
                let key = norm_cell(cell);
                if !label.is_empty() && key != "col" && key != "col_1" {
                    segment = Some(label);
                }
            }
        }
        mapped.push((idx, movement, segment));
    }
    mapped
}

fn resolve_study_date(matrix: &[Vec<Cell>], sheet: &TableSheet, meta: &StudyMetadata) -> Option<NaiveDate> {
    study_date_from_preamble(sheet)
        .or_else(|| study_date_from_matrix(matrix))
        .or_else(|| {
            for row in matrix.iter().take(20) {
                for cell in row {
                    if let Some(dt) = parse_ts(cell) {
                        if dt.year() > 1971 {
                            return Some(dt.date());
                        }
                    }
                }
            }
            None
        })
        .or_else(|| meta.study_date.map(|d| d.date()))
}

pub fn sheet_has_ms3_crosswalk_layout(sheet: &TableSheet) -> bool {
    let matrix = sheet_matrix_cells(sheet);
    if !matrix_contains_text(&matrix, "crosswalk counts") {
        return false;
    }
    for (idx, row) in matrix.iter().enumerate() {
        if !is_direction_row(row) {
            continue;
        }
        let (crosswalk_idx, _) = crosswalk_row_after(&matrix, idx);
        let crosswalk_row = crosswalk_idx.and_then(|i| matrix.get(i).map(|r| r.as_slice()));
        if crosswalk_row.is_none() {
            continue;
        }
        if !column_map(row, crosswalk_row).is_empty() {
            return true;
        }
    }
    false
}

pub fn extract_ms3_crosswalk_sheet(
    sheet: &TableSheet,
    meta: &mut StudyMetadata,
    source_file: &str,
) -> (Vec<Observation>, Vec<String>) {
    if !sheet_has_ms3_crosswalk_layout(sheet) {
        return (Vec::new(), Vec::new());
    }

    let matrix = sheet_matrix_cells(sheet);
    let Some(study_date) = resolve_study_date(&matrix, sheet, meta) else {
        return (
            Vec::new(),
            vec![format!(
                "Sheet '{}': crosswalk layout found but no resolvable study date",
                sheet.name
            )],
        );
    };

    if meta.study_date.is_none() {
        meta.study_date = study_date.and_hms_opt(0, 0, 0);
    }

    let mut observations = Vec::new();
    let mut idx = 0usize;
    while idx < matrix.len() {
        let row = &matrix[idx];
        if !is_direction_row(row) {
            idx += 1;
            continue;
        }
        let (crosswalk_idx, mut data_idx) = crosswalk_row_after(&matrix, idx);
        let crosswalk_row = crosswalk_idx.and_then(|i| matrix.get(i).map(|r| r.as_slice()));
        let col_map = column_map(row, crosswalk_row);
        if col_map.is_empty() {
            idx += 1;
            continue;
        }

        while data_idx < matrix.len() {
            let data_row = &matrix[data_idx];
            if is_direction_row(data_row) {
                break;
            }
            if is_stop_row(data_row) {
                break;
            }
            let t = data_row
                .first()
                .and_then(|c| parse_interval_start(c));
            if t.is_none() {
                data_idx += 1;
                continue;
            }
            let t = t.unwrap();
            let ts = study_date.and_time(t);
            for (col_idx, movement, segment) in &col_map {
                let raw = data_row.get(*col_idx).unwrap_or(&Cell::Empty);
                let value = parse_decimal_cell(raw);
                if !is_present_obs_value(&value) {
                    continue;
                }
                if value.as_ref().is_some_and(|v| *v < rust_decimal::Decimal::ZERO) {
                    continue;
                }
                let mut obs = Observation::new(ts, "Pedestrian Count");
                obs.value = value;
                obs.movement = Some(movement.clone());
                obs.direction = Some(movement.clone());
                obs.vehicle_class = Some("BT-PEDS".into());
                obs.segment = segment.clone();
                obs.worksheet = Some(sheet.name.clone());
                obs.source_file = Some(source_file.to_string());
                sync_obs_movement(&mut obs);
                observations.push(obs);
            }
            data_idx += 1;
        }
        idx = data_idx;
    }

    (observations, Vec::new())
}

pub struct Ms3PedCrosswalkAdapter;

impl Ms3PedCrosswalkAdapter {
    pub const ID: &'static str = "ms3_ped_crosswalk";
    pub const DELIVERABLE_TYPE: &'static str = "Bikes and Peds";
    pub const PRIORITY: i32 = 88;
    pub const MIN_CONFIDENCE: f64 = 0.55;
}

impl DeliverableExtractor for Ms3PedCrosswalkAdapter {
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
        if workbook.source_kind != "excel" {
            return 0.0;
        }
        let hits = workbook
            .sheets
            .iter()
            .filter(|s| sheet_has_ms3_crosswalk_layout(s))
            .count();
        if hits == 0 {
            0.0
        } else {
            0.85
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
            interval_min: Some(5),
            ..Default::default()
        };
        let mut observations = Vec::new();
        let mut warnings = Vec::new();
        let mut sheets_used = Vec::new();

        for sheet in &workbook.sheets {
            let (sheet_obs, sheet_warnings) =
                extract_ms3_crosswalk_sheet(sheet, &mut meta, &source_file);
            if !sheet_obs.is_empty() {
                observations.extend(sheet_obs);
                sheets_used.push(sheet.name.clone());
            }
            warnings.extend(sheet_warnings);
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
    }
}
