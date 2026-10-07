//! NYCDOT vehicle classification workbooks (Date / Start Time / Class grids).

use std::collections::HashMap;

use crate::deliverable::canonical::{Observation, StudyMetadata};
use crate::deliverable::config_extractor::parse_ts;
use crate::deliverable::lookups::sync_obs_movement;
use crate::deliverable::numeric::{is_present_obs_value, parse_decimal_cell};
use crate::deliverable::readers::{Cell, RawWorkbook, TableSheet};
use crate::deliverable::types::DeliverableExtractor;

use super::cod_form_utils::sheet_matrix_cells;
use super::extract_util::{parse_project_code, source_basename};

fn clean_upper(cell: &str) -> String {
    cell.trim().to_uppercase()
}

fn clean_header(value: &str) -> String {
    value.trim().to_string()
}

fn metadata_value(meta: &HashMap<String, String>, key: &str) -> Option<String> {
    meta.get(key).cloned()
}

fn extract_adjacent_metadata(rows: &[Vec<Cell>]) -> HashMap<String, String> {
    let mut out = HashMap::new();
    for row in rows {
        let cells: Vec<String> = row.iter().map(|c| c.as_string()).collect();
        if cells.len() < 2 {
            continue;
        }
        let key = cells[0].trim().to_lowercase().trim_end_matches(':').to_string();
        let val = cells[1].trim().to_string();
        if !key.is_empty() && !val.is_empty() {
            out.insert(key, val);
        }
    }
    out
}

fn normalize_direction_label(raw: Option<&str>) -> Option<String> {
    let text = raw?.trim();
    if text.is_empty() {
        return None;
    }
    let upper = text.to_uppercase();
    Some(match upper.as_str() {
        "NORTHBOUND" | "NB" => "NB".into(),
        "SOUTHBOUND" | "SB" => "SB".into(),
        "EASTBOUND" | "EB" => "EB".into(),
        "WESTBOUND" | "WB" => "WB".into(),
        _ => upper,
    })
}

fn combine_date_time(date_raw: &Cell, time_raw: &Cell) -> Option<chrono::NaiveDateTime> {
    let date_part = parse_ts(date_raw)?;
    if let Some(t) = crate::deliverable::config_extractor::parse_time_only(time_raw) {
        return Some(date_part.date().and_time(t));
    }
    Some(date_part)
}

fn optional_count(raw: &Cell) -> Option<rust_decimal::Decimal> {
    parse_decimal_cell(raw)
}

fn has_vehicle_classification_sheet(sheet: &TableSheet) -> bool {
    for row in sheet.preamble_rows.iter().take(20) {
        let cells: Vec<String> = row
            .iter()
            .take(4)
            .map(|c| c.as_string().trim().to_uppercase())
            .collect();
        if cells.is_empty() {
            continue;
        }
        if cells[0].contains("COUNT TYPE")
            && cells.iter().skip(1).any(|c| c.contains("VEHICLE CLASSIFICATION"))
        {
            return true;
        }
        let joined = cells.join(" ");
        if joined.contains("VEHICLE CLASSIFICATION") {
            return true;
        }
    }
    let headers: std::collections::HashSet<String> = sheet
        .headers
        .iter()
        .map(|h| h.trim().to_uppercase())
        .collect();
    headers.contains("DATE") && headers.contains("START TIME") && headers.contains("CLASS")
}

