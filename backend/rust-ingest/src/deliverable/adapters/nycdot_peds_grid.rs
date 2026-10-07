//! NYCDOT Peds presentation grid (`Start Time` + numbered sidewalk/crossing cols).
//! Port of `NycdotPedsGridAdapter` in `app.ingest.extractors.adapters.nycdot_grid`.

use crate::deliverable::readers::{Cell, RawWorkbook, TableSheet};
use crate::deliverable::types::DeliverableExtractor;

use super::cod_form_utils::sheet_matrix_cells;

fn header_row_idx(rows: &[Vec<Cell>]) -> Option<usize> {
    for (i, row) in rows.iter().enumerate() {
        let cells: Vec<String> = row.iter().map(|c| c.as_string()).collect();
        if cells
            .first()
            .map(|c| c.to_lowercase() == "start time")
            .unwrap_or(false)
            && cells
                .iter()
                .skip(1)
                .filter(|c| !c.is_empty() && c.chars().all(|ch| ch.is_ascii_digit()))
                .count()
                >= 2
        {
            return Some(i);
        }
    }
    None
}

fn sheet_has_peds_grid(sheet: &TableSheet) -> bool {
    header_row_idx(&sheet_matrix_cells(sheet)).is_some()
}

pub struct NycdotPedsGridAdapter;

impl NycdotPedsGridAdapter {
    pub const ID: &'static str = "nycdot_peds_grid";
    pub const DELIVERABLE_TYPE: &'static str = "Bikes and Peds";
    pub const PRIORITY: i32 = 94;
    pub const MIN_CONFIDENCE: f64 = 0.5;
}

impl DeliverableExtractor for NycdotPedsGridAdapter {
    fn id(&self) -> &str { Self::ID }
    fn deliverable_type(&self) -> &str { Self::DELIVERABLE_TYPE }
    fn priority(&self) -> i32 { Self::PRIORITY }
    fn min_confidence(&self) -> f64 { Self::MIN_CONFIDENCE }

    fn matches(&self, workbook: &RawWorkbook) -> f64 {
        if workbook.source_kind != "excel" {
            return 0.0;
        }
        if workbook.sheets.iter().any(sheet_has_peds_grid) {
            0.7
        } else {
            0.0
        }
    }
}
