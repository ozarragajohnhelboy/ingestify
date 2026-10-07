//! CoD Gap Study workbooks.
//! Port of `app.ingest.extractors.adapters.cod_gap_study`.

use std::collections::BTreeMap;

use chrono::NaiveDate;
use once_cell::sync::Lazy;
use regex::Regex;
use serde_json::json;

use crate::deliverable::canonical::{Observation, StudyMetadata};
use crate::deliverable::lookups::sync_obs_movement;
use crate::deliverable::numeric::{is_present_obs_value, parse_decimal_cell};
use crate::deliverable::readers::{Cell, RawWorkbook, TableSheet};
use crate::deliverable::types::DeliverableExtractor;

use super::cod_form_utils::{
    approach_from_direction_label, is_tmc_movement_header_row, label_value, location_index_from_filename,
    matrix_contains_text, norm_cell, parse_location_index, sheet_matrix_cells, study_date_from_matrix,
    timestamp_from_excel_fraction, vehicle_movement_tokens,
};
use super::extract_util::{parse_project_code, source_basename};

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
static STOP_DATA_RE: Lazy<Regex> =
    Lazy::new(|| Regex::new(r"(?i)^(summary of gap|gap in sec|total:|am\s*\(|pm\s*\()").unwrap());
static SAFE_GAP_RE: Lazy<Regex> =
    Lazy::new(|| Regex::new(r"(?i)(\d+(?:\.\d+)?)\s*(?:seconds?|secs?|s)?").unwrap());
static LOC_DIGITS_RE: Lazy<Regex> = Lazy::new(|| Regex::new(r"^\d{1,4}$").unwrap());

const GAP_BIN_METRIC: &str = "Gap Bin Count";
const GAP_PASTE_METRIC: &str = "Gap Seconds";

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

struct DirectionGapLayout {
    header_idx: usize,
    bin_cols: Vec<(usize, String)>,
    data_start: usize,
    matrix: Vec<Vec<Cell>>,
    direction: Option<String>,
    safe_gap_seconds: Option<f64>,
}

struct MovementLayout {
    movement_cols: Vec<(usize, String)>,
    data_start: usize,
    matrix: Vec<Vec<Cell>>,
}

fn safe_gap_seconds_from_matrix(matrix: &[Vec<Cell>]) -> Option<f64> {
    for row in matrix.iter().take(20) {
        for (idx, cell) in row.iter().enumerate() {
            if !norm_cell(cell).contains("safe gap") {
                continue;
            }
            for value in row.iter().skip(idx + 1).take(3) {
                let text = value.as_string();
                if let Some(caps) = SAFE_GAP_RE.captures(&text) {
                    if let Ok(v) = caps.get(1).unwrap().as_str().parse::<f64>() {
                        return Some(v);
                    }
                }
            }
        }
    }
    None
}

fn excel_serial_to_date(value: &Cell) -> Option<NaiveDate> {
    let serial = match value {
        Cell::Float(f) => *f,
        Cell::Int(i) => *i as f64,
        Cell::String(s) => s.trim().parse().ok()?,
        _ => return None,
    };
    if serial < 20000.0 || serial > 80000.0 {
        return None;
    }
    NaiveDate::from_ymd_opt(1899, 12, 30).map(|base| {
        base + chrono::Duration::days(serial as i64)
    })
}

fn excel_serial_date_from_matrix(matrix: &[Vec<Cell>]) -> Option<NaiveDate> {
    for row in matrix.iter().take(20) {
        for (idx, cell) in row.iter().enumerate() {
            if norm_cell(cell).trim_end_matches(':') != "date" {
                continue;
            }
            for value in row.iter().skip(idx + 1).take(3) {
                if let Some(d) = excel_serial_to_date(value) {
                    return Some(d);
                }
            }
        }
    }
    for row in matrix.iter().take(20) {
        for cell in row {
            if let Some(d) = excel_serial_to_date(cell) {
                return Some(d);
            }
        }
    }
    None
}

