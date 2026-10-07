//! Tabular readers — mirror of `app/ingest/readers/__init__.py` (CSV + Excel via
//! calamine). Deliberately format-I/O only; no deliverable business logic.

use std::borrow::Cow;
use std::collections::{HashMap, HashSet};
use std::io::Cursor;
use std::path::Path;

use anyhow::{anyhow, Context, Result};
use calamine::{open_workbook_auto_from_rs, Data, Reader};
use chrono::{NaiveDate, NaiveDateTime, NaiveTime};
use once_cell::sync::Lazy;

// Mirrors Python _MAX_TABULAR_ROWS / _DETECT_MAX_ROWS.
const MAX_TABULAR_ROWS: usize = 2_000_000;
const DETECT_MAX_ROWS: usize = 80;
const DETECT_MAX_SHEETS: usize = 12;

/// Typed cell — preserves native xlsx types so timestamp/date parsing has the
/// best chance to succeed, exactly like openpyxl's `data_only=True` output.
#[derive(Debug, Clone)]
pub enum Cell {
    Empty,
    String(String),
    Int(i64),
    Float(f64),
    Bool(bool),
    DateTime(NaiveDateTime),
    Date(NaiveDate),
    Time(NaiveTime),
}

impl Cell {
    pub fn is_empty(&self) -> bool {
        matches!(self, Cell::Empty)
    }

    /// Trimmed string form — identical to Python's `str(cell or "").strip()`.
    pub fn as_string(&self) -> String {
        match self {
            Cell::Empty => String::new(),
            Cell::String(s) => s.trim().to_string(),
            Cell::Int(i) => i.to_string(),
            Cell::Float(f) => {
                // Preserve integers without a trailing ".0" (openpyxl parity).
                if f.is_finite() && f.fract() == 0.0 && f.abs() < 1.0e18 {
                    format!("{}", *f as i64)
                } else {
                    format!("{}", f)
                }
            }
            Cell::Bool(b) => (if *b { "True" } else { "False" }).to_string(),
            Cell::DateTime(dt) => dt.format("%Y-%m-%dT%H:%M:%S").to_string(),
            Cell::Date(d) => d.format("%Y-%m-%d").to_string(),
            Cell::Time(t) => t.format("%H:%M:%S").to_string(),
        }
    }
}

impl From<&str> for Cell {
    fn from(value: &str) -> Self {
        if value.is_empty() {
            Cell::Empty
        } else {
            Cell::String(value.to_string())
        }
    }
}

/// Normalized worksheet after header detection.
#[derive(Debug, Clone, Default)]
pub struct TableSheet {
    pub name: String,
    pub headers: Vec<String>,
    /// Row dicts (header → stringified value) — mirrors Python `list[dict[str,str]]`.
    pub rows: Vec<HashMap<String, String>>,
    /// Preamble rows above the detected header (typed) — used for study-date /
    /// direction / vehicle-class extraction.
    pub preamble_rows: Vec<Vec<Cell>>,
    /// Raw stringified rows (before dict materialization), for adapters that
    /// need to re-scan the sheet (crosswalk layouts, etc.).
    pub raw_rows: Vec<Vec<String>>,
}

#[derive(Debug, Clone, Default)]
pub struct RawWorkbook {
    pub sheets: Vec<TableSheet>,
    pub source_kind: String,
    pub filename: String,
    pub payload: Option<Vec<u8>>,
}

impl RawWorkbook {
    pub fn header_set(&self) -> HashSet<String> {
        let mut out = HashSet::new();
        for sheet in &self.sheets {
            for h in &sheet.headers {
                out.insert(h.trim().to_lowercase());
            }
        }
        out
    }
}

// ─── Header heuristics (identical token set to Python _HEADER_HINTS).

static HEADER_HINTS: Lazy<HashSet<&'static str>> = Lazy::new(|| {
    [
        "date", "time", "interval", "timestamp", "obs_timestamp", "volume", "count", "value",
        "channel", "lane", "direction", "movement", "station_id", "site_id", "intid",
        "project_id", "class", "fhwa", "nbl", "nbt", "nbr", "sbl", "sbt", "sbr", "ebl", "ebt",
        "ebr", "wbl", "wbt", "wbr", "metric_name", "deliverable_type", "class_code",
        "movement_code", "nl", "nt", "nr", "nu", "sl", "st", "sr", "su", "el", "et", "er", "eu",
        "wl", "wt", "wr", "wu", "osp-1", "osp-2", "total", "inventory", "peds", "bikes",
        "am period", "pm period", "< 15", "15 - 19", "#1", "#2", "in", "out", "eastbound",
        "westbound",
    ]
    .into_iter()
    .collect()
});