fn extract_vehicle_class_sheet(
    sheet: &TableSheet,
    meta: &mut StudyMetadata,
    source_file: &str,
) -> Vec<Observation> {
    let rows = sheet_matrix_cells(sheet);
    let mut header_idx = None;
    let mut date_col = None;
    let mut time_col = None;
    let mut class_cols: Vec<(usize, String)> = Vec::new();

    for (row_idx, row) in rows.iter().enumerate() {
        let uppers: Vec<String> = row.iter().map(|c| clean_upper(&c.as_string())).collect();
        if !uppers.contains(&"DATE".to_string())
            || !uppers.contains(&"START TIME".to_string())
            || !uppers.contains(&"CLASS".to_string())
        {
            continue;
        }
        if row_idx + 1 >= rows.len() {
            continue;
        }
        date_col = Some(uppers.iter().position(|u| u == "DATE").unwrap());
        time_col = Some(uppers.iter().position(|u| u == "START TIME").unwrap());
        let class_col = uppers.iter().position(|u| u == "CLASS").unwrap();
        class_cols = rows[row_idx + 1]
            .iter()
            .enumerate()
            .skip(class_col)
            .filter_map(|(col_idx, c)| {
                let h = clean_header(&c.as_string());
                if h.is_empty() {
                    None
                } else {
                    Some((col_idx, h))
                }
            })
            .collect();
        if !class_cols.is_empty() {
            header_idx = Some(row_idx);
            break;
        }
    }

    let (header_idx, date_col, time_col) = match (header_idx, date_col, time_col) {
        (Some(h), Some(d), Some(t)) if !class_cols.is_empty() => (h, d, t),
        _ => return Vec::new(),
    };

    let metadata = extract_adjacent_metadata(&rows[..header_idx]);
    if clean_upper(metadata_value(&metadata, "count type").as_deref().unwrap_or("")) != "VEHICLE CLASSIFICATION"
    {
        return Vec::new();
    }

    let direction = normalize_direction_label(metadata_value(&metadata, "direction").as_deref())
        .unwrap_or_else(|| clean_upper(&sheet.name));

    let mut observations = Vec::new();
    for row in rows.iter().skip(header_idx + 2) {
        if row.iter().all(|c| c.as_string().is_empty()) {
            continue;
        }
        let date_cell = row.get(date_col).unwrap_or(&Cell::Empty);
        let time_cell = row.get(time_col).unwrap_or(&Cell::Empty);
        let Some(ts) = combine_date_time(date_cell, time_cell) else {
            continue;
        };
        if meta.study_date.is_none() {
            meta.study_date = ts.date().and_hms_opt(0, 0, 0);
        }
        for (col_idx, class_name) in &class_cols {
            let value = row.get(*col_idx).and_then(|c| optional_count(c));
            if !is_present_obs_value(&value) {
                continue;
            }
            let mut obs = Observation::new(ts, "Class Count");
            obs.value = value;
            obs.movement = Some(direction.clone());
            obs.vehicle_class = Some(class_name.clone());
            obs.worksheet = Some(sheet.name.clone());
            obs.source_file = Some(source_file.to_string());
            sync_obs_movement(&mut obs);
            observations.push(obs);
        }
    }
    observations
}

pub struct NycVehicleClassAdapter;

impl NycVehicleClassAdapter {
    pub const ID: &'static str = "nyc_vehicle_class";
    pub const DELIVERABLE_TYPE: &'static str = "ATR Volume";
    pub const PRIORITY: i32 = 82;
    pub const MIN_CONFIDENCE: f64 = 0.5;
}

impl DeliverableExtractor for NycVehicleClassAdapter {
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
        if workbook.sheets.iter().any(has_vehicle_classification_sheet) {
            0.8
        } else {
            0.0
        }
    }

    fn extract(
        &self,
        workbook: &RawWorkbook,
        project_hint: Option<&str>,
    ) -> anyhow::Result<crate::deliverable::canonical::CanonicalDataset> {
        let source_file = source_basename(&workbook.filename);
        let mut meta = StudyMetadata {
            deliverable_type: Self::DELIVERABLE_TYPE.to_string(),
            project_id: parse_project_code(project_hint),
            source_file: Some(source_file.clone()),
            interval_min: Some(15),
            ..Default::default()
        };
        let mut observations = Vec::new();
        let mut sheets_used = Vec::new();

        for sheet in &workbook.sheets {
            let sheet_obs = extract_vehicle_class_sheet(sheet, &mut meta, &source_file);
            if !sheet_obs.is_empty() {
                observations.extend(sheet_obs);
                sheets_used.push(sheet.name.clone());
            }
        }

        if observations.is_empty() {
            anyhow::bail!("{}: no observations produced for {source_file}", Self::ID);
        }
        if sheets_used.len() == 1 {
            meta.worksheet = Some(sheets_used[0].clone());
        }
        meta.extras.insert(
            "worksheets".into(),
            serde_json::json!(sheets_used),
        );

        Ok(crate::deliverable::canonical::CanonicalDataset {
            metadata: meta,
            observations,
            source_format: "excel".into(),
            extractor_id: Self::ID.to_string(),
            warnings: Vec::new(),
        })
    }
}
