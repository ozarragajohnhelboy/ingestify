//! CoD Gap Study workbooks.
//! Port of `app.ingest.extractors.adapters.cod_gap_study` (matcher).

use once_cell::sync::Lazy;
use regex::Regex;

use crate::deliverable::readers::{Cell, RawWorkbook, TableSheet};
use crate::deliverable::types::DeliverableExtractor;

use super::cod_form_utils::{
    approach_from_direction_label, is_tmc_movement_header_row, matrix_contains_text, norm_cell,
    sheet_matrix_cells,
};

static DIRECTION_SHEET_NAMES: &[&str] = &["EB", "WB", "NB", "SB"];
static SKIP_ALWAYS: &[&str] = &["combined", "summary"];
static SKIP_WHEN_DIRECTION: &[&str] = &[
    "input",
    "input header",
    "input - ped",
    "input - bic",
    "input - bic-",
    "am",
    "md",
    "pm",
    "am - ped",
    "pm - ped",
    "am bic",
    "pm bic",
    "am - bic-",
    "md - bic",
    "pm - bic-",
];
static GAP_BIN_RE: Lazy<Regex> =
    Lazy::new(|| Regex::new(r"(?i)^(?:>\s*)?\d+(?:\s*-\s*\d+)?$").unwrap());

fn is_combined_sheet(name: &str) -> bool {
    name.trim().to_lowercase() == "combined"
}

fn skip_with_direction_mode(name: &str) -> bool {
    let text = name.trim().to_lowercase();
    if SKIP_ALWAYS.contains(&text.as_str()) || SKIP_WHEN_DIRECTION.contains(&text.as_str()) {
        return true;
    }
    text.starts_with("input")
}

fn normalize_gap_bin_label(raw: &Cell) -> Option<String> {
    let text = raw.as_string();
    if text.is_empty() {
        return None;
    }
    let compact: String = text.split_whitespace().collect();
    let lowered = compact.to_lowercase();
    if lowered.starts_with("total")
        || lowered == "totals"
        || lowered == "total"
        || lowered == "average # of gaps"
        || lowered == "average"
        || lowered.contains("average")
    {
        return None;
    }
    if GAP_BIN_RE.is_match(&compact) || compact.starts_with('>') {
        if compact.starts_with('>') {
            let digits: String = compact.chars().filter(|c| c.is_ascii_digit()).collect();
            if !digits.is_empty() {
                return Some(format!(">{digits}"));
            }
            return Some(compact);
        }
        return Some(compact.replace(' ', ""));
    }
    None
}

fn direction_gap_layout(sheet: &TableSheet) -> bool {
    let matrix = sheet_matrix_cells(sheet);
    let sheet_token = sheet.name.trim().to_uppercase();
    let looks_like_direction = DIRECTION_SHEET_NAMES.contains(&sheet_token.as_str())
        || approach_from_direction_label(&sheet.name).is_some();
    if !looks_like_direction && !matrix_contains_text(&matrix, "gap study") {
        return false;
    }
    if !(matrix_contains_text(&matrix, "gap study")
        || matrix_contains_text(&matrix, "gap size")
        || matrix_contains_text(&matrix, "safe gap time"))
    {
        return false;
    }
    for row in matrix.iter().take(40) {
        if row.is_empty() {
            continue;
        }
        if norm_cell(&row[0]) != "time" {
            continue;
        }
        let bins = row
            .iter()
            .enumerate()
            .skip(1)
            .filter(|(_, c)| normalize_gap_bin_label(c).is_some())
            .count();
        if bins >= 3 {
            return true;
        }
    }
    false
}

fn movement_layout(sheet: &TableSheet) -> bool {
    let matrix = sheet_matrix_cells(sheet);
    if !matrix_contains_text(&matrix, "paste raw data below") {
        return false;
    }
    for row in &matrix {
        let row_cells: Vec<String> = row.iter().map(|c| c.as_string()).collect();
        if is_tmc_movement_header_row(&row_cells) {
            return true;
        }
    }
    false
}

pub struct CodGapStudyAdapter;

impl CodGapStudyAdapter {
    pub const ID: &'static str = "cod_gap_study";
    pub const DELIVERABLE_TYPE: &'static str = "Gap Studies";
    pub const PRIORITY: i32 = 93;
    pub const MIN_CONFIDENCE: f64 = 0.5;
}

impl DeliverableExtractor for CodGapStudyAdapter {
    fn id(&self) -> &str { Self::ID }
    fn deliverable_type(&self) -> &str { Self::DELIVERABLE_TYPE }
    fn priority(&self) -> i32 { Self::PRIORITY }
    fn min_confidence(&self) -> f64 { Self::MIN_CONFIDENCE }

    fn matches(&self, workbook: &RawWorkbook) -> f64 {
        if !matches!(workbook.source_kind.as_str(), "excel" | "xls") {
            return 0.0;
        }
        let filename_hit = std::path::Path::new(&workbook.filename)
            .file_name()
            .and_then(|s| s.to_str())
            .map(|s| s.to_lowercase().contains("gap"))
            .unwrap_or(false);
        let mut direction_hits = 0;
        let mut paste_hits = 0;
        for sheet in &workbook.sheets {
            if is_combined_sheet(&sheet.name) || skip_with_direction_mode(&sheet.name) {
                continue;
            }
            if direction_gap_layout(sheet) {
                direction_hits += 1;
            } else if movement_layout(sheet) {
                paste_hits += 1;
            }
        }
        if direction_hits > 0 {
            return if filename_hit { 0.97 } else { 0.95 };
        }
        if paste_hits > 0 {
            return if filename_hit { 0.95 } else { 0.92 };
        }
        if filename_hit {
            let any_marker = workbook.sheets.iter().any(|s| {
                let m = sheet_matrix_cells(s);
                matrix_contains_text(&m, "gap study")
                    || matrix_contains_text(&m, "gap size")
                    || matrix_contains_text(&m, "paste raw data below")
            });
            if any_marker {
                return 0.75;
            }
        }
        0.0
    }
}
