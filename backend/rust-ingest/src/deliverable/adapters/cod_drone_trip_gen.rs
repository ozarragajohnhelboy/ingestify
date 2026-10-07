//! CoD drone trip-generation workbooks (IN/OUT columns with approach labels).
//! Port of `app.ingest.extractors.adapters.cod_drone_trip_gen` (matcher).

use crate::deliverable::readers::{Cell, RawWorkbook, TableSheet};
use crate::deliverable::types::DeliverableExtractor;

use super::cod_form_utils::{
    approach_from_direction_label, flow_from_header, is_direction_row, is_in_out_row,
    matrix_contains_text, parse_bracket_location_id, sheet_matrix_cells,
};

fn resolve_layout(sheet: &TableSheet) -> bool {
    let matrix = sheet_matrix_cells(sheet);
    if !matrix_contains_text(&matrix, "trip generation") {
        return false;
    }

    let headers_as_str: Vec<String> = sheet.headers.iter().map(|h| h.trim().to_string()).collect();
    if !is_in_out_row(&headers_as_str) {
        return false;
    }

    let direction_row_present = sheet.raw_rows.iter().take(3).any(|row| {
        let cells: Vec<Cell> = row.iter().map(|c| Cell::String(c.clone())).collect();
        is_direction_row(&cells)
    });
    if !direction_row_present {
        return false;
    }

    let direction_row: Vec<String> = sheet
        .raw_rows
        .iter()
        .take(3)
        .find(|row| {
            let cells: Vec<Cell> = row.iter().map(|c| Cell::String(c.clone())).collect();
            is_direction_row(&cells)
        })
        .cloned()
        .unwrap_or_default();

    for (idx, header) in sheet.headers.iter().enumerate() {
        if flow_from_header(header).is_none() {
            continue;
        }
        let direction = direction_row.get(idx).cloned().unwrap_or_default();
        if approach_from_direction_label(&direction).is_none() {
            continue;
        }
        return true;
    }
    // Fall through: at least one preamble row with a bracketed location id
    // still signals the layout even if the column map is uncertain.
    sheet
        .preamble_rows
        .iter()
        .any(|row| row.iter().any(|c| parse_bracket_location_id(&c.as_string()).is_some()))
        && is_in_out_row(&headers_as_str)
}

pub struct CodDroneTripGenAdapter;

impl CodDroneTripGenAdapter {
    pub const ID: &'static str = "cod_drone_trip_gen";
    pub const DELIVERABLE_TYPE: &'static str = "Drone";
    pub const PRIORITY: i32 = 92;
    pub const MIN_CONFIDENCE: f64 = 0.5;
}

impl DeliverableExtractor for CodDroneTripGenAdapter {
    fn id(&self) -> &str { Self::ID }
    fn deliverable_type(&self) -> &str { Self::DELIVERABLE_TYPE }
    fn priority(&self) -> i32 { Self::PRIORITY }
    fn min_confidence(&self) -> f64 { Self::MIN_CONFIDENCE }

    fn matches(&self, workbook: &RawWorkbook) -> f64 {
        if workbook.source_kind != "excel" {
            return 0.0;
        }
        if workbook.sheets.iter().any(resolve_layout) {
            0.9
        } else {
            0.0
        }
    }
}
