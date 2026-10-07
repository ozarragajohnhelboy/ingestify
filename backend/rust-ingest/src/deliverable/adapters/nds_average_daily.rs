//! NDS Average Daily Volume / Class / Speed summary reports.
//! Port of `app.ingest.extractors.adapters.nds_average_daily` (matcher).

use crate::deliverable::readers::RawWorkbook;
use crate::deliverable::types::DeliverableExtractor;

use super::cod_form_utils::{norm_cell, sheet_matrix_cells};

static TITLE_MARKERS: &[&str] = &[
    "average daily volume",
    "classification count average",
    "speed count average",
];

fn collapsed(text: &str) -> String {
    text.split_whitespace().collect::<Vec<_>>().join(" ").to_lowercase()
}

pub fn workbook_is_average_daily_report(workbook: &RawWorkbook) -> bool {
    for sheet in &workbook.sheets {
        let matrix = sheet_matrix_cells(sheet);
        for marker in TITLE_MARKERS {
            let key = collapsed(marker);
            for row in &matrix {
                for cell in row {
                    if collapsed(&norm_cell(cell)).contains(&key) {
                        return true;
                    }
                }
            }
        }
    }
    false
}

pub struct NdsAverageDailyAdapter;

impl NdsAverageDailyAdapter {
    pub const ID: &'static str = "nds_average_daily";
    pub const DELIVERABLE_TYPE: &'static str = "ATR Volume";
    pub const PRIORITY: i32 = 91;
    pub const MIN_CONFIDENCE: f64 = 0.55;
}

impl DeliverableExtractor for NdsAverageDailyAdapter {
    fn id(&self) -> &str { Self::ID }
    fn deliverable_type(&self) -> &str { Self::DELIVERABLE_TYPE }
    fn priority(&self) -> i32 { Self::PRIORITY }
    fn min_confidence(&self) -> f64 { Self::MIN_CONFIDENCE }

    fn matches(&self, workbook: &RawWorkbook) -> f64 {
        if !matches!(workbook.source_kind.as_str(), "excel" | "xls") {
            return 0.0;
        }
        if workbook_is_average_daily_report(workbook) {
            0.96
        } else {
            0.0
        }
    }
}
