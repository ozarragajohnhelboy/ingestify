//! Rust port of `app/ingest/extractors/config_extractor.py`.
//!
//! One struct covers every JSON-defined deliverable template (TMC, ATR Volume,
//! Classification, Bikes & Peds, Parking, …). Behavior parity is the goal, so
//! helper names mirror the Python originals.

use std::collections::{HashMap, HashSet};
use std::path::Path;

use chrono::{Datelike, Local, NaiveDate, NaiveDateTime, NaiveTime, Timelike};
use once_cell::sync::Lazy;
use regex::Regex;

use super::canonical::{CanonicalDataset, Observation, StudyMetadata};
use super::config_schema::{ColumnMap, ExtractorConfig};
use super::lookups::{
    fhwa_class_number_from_text, header_movement_token, is_aggregate_movement_label,
    movement_token_from_text, sync_obs_movement,
};
use super::numeric::{is_present_obs_value, parse_decimal_str};
use super::readers::{Cell, RawWorkbook, TableSheet};

static SKIP_SHEET_NAMES: Lazy<HashSet<&'static str>> = Lazy::new(|| {
    [
        "totals", "summary", "cover", "instructions", "readme", "lookups",
    ]
    .into_iter()
    .collect()
});

static DATE_ALIASES: Lazy<HashSet<&'static str>> =
    Lazy::new(|| ["date", "study_date", "study date"].into_iter().collect());

static TIME_ALIASES: Lazy<HashSet<&'static str>> =
    Lazy::new(|| ["time", "clock", "start_time", "start time"].into_iter().collect());

static DIRECTION_ROW_RE: Lazy<Regex> =
    Lazy::new(|| Regex::new(r"(?i)direction\s*\d*\s*[-–—:]?\s*").unwrap());

static EMBEDDED_LABEL_VALUE_RE: Lazy<Regex> = Lazy::new(|| {
    Regex::new(r"(?i)^\s*(?P<label>[a-z][a-z0-9 _]*?)\s*[:]\s*(?P<value>.+?)\s*$").unwrap()
});

static MONTH_DAY_RE: Lazy<Regex> = Lazy::new(|| Regex::new(r"(\d{1,2})[.\-/](\d{1,2})").unwrap());
static YEAR_PREFIX_RE: Lazy<Regex> = Lazy::new(|| Regex::new(r"\b(\d{2})-\d{5,6}\b").unwrap());

fn norm(h: &str) -> String {
    h.trim().to_lowercase().trim_end_matches(':').to_string()
}

fn find_col(headers: &[String], aliases: &[String]) -> Option<String> {
    let lookup: HashMap<String, &String> = headers.iter().map(|h| (norm(h), h)).collect();
    for alias in aliases {
        let key = norm(alias);
        if let Some(h) = lookup.get(&key) {
            return Some((*h).clone());
        }
    }
    // Substring soft match
    for alias in aliases {
        let a = norm(alias);
        if a.is_empty() {
            continue;
        }
        for h in headers {
            if norm(h).contains(&a) {
                return Some(h.clone());
            }
        }
    }
    None
}

/// Parse a free-form timestamp cell. Matches Python `_parse_ts`.
pub fn parse_ts(raw: &Cell) -> Option<NaiveDateTime> {
    match raw {
        Cell::Empty => None,
        Cell::DateTime(dt) => Some(*dt),
        Cell::Date(d) => Some(d.and_hms_opt(0, 0, 0).unwrap()),
        Cell::Time(t) => Some(Local::now().date_naive().and_time(*t)),
        Cell::String(s) => parse_ts_str(s),
        Cell::Int(_) | Cell::Float(_) | Cell::Bool(_) => None,
    }
}

pub fn parse_ts_str(raw: &str) -> Option<NaiveDateTime> {
    let text = raw.trim();
    if text.is_empty() {
        return None;
    }
    let fmts = [
        "%Y-%m-%dT%H:%M:%S",
        "%Y-%m-%d %H:%M:%S",
        "%Y-%m-%d %H:%M",
        "%m/%d/%Y %H:%M:%S",
        "%m/%d/%Y %H:%M",
    ];
    for fmt in fmts {
        if let Ok(dt) = NaiveDateTime::parse_from_str(text, fmt) {
            return Some(dt);
        }
    }
    for fmt in ["%m/%d/%Y", "%Y-%m-%d"] {
        if let Ok(d) = NaiveDate::parse_from_str(text, fmt) {
            return Some(d.and_hms_opt(0, 0, 0).unwrap());
        }
    }
    // ISO with Z or offset — try plain fromisoformat equivalent.
    let normalized = text.replace('Z', "+00:00");
    if let Ok(dt) = chrono::DateTime::parse_from_rfc3339(&normalized) {
        return Some(dt.naive_utc());
    }
    None
}

