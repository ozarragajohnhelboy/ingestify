//! Shared helpers for CoD / NDS form-style workbook adapters.

use chrono::Datelike;
use once_cell::sync::Lazy;
use regex::Regex;

use crate::deliverable::readers::{Cell, TableSheet};

static LOCATION_BRACKET_RE: Lazy<Regex> = Lazy::new(|| Regex::new(r"\[(\d+)\]").unwrap());

pub fn sheet_matrix_cells(sheet: &TableSheet) -> Vec<Vec<Cell>> {
    let mut out: Vec<Vec<Cell>> = sheet.preamble_rows.clone();
    if !sheet.headers.is_empty() {
        out.push(
            sheet
                .headers
                .iter()
                .map(|h| Cell::String(h.clone()))
                .collect(),
        );
    }
    for raw in &sheet.raw_rows {
        out.push(raw.iter().map(|c| Cell::String(c.clone())).collect());
    }
    out
}

pub fn norm_cell(cell: &Cell) -> String {
    cell.as_string().to_lowercase()
}

pub fn norm_upper(cell: &Cell) -> String {
    cell.as_string().to_uppercase()
}

pub fn matrix_contains_text(matrix: &[Vec<Cell>], needle: &str) -> bool {
    let key = needle.to_lowercase();
    matrix
        .iter()
        .flat_map(|r| r.iter())
        .any(|c| norm_cell(c).contains(&key))
}

pub fn is_in_out_row(cells: &[String]) -> bool {
    let lowered: Vec<String> = cells.iter().map(|c| c.trim().to_lowercase()).collect();
    lowered.iter().any(|c| c == "in") && lowered.iter().any(|c| c == "out")
}

pub fn is_direction_row(row: &[Cell]) -> bool {
    row.iter()
        .map(norm_cell)
        .filter(|c| matches!(c.as_str(), "northbound" | "southbound" | "eastbound" | "westbound" | "nb" | "sb" | "eb" | "wb"))
        .count()
        >= 2
}

pub fn flow_from_header(header: &str) -> Option<&'static str> {
    let h = header.trim().to_lowercase();
    if h == "in" {
        Some("IN")
    } else if h == "out" {
        Some("OUT")
    } else {
        None
    }
}

pub fn approach_from_direction_label(value: &str) -> Option<&'static str> {
    let text = value.trim().to_lowercase();
    match text.as_str() {
        "northbound" | "nb" => Some("NB"),
        "southbound" | "sb" => Some("SB"),
        "eastbound" | "eb" => Some("EB"),
        "westbound" | "wb" => Some("WB"),
        _ => None,
    }
}

pub fn label_value(matrix: &[Vec<Cell>], labels: &[&str]) -> Option<String> {
    let targets: Vec<String> = labels
        .iter()
        .map(|l| l.to_lowercase().trim_end_matches(':').to_string())
        .collect();
    for row in matrix {
        if row.is_empty() {
            continue;
        }
        let head = norm_cell(&row[0]).trim_end_matches(':').to_string();
        if !targets.iter().any(|t| t == &head) {
            continue;
        }
        for cell in row.iter().skip(1) {
            let text = cell.as_string();
            if !text.is_empty() {
                return Some(text);
            }
        }
    }
    None
}

pub fn study_date_from_matrix(matrix: &[Vec<Cell>]) -> Option<chrono::NaiveDate> {
    use crate::deliverable::config_extractor::{parse_ts, parse_ts_str};

    if let Some(raw) = label_value(matrix, &["date", "study date"]) {
        if let Some(dt) = parse_ts_str(&raw) {
            return Some(dt.date());
        }
    }
    for row in matrix {
        for cell in row {
            if let Some(dt) = parse_ts(cell) {
                if dt.year() > 1971 {
                    return Some(dt.date());
                }
            }
        }
    }
    None
}

pub fn parse_bracket_location_id(value: &str) -> Option<String> {
    LOCATION_BRACKET_RE
        .captures(value)
        .and_then(|c| c.get(1))
        .map(|m| format!("{:03}", m.as_str().parse::<i64>().unwrap_or(0)))
}

static TMC_MOVEMENT_HEADERS: &[&str] = &[
    "NL", "NT", "NR", "NU", "SL", "ST", "SR", "SU", "EL", "ET", "ER", "EU", "WL", "WT", "WR",
    "WU", "NBL", "NBT", "NBR", "NBU", "SBL", "SBT", "SBR", "SBU", "EBL", "EBT", "EBR", "EBU",
    "WBL", "WBT", "WBR", "WBU",
];

pub fn is_tmc_movement_header_row(row: &[Cell]) -> bool {
    let tokens: std::collections::HashSet<String> = row
        .iter()
        .map(|c| norm_cell(c).to_uppercase())
        .filter(|c| !c.is_empty())
        .collect();
    TMC_MOVEMENT_HEADERS
        .iter()
        .filter(|h| tokens.iter().any(|t| t == *h))
        .count()
        >= 6
}
