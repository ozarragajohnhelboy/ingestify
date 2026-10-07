//! NYCDOT Peds Masterlist workbooks (Loc ID / SIDE / DIR time grids).
//! Port of `app.ingest.extractors.adapters.nycdot_peds_masterlist` (matcher).

use chrono::NaiveTime;

use crate::deliverable::readers::TableSheet;
use crate::deliverable::types::{DeliverableExtractor, RawWorkbook, cell_str};

fn clean_upper(cell: &str) -> String {
    cell.trim().to_uppercase()
}

fn masterlist_time_from_header(cell: &str) -> Option<NaiveTime> {
    let text = cell.trim();
    if text.is_empty() {
        return None;
    }
    NaiveTime::parse_from_str(text, "%H:%M")
        .ok()
        .or_else(|| NaiveTime::parse_from_str(text, "%I:%M %p").ok())
        .or_else(|| NaiveTime::parse_from_str(text, "%I:%M%p").ok())
}

fn find_peds_masterlist_header(rows: &[Vec<serde_json::Value>]) -> Option<usize> {
    for (row_idx, row) in rows.iter().take(6).enumerate() {
        let mut labels: std::collections::HashMap<String, usize> = std::collections::HashMap::new();
        for (col_idx, cell) in row.iter().enumerate() {
            let key = clean_upper(&cell_str(cell));
            if !key.is_empty() {
                labels.insert(key, col_idx);
            }
        }
        if !labels.contains_key("ID") || !labels.contains_key("SIDE") || !labels.contains_key("DIR") {
            continue;
        }
        let dir_col = labels["DIR"];
        let mut time_cols = 0usize;
        for col_idx in (dir_col + 1)..row.len() {
            if masterlist_time_from_header(&cell_str(&row[col_idx])).is_some() {
                time_cols += 1;
            }
        }
        if time_cols > 0 {
            return Some(row_idx);
        }
    }
    None
}

fn is_peds_masterlist_sheet(sheet: &TableSheet) -> bool {
    let rows = sheet.full_matrix();
    let Some(header_idx) = find_peds_masterlist_header(&rows) else {
        return false;
    };
    let header_row = &rows[header_idx];
    let mut labels: std::collections::HashMap<String, usize> = std::collections::HashMap::new();
    for (col_idx, cell) in header_row.iter().enumerate() {
        let key = clean_upper(&cell_str(cell));
        if !key.is_empty() {
            labels.insert(key, col_idx);
        }
    }
    let mode_col = labels.get("MODE").copied();
    if mode_col.is_none() {
        return true;
    }
    for row in rows.iter().skip(header_idx + 1).take(40) {
        if let Some(col) = mode_col {
            if col < row.len() && clean_upper(&cell_str(&row[col])) == "PED" {
                return true;
            }
        }
    }
    true
}

pub struct NycdotPedsMasterlistAdapter;

impl NycdotPedsMasterlistAdapter {
    pub const ID: &'static str = "nycdot_peds_masterlist";
    pub const DELIVERABLE_TYPE: &'static str = "Bikes and Peds";
    pub const PRIORITY: i32 = 91;
    pub const MIN_CONFIDENCE: f64 = 0.5;
}

impl DeliverableExtractor for NycdotPedsMasterlistAdapter {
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
        if workbook.sheets.iter().any(is_peds_masterlist_sheet) {
            0.85
        } else {
            0.0
        }
    }
}
