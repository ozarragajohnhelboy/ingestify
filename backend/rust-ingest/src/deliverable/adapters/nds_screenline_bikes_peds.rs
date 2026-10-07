//! NDS Screenline / Pedestrian & Bikes multi-header count grids.
//! Port of the two adapters in
//! `app.ingest.extractors.adapters.nds_screenline_bikes_peds`.

use std::collections::HashSet;

use once_cell::sync::Lazy;
use regex::Regex;

use crate::deliverable::readers::{Cell, RawWorkbook, TableSheet};
use crate::deliverable::types::DeliverableExtractor;

use super::cod_form_utils::{matrix_contains_text, norm_cell, norm_upper, sheet_matrix_cells};

static SIDE_RE: Lazy<Regex> =
    Lazy::new(|| Regex::new(r"(?i)^(east|west|north|south)\s+side$").unwrap());
static CHANNEL_RE: Lazy<Regex> = Lazy::new(|| Regex::new(r"(?i)^[A-H]$|^\d{1,2}$").unwrap());
static INTERVAL_COL_RE: Lazy<Regex> =
    Lazy::new(|| Regex::new(r"(?i)^I(\d{1,2})-([1-4])$").unwrap());

static MODE_PED: &[&str] = &["peds", "ped", "pedestrian", "pedestrians"];
static MODE_BIKE: &[&str] = &["bikes", "bike", "bicycle", "bicycles"];
static FACILITY_TOKENS: &[&str] = &["sidewalk", "street", "bike lane", "bikelane"];
static DIR_TOKENS: &[&str] = &["NB", "SB", "EB", "WB"];

fn is_time_header(cell: &Cell) -> bool {
    norm_upper(cell) == "TIME"
}

fn mode_metric_class(cell: &Cell) -> Option<&'static str> {
    let key = norm_cell(cell);
    if MODE_PED.iter().any(|m| **m == key) {
        return Some("BT-PEDS");
    }
    if MODE_BIKE.iter().any(|m| **m == key) {
        return Some("BT-BIKES");
    }
    None
}

fn mode_row_has_ped_and_bike(row: &[Cell]) -> bool {
    let modes: HashSet<&'static str> = row.iter().filter_map(mode_metric_class).collect();
    modes.contains("BT-PEDS") && modes.contains("BT-BIKES")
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