fn norm_cell(cell: &Cell) -> String {
    cell.as_string().to_lowercase()
}

fn header_row_score(row: &[Cell]) -> f64 {
    let cells: Vec<String> = row.iter().map(norm_cell).collect();
    let nonempty: Vec<&String> = cells.iter().filter(|c| !c.is_empty()).collect();
    if nonempty.len() < 2 {
        return 0.0;
    }
    let mut hits = 0.0;
    for cell in &nonempty {
        if HEADER_HINTS.contains(cell.as_str()) {
            hits += 2.0;
        } else if HEADER_HINTS.iter().any(|h| cell.contains(h)) {
            hits += 1.0;
        }
    }
    let numericish = nonempty
        .iter()
        .filter(|c| {
            let stripped = c.replace('.', "");
            !stripped.is_empty() && stripped.chars().all(|ch| ch.is_ascii_digit())
        })
        .count();
    if numericish >= std::cmp::max(2, nonempty.len() / 2) {
        return 0.0;
    }
    hits + (nonempty.len() as f64 * 0.15)
}

fn pick_header_index(matrix: &[Vec<Cell>]) -> usize {
    let scan_len = std::cmp::min(matrix.len(), 50);
    let mut best_idx = 0usize;
    let mut best_score = -1.0f64;
    for (i, row) in matrix[..scan_len].iter().enumerate() {
        let empty = row.iter().all(|c| c.as_string().is_empty());
        if empty {
            continue;
        }
        let score = header_row_score(row);
        if score > best_score {
            best_score = score;
            best_idx = i;
        }
    }
    if best_score > 0.0 {
        return best_idx;
    }
    for (i, row) in matrix[..scan_len].iter().enumerate() {
        if row.iter().any(|c| !c.as_string().is_empty()) {
            return i;
        }
    }
    0
}

pub fn rows_from_matrix(matrix: Vec<Vec<Cell>>, sheet_name: &str) -> TableSheet {
    if matrix.is_empty() {
        return TableSheet {
            name: sheet_name.to_string(),
            ..Default::default()
        };
    }
    let header_idx = pick_header_index(&matrix);
    let preamble_rows: Vec<Vec<Cell>> = matrix[..header_idx].iter().cloned().collect();

    let raw_headers: Vec<String> = matrix[header_idx].iter().map(|c| c.as_string()).collect();
    // Deduplicate empty / repeated header names → "col", "col_1", …
    let mut seen: HashMap<String, usize> = HashMap::new();
    let mut clean_headers: Vec<String> = Vec::with_capacity(raw_headers.len());
    for h in &raw_headers {
        let key = if h.is_empty() { "col".to_string() } else { h.clone() };
        let n = seen.get(&key).copied().unwrap_or(0);
        seen.insert(key.clone(), n + 1);
        clean_headers.push(if n == 0 {
            key
        } else {
            format!("{key}_{n}")
        });
    }

    let mut rows: Vec<HashMap<String, String>> = Vec::new();
    let mut raw_rows: Vec<Vec<String>> = Vec::new();
    for raw in matrix.iter().skip(header_idx + 1) {
        let cells: Vec<String> = raw.iter().map(|c| c.as_string()).collect();
        raw_rows.push(cells.clone());
        if cells.iter().all(|c| c.is_empty()) {
            continue;
        }
        let mut row_map = HashMap::with_capacity(clean_headers.len());
        for (i, header) in clean_headers.iter().enumerate() {
            let v = cells.get(i).cloned().unwrap_or_default();
            row_map.insert(header.clone(), v);
        }
        rows.push(row_map);
    }
    TableSheet {
        name: sheet_name.to_string(),
        headers: clean_headers,
        rows,
        preamble_rows,
        raw_rows,
    }
}