pub fn parse_time_only(raw: &Cell) -> Option<NaiveTime> {
    match raw {
        Cell::Time(t) => Some(*t),
        Cell::DateTime(dt) => Some(dt.time()),
        Cell::Date(_) => None,
        Cell::Empty | Cell::Int(_) | Cell::Float(_) | Cell::Bool(_) => parse_time_only_str(&raw.as_string()),
        Cell::String(s) => parse_time_only_str(s),
    }
}

pub fn parse_time_only_str(raw: &str) -> Option<NaiveTime> {
    let text = raw.trim();
    if text.is_empty() {
        return None;
    }
    for fmt in ["%H:%M:%S", "%H:%M", "%I:%M %p", "%I:%M:%S %p"] {
        if let Ok(t) = NaiveTime::parse_from_str(text, fmt) {
            return Some(t);
        }
    }
    None
}

fn cell_from_row(row: &HashMap<String, String>, col: &str) -> Cell {
    match row.get(col) {
        Some(v) if !v.is_empty() => Cell::String(v.clone()),
        _ => Cell::Empty,
    }
}

fn dec(cell: &Cell) -> Option<rust_decimal::Decimal> {
    super::numeric::parse_decimal_cell(cell)
}

fn dec_from_row(row: &HashMap<String, String>, col: &str) -> Option<rust_decimal::Decimal> {
    match row.get(col) {
        Some(v) => parse_decimal_str(v),
        None => None,
    }
}

fn sheet_usable(name: &str) -> bool {
    !SKIP_SHEET_NAMES.contains(norm(name).as_str())
}

fn is_mph_sheet_name(name: &str) -> bool {
    let text = norm(name);
    text == "mph" || text.starts_with("mph")
}

/// Study date lifted from the label/value rows above the detected header row.
pub fn study_date_from_preamble(sheet: &TableSheet) -> Option<NaiveDate> {
    for row in &sheet.preamble_rows {
        for (idx, cell) in row.iter().enumerate() {
            let label_text = cell.as_string();
            let label_norm = norm(&label_text);
            if DATE_ALIASES.contains(label_norm.as_str()) {
                for value in row.iter().skip(idx + 1) {
                    if let Some(parsed) = parse_ts(value) {
                        return Some(parsed.date());
                    }
                }
                continue;
            }
            // Embedded "Date: 2026-01-01" style
            if let Some(caps) = EMBEDDED_LABEL_VALUE_RE.captures(&label_text) {
                let embedded_label = norm(&caps["label"]);
                if DATE_ALIASES.contains(embedded_label.as_str()) {
                    if let Some(parsed) = parse_ts_str(&caps["value"]) {
                        return Some(parsed.date());
                    }
                }
            }
        }
    }
    None
}

fn preamble_label_value(sheet: &TableSheet, labels: &[&str]) -> Option<String> {
    let targets: HashSet<String> = labels
        .iter()
        .map(|l| norm(l).trim_end_matches(':').to_string())
        .collect();
    for row in &sheet.preamble_rows {
        if row.is_empty() {
            continue;
        }
        let head_text = row[0].as_string();
        let head = norm(&head_text).trim_end_matches(':').to_string();
        if !targets.contains(&head) {
            if let Some(caps) = EMBEDDED_LABEL_VALUE_RE.captures(&head_text) {
                let embedded = norm(&caps["label"]).trim_end_matches(':').to_string();
                if targets.contains(&embedded) {
                    let v = caps["value"].trim().to_string();
                    return if v.is_empty() { None } else { Some(v) };
                }
            }
            continue;
        }
        for cell in row.iter().skip(1) {
            let text = cell.as_string();
            let trimmed = text.trim();
            if !trimmed.is_empty() {
                return Some(trimmed.to_string());
            }
        }
    }
    None
}

fn vehicle_class_from_preamble(sheet: &TableSheet) -> Option<String> {
    let raw = preamble_label_value(
        sheet,
        &[
            "fhwa code",
            "fhwa_code",
            "fhwa class",
            "vehicle class",
            "vehicle_class",
            "class code",
        ],
    )?;
    let text = raw.trim();
    if text.is_empty() {
        return None;
    }
    if text.chars().all(|c| c.is_ascii_digit()) {
        if let Ok(n) = text.parse::<i64>() {
            return Some(format!("FHWA{n}"));
        }
    }
    if let Some(n) = fhwa_class_number_from_text(Some(text)) {
        return Some(format!("FHWA{n}"));
    }
    let upper: String = text.to_uppercase().replace(' ', "");
    if upper.starts_with("FHWA") && upper[4..].chars().all(|c| c.is_ascii_digit()) {
        if let Ok(n) = upper[4..].parse::<i64>() {
            return Some(format!("FHWA{n}"));
        }
    }
    Some(text.to_string())
}

