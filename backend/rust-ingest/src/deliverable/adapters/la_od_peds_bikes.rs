//! Louisiana Origin-Destination peds/bikes deliverables.
//! Port of `app.ingest.extractors.adapters.la_od_peds_bikes`.

use std::collections::BTreeMap;

use chrono::{Datelike, NaiveDate, NaiveDateTime, NaiveTime};
use once_cell::sync::Lazy;
use regex::Regex;
use rust_decimal::Decimal;
use serde_json::json;

use crate::deliverable::canonical::{Observation, StudyMetadata};
use crate::deliverable::config_extractor::{parse_time_only, parse_ts, study_date_from_preamble};
use crate::deliverable::lookups::{leg_cardinal_token, movement_token_from_text};
use crate::deliverable::numeric::{is_present_obs_value, parse_decimal_cell};
use crate::deliverable::readers::{Cell, RawWorkbook, TableSheet};
use crate::deliverable::types::DeliverableExtractor;

use super::cod_form_utils::{
    label_value, matrix_contains_text, norm_cell, sheet_matrix_cells, study_date_from_matrix,
};
use super::extract_util::{finish_workbook_extract, parse_project_code, source_basename};

const COL_ORIGIN_ZONE: usize = 0;
const COL_ORIGIN_LOCATION: usize = 1;
const COL_MODE: usize = 2;
const COL_COUNT: usize = 3;
const COL_ENTER_SIDE: usize = 4;
const COL_ORIGIN_PLACE: usize = 5;
const COL_ENTER_TIMESTAMP: usize = 6;
const COL_CROSS_ZONE: usize = 7;
const COL_CROSS_STREET: usize = 8;
const COL_CROSS_DIRECTION: usize = 9;
const COL_CROSS_TIME: usize = 10;
const COL_CROSS_LOCATION: usize = 11;
const COL_EXIT_TIME: usize = 12;
const COL_EXIT_SIDE: usize = 13;
const COL_DEST_PLACE: usize = 14;
const COL_NOTES: usize = 15;

static ZONE_RE: Lazy<Regex> = Lazy::new(|| Regex::new(r"(?i)^#(\d+)$").unwrap());
const NO_MOVEMENTS: &str = "no recorded movements";

fn headers_match_od_layout(cells: &[Cell]) -> bool {
    let joined: String = cells
        .iter()
        .map(|c| norm_cell(c))
        .collect::<Vec<_>>()
        .join(" ");
    joined.contains("origin zone")
        && joined.contains("pedestrian")
        && joined.contains("bikes")
        && joined.contains("timestamp when entered")
}

pub fn sheet_has_la_od_layout(sheet: &TableSheet) -> bool {
    let matrix = sheet_matrix_cells(sheet);
    if !matrix_contains_text(&matrix, "origin-destination") {
        return false;
    }
    let header_cells: Vec<Cell> = sheet
        .headers
        .iter()
        .map(|h| Cell::String(h.clone()))
        .collect();
    if headers_match_od_layout(&header_cells) {
        return true;
    }
    matrix.iter().any(|row| headers_match_od_layout(row))
}

fn cell(row: &[String], idx: usize) -> Option<&str> {
    row.get(idx).map(|s| s.as_str())
}

fn text_opt(value: Option<&str>) -> Option<String> {
    value.map(str::trim).filter(|s| !s.is_empty()).map(str::to_string)
}

fn zone_id(value: Option<&str>) -> Option<String> {
    let text = text_opt(value)?;
    if let Some(caps) = ZONE_RE.captures(&text) {
        if let Ok(n) = caps.get(1).unwrap().as_str().parse::<i64>() {
            return Some(format!("{n:03}"));
        }
    }
    Some(text)
}

fn normalize_mode(mode: &str) -> String {
    match norm_cell(&Cell::String(mode.to_string())).as_str() {
        "e bike" | "ebike" => "Bike".to_string(),
        "e scooter" | "escooter" => "E Scooter".to_string(),
        _ => mode.trim().to_string(),
    }
}

fn metric_for_mode(mode: &str) -> String {
    let key = norm_cell(&Cell::String(normalize_mode(mode)));
    if key.contains("bike") {
        return "Bike Count".into();
    }
    if key.contains("ped") {
        return "Pedestrian Count".into();
    }
    if key.contains("scooter") {
        return "Scooter Count".into();
    }
    "Volume Count".into()
}

