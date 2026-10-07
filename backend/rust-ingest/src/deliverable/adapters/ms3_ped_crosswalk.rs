//! MS3 pedestrian crosswalk deliverables (NB/SB/EB/WB + named crosswalk row).
//! Port of `app.ingest.extractors.adapters.ms3_ped_crosswalk` (matcher).

use crate::deliverable::readers::TableSheet;
use crate::deliverable::types::{
    DeliverableExtractor, RawWorkbook, matrix_contains_text, norm_cell,
};

const CROSSWALK_MARKERS: &[&str] = &[
    "northern crosswalk",
    "southern crosswalk",
    "eastern crosswalk",
    "western crosswalk",
];

fn direction_token(cell: &serde_json::Value) -> Option<&'static str> {
    let key = norm_cell(cell);
    match key.as_str() {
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

fn is_direction_row(row: &[serde_json::Value]) -> bool {
    row.iter()
        .filter_map(direction_token)
        .filter(|t| matches!(*t, "NB" | "SB" | "EB" | "WB"))
        .count()
        >= 2
}

fn is_crosswalk_row(row: &[serde_json::Value]) -> bool {
    let text: String = row.iter().map(norm_cell).collect::<Vec<_>>().join(" ");
    CROSSWALK_MARKERS.iter().filter(|m| text.contains(*m)).count() >= 2
}

fn crosswalk_row_after(matrix: &[Vec<serde_json::Value>], direction_idx: usize) -> Option<usize> {
    for look in 1..4 {
        let candidate_idx = direction_idx + look;
        let candidate = matrix.get(candidate_idx)?;
        if is_crosswalk_row(candidate) {
            return Some(candidate_idx);
        }
    }
    None
}

fn column_map_has_directions(
    direction_row: &[serde_json::Value],
    crosswalk_row: Option<&[serde_json::Value]>,
) -> bool {
    let width = direction_row
        .len()
        .max(crosswalk_row.map(|r| r.len()).unwrap_or(0));
    for idx in 1..width {
        let direction = direction_row.get(idx);
        let movement = direction.and_then(|d| direction_token(d));
        if matches!(movement, Some("NB" | "SB" | "EB" | "WB")) {
            return true;
        }
    }
    false
}

pub fn sheet_has_ms3_crosswalk_layout(sheet: &TableSheet) -> bool {
    let matrix = sheet.full_matrix();
    if !matrix_contains_text(&matrix, "crosswalk counts") {
        return false;
    }
    for (idx, row) in matrix.iter().enumerate() {
        if !is_direction_row(row) {
            continue;
        }
        let crosswalk_idx = crosswalk_row_after(&matrix, idx);
        let crosswalk_row = crosswalk_idx.and_then(|i| matrix.get(i).map(|r| r.as_slice()));
        if crosswalk_row.is_none() {
            continue;
        }
        if column_map_has_directions(row, crosswalk_row) {
            return true;
        }
    }
    false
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
}