// ─── CSV reader.

fn decode_text(payload: &[u8]) -> Cow<'_, str> {
    if payload.starts_with(&[0xff, 0xfe]) {
        let (cow, _, _) = encoding_rs::UTF_16LE.decode(&payload[2..]);
        Cow::Owned(cow.into_owned())
    } else if payload.starts_with(&[0xfe, 0xff]) {
        let (cow, _, _) = encoding_rs::UTF_16BE.decode(&payload[2..]);
        Cow::Owned(cow.into_owned())
    } else if payload.starts_with(&[0xef, 0xbb, 0xbf]) {
        String::from_utf8_lossy(&payload[3..])
    } else {
        String::from_utf8_lossy(payload)
    }
}

fn pick_csv_delimiter(sample: &str) -> u8 {
    let mut best = b',';
    let mut best_count = 0usize;
    for delim in [b',', b'\t', b'|', b';'] {
        let count = sample.bytes().filter(|&b| b == delim).count();
        if count > best_count {
            best_count = count;
            best = delim;
        }
    }
    best
}

pub struct CsvReader;

impl CsvReader {
    pub fn can_read(filename: &str) -> bool {
        matches!(ext_lower(filename).as_deref(), Some("csv") | Some("tsv"))
    }

    pub fn read(filename: &str, payload: &[u8]) -> Result<RawWorkbook> {
        let text = decode_text(payload);
        let sample: String = text.chars().take(4096).collect();
        let delimiter = if filename.to_ascii_lowercase().ends_with(".tsv") {
            b'\t'
        } else {
            pick_csv_delimiter(&sample)
        };
        let mut rdr = csv::ReaderBuilder::new()
            .delimiter(delimiter)
            .flexible(true)
            .has_headers(false)
            .from_reader(text.as_bytes());

        let mut matrix: Vec<Vec<Cell>> = Vec::new();
        for record in rdr.records() {
            let record = record.context("read CSV record")?;
            let row: Vec<Cell> = record
                .iter()
                .map(|v| {
                    if v.is_empty() {
                        Cell::Empty
                    } else {
                        Cell::String(v.to_string())
                    }
                })
                .collect();
            matrix.push(row);
            if matrix.len() >= MAX_TABULAR_ROWS {
                break;
            }
        }
        let sheet_name = Path::new(filename)
            .file_stem()
            .and_then(|s| s.to_str())
            .unwrap_or("Sheet1")
            .to_string();
        let sheet = rows_from_matrix(matrix, &sheet_name);
        Ok(RawWorkbook {
            sheets: vec![sheet],
            source_kind: "csv".into(),
            filename: filename.to_string(),
            payload: Some(payload.to_vec()),
        })
    }
}

// ─── Excel reader (xlsx/xls/xlsm via calamine).

pub struct ExcelReader;

impl ExcelReader {
    pub fn can_read(filename: &str) -> bool {
        matches!(
            ext_lower(filename).as_deref(),
            Some("xlsx") | Some("xls") | Some("xlsm") | Some("xlsb")
        )
    }

    pub fn read(filename: &str, payload: &[u8]) -> Result<RawWorkbook> {
        Self::read_impl(filename, payload, MAX_TABULAR_ROWS, usize::MAX)
    }

    pub fn read_for_detect(filename: &str, payload: &[u8]) -> Result<RawWorkbook> {
        Self::read_impl(filename, payload, DETECT_MAX_ROWS, DETECT_MAX_SHEETS)
    }

    fn read_impl(
        filename: &str,
        payload: &[u8],
        max_rows: usize,
        max_sheets: usize,
    ) -> Result<RawWorkbook> {
        let cursor = Cursor::new(payload.to_vec());
        let mut workbook = open_workbook_auto_from_rs(cursor)
            .with_context(|| format!("open workbook {filename}"))?;

        let sheet_names = workbook.sheet_names();
        let selected: Vec<String> = sheet_names.into_iter().take(max_sheets).collect();

        let mut sheets: Vec<TableSheet> = Vec::new();
        for name in selected {
            let range = workbook
                .worksheet_range(&name)
                .map_err(|e| anyhow!("read worksheet {name}: {e}"))?;
            let mut matrix: Vec<Vec<Cell>> = Vec::new();
            for row in range.rows() {
                let row_cells: Vec<Cell> = row.iter().map(data_to_cell).collect();
                matrix.push(row_cells);
                if matrix.len() >= max_rows {
                    break;
                }
            }
            sheets.push(rows_from_matrix(matrix, &name));
        }
        if sheets.is_empty() {
            sheets.push(TableSheet {
                name: "Sheet1".into(),
                ..Default::default()
            });
        }
        Ok(RawWorkbook {
            sheets,
            source_kind: "excel".into(),
            filename: filename.to_string(),
            payload: Some(payload.to_vec()),
        })
    }
}