fn direction_from_preamble(sheet: &TableSheet) -> Option<String> {
    let raw = preamble_label_value(sheet, &["direction", "dir", "approach"])?;
    if let Some(tok) = movement_token_from_text(Some(&raw)) {
        return Some(tok);
    }
    let trimmed = raw.trim().to_uppercase();
    if trimmed.is_empty() {
        None
    } else {
        Some(trimmed)
    }
}

fn normalize_vehicle_class_token(raw: Option<&str>) -> Option<String> {
    let text = raw?.trim();
    if text.is_empty() {
        return None;
    }
    if text.chars().all(|c| c.is_ascii_digit()) {
        if let Ok(n) = text.parse::<i64>() {
            return Some(format!("FHWA{n}"));
        }
    }
    if let Some(n) = fhwa_class_number_from_text(Some(text)) {
        return Some(format!("FHWA{n}"));
    }
    Some(text.to_string())
}

fn direction_by_header_from_preamble(sheet: &TableSheet) -> HashMap<String, String> {
    let headers = &sheet.headers;
    if headers.is_empty() || sheet.preamble_rows.is_empty() {
        return HashMap::new();
    }

    let mut best: HashMap<String, String> = HashMap::new();
    let mut best_hits = 0usize;
    let tail_start = sheet.preamble_rows.len().saturating_sub(6);
    for row in sheet.preamble_rows[tail_start..].iter().rev() {
        if row.is_empty() {
            continue;
        }
        let mut row_map: HashMap<String, String> = HashMap::new();
        let mut hits = 0usize;
        for (idx, header) in headers.iter().enumerate() {
            let Some(cell) = row.get(idx) else { continue };
            let text = cell.as_string();
            if text.trim().is_empty() {
                continue;
            }
            let Some(token) = movement_token_from_text(Some(&text)) else {
                continue;
            };
            let direction_row = DIRECTION_ROW_RE.is_match(&text)
                || matches!(token.as_str(), "NB" | "SB" | "EB" | "WB");
            if direction_row {
                row_map.insert(header.clone(), token);
                hits += 1;
            }
        }
        if hits > best_hits {
            best = row_map;
            best_hits = hits;
        }
    }
    best
}

fn combine_date_time(date_raw: &Cell, time_raw: &Cell) -> Option<NaiveDateTime> {
    let date_part = parse_ts(date_raw)?;
    let time_part = parse_time_only(time_raw);
    match time_part {
        Some(t) => Some(date_part.date().and_time(t)),
        None => Some(date_part),
    }
}

fn resolve_row_timestamp(
    row: &HashMap<String, String>,
    date_col: Option<&str>,
    time_col: Option<&str>,
    study_date: Option<NaiveDate>,
) -> Option<NaiveDateTime> {
    let date_col = date_col?;
    if let Some(tc) = time_col {
        if tc != date_col {
            let combined =
                combine_date_time(&cell_from_row(row, date_col), &cell_from_row(row, tc));
            if combined.is_some() {
                return combined;
            }
        }
    }
    let date_cell = cell_from_row(row, date_col);
    if let Some(parsed) = parse_ts(&date_cell) {
        if parsed.time() != NaiveTime::from_hms_opt(0, 0, 0).unwrap() {
            return Some(parsed);
        }
        if let Some(tc) = time_col {
            if tc != date_col {
                if let Some(t) = parse_time_only(&cell_from_row(row, tc)) {
                    return Some(parsed.date().and_time(t));
                }
            }
        }
        if let Some(sd) = study_date {
            return Some(sd.and_time(parsed.time()));
        }
        return Some(parsed);
    }
    let time_only = parse_time_only(&date_cell);
    if let Some(t) = time_only {
        let day = study_date.unwrap_or_else(|| Local::now().date_naive());
        return Some(day.and_time(t));
    }
    None
}

fn date_from_sheet_name(name: &str, hint_text: &str) -> Option<NaiveDate> {
    let md = MONTH_DAY_RE.captures(name)?;
    let year = YEAR_PREFIX_RE
        .captures(hint_text)
        .and_then(|c| c.get(1))
        .and_then(|m| m.as_str().parse::<i32>().ok())
        .map(|yy| 2000 + yy)
        .unwrap_or_else(|| Local::now().year());
    let month: u32 = md.get(1)?.as_str().parse().ok()?;
    let day: u32 = md.get(2)?.as_str().parse().ok()?;
    NaiveDate::from_ymd_opt(year, month, day)
}

/// The port's main engine — one struct, many templates.
pub struct ConfigDrivenExtractor {
    pub config: ExtractorConfig,
}

impl ConfigDrivenExtractor {
    pub fn new(config: ExtractorConfig) -> Self {
        Self { config }
    }

    pub fn id(&self) -> &str {
        &self.config.id
    }

    pub fn priority(&self) -> i64 {
        self.config.priority
    }

    pub fn deliverable_type(&self) -> &str {
        &self.config.deliverable_type
    }

    pub fn min_confidence(&self) -> f64 {
        self.config.min_confidence
    }

