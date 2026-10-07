//! NYS DTBPI / DTBPI-style CSV with I0-1..I23-4 interval columns.
//! Second adapter from `app.ingest.extractors.adapters.nds_screenline_bikes_peds`.

use crate::deliverable::readers::RawWorkbook;
use crate::deliverable::types::DeliverableExtractor;

pub use super::nds_screenline_bikes_peds::sheet_has_nys_dtbpi_layout;

pub struct NysDtbpiIntervalsAdapter;

impl NysDtbpiIntervalsAdapter {
    pub const ID: &'static str = "nys_dtbpi_intervals";
    pub const DELIVERABLE_TYPE: &'static str = "Bikes and Peds";
    pub const PRIORITY: i32 = 86;
    pub const MIN_CONFIDENCE: f64 = 0.55;
}

impl DeliverableExtractor for NysDtbpiIntervalsAdapter {
    fn id(&self) -> &str { Self::ID }
    fn deliverable_type(&self) -> &str { Self::DELIVERABLE_TYPE }
    fn priority(&self) -> i32 { Self::PRIORITY }
    fn min_confidence(&self) -> f64 { Self::MIN_CONFIDENCE }

    fn matches(&self, workbook: &RawWorkbook) -> f64 {
        if !matches!(workbook.source_kind.as_str(), "csv" | "excel" | "text") {
            return 0.0;
        }
        if workbook.sheets.iter().any(sheet_has_nys_dtbpi_layout) {
            0.9
        } else {
            0.0
        }
    }
}
