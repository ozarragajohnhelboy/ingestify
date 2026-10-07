//! NYCDOT Peds Masterlist workbooks (Loc ID / SIDE / DIR time grids).

use chrono::{NaiveDate, NaiveTime, Timelike};
use serde_json::json;

use crate::deliverable::canonical::{Observation, StudyMetadata};
use crate::deliverable::config_extractor::{parse_time_only, parse_ts};
use crate::deliverable::numeric::parse_decimal_cell;
use crate::deliverable::readers::{Cell, RawWorkbook, TableSheet};
use crate::deliverable::types::DeliverableExtractor;

use super::cod_form_utils::sheet_matrix_cells;
use super::extract_util::{parse_project_code, source_basename};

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
        .or_else(|| parse_time_only(&Cell::String(text.to_string())))
}

struct MasterlistHeader {
    row_idx: usize,
    labels: std::collections::HashMap<String, usize>,
    time_cols: Vec<(usize, NaiveTime)>,
}

fn find_peds_masterlist_header(rows: &[Vec<Cell>]) -> Option<MasterlistHeader> {
    for (row_idx, row) in rows.iter().take(6).enumerate() {
        let mut labels: std::collections::HashMap<String, usize> = std::collections::HashMap::new();
        for (col_idx, cell) in row.iter().enumerate() {
            let key = clean_upper(&cell.as_string());
            if !key.is_empty() {
                labels.insert(key, col_idx);
            }
        }
        if !labels.contains_key("ID") || !labels.contains_key("SIDE") || !labels.contains_key("DIR") {
            continue;
        }
        let dir_col = labels["DIR"];
        let mut time_cols = Vec::new();
        for col_idx in (dir_col + 1)..row.len() {
            if let Some(t) = masterlist_time_from_header(&row[col_idx].as_string()) {
                time_cols.push((col_idx, t));
            }
        }
        if !time_cols.is_empty() {
            return Some(MasterlistHeader {
                row_idx,
                labels,
                time_cols,
            });
        }
    }
    None
}

fn is_peds_masterlist_sheet(sheet: &TableSheet) -> bool {
    let rows = sheet_matrix_cells(sheet);
    let Some(header) = find_peds_masterlist_header(&rows) else {
        return false;
    };
    let mode_col = header.labels.get("MODE").copied();
    if mode_col.is_none() {
        return true;
    }
    for row in rows.iter().skip(header.row_idx + 1).take(40) {
        if let Some(col) = mode_col {
            if col < row.len() && clean_upper(&row[col].as_string()) == "PED" {
                return true;
            }
        }
    }
    true
}

fn masterlist_loc_id(value: &Cell) -> Option<String> {
    match value {
        Cell::Float(f) if f.fract() == 0.0 => Some(format!("{}", *f as i64)),
        Cell::Int(i) => Some(i.to_string()),
        Cell::String(s) if !s.trim().is_empty() => Some(s.trim().to_string()),
        _ => None,
    }
}

fn masterlist_study_date(value: &Cell) -> Option<NaiveDate> {
    parse_ts(value).map(|dt| dt.date())
}

fn masterlist_day_label(value: &Cell) -> Option<String> {
    let text = value.as_string();
    if !text.is_empty() {
        return Some(text);
    }
    parse_ts(value).map(|dt| dt.format("%a").to_string())
}

fn masterlist_movement(side: &str, direction: &str) -> Option<String> {
    let side_text = clean_upper(side);
    let dir_text = clean_upper(direction);
    if !side_text.is_empty() && !dir_text.is_empty() {
        Some(format!("{side_text}{dir_text}"))
    } else if !dir_text.is_empty() {
        Some(dir_text)
    } else if !side_text.is_empty() {
        Some(side_text)
    } else {
        None
    }
}

fn extract_masterlist_sheet(
    sheet: &TableSheet,
    meta: &mut StudyMetadata,
    source_file: &str,
) -> Vec<Observation> {
    let rows = sheet_matrix_cells(sheet);
    let Some(header) = find_peds_masterlist_header(&rows) else {
        return Vec::new();
    };
    if header.time_cols.len() >= 2 {
        let first = header.time_cols[0].1;
        let second = header.time_cols[1].1;
        let delta = (second.hour() * 60 + second.minute()) as i64
            - (first.hour() * 60 + first.minute()) as i64;
        if delta > 0 && meta.interval_min.is_none() {
            meta.interval_min = Some(delta);
        }
    }

    let col = |key: &str| header.labels.get(key).copied();
    let mut study_date_ctx: Option<NaiveDate> = None;
    let mut side_ctx = String::new();

    let mut observations = Vec::new();
    for row in rows.iter().skip(header.row_idx + 1) {
        let cell_at = |key: &str| -> Option<&Cell> {
            col(key).and_then(|idx| row.get(idx))
        };

        if let Some(d) = cell_at("DATE").and_then(masterlist_study_date) {
            study_date_ctx = Some(d);
            if meta.study_date.is_none() {
                meta.study_date = d.and_hms_opt(0, 0, 0);
            }
        }
        let side = cell_at("SIDE")
            .map(|c| clean_upper(&c.as_string()))
            .filter(|s| !s.is_empty())
            .unwrap_or_else(|| side_ctx.clone());
        if !side.is_empty() {
            side_ctx = side.clone();
        }
        let direction = cell_at("DIR").map(|c| clean_upper(&c.as_string())).unwrap_or_default();
        let Some(movement) = masterlist_movement(&side, &direction) else {
            continue;
        };
        let Some(study_date) = study_date_ctx.or_else(|| meta.study_date.map(|d| d.date())) else {
            continue;
        };

        for (time_col, slot_time) in &header.time_cols {
            let value = row.get(*time_col).and_then(|c| parse_decimal_cell(c));
            if value.is_none() {
                continue;
            }
            let ts = study_date.and_time(*slot_time);
            let mut obs = Observation::new(ts, "Pedestrian Count");
            obs.value = value;
            obs.movement = Some(movement.clone());
            obs.direction = Some(direction.clone());
            obs.vehicle_class = Some("BT-PEDS".into());
            obs.worksheet = Some(sheet.name.clone());
            obs.source_file = Some(source_file.to_string());
            observations.push(obs);
        }
    }
    observations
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
            let sheet_obs = extract_masterlist_sheet(sheet, &mut meta, &source_file);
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
        meta.extras.insert("worksheets".into(), json!(sheets_used));

        Ok(crate::deliverable::canonical::CanonicalDataset {
            metadata: meta,
            observations,
            source_format: "excel".into(),
            extractor_id: Self::ID.to_string(),
            warnings: Vec::new(),
        })
    }
}