    pub fn matches(&self, workbook: &RawWorkbook) -> f64 {
        let headers = workbook.header_set();
        let structure_score = 0.0f64;
        if headers.is_empty() {
            return structure_score;
        }
        for forbidden in &self.config.forbidden_headers {
            if headers.contains(&norm(forbidden)) {
                return structure_score;
            }
        }
        if !self.config.required_headers.is_empty()
            && !self.headers_satisfied(&self.config.required_headers, &headers)
        {
            return structure_score;
        }
        let mut score: f64 = if !self.config.required_headers.is_empty() {
            0.4
        } else {
            0.2
        };
        let mut movement_hits = 0usize;
        if !self.config.any_of_headers.is_empty() {
            for h in &self.config.any_of_headers {
                if self.header_present(h, &headers) {
                    movement_hits += 1;
                }
            }
            if movement_hits == 0 {
                return structure_score;
            }
            score += 0.45 * (movement_hits as f64 / self.config.any_of_headers.len() as f64);
        }
        let mut has_wide_movements = false;
        for sheet in &workbook.sheets {
            if !sheet_usable(&sheet.name) {
                continue;
            }
            if self.config.time_wide {
                if sheet
                    .headers
                    .iter()
                    .any(|h| parse_time_only_str(h).is_some())
                {
                    score += 0.2;
                    break;
                }
                continue;
            }
            let (date_col, _time_col, val_col) = self.resolve_core(sheet);
            let has_ts = date_col.is_some();
            let wide_cols = self.resolve_wide_columns(&sheet.headers);
            if !wide_cols.is_empty() {
                has_wide_movements = true;
            }
            if has_ts && (val_col.is_some() || !wide_cols.is_empty()) {
                score += 0.2;
                break;
            }
        }
        if self.config.id == "nds_tmc" && movement_hits >= 4 && has_wide_movements {
            score = score.max(0.65);
        }
        structure_score.max(score.min(1.0))
    }

    fn header_present(&self, needle: &str, headers: &HashSet<String>) -> bool {
        let key = norm(needle);
        if key.is_empty() {
            return false;
        }
        if headers.contains(&key) {
            return true;
        }
        if key.len() <= 2 {
            return false;
        }
        headers.iter().any(|h| !h.is_empty() && h.contains(&key))
    }

    fn headers_satisfied(&self, required: &[String], headers: &HashSet<String>) -> bool {
        required.iter().all(|h| self.header_present(h, headers))
    }

    fn resolve_timestamp_cols(
        &self,
        sheet: &TableSheet,
    ) -> (Option<String>, Option<String>) {
        let aliases = &self.config.columns.obs_timestamp;
        let date_aliases: Vec<String> = aliases
            .iter()
            .filter(|a| DATE_ALIASES.contains(norm(a).as_str()))
            .cloned()
            .collect();
        let date_aliases = if date_aliases.is_empty() {
            DATE_ALIASES.iter().map(|s| (*s).to_string()).collect()
        } else {
            date_aliases
        };
        let time_aliases: Vec<String> = aliases
            .iter()
            .filter(|a| TIME_ALIASES.contains(norm(a).as_str()))
            .cloned()
            .collect();
        let time_aliases = if time_aliases.is_empty() {
            TIME_ALIASES.iter().map(|s| (*s).to_string()).collect()
        } else {
            time_aliases
        };
        let date_col = find_col(&sheet.headers, &date_aliases);
        let time_col = find_col(&sheet.headers, &time_aliases);
        if date_col.is_some() && time_col.is_some() && date_col != time_col {
            return (date_col, time_col);
        }
        if time_col.is_some() && date_col.is_none() {
            return (time_col, None);
        }
        if date_col.is_some() {
            if time_col.is_some() && time_col != date_col {
                return (date_col, time_col);
            }
            return (date_col, None);
        }
        let combined_aliases: Vec<String> = aliases
            .iter()
            .filter(|a| {
                let n = norm(a);
                !DATE_ALIASES.contains(n.as_str()) && !TIME_ALIASES.contains(n.as_str())
            })
            .cloned()
            .collect();
        let combined = if combined_aliases.is_empty() {
            None
        } else {
            find_col(&sheet.headers, &combined_aliases)
        };
        if combined.is_some() {
            return (combined, None);
        }
        let single = find_col(&sheet.headers, aliases);
        (single, None)
    }

    fn resolve_core(
        &self,
        sheet: &TableSheet,
    ) -> (Option<String>, Option<String>, Option<String>) {
        let (date_col, time_col) = self.resolve_timestamp_cols(sheet);
        let val = find_col(&sheet.headers, &self.config.columns.value);
        (date_col, time_col, val)
    }

