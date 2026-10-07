//! NYCDOT vehicle classification workbooks (Date / Start Time / Class grids).
//! Port of `app.ingest.extractors.adapters.nyc_vehicle_class` (matcher).

use std::collections::HashSet;

use crate::deliverable::readers::TableSheet;
use crate::deliverable::types::{DeliverableExtractor, RawWorkbook};

fn has_vehicle_classification_sheet(sheet: &TableSheet) -> bool {
    for row in sheet.preamble_rows.iter().take(20) {
        let cells: Vec<String> = row
            .iter()
            .take(4)
            .map(|c| c.as_string().trim().to_uppercase())
            .collect();
        if cells.is_empty() {
            continue;
        }
        if cells[0].contains("COUNT TYPE")
            && cells.iter().skip(1).any(|c| c.contains("VEHICLE CLASSIFICATION"))
        {
            return true;
        }
        let joined = cells.join(" ");
        if joined.contains("VEHICLE CLASSIFICATION") {
            return true;
        }
    }
    let headers: HashSet<String> = sheet
        .headers
        .iter()
        .map(|h| h.trim().to_uppercase())
        .collect();
    headers.contains("DATE") && headers.contains("START TIME") && headers.contains("CLASS")
}

pub struct NycVehicleClassAdapter;

impl NycVehicleClassAdapter {
    pub const ID: &'static str = "nyc_vehicle_class";
    pub const DELIVERABLE_TYPE: &'static str = "ATR Volume";
    pub const PRIORITY: i32 = 82;
    pub const MIN_CONFIDENCE: f64 = 0.5;
}

impl DeliverableExtractor for NycVehicleClassAdapter {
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
        if workbook.sheets.iter().any(has_vehicle_classification_sheet) {
            0.8
        } else {
            0.0
        }
    }
}