fn data_to_cell(data: &Data) -> Cell {
    match data {
        Data::Empty => Cell::Empty,
        Data::String(s) => {
            let trimmed = s.trim();
            if trimmed.is_empty() {
                Cell::Empty
            } else {
                Cell::String(s.clone())
            }
        }
        Data::Int(i) => Cell::Int(*i),
        Data::Float(f) => {
            // Preserve integer-valued floats as Int so header matching ("1".."13") succeeds.
            if f.is_finite() && f.fract() == 0.0 && f.abs() < 1.0e18 {
                Cell::Int(*f as i64)
            } else {
                Cell::Float(*f)
            }
        }
        Data::Bool(b) => Cell::Bool(*b),
        Data::DateTime(dt) => Cell::String(dt.to_string()),
        Data::DateTimeIso(s) => {
            if let Ok(dt) = NaiveDateTime::parse_from_str(s, "%Y-%m-%dT%H:%M:%S") {
                Cell::DateTime(dt)
            } else if let Ok(d) = NaiveDate::parse_from_str(s, "%Y-%m-%d") {
                Cell::Date(d)
            } else {
                Cell::String(s.clone())
            }
        }
        Data::DurationIso(s) => Cell::String(s.clone()),
        Data::Error(err) => Cell::String(format!("{err:?}")),
    }
}

fn ext_lower(filename: &str) -> Option<String> {
    Path::new(filename)
        .extension()
        .and_then(|e| e.to_str())
        .map(|s| s.to_ascii_lowercase())
}

/// Dispatch reader selection — mirrors Python `ReaderRegistry.resolve`.
pub fn read_any(filename: &str, payload: &[u8]) -> Result<RawWorkbook> {
    if ExcelReader::can_read(filename) {
        ExcelReader::read(filename, payload)
    } else if CsvReader::can_read(filename) {
        CsvReader::read(filename, payload)
    } else {
        // Fall back to CSV decoder for unknown text — matches Python TextReader
        // behavior just well enough for config_extractor to attempt a parse.
        CsvReader::read(filename, payload)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rows_dedupe_empty_headers() {
        let matrix = vec![
            vec![Cell::String("Cover".into())],
            vec![Cell::String("Date".into()), Cell::String("Count".into())],
            vec![Cell::String("2026-01-01".into()), Cell::String("5".into())],
        ];
        let sheet = rows_from_matrix(matrix, "s");
        assert_eq!(
            sheet.headers,
            vec!["Date".to_string(), "Count".to_string()]
        );
        assert_eq!(sheet.rows.len(), 1);
        assert_eq!(
            sheet.rows[0].get("Count").map(String::as_str),
            Some("5")
        );
    }

    #[test]
    fn header_detection_prefers_label_row() {
        let matrix = vec![
            vec![Cell::String("Study Report".into())],
            vec![Cell::String("Date".into()), Cell::String("Count".into())],
            vec![Cell::String("2026-01-01".into()), Cell::Int(5)],
        ];
        let sheet = rows_from_matrix(matrix, "s");
        assert_eq!(sheet.headers, vec!["Date".to_string(), "Count".to_string()]);
        assert_eq!(sheet.preamble_rows.len(), 1);
    }

    #[test]
    fn csv_reader_picks_tsv_delimiter() {
        let bytes = b"Date\tCount\n2026-01-01\t5\n";
        let wb = CsvReader::read("x.tsv", bytes).unwrap();
        assert_eq!(wb.sheets.len(), 1);
        assert_eq!(
            wb.sheets[0].headers,
            vec!["Date".to_string(), "Count".to_string()]
        );
    }
}