    pub fn extract(
        &self,
        workbook: &RawWorkbook,
        project_hint: Option<&str>,
    ) -> Result<CanonicalDataset, String> {
        if workbook.sheets.is_empty() {
            return Err("Workbook has no sheets".into());
        }
        let source_file = Path::new(&workbook.filename)
            .file_name()
            .and_then(|s| s.to_str())
            .unwrap_or(&workbook.filename)
            .to_string();
        let mut meta = StudyMetadata {
            deliverable_type: self.config.deliverable_type.clone(),
            source_file: Some(source_file.clone()),
            ..Default::default()
        };
        let mut observations: Vec<Observation> = Vec::new();
        let mut warnings: Vec<String> = Vec::new();
        let mut sheets_used: Vec<String> = Vec::new();

        let workbook_sheets: Vec<String> = workbook
            .sheets
            .iter()
            .filter(|s| sheet_usable(&s.name))
            .map(|s| s.name.clone())
            .collect();

        for sheet in &workbook.sheets {
            if !sheet_usable(&sheet.name) {
                continue;
            }
            let (sheet_obs, mut sheet_warnings) =
                self.extract_sheet(sheet, &mut meta, project_hint, &source_file);
            // Crosswalk fallback — see adapters/nds_crosswalk.rs
            let (final_obs, extra_warnings) = if sheet_obs.is_empty() {
                let (xw_obs, xw_warn) = super::adapters::nds_crosswalk::extract_nds_crosswalk_sheet(
                    sheet,
                    &mut meta,
                    &source_file,
                );
                (xw_obs, xw_warn)
            } else {
                (sheet_obs, Vec::new())
            };
            sheet_warnings.extend(extra_warnings);
            if !final_obs.is_empty() {
                sheets_used.push(sheet.name.clone());
                observations.extend(final_obs);
            }
            warnings.extend(sheet_warnings);
        }

        if observations.is_empty() {
            return Err(format!("Extractor {}: no observations produced", self.config.id));
        }

        if sheets_used.len() == 1 {
            meta.worksheet = Some(sheets_used[0].clone());
        }
        meta.extras.insert(
            "worksheets".into(),
            serde_json::json!(sheets_used.clone()),
        );
        meta.extras.insert(
            "workbook_sheets".into(),
            serde_json::json!(workbook_sheets),
        );

        Ok(CanonicalDataset {
            metadata: meta,
            observations,
            source_format: workbook.source_kind.clone(),
            extractor_id: self.config.id.clone(),
            warnings,
        })
    }