fn resolve_direction_gap_layout(sheet: &TableSheet) -> Option<DirectionGapLayout> {
    let matrix = sheet_matrix_cells(sheet);
    let sheet_token = sheet.name.trim().to_uppercase();
    let looks_like_direction = DIRECTION_SHEET_NAMES.contains(&sheet_token.as_str())
        || approach_from_direction_label(&sheet.name).is_some();
    if !looks_like_direction && !matrix_contains_text(&matrix, "gap study") {
        return None;
    }
    if !(matrix_contains_text(&matrix, "gap study")
        || matrix_contains_text(&matrix, "gap size")
        || matrix_contains_text(&matrix, "safe gap time"))
    {
        return None;
    }

    let mut header_idx = None;
    let mut bin_cols = Vec::new();
    for (idx, row) in matrix.iter().take(40).enumerate() {
        if row.is_empty() || norm_cell(&row[0]) != "time" {
            continue;
        }
        let bins: Vec<(usize, String)> = row
            .iter()
            .enumerate()
            .skip(1)
            .filter_map(|(col_idx, c)| normalize_gap_bin_label(c).map(|l| (col_idx, l)))
            .collect();
        if bins.len() >= 3 {
            header_idx = Some(idx);
            bin_cols = bins;
            break;
        }
    }
    let header_idx = header_idx?;
    if bin_cols.is_empty() {
        return None;
    }

    let direction = approach_from_direction_label(&sheet.name)
        .map(str::to_string)
        .or_else(|| {
            label_value(&matrix, &["direction"]).and_then(|d| {
                approach_from_direction_label(&d).map(str::to_string)
            })
        })
        .or_else(|| {
            if DIRECTION_SHEET_NAMES.contains(&sheet_token.as_str()) {
                Some(sheet_token.clone())
            } else {
                None
            }
        });

    let safe_gap_seconds = safe_gap_seconds_from_matrix(&matrix);
    Some(DirectionGapLayout {
        data_start: header_idx + 1,
        header_idx,
        bin_cols,
        matrix,
        direction,
        safe_gap_seconds,
    })
}

fn resolve_movement_layout(sheet: &TableSheet) -> Option<MovementLayout> {
    let matrix = sheet_matrix_cells(sheet);
    if !matrix_contains_text(&matrix, "paste raw data below") {
        return None;
    }
    let mut header_idx = None;
    let mut header_cells: Vec<Cell> = Vec::new();
    for (idx, row) in matrix.iter().enumerate() {
        if is_tmc_movement_header_row(row) {
            header_idx = Some(idx);
            header_cells = row.clone();
            break;
        }
    }
    let header_idx = header_idx?;
    let movements: std::collections::HashSet<&str> = vehicle_movement_tokens().iter().copied().collect();
    let movement_cols: Vec<(usize, String)> = header_cells
        .iter()
        .enumerate()
        .filter_map(|(idx, c)| {
            let token = norm_cell(c).to_uppercase();
            if movements.contains(token.as_str()) {
                Some((idx, token))
            } else {
                None
            }
        })
        .collect();
    if movement_cols.is_empty() {
        return None;
    }

    let mut data_start = header_idx + 1;
    for row in matrix.iter().skip(data_start).take(3) {
        let joined = row
            .iter()
            .map(|c| norm_cell(c))
            .collect::<Vec<_>>()
            .join(" ");
        if joined.starts_with("geometry") || joined.starts_with("paste raw data below") {
            data_start += 1;
        }
    }

    Some(MovementLayout {
        movement_cols,
        data_start,
        matrix,
    })
}

fn direction_gap_layout(sheet: &TableSheet) -> bool {
    resolve_direction_gap_layout(sheet).is_some()
}

fn movement_layout(sheet: &TableSheet) -> bool {
    resolve_movement_layout(sheet).is_some()
}

fn header_matrix(workbook: &RawWorkbook) -> Vec<Vec<Cell>> {
    for sheet in &workbook.sheets {
        let name = sheet.name.trim().to_lowercase();
        if name.contains("input header") || name == "input header" {
            return sheet_matrix_cells(sheet);
        }
    }
    workbook
        .sheets
        .first()
        .map(sheet_matrix_cells)
        .unwrap_or_default()
}