fn vehicle_class_for_mode(mode: &str) -> Option<String> {
    let key = norm_cell(&Cell::String(normalize_mode(mode)));
    if key.contains("ped") {
        return Some("BT-PEDS".into());
    }
    if key.contains("bike") {
        return Some("BT-BIKES".into());
    }
    if key.contains("scooter") {
        return Some("BT-SCOOTER".into());
    }
    None
}

fn combine_timestamp(study_date: NaiveDate, raw: &Cell) -> Option<NaiveDateTime> {
    if let Cell::DateTime(dt) = raw {
        if dt.year() > 1971 {
            return Some(*dt);
        }
        return Some(study_date.and_time(dt.time()));
    }
    if let Cell::Time(t) = raw {
        return Some(study_date.and_time(*t));
    }
    if let Cell::Date(d) = raw {
        if d.year() > 1971 {
            return d.and_hms_opt(0, 0, 0);
        }
        return Some(study_date.and_time(NaiveTime::from_hms_opt(0, 0, 0)?));
    }
    if let Some(dt) = parse_ts(raw) {
        if dt.year() > 1971 {
            return Some(dt);
        }
        return Some(study_date.and_time(dt.time()));
    }
    if let Some(t) = parse_time_only(raw) {
        return Some(study_date.and_time(t));
    }
    None
}

fn row_has_event_data(row: &[String]) -> bool {
    (COL_MODE..=COL_NOTES).any(|idx| {
        cell(row, idx)
            .map(|s| !s.trim().is_empty())
            .unwrap_or(false)
    })
}

fn row_timestamp(study_date: NaiveDate, row: &[String]) -> Option<NaiveDateTime> {
    for idx in [COL_ENTER_TIMESTAMP, COL_CROSS_TIME, COL_EXIT_TIME] {
        if let Some(s) = cell(row, idx) {
            if let Some(ts) = combine_timestamp(study_date, &Cell::String(s.to_string())) {
                return Some(ts);
            }
        }
    }
    None
}

fn dimensions_for_row(
    origin_zone: Option<&str>,
    origin_location: Option<&str>,
    row: &[String],
    incomplete: bool,
) -> BTreeMap<String, serde_json::Value> {
    let mut dims = BTreeMap::new();
    dims.insert("exact_od_legs".into(), json!(true));
    if let Some(z) = origin_zone {
        dims.insert("origin_zone".into(), json!(z));
    }
    if let Some(loc) = origin_location {
        dims.insert("origin_location".into(), json!(loc));
    }
    if incomplete {
        dims.insert("incomplete".into(), json!(true));
    }
    let mapping: [(&str, usize); 9] = [
        ("enter_side", COL_ENTER_SIDE),
        ("origin_place", COL_ORIGIN_PLACE),
        ("cross_zone", COL_CROSS_ZONE),
        ("cross_street", COL_CROSS_STREET),
        ("cross_direction", COL_CROSS_DIRECTION),
        ("cross_location", COL_CROSS_LOCATION),
        ("exit_side", COL_EXIT_SIDE),
        ("destination_place", COL_DEST_PLACE),
        ("notes", COL_NOTES),
    ];
    for (key, idx) in mapping {
        if let Some(v) = text_opt(cell(row, idx)) {
            dims.insert(key.into(), json!(v));
        }
    }
    dims
}