    fn extract_sheet(
        &self,
        sheet: &TableSheet,
        meta: &mut StudyMetadata,
        project_hint: Option<&str>,
        source_file: &str,
    ) -> (Vec<Observation>, Vec<String>) {
        if self.config.time_wide {
            return self.extract_time_wide_sheet(sheet, meta, project_hint, source_file);
        }
        let (date_col, time_col, val_col) = self.resolve_core(sheet);
        let Some(date_col) = date_col else {
            return (Vec::new(), Vec::new());
        };

        let sheet_study_date = study_date_from_preamble(sheet);
        if let Some(sd) = sheet_study_date {
            if meta.study_date.is_none() {
                meta.study_date = Some(sd.and_hms_opt(0, 0, 0).unwrap());
            }
        }
        let cols = &self.config.columns;
        let metric_col = find_col(&sheet.headers, &cols.metric);
        let movement_col = find_col(&sheet.headers, &cols.movement);
        let direction_col = find_col(&sheet.headers, &cols.direction);
        let class_col = find_col(&sheet.headers, &cols.vehicle_class);
        let lane_col = find_col(&sheet.headers, &cols.lane);
        let segment_col = find_col(&sheet.headers, &cols.segment);
        let speed_col = find_col(
            &sheet.headers,
            &[
                "speed".to_string(),
                "speed_mph".to_string(),
                "speed (mph)".to_string(),
            ],
        );
        let notes_col = find_col(
            &sheet.headers,
            &["notes".to_string(), "note".to_string(), "comment".to_string()],
        );
        let wide_cols = self.resolve_wide_columns(&sheet.headers);
        let direction_by_header = direction_by_header_from_preamble(sheet);

        if meta.project_id.is_none() && !sheet.rows.is_empty() {
            self.fill_metadata(meta, sheet, cols, project_hint);
        }

        let mut observations: Vec<Observation> = Vec::new();
        let mut warnings: Vec<String> = Vec::new();
        let worksheet = sheet.name.clone();
        let sheet_vehicle_class = vehicle_class_from_preamble(sheet);
        let sheet_direction = direction_from_preamble(sheet);

        for row in &sheet.rows {
            if let Some(nc) = &notes_col {
                if row
                    .get(nc)
                    .map(|v| v.trim().to_uppercase().starts_with("EXAMPLE"))
                    .unwrap_or(false)
                {
                    continue;
                }
            }
            let effective_study_date = sheet_study_date
                .or_else(|| meta.study_date.as_ref().map(|dt| dt.date()));
            let ts = resolve_row_timestamp(
                row,
                Some(&date_col),
                time_col.as_deref(),
                effective_study_date,
            );
            let Some(ts) = ts else { continue };
            if meta.study_date.is_none() {
                meta.study_date = Some(ts);
            }

            if !wide_cols.is_empty() {
                for (header, dim_value) in &wide_cols {
                    if is_aggregate_movement_label(Some(dim_value))
                        || is_aggregate_movement_label(Some(header))
                    {
                        continue;
                    }
                    let value = dec_from_row(row, header);
                    if !is_present_obs_value(&value) {
                        continue;
                    }
                    let mut obs = Observation::new(ts, &self.config.default_metric);
                    obs.value = value;
                    obs.worksheet = Some(worksheet.clone());
                    obs.source_file = Some(source_file.to_string());
                    match cols.wide_column_as.as_str() {
                        "movement" => obs.movement = Some(dim_value.clone()),
                        "vehicle_class" => obs.vehicle_class = Some(dim_value.clone()),
                        "direction" => {
                            obs.direction = Some(dim_value.clone());
                            if let Some(tok) = movement_token_from_text(Some(dim_value)) {
                                obs.movement = Some(tok);
                            }
                        }
                        "lane" => obs.lane = Some(dim_value.clone()),
                        _ => {}
                    }
                    if obs.vehicle_class.is_none() {
                        if let Some(vc) = &sheet_vehicle_class {
                            obs.vehicle_class = Some(vc.clone());
                        }
                    }
                    if let Some(dc) = &direction_col {
                        if obs.direction.is_none() {
                            obs.direction = row.get(dc).filter(|v| !v.is_empty()).cloned();
                        }
                    }
                    if let Some(lc) = &lane_col {
                        if obs.lane.is_none() {
                            obs.lane = row.get(lc).filter(|v| !v.is_empty()).cloned();
                        }
                    }
                    if let Some(hd) = direction_by_header.get(header) {
                        if obs.movement.is_none() {
                            obs.movement = Some(hd.clone());
                        }
                        if obs.direction.is_none() {
                            obs.direction = Some(hd.clone());
                        }
                    }
                    if let Some(sd) = &sheet_direction {
                        if obs.movement.is_none() {
                            obs.movement = Some(sd.clone());
                        }
                        if obs.direction.is_none() {
                            obs.direction = Some(sd.clone());
                        }
                    }
                    if let Some(vc) = obs.vehicle_class.clone() {
                        obs.vehicle_class = normalize_vehicle_class_token(Some(&vc));
                        obs.fhwa_class_number =
                            fhwa_class_number_from_text(obs.vehicle_class.as_deref());
                    }
                    if is_aggregate_movement_label(obs.movement.as_deref())
                        || is_aggregate_movement_label(obs.direction.as_deref())
                    {
                        continue;
                    }
                    sync_obs_movement(&mut obs);
                    observations.push(obs);
                }
                continue;
            }

            let Some(val_col) = val_col.as_ref() else {
                warnings.push(format!("Sheet '{worksheet}': no value column resolved"));
                break;
            };
            let mut value = dec_from_row(row, val_col);
            let mut metric: String = metric_col
                .as_ref()
                .and_then(|c| row.get(c).cloned())
                .filter(|s| !s.is_empty())
                .unwrap_or_else(|| self.config.default_metric.clone());
            if value.is_none() {
                if let Some(sc) = &speed_col {
                    value = dec_from_row(row, sc);
                    metric = "Speed Observation".into();
                }
            }
            if !is_present_obs_value(&value) {
                continue;
            }
            let mut vehicle_class = class_col
                .as_ref()
                .and_then(|c| row.get(c).cloned())
                .and_then(|v| normalize_vehicle_class_token(Some(&v)));
            if vehicle_class.is_none() {
                vehicle_class = sheet_vehicle_class.clone();
            }
            let mut movement = movement_col
                .as_ref()
                .and_then(|c| row.get(c).cloned())
                .and_then(|v| movement_token_from_text(Some(&v)));
            if movement.is_none() {
                if let Some(dc) = &direction_col {
                    movement = row
                        .get(dc)
                        .cloned()
                        .and_then(|v| movement_token_from_text(Some(&v)));
                }
            }
            if movement.is_none() {
                movement = sheet_direction.clone();
            }
            let mut direction = direction_col
                .as_ref()
                .and_then(|c| row.get(c).cloned())
                .filter(|s| !s.is_empty());
            if direction.is_none() {
                direction = sheet_direction.clone();
            }
            let fhwa_number = vehicle_class
                .as_deref()
                .and_then(|v| fhwa_class_number_from_text(Some(v)));
            let mut obs = Observation::new(ts, metric);
            obs.value = value;
            obs.movement = movement;
            obs.direction = direction;
            obs.vehicle_class = vehicle_class;
            obs.fhwa_class_number = fhwa_number;
            obs.lane = lane_col
                .as_ref()
                .and_then(|c| row.get(c).cloned())
                .filter(|s| !s.is_empty());
            obs.segment = segment_col
                .as_ref()
                .and_then(|c| row.get(c).cloned())
                .filter(|s| !s.is_empty());
            obs.worksheet = Some(worksheet.clone());
            obs.source_file = Some(source_file.to_string());
            sync_obs_movement(&mut obs);
            if is_aggregate_movement_label(obs.movement.as_deref())
                || is_aggregate_movement_label(obs.direction.as_deref())
            {
                continue;
            }
            observations.push(obs);
        }

        (observations, warnings)
    }