fn apply_header_metadata(
    workbook: &RawWorkbook,
    meta: &mut StudyMetadata,
    project_hint: Option<&str>,
    source_file: &str,
) {
    let mut header_matrix = header_matrix(workbook);
    for sheet in &workbook.sheets {
        if is_combined_sheet(&sheet.name) || skip_with_direction_mode(&sheet.name) {
            continue;
        }
        if resolve_direction_gap_layout(sheet).is_some() {
            header_matrix = sheet_matrix_cells(sheet);
            break;
        }
    }

    let study_date = study_date_from_matrix(&header_matrix)
        .or_else(|| excel_serial_date_from_matrix(&header_matrix));
    if let Some(sd) = study_date {
        meta.study_date = sd.and_hms_opt(0, 0, 0);
    }
    if meta.project_id.is_none() {
        meta.project_id = parse_project_code(
            label_value(
                &header_matrix,
                &[
                    "project id",
                    "project #",
                    "prj #",
                    "qtd prj #",
                    "qtd proj#",
                ],
            )
            .as_deref()
            .or(project_hint)
            .or(Some(source_file)),
        );
    }
    if meta.station_id.is_none() {
        if let Some(loc_raw) = label_value(
            &header_matrix,
            &["location id", "loc #", "location#", "location#:"],
        ) {
            if LOC_DIGITS_RE.is_match(loc_raw.trim()) {
                meta.station_id = parse_location_index(&loc_raw);
            }
        }
        if meta.station_id.is_none() {
            meta.station_id = location_index_from_filename(source_file);
        }
    }
    if meta.city.is_none() {
        meta.city = label_value(&header_matrix, &["city", "vicinity"]);
    }
    if meta.location_on.is_none() {
        let ns = label_value(&header_matrix, &["north / south", "n/s street"]);
        let ew = label_value(&header_matrix, &["east / west", "e/w street"]);
        let loc_name = label_value(&header_matrix, &["location#", "location#:"]);
        meta.location_on = if ns.as_ref().zip(ew.as_ref()).is_some() {
            Some(format!("{} & {}", ns.unwrap(), ew.unwrap()))
        } else if loc_name
            .as_ref()
            .is_some_and(|n| !LOC_DIGITS_RE.is_match(n.trim()))
        {
            loc_name
        } else {
            ns.or(ew)
        };
    }
    if let Some(safe) = safe_gap_seconds_from_matrix(&header_matrix) {
        meta.extras
            .entry("safe_gap_time_seconds".into())
            .or_insert(json!(safe));
    }
}

fn extract_direction_gap_sheet(
    sheet: &TableSheet,
    layout: &DirectionGapLayout,
    meta: &mut StudyMetadata,
    source_file: &str,
) -> Vec<Observation> {
    let study_date = meta
        .study_date
        .map(|d| d.date())
        .or_else(|| study_date_from_matrix(&layout.matrix));
    let Some(study_date) = study_date else {
        return Vec::new();
    };

    if let Some(safe) = layout.safe_gap_seconds {
        meta.extras
            .entry("safe_gap_time_seconds".into())
            .or_insert(json!(safe));
    }

    let mut observations = Vec::new();
    for row in layout.matrix.iter().skip(layout.data_start) {
        if row.iter().all(|c| c.as_string().is_empty()) {
            continue;
        }
        let head = norm_cell(row.first().unwrap_or(&Cell::Empty));
        if STOP_DATA_RE.is_match(&head) {
            break;
        }
        let Some(ts) = timestamp_from_excel_fraction(row.first().unwrap_or(&Cell::Empty), study_date)
        else {
            continue;
        };
        for (col_idx, bin_label) in &layout.bin_cols {
            let value = row.get(*col_idx).and_then(|c| parse_decimal_cell(c));
            if !is_present_obs_value(&value) {
                continue;
            }
            let mut dims = BTreeMap::new();
            dims.insert("gap_bin_seconds".into(), json!(bin_label));
            if let Some(safe) = layout.safe_gap_seconds {
                dims.insert("safe_gap_time_seconds".into(), json!(safe));
            }
            let mut obs = Observation::new(ts, GAP_BIN_METRIC);
            obs.value = value;
            obs.movement = layout.direction.clone();
            obs.direction = layout.direction.clone();
            obs.vehicle_class = Some(bin_label.clone());
            obs.worksheet = Some(sheet.name.clone());
            obs.source_file = Some(source_file.to_string());
            obs.dimensions = dims;
            sync_obs_movement(&mut obs);
            observations.push(obs);
        }
    }
    observations
}