fn resolve_study_date(sheet: &TableSheet, matrix: &[Vec<Cell>], meta: &StudyMetadata) -> Option<NaiveDate> {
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

pub fn extract_la_od_sheet(
    sheet: &TableSheet,
    meta: &mut StudyMetadata,
    source_file: &str,
) -> (Vec<Observation>, Vec<String>) {
    if !sheet_has_la_od_layout(sheet) {
        return (Vec::new(), Vec::new());
    }

    let matrix = sheet_matrix_cells(sheet);
    let Some(study_date) = resolve_study_date(sheet, &matrix, meta) else {
        return (
            Vec::new(),
            vec![format!(
                "Sheet '{}': OD layout found but no resolvable study date",
                sheet.name
            )],
        );
    };

    if meta.study_date.is_none() {
        meta.study_date = study_date.and_hms_opt(0, 0, 0);
    }
    if meta.city.is_none() {
        meta.city = label_value(&matrix, &["city"]);
    }

    let mut observations = Vec::new();
    let mut warnings = Vec::new();
    let mut current_zone_id: Option<String> = None;
    let mut current_zone_location: Option<String> = None;

    for row in &sheet.raw_rows {
        let cells: Vec<String> = row.clone();

        if let Some(zone_raw) = text_opt(cell(&cells, COL_ORIGIN_ZONE)) {
            current_zone_id = zone_id(Some(&zone_raw)).or(Some(zone_raw));
            if let Some(loc) = text_opt(cell(&cells, COL_ORIGIN_LOCATION)) {
                current_zone_location = Some(loc);
            }
        }

        let notes = norm_cell(&Cell::String(
            cell(&cells, COL_NOTES).unwrap_or("").to_string(),
        ));
        let is_no_movements = notes == NO_MOVEMENTS;
        if !is_no_movements && !row_has_event_data(&cells) {
            continue;
        }

        let mode = text_opt(cell(&cells, COL_MODE));
        let count = cell(&cells, COL_COUNT)
            .map(|s| parse_decimal_cell(&Cell::String(s.to_string())))
            .flatten();
        let is_primary = mode.is_some() && is_present_obs_value(&count);

        let mut ts = row_timestamp(study_date, &cells);
        if ts.is_none() {
            if is_no_movements || text_opt(cell(&cells, COL_ORIGIN_ZONE)).is_some() {
                ts = study_date.and_hms_opt(0, 0, 0);
            } else {
                warnings.push(format!(
                    "Sheet '{}': skipped incomplete OD row because no timestamp was found",
                    sheet.name
                ));
                continue;
            }
        }
        let ts = ts.unwrap();

        let crossing = text_opt(cell(&cells, COL_CROSS_DIRECTION));
        let entry_name = leg_cardinal_token(cell(&cells, COL_ENTER_SIDE));
        let exit_name = leg_cardinal_token(cell(&cells, COL_EXIT_SIDE));
        let segment = current_zone_location
            .clone()
            .or_else(|| current_zone_id.clone());

        if is_primary {
            let mode_str = mode.as_deref().unwrap_or("");
            let normalized = normalize_mode(mode_str);
            let vehicle_class = vehicle_class_for_mode(mode_str).unwrap_or_else(|| normalized.clone());
            let mut obs = Observation::new(ts, metric_for_mode(mode_str));
            obs.value = count;
            obs.direction = crossing.clone();
            obs.vehicle_class = Some(vehicle_class);
            obs.segment = segment;
            obs.entry_name = entry_name;
            obs.exit_name = exit_name;
            obs.worksheet = Some(sheet.name.clone());
            obs.source_file = Some(source_file.to_string());
            obs.dimensions = dimensions_for_row(
                current_zone_id.as_deref(),
                current_zone_location.as_deref(),
                &cells,
                false,
            );
            observations.push(obs);
            continue;
        }

        let (metric, vehicle_class, value) = if is_no_movements {
            ("Volume Count".to_string(), None, Some(Decimal::ZERO))
        } else if let Some(ref m) = mode {
            (
                metric_for_mode(m),
                vehicle_class_for_mode(m).or_else(|| Some(normalize_mode(m))),
                if is_present_obs_value(&count) {
                    count
                } else {
                    None
                },
            )
        } else {
            ("Volume Count".to_string(), None, count.filter(|_| is_present_obs_value(&count)))
        };

        let mut obs = Observation::new(ts, metric);
        obs.value = value;
        obs.direction = crossing.clone();
        obs.vehicle_class = vehicle_class;
        obs.segment = segment;
        obs.entry_name = entry_name;
        obs.exit_name = exit_name;
        obs.worksheet = Some(sheet.name.clone());
        obs.source_file = Some(source_file.to_string());
        obs.dimensions = dimensions_for_row(
            current_zone_id.as_deref(),
            current_zone_location.as_deref(),
            &cells,
            true,
        );
        observations.push(obs);
    }

    for obs in &mut observations {
        obs.movement = movement_token_from_text(obs.direction.as_deref());
    }

    (observations, warnings)
}

pub struct LaOdPedsBikesAdapter;

impl LaOdPedsBikesAdapter {
    pub const ID: &'static str = "la_od_peds_bikes";
    pub const DELIVERABLE_TYPE: &'static str = "Bikes and Peds";
    pub const PRIORITY: i32 = 87;
    pub const MIN_CONFIDENCE: f64 = 0.55;
}

impl DeliverableExtractor for LaOdPedsBikesAdapter {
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
        if workbook.sheets.iter().any(sheet_has_la_od_layout) {
            0.9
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
            ..Default::default()
        };
        let mut observations = Vec::new();
        let mut warnings = Vec::new();
        let mut sheets_used = Vec::new();

        for sheet in &workbook.sheets {
            let (sheet_obs, sheet_warnings) = extract_la_od_sheet(sheet, &mut meta, &source_file);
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