    fn extract_time_wide_sheet(
        &self,
        sheet: &TableSheet,
        meta: &mut StudyMetadata,
        project_hint: Option<&str>,
        source_file: &str,
    ) -> (Vec<Observation>, Vec<String>) {
        let time_cols: Vec<(String, NaiveTime)> = sheet
            .headers
            .iter()
            .filter_map(|h| parse_time_only_str(h).map(|t| (h.clone(), t)))
            .collect();
        if time_cols.is_empty() {
            return (Vec::new(), Vec::new());
        }
        let study_date = study_date_from_preamble(sheet).or_else(|| {
            date_from_sheet_name(
                &sheet.name,
                &format!("{} {}", project_hint.unwrap_or(""), source_file),
            )
        });
        let Some(study_date) = study_date else {
            return (
                Vec::new(),
                vec![format!(
                    "Sheet '{}': time-wide columns found but no resolvable date",
                    sheet.name
                )],
            );
        };
        if meta.study_date.is_none() {
            meta.study_date = Some(study_date.and_hms_opt(0, 0, 0).unwrap());
        }
        let cols = &self.config.columns;
        let segment_col = find_col(&sheet.headers, &cols.segment);
        if meta.project_id.is_none() && !sheet.rows.is_empty() {
            self.fill_metadata(meta, sheet, cols, project_hint);
        }

        let mut observations: Vec<Observation> = Vec::new();
        let sheet_vehicle_class = vehicle_class_from_preamble(sheet);
        let sheet_direction = direction_from_preamble(sheet);
        for row in &sheet.rows {
            let segment = segment_col
                .as_ref()
                .and_then(|c| row.get(c).cloned())
                .filter(|s| !s.trim().is_empty())
                .map(|s| s.trim().to_string());
            for (header, t) in &time_cols {
                let value = dec_from_row(row, header);
                if !is_present_obs_value(&value) {
                    continue;
                }
                let mut obs = Observation::new(study_date.and_time(*t), &self.config.default_metric);
                obs.value = value;
                obs.segment = segment.clone();
                obs.vehicle_class = sheet_vehicle_class.clone();
                obs.fhwa_class_number =
                    fhwa_class_number_from_text(sheet_vehicle_class.as_deref());
                obs.movement = sheet_direction.clone();
                obs.direction = sheet_direction.clone();
                obs.worksheet = Some(sheet.name.clone());
                obs.source_file = Some(source_file.to_string());
                observations.push(obs);
            }
        }
        (observations, Vec::new())
    }

    fn resolve_wide_columns(&self, headers: &[String]) -> Vec<(String, String)> {
        let wanted: HashSet<String> = self
            .config
            .columns
            .wide_value_columns
            .iter()
            .map(|c| norm(c))
            .collect();
        let prefixes: Vec<String> = self
            .config
            .columns
            .wide_value_prefixes
            .iter()
            .map(|p| norm(p))
            .filter(|p| !p.is_empty())
            .collect();
        if wanted.is_empty() && prefixes.is_empty() {
            return Vec::new();
        }
        let mut out: Vec<(String, String)> = Vec::new();
        let mut seen: HashSet<String> = HashSet::new();
        for h in headers {
            let key = norm(h);
            if key.is_empty() || seen.contains(&key) {
                continue;
            }
            let mut matched = wanted.contains(&key);
            if !matched && !prefixes.is_empty() {
                matched = prefixes.iter().any(|p| {
                    key == *p
                        || key.starts_with(&format!("{p}_"))
                        || key.starts_with(p.as_str())
                });
            }
            if !matched {
                continue;
            }
            seen.insert(key.clone());
            let mut label = h.trim().to_uppercase();
            for p in &prefixes {
                if key == *p || key.starts_with(&format!("{p}_")) {
                    label = p.to_uppercase();
                    break;
                }
            }
            if is_aggregate_movement_label(Some(&label)) || is_aggregate_movement_label(Some(h)) {
                continue;
            }
            out.push((h.clone(), label));
        }
        if !self.config.columns.wide_column_as.is_empty() || !wanted.is_empty() || !prefixes.is_empty() {
            for h in headers {
                let key = norm(h);
                if key.is_empty() || seen.contains(&key) {
                    continue;
                }
                if let Some(token) = header_movement_token(Some(h)) {
                    seen.insert(key);
                    out.push((h.clone(), token));
                }
            }
        }
        out
    }

