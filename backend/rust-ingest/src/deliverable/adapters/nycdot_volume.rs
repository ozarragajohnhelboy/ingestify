//! NYCDOT ATR volume sheets.
//! Port of `NycdotVolumeAdapter` in `app.ingest.extractors.adapters.nycdot_grid`.

use std::collections::HashSet;

use crate::deliverable::readers::{Cell, RawWorkbook, TableSheet};
use crate::deliverable::types::DeliverableExtractor;

static VOLUME_DIRECTION_HEADERS: &[&str] = &["nb", "sb", "eb", "wb"];

fn preamble_label_value(sheet: &TableSheet, labels: &[&str]) -> Option<String> {
    let targets: Vec<String> = labels
        .iter()
        .map(|l| l.to_lowercase().trim_end_matches(':').to_string())
        .collect();
    for row in &sheet.preamble_rows {
        if row.is_empty() {
            continue;
        }
        let head = row[0].as_string().to_lowercase();
        let head = head.trim_end_matches(':').to_string();
        if !targets.iter().any(|t| t == &head) {
            continue;
        }
        for cell in &row[1..] {
            let text = cell.as_string();
            if !text.is_empty() {
                return Some(text);
            }
        }
    }
    None
}

fn is_nycdot_atr_volume_sheet(sheet: &TableSheet) -> bool {
    let count_type = preamble_label_value(sheet, &["count type"]).unwrap_or_default();
    if count_type.trim().to_lowercase().trim_end_matches(':') != "atr" {
        return false;
    }
    let headers: HashSet<String> = sheet
        .headers
        .iter()
        .map(|h| h.trim().to_lowercase().trim_end_matches(':').to_string())
        .collect();
    if !headers.contains("date") || !headers.contains("time") {
        return false;
    }
    if headers.contains("count") || headers.contains("volume") {
        return true;
    }
    headers
        .iter()
        .any(|h| VOLUME_DIRECTION_HEADERS.contains(&h.as_str()))
}

pub struct NycdotVolumeAdapter;

impl NycdotVolumeAdapter {
    pub const ID: &'static str = "nycdot_volume";
    pub const DELIVERABLE_TYPE: &'static str = "ATR Volume";
    pub const PRIORITY: i32 = 94;
    pub const MIN_CONFIDENCE: f64 = 0.5;
}

impl DeliverableExtractor for NycdotVolumeAdapter {
    fn id(&self) -> &str { Self::ID }
    fn deliverable_type(&self) -> &str { Self::DELIVERABLE_TYPE }
    fn priority(&self) -> i32 { Self::PRIORITY }
    fn min_confidence(&self) -> f64 { Self::MIN_CONFIDENCE }

    fn matches(&self, workbook: &RawWorkbook) -> f64 {
        if workbook.source_kind != "excel" {
            return 0.0;
        }
        if workbook.sheets.iter().any(is_nycdot_atr_volume_sheet) {
            0.8
        } else {
            0.0
        }
    }
}

#[allow(dead_code)]
fn _unused_cell(c: &Cell) -> String { c.as_string() }