fn extract_paste_sheet(
    sheet: &TableSheet,
    layout: &MovementLayout,
    meta: &mut StudyMetadata,
    source_file: &str,
) -> Vec<Observation> {
    let study_date = meta
        .study_date
        .map(|d| d.date())
        .or_else(|| study_date_from_matrix(&layout.matrix));
    let Some(study_date) = study_date else {
        return Vec::new();
    };

    let mut observations = Vec::new();
    for row in layout.matrix.iter().skip(layout.data_start) {
        if row.iter().all(|c| c.as_string().is_empty()) {
            continue;
        }
        let Some(ts) = timestamp_from_excel_fraction(row.first().unwrap_or(&Cell::Empty), study_date)
        else {
            continue;
        };
        for (col_idx, movement) in &layout.movement_cols {
            let value = row.get(*col_idx).and_then(|c| parse_decimal_cell(c));
            if !is_present_obs_value(&value) {
                continue;
            }
            let mut obs = Observation::new(ts, GAP_PASTE_METRIC);
            obs.value = value;
            obs.movement = Some(movement.clone());
            obs.worksheet = Some(sheet.name.clone());
            obs.source_file = Some(source_file.to_string());
            sync_obs_movement(&mut obs);
            observations.push(obs);
        }
    }
    observations
}

pub struct CodGapStudyAdapter;

impl CodGapStudyAdapter {
    pub const ID: &'static str = "cod_gap_study";
    pub const DELIVERABLE_TYPE: &'static str = "Gap Studies";
    pub const PRIORITY: i32 = 93;
    pub const MIN_CONFIDENCE: f64 = 0.5;
}

impl DeliverableExtractor for CodGapStudyAdapter {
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

    fn extract(
        &self,
        workbook: &RawWorkbook,
        project_hint: Option<&str>,
    ) -> anyhow::Result<crate::deliverable::canonical::CanonicalDataset> {
        let source_file = source_basename(&workbook.filename);
        let mut meta = StudyMetadata {
            deliverable_type: Self::DELIVERABLE_TYPE.to_string(),
            source_file: Some(source_file.clone()),
            ..Default::default()
        };
        let mut observations = Vec::new();
        let mut sheets_used = Vec::new();
        let mut warnings = Vec::new();

        apply_header_metadata(workbook, &mut meta, project_hint, &source_file);

        for sheet in &workbook.sheets {
            if is_combined_sheet(&sheet.name) {
                warnings.push(format!("Sheet '{}': skipped (aggregated Combined tab)", sheet.name));
                continue;
            }
            if skip_with_direction_mode(&sheet.name) {
                continue;
            }
            let Some(layout) = resolve_direction_gap_layout(sheet) else {
                continue;
            };
            let sheet_obs = extract_direction_gap_sheet(sheet, &layout, &mut meta, &source_file);
            if !sheet_obs.is_empty() {
                observations.extend(sheet_obs);
                sheets_used.push(sheet.name.clone());
            }
        }

        if observations.is_empty() {
            for sheet in &workbook.sheets {
                if is_combined_sheet(&sheet.name) {
                    continue;
                }
                let Some(layout) = resolve_movement_layout(sheet) else {
                    continue;
                };
                let sheet_obs = extract_paste_sheet(sheet, &layout, &mut meta, &source_file);
                if !sheet_obs.is_empty() {
                    observations.extend(sheet_obs);
                    sheets_used.push(sheet.name.clone());
                }
            }
        }

        if observations.is_empty() {
            anyhow::bail!("{}: no observations produced for {source_file}", Self::ID);
        }

        if sheets_used.len() == 1 {
            meta.worksheet = Some(sheets_used[0].clone());
        }
        meta.extras
            .insert("worksheets".into(), json!(sheets_used.clone()));
        meta.extras
            .insert("workbook_sheets".into(), json!(sheets_used.clone()));
        let used_bins = observations.iter().any(|o| o.metric == GAP_BIN_METRIC);
        meta.extras.insert(
            "source_mode".into(),
            json!(if used_bins {
                "direction_gap_bins"
            } else {
                "paste_movements"
            }),
        );
        if meta.interval_min.is_none() && used_bins {
            meta.interval_min = Some(5);
        }

        Ok(crate::deliverable::canonical::CanonicalDataset {
            metadata: meta,
            observations,
            source_format: workbook.source_kind.clone(),
            extractor_id: Self::ID.to_string(),
            warnings,
        })
    }
}