    fn fill_metadata(
        &self,
        meta: &mut StudyMetadata,
        sheet: &TableSheet,
        cols: &ColumnMap,
        project_hint: Option<&str>,
    ) {
        let sample = sheet.rows.first();
        let pick = |aliases: &[String]| -> Option<String> {
            let col = find_col(&sheet.headers, aliases)?;
            sample
                .and_then(|r| r.get(&col).cloned())
                .filter(|s| !s.is_empty())
        };

        meta.project_id = preamble_label_value(sheet, &["project id", "project_id"])
            .or_else(|| pick(&cols.project_id))
            .or_else(|| project_hint.map(|s| s.to_string()));
        meta.station_id = preamble_label_value(
            sheet,
            &[
                "location id",
                "location_id",
                "segment id",
                "segment_id",
            ],
        )
        .or_else(|| pick(&cols.station_id));
        if let Some(sid) = preamble_label_value(sheet, &["segment id", "segment_id"]) {
            meta.segment_id = Some(sid);
        }
        meta.intersection_int_id = pick(&cols.intersection_int_id);
        meta.location_on = preamble_label_value(
            sheet,
            &[
                "location1 (on)",
                "location (on)",
                "location_on",
                "location",
            ],
        )
        .or_else(|| pick(&cols.location_on));
        if let Some(l) = preamble_label_value(sheet, &["location2 (from)", "location from"]) {
            meta.location_from = Some(l);
        }
        if let Some(l) = preamble_label_value(sheet, &["location3 (to)", "location to"]) {
            meta.location_to = Some(l);
        }
        let interval_raw = preamble_label_value(
            sheet,
            &["interval (min)", "interval_min", "interval_minutes"],
        )
        .or_else(|| pick(&cols.interval_min));
        if let Some(dtype) = pick(&cols.deliverable_type) {
            meta.deliverable_type = dtype;
        }
        if let Some(raw) = interval_raw {
            if let Ok(v) = raw.parse::<f64>() {
                meta.interval_min = Some(v as i64);
            }
        }
    }
}

// Keep Timelike import used (for parsed.time() etc. above).
#[allow(dead_code)]
fn _ensure_timelike(_t: NaiveTime) -> u32 {
    _t.hour()
}

impl crate::deliverable::types::DeliverableExtractor for ConfigDrivenExtractor {
    fn id(&self) -> &str {
        &self.config.id
    }

    fn deliverable_type(&self) -> &str {
        &self.config.deliverable_type
    }

    fn priority(&self) -> i32 {
        self.config.priority as i32
    }

    fn min_confidence(&self) -> f64 {
        self.config.min_confidence
    }

    fn matches(&self, workbook: &RawWorkbook) -> f64 {
        ConfigDrivenExtractor::matches(self, workbook)
    }

    fn extract(
        &self,
        workbook: &RawWorkbook,
        project_hint: Option<&str>,
    ) -> anyhow::Result<crate::deliverable::types::CanonicalDataset> {
        ConfigDrivenExtractor::extract(self, workbook, project_hint).map_err(|e| anyhow::anyhow!(e))
    }
}

#[cfg(test)]
mod tests {
    use super::super::config_schema::config_from_json_str;
    use super::*;
    use crate::deliverable::readers::{rows_from_matrix, Cell};

    fn make_workbook(headers: &[&str], rows: &[&[&str]]) -> RawWorkbook {
        let mut matrix: Vec<Vec<Cell>> = Vec::new();
        matrix.push(
            headers
                .iter()
                .map(|h| Cell::String((*h).to_string()))
                .collect(),
        );
        for r in rows {
            matrix.push(r.iter().map(|v| Cell::String((*v).to_string())).collect());
        }
        let sheet = rows_from_matrix(matrix, "data");
        RawWorkbook {
            sheets: vec![sheet],
            source_kind: "csv".into(),
            filename: "sample.csv".into(),
            payload: None,
        }
    }

    #[test]
    fn tmc_long_matches_and_extracts() {
        let config = config_from_json_str(include_str!(
            "../../../app/ingest/extractors/configs/tmc.json"
        ))
        .unwrap();
        let extractor = ConfigDrivenExtractor::new(config);
        let wb = make_workbook(
            &["Date", "Time", "NBL", "NBT", "NBR"],
            &[
                &["2026-01-01", "08:00", "5", "10", "2"],
                &["2026-01-01", "08:15", "3", "9", "1"],
            ],
        );
        let score = extractor.matches(&wb);
        assert!(score >= 0.52, "expected match, got {score}");
        let dataset = extractor.extract(&wb, None).unwrap();
        assert_eq!(dataset.extractor_id, "tmc_long");
        assert_eq!(dataset.observations.len(), 6);
        for obs in &dataset.observations {
            assert!(obs.movement.is_some(), "movement should resolve");
        }
    }
}
