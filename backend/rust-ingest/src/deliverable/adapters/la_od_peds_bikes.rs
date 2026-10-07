//! Louisiana Origin-Destination peds/bikes deliverables.
//! Port of `app.ingest.extractors.adapters.la_od_peds_bikes` (matcher).

use crate::deliverable::readers::{Cell, RawWorkbook, TableSheet};
use crate::deliverable::types::DeliverableExtractor;

use super::cod_form_utils::{matrix_contains_text, sheet_matrix_cells};

fn headers_match_od_layout(cells: &[Cell]) -> bool {
    let joined: String = cells
        .iter()
        .map(|c| c.as_string().to_lowercase())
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
    let header_cells: Vec<Cell> =
        sheet.headers.iter().map(|h| Cell::String(h.clone())).collect();
    if headers_match_od_layout(&header_cells) {
        return true;
    }
    matrix.iter().any(|row| headers_match_od_layout(row))
}

pub struct LaOdPedsBikesAdapter;

impl LaOdPedsBikesAdapter {
    pub const ID: &'static str = "la_od_peds_bikes";
    pub const DELIVERABLE_TYPE: &'static str = "Bikes and Peds";
    pub const PRIORITY: i32 = 87;
    pub const MIN_CONFIDENCE: f64 = 0.55;
}

impl DeliverableExtractor for LaOdPedsBikesAdapter {
    fn id(&self) -> &str { Self::ID }
    fn deliverable_type(&self) -> &str { Self::DELIVERABLE_TYPE }
    fn priority(&self) -> i32 { Self::PRIORITY }
    fn min_confidence(&self) -> f64 { Self::MIN_CONFIDENCE }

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
}
