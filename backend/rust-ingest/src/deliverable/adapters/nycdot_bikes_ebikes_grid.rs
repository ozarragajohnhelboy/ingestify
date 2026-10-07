//! NYCDOT Bikes Peds Ebikes custom template.
//! Port of `NycdotBikesEbikesGridAdapter` in `app.ingest.extractors.adapters.nycdot_grid`.

use crate::deliverable::readers::{RawWorkbook, TableSheet};
use crate::deliverable::types::DeliverableExtractor;

use super::cod_form_utils::sheet_matrix_cells;
use super::nycdot_tmc_grid::{dir_row_index, is_bikes_ebikes_grid};

fn sheet_matches(sheet: &TableSheet) -> bool {
    let rows = sheet_matrix_cells(sheet);
    if let Some(didx) = dir_row_index(&rows, 2) {
        return is_bikes_ebikes_grid(&rows, didx);
    }
    false
}

pub struct NycdotBikesEbikesGridAdapter;

impl NycdotBikesEbikesGridAdapter {
    pub const ID: &'static str = "nycdot_bikes_ebikes_grid";
    pub const DELIVERABLE_TYPE: &'static str = "Bikes and Peds";
    pub const PRIORITY: i32 = 96;
    pub const MIN_CONFIDENCE: f64 = 0.5;
}

impl DeliverableExtractor for NycdotBikesEbikesGridAdapter {
    fn id(&self) -> &str { Self::ID }
    fn deliverable_type(&self) -> &str { Self::DELIVERABLE_TYPE }
    fn priority(&self) -> i32 { Self::PRIORITY }
    fn min_confidence(&self) -> f64 { Self::MIN_CONFIDENCE }

    fn matches(&self, workbook: &RawWorkbook) -> f64 {
        if workbook.source_kind != "excel" {
            return 0.0;
        }
        if workbook.sheets.iter().any(sheet_matches) {
            0.85
        } else {
            0.0
        }
    }
}
