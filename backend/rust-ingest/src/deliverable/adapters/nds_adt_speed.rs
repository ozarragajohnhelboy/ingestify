//! NDS ADT Speed / Class / Volume template.
//! Port of `app.ingest.extractors.adapters.nds_adt_speed` (matcher).

use std::collections::HashSet;

use once_cell::sync::Lazy;
use regex::Regex;

use crate::deliverable::readers::{Cell, RawWorkbook, TableSheet};
use crate::deliverable::types::DeliverableExtractor;

use super::cod_form_utils::{norm_upper, sheet_matrix_cells};
use super::nds_average_daily::workbook_is_average_daily_report;

static FIFTEEN_LABEL: Lazy<Regex> = Lazy::new(|| Regex::new(r"(?i)15[\s\-]*minute").unwrap());
static HEADER_SUFFIX_RE: Lazy<Regex> = Lazy::new(|| Regex::new(r"_\d+$").unwrap());

fn header_token(cell: &Cell) -> String {
    let upper = norm_upper(cell);
    HEADER_SUFFIX_RE.replace(&upper, "").to_string()
}

pub fn is_mph_sheet_name(name: &str) -> bool {
    let text = name.trim().to_uppercase();
    text == "MPH" || text.starts_with("MPH")
}

fn sheet_kind(sheet: &TableSheet) -> Option<&'static str> {
    if is_mph_sheet_name(&sheet.name) {
        return Some("mph");
    }
    let matrix = sheet_matrix_cells(sheet);
    for row in matrix.iter().take(12) {
        let cells: Vec<String> = row
            .iter()
            .map(norm_upper)
            .filter(|c| !c.is_empty())
            .collect();
        if cells.is_empty() {
            continue;
        }
        let head = &cells[0];
        for (label, kind) in [
            ("SPEED", "speed"),
            ("VOLUME", "volume"),
            ("CLASSIFICATION", "class"),
        ] {
            if head == label || head.starts_with(label) {
                return Some(kind);
            }
        }
    }
    let name = sheet.name.to_uppercase();
    if name.starts_with("SPD") || name.contains("SPEED") {
        return Some("speed");
    }
    if name.starts_with("CLS") || name.contains("CLASS") {
        return Some("class");
    }
    if name.starts_with("VOL") || name.contains("VOLUME") {
        return Some("volume");
    }
    None
}

fn find_mph_input_layout(matrix: &[Vec<Cell>]) -> bool {
    for row in matrix.iter().take(40) {
        let headers: Vec<String> = row.iter().take(9).map(header_token).collect();
        let has_lane = headers.iter().any(|h| h == "LANE");
        let has_speed = headers.iter().any(|h| h == "SPEED");
        if has_lane && has_speed {
            return true;
        }
    }
    false
}

fn workbook_has_mph_input(workbook: &RawWorkbook) -> bool {
    for sheet in &workbook.sheets {
        if sheet_kind(sheet) == Some("mph") && find_mph_input_layout(&sheet_matrix_cells(sheet)) {
            return true;
        }
    }
    false
}

fn class_sheet_is_nds_fifteen(sheet: &TableSheet) -> bool {
    let matrix = sheet_matrix_cells(sheet);
    let has_class_header = matrix.iter().take(40).any(|row| {
        row.iter()
            .filter(|c| {
                let t = c.as_string();
                t.starts_with('#') && t[1..].trim().parse::<i32>().is_ok()
            })
            .count()
            >= 3
    });
    if !has_class_header {
        return false;
    }
    matrix
        .iter()
        .any(|row| row.iter().take(3).any(|c| FIFTEEN_LABEL.is_match(&c.as_string())))
}

fn volume_sheet_is_nds_fifteen(sheet: &TableSheet) -> bool {
    let matrix = sheet_matrix_cells(sheet);
    matrix
        .iter()
        .any(|row| row.iter().any(|c| FIFTEEN_LABEL.is_match(&c.as_string())))
}

pub struct NdsAdtSpeedAdapter;

impl NdsAdtSpeedAdapter {
    pub const ID: &'static str = "nds_adt_speed";
    pub const DELIVERABLE_TYPE: &'static str = "ATR Speed";
    pub const PRIORITY: i32 = 96;
    pub const MIN_CONFIDENCE: f64 = 0.55;
}

impl DeliverableExtractor for NdsAdtSpeedAdapter {
    fn id(&self) -> &str { Self::ID }
    fn deliverable_type(&self) -> &str { Self::DELIVERABLE_TYPE }
    fn priority(&self) -> i32 { Self::PRIORITY }
    fn min_confidence(&self) -> f64 { Self::MIN_CONFIDENCE }

    fn matches(&self, workbook: &RawWorkbook) -> f64 {
        if !matches!(workbook.source_kind.as_str(), "excel" | "xls") {
            return 0.0;
        }
        if workbook_is_average_daily_report(workbook) {
            return 0.0;
        }
        let mut kinds: HashSet<&'static str> = HashSet::new();
        for sheet in &workbook.sheets {
            if let Some(k) = sheet_kind(sheet) {
                kinds.insert(k);
            }
        }
        let has_mph_input = workbook_has_mph_input(workbook);
        if has_mph_input && (kinds.contains("speed") || kinds.contains("volume")) {
            return 0.97;
        }
        if has_mph_input {
            return 0.96;
        }
        if kinds.contains("speed") && kinds.contains("volume") {
            return 0.95;
        }
        if kinds.contains("class") && kinds.contains("volume") {
            for sheet in &workbook.sheets {
                if sheet_kind(sheet) == Some("class") && class_sheet_is_nds_fifteen(sheet) {
                    return 0.94;
                }
            }
        }
        if kinds.contains("speed") {
            for sheet in &workbook.sheets {
                if sheet_kind(sheet) != Some("speed") {
                    continue;
                }
                let matrix = sheet_matrix_cells(sheet);
                let has_fifteen = matrix
                    .iter()
                    .any(|row| row.iter().take(3).any(|c| FIFTEEN_LABEL.is_match(&c.as_string())));
                if has_fifteen {
                    return 0.9;
                }
            }
        }
        if kinds.contains("class") {
            for sheet in &workbook.sheets {
                if sheet_kind(sheet) == Some("class") && class_sheet_is_nds_fifteen(sheet) {
                    return 0.93;
                }
            }
        }
        if kinds.contains("volume") {
            for sheet in &workbook.sheets {
                if sheet_kind(sheet) == Some("volume") && volume_sheet_is_nds_fifteen(sheet) {
                    return 0.92;
                }
            }
        }
        0.0
    }
}
