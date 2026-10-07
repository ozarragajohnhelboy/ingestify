//! Shared NYCDOT presentation grid extraction.
//! Port of `app.ingest.extractors.adapters.nycdot_grid`.

use std::collections::{BTreeMap, HashMap, HashSet};

use chrono::{Datelike, NaiveDate, NaiveDateTime, NaiveTime};
use serde_json::json;

use crate::deliverable::canonical::{Observation, StudyMetadata};
use crate::deliverable::config_extractor::{parse_time_only, parse_ts, study_date_from_preamble};
use crate::deliverable::lookups::{movement_token_from_text, sync_obs_movement};
use crate::deliverable::numeric::{is_present_obs_value, parse_decimal_cell};
use crate::deliverable::readers::{Cell, TableSheet};

use super::cod_form_utils::{label_value, preamble_label_value, sheet_matrix_cells};
use super::extract_util::parse_project_code;
use super::nycdot_tmc_grid::{dir_row_index, is_bikes_ebikes_grid};

fn cell_str_row(row: &[Cell]) -> Vec<String> {
    row.iter().map(|c| c.as_string()).collect()
}

fn label_in_context(rows: &[Vec<Cell>], label: &str) -> Option<String> {
    let key = label.to_lowercase();
    for row in rows {
        let cells = cell_str_row(row);
        if cells.first().is_some_and(|c| c.to_lowercase().contains(&key)) {
            return cells.get(1).filter(|s| !s.is_empty()).cloned();
        }
    }
    None
}

fn interval_min_from_text(text: Option<&str>) -> Option<i64> {
    let digits: String = text.unwrap_or("").chars().filter(|c| c.is_ascii_digit()).collect();
    digits.parse().ok()
}

pub fn apply_nycdot_preamble_meta(
    sheet: &TableSheet,
    meta: &mut StudyMetadata,
    rows_before_grid: &[Vec<Cell>],
) -> NaiveDate {
    let preamble = sheet.preamble_rows.clone();
    let context: Vec<Vec<Cell>> = preamble
        .iter()
        .chain(rows_before_grid.iter())
        .cloned()
        .collect();

    let study_date = study_date_from_nycdot_sheet(sheet, rows_before_grid);
    if meta.study_date.is_none() {
        meta.study_date = study_date.and_hms_opt(0, 0, 0);
    }

    if meta.node_id.is_none() {
        meta.node_id = preamble_label_value(sheet, &["node id"])
            .or_else(|| label_in_context(&context, "node id"));
    }
    let location_index = preamble_label_value(
        sheet,
        &["location", "location id", "location_id"],
    )
    .or_else(|| label_in_context(&context, "location"));
    if meta.intersection_int_id.is_none() {
        meta.intersection_int_id = location_index.clone();
    }
    if meta.station_id.is_none() {
        meta.station_id = location_index.or_else(|| meta.node_id.clone());
    }

    let loc_ns = preamble_label_value(sheet, &["location1 (n/s)", "location 1"])
        .or_else(|| label_in_context(&context, "location1 (n/s)"))
        .or_else(|| label_in_context(&context, "location 1"));
    let loc_ew = preamble_label_value(sheet, &["location2 (e/w)", "location 2"])
        .or_else(|| label_in_context(&context, "location2 (e/w)"))
        .or_else(|| label_in_context(&context, "location 2"));
    if meta.location_from.is_none() {
        meta.location_from = loc_ns.clone();
    }
    if meta.location_to.is_none() {
        meta.location_to = loc_ew.clone();
    }
    if meta.location_on.is_none() {
        let parts: Vec<String> = [loc_ns, loc_ew]
            .into_iter()
            .flatten()
            .filter(|s| !s.is_empty())
            .collect();
        if !parts.is_empty() {
            meta.location_on = Some(parts.join(" / "));
        }
    }

    if meta.borough_code.is_none() {
        if let Some(borough) = preamble_label_value(sheet, &["borough code"])
            .or_else(|| label_in_context(&context, "borough code"))
        {
            if let Ok(n) = borough.parse::<i64>() {
                meta.borough_code = Some(n);
            }
        }
    }

    if meta.interval_min.is_none() {
        let interval_txt = preamble_label_value(
            sheet,
            &["interval (min)", "interval_min", "interval_minutes"],
        )
        .or_else(|| label_in_context(&context, "interval"));
        meta.interval_min = interval_min_from_text(interval_txt.as_deref());
    }

    study_date
}

fn study_date_from_nycdot_sheet(sheet: &TableSheet, rows_before_grid: &[Vec<Cell>]) -> NaiveDate {
    for label in ["start date", "date"] {
        if let Some(val) = preamble_label_value(sheet, &[label]) {
            if let Some(dt) = crate::deliverable::config_extractor::parse_ts_str(&val) {
                if dt.year() > 1971 {
                    return dt.date();
                }
            }
        }
    }
    if let Some(d) = study_date_from_preamble(sheet) {
        return d;
    }
    for row in sheet
        .preamble_rows
        .iter()
        .chain(rows_before_grid.iter())
    {
        for cell in row {
            if let Some(dt) = parse_ts(cell) {
                if dt.year() > 1971 {
                    return dt.date();
                }
            }
        }
    }
    chrono::Local::now().date_naive()
}

fn is_count_column_header(token: &str) -> bool {
    let text = token.trim();
    if text.is_empty() {
        return false;
    }
    text.chars().all(|c| c.is_ascii_digit())
        || (text.matches('.').count() <= 1 && text.replace('.', "").chars().all(|c| c.is_ascii_digit()))
}

fn numeric_column_labels(header_cells: &[String], start_col: usize) -> (Vec<String>, usize) {
    let mut labels = Vec::new();
    let mut start = None;
    for (i, token) in header_cells.iter().enumerate().skip(start_col) {
        if is_count_column_header(token) {
            if start.is_none() {
                start = Some(i);
            }
            labels.push(token.clone());
        } else if start.is_some() && !labels.is_empty() {
            break;
        }
    }
    if start.is_none() || labels.len() < 2 {
        (Vec::new(), 0)
    } else {
        (labels, start.unwrap())
    }
}

fn dir_movements(dir_cells: &[String]) -> (Vec<String>, usize) {
    let mut start = None;
    let mut labels = Vec::new();
    for (i, cell) in dir_cells.iter().enumerate() {
        if cell.chars().all(|c| c.is_ascii_digit()) && !cell.is_empty() {
            if start.is_none() {
                start = Some(i);
            }
            labels.push(cell.clone());
        } else if start.is_some() {
            break;
        }
    }
    match start {
        Some(s) if !labels.is_empty() => (labels, s),
        _ => (Vec::new(), 0),
    }
}

fn movement_columns_from_grid(rows: &[Vec<Cell>], dir_idx: usize) -> (Vec<String>, usize) {
    let dir_cells = cell_str_row(&rows[dir_idx]);
    let (dir_movements, dir_start) = dir_movements(&dir_cells);

    let header_idx = dir_idx + 1;
    if header_idx < rows.len() {
        let header_cells = cell_str_row(&rows[header_idx]);
        let header_lower: Vec<String> = header_cells.iter().map(|c| c.to_lowercase()).collect();
        if header_lower.iter().take(4).any(|t| t == "from" || t == "class") {
            let (labels, _start) = numeric_column_labels(&header_cells, 4);
            if labels.len() >= 2 {
                return (dir_movements, dir_start);
            }
        }
    }
    if dir_movements.len() >= 2 {
        (dir_movements, dir_start)
    } else {
        (Vec::new(), 0)
    }
}

pub fn extract_peds_grid_sheet(
    sheet: &TableSheet,
    meta: &mut StudyMetadata,
    source_file: &str,
) -> Vec<Observation> {
    let rows = sheet_matrix_cells(sheet);
    let Some(hidx) = rows.iter().position(|row| {
        let cells = cell_str_row(row);
        cells.first().is_some_and(|c| c.to_lowercase() == "start time")
            && cells
                .iter()
                .skip(1)
                .filter(|c| !c.is_empty() && c.chars().all(|ch| ch.is_ascii_digit()))
                .count()
                >= 2
    }) else {
        return Vec::new();
    };
    let labels: Vec<String> = cell_str_row(&rows[hidx])
        .into_iter()
        .skip(1)
        .filter(|c| !c.is_empty())
        .collect();
    let study_date = apply_nycdot_preamble_meta(sheet, meta, &rows[..hidx]);

    let mut observations = Vec::new();
    for row in rows.iter().skip(hidx + 1) {
        let cells = cell_str_row(row);
        let Some(t) = cells
            .first()
            .and_then(|s| parse_time_only(&Cell::String(s.clone())))
        else {
            continue;
        };
        let ts = study_date.and_time(t);
        for (label, cell) in labels.iter().zip(cells.iter().skip(1)) {
            let value = parse_decimal_cell(&Cell::String(cell.clone()));
            if value.is_none() {
                continue;
            }
            let mut dims = BTreeMap::new();
            dims.insert("sidewalk_id".into(), json!(label));
            let mut obs = Observation::new(ts, "Pedestrian Count");
            obs.value = value;
            obs.movement = Some(label.clone());
            obs.vehicle_class = Some("BT-PEDS".into());
            obs.segment = Some(label.clone());
            obs.worksheet = Some(sheet.name.clone());
            obs.source_file = Some(source_file.to_string());
            obs.dimensions = dims;
            observations.push(obs);
        }
    }
    observations
}

pub fn extract_tmc_grid_sheet(
    sheet: &TableSheet,
    meta: &mut StudyMetadata,
    source_file: &str,
) -> Vec<Observation> {
    let rows = sheet_matrix_cells(sheet);
    let Some(didx) = dir_row_index(&rows, 2) else {
        return Vec::new();
    };
    if is_bikes_ebikes_grid(&rows, didx) {
        return Vec::new();
    }
    let dir_cells = cell_str_row(&rows[didx]);
    let (mut movements, mut move_start) = movement_columns_from_grid(&rows, didx);
    if movements.is_empty() {
        (movements, move_start) = dir_movements(&dir_cells);
    }
    if movements.is_empty() {
        return Vec::new();
    }
    let study_date = apply_nycdot_preamble_meta(sheet, meta, &rows[..didx]);

    let mut observations = Vec::new();
    let mut last_from = String::new();
    for row in rows.iter().skip(didx + 2) {
        let mut cells = cell_str_row(row);
        let pad = move_start + movements.len();
        while cells.len() < pad {
            cells.push(String::new());
        }
        let frm = cells.first().cloned().unwrap_or_default();
        let cls = cells.get(2).cloned().unwrap_or_default();
        if !frm.is_empty() {
            last_from = frm;
        }
        let Some(t) = parse_time_only(&Cell::String(last_from.clone())) else {
            continue;
        };
        if cls.is_empty() {
            continue;
        }
        let ts = study_date.and_time(t);
        for (label, cell) in movements
            .iter()
            .zip(cells.iter().skip(move_start).take(movements.len()))
        {
            let value = parse_decimal_cell(&Cell::String(cell.clone()));
            if value.is_none() {
                continue;
            }
            let mut obs = Observation::new(ts, "Volume Count");
            obs.value = value;
            obs.movement = Some(label.clone());
            obs.vehicle_class = Some(cls.clone());
            obs.worksheet = Some(sheet.name.clone());
            obs.source_file = Some(source_file.to_string());
            observations.push(obs);
        }
    }
    observations
}

pub fn extract_bikes_ebikes_grid_sheet(
    sheet: &TableSheet,
    meta: &mut StudyMetadata,
    source_file: &str,
) -> Vec<Observation> {
    let rows = sheet_matrix_cells(sheet);
    let Some(didx) = dir_row_index(&rows, 2) else {
        return Vec::new();
    };
    if !is_bikes_ebikes_grid(&rows, didx) {
        return Vec::new();
    }
    let dir_cells = cell_str_row(&rows[didx]);
    let (mut movements, mut move_start) = movement_columns_from_grid(&rows, didx);
    if movements.is_empty() {
        (movements, move_start) = dir_movements(&dir_cells);
    }
    if movements.is_empty() {
        return Vec::new();
    }
    let study_date = apply_nycdot_preamble_meta(sheet, meta, &rows[..didx]);

    let segment_id = preamble_label_value(sheet, &["segment id", "segment_id"])
        .or_else(|| label_in_context(&rows[..didx], "segment id"));
    if meta.segment_id.is_none() {
        meta.segment_id = segment_id.clone();
    }
    if meta.station_id.is_none() {
        meta.station_id = segment_id.clone();
    }
    if let Some(count_type) = preamble_label_value(sheet, &["count type"])
        .or_else(|| label_in_context(&rows[..didx], "count type"))
    {
        meta.extras.insert("count_type".into(), json!(count_type));
    }

    let mut observations = Vec::new();
    let mut last_from = String::new();
    let mut last_class = String::new();
    for row in rows.iter().skip(didx + 2) {
        let mut cells = cell_str_row(row);
        let min_len = (move_start + movements.len()).max(4);
        while cells.len() < min_len {
            cells.push(String::new());
        }
        let frm = cells.first().cloned().unwrap_or_default();
        let cls = cells.get(2).cloned().unwrap_or_default();
        let sub = cells.get(3).cloned().unwrap_or_default();
        if !frm.is_empty() {
            last_from = frm;
        }
        if !cls.is_empty() {
            last_class = cls.clone();
        }
        let class_name = if cls.is_empty() { last_class.clone() } else { cls };
        let Some(t) = parse_time_only(&Cell::String(last_from.clone())) else {
            continue;
        };
        if class_name.is_empty() {
            continue;
        }
        let vehicle_class = if sub.is_empty() {
            class_name.clone()
        } else {
            format!("{class_name} / {sub}")
        };
        let ts = study_date.and_time(t);
        let metric = if class_name.to_lowercase().contains("ped") {
            "Pedestrian Count"
        } else {
            "Bike Count"
        };
        for (label, cell) in movements
            .iter()
            .zip(cells.iter().skip(move_start).take(movements.len()))
        {
            let value = parse_decimal_cell(&Cell::String(cell.clone()));
            if value.is_none() {
                continue;
            }
            let mut dims = BTreeMap::new();
            dims.insert("dir_id".into(), json!(label));
            dims.insert("class".into(), json!(class_name));
            if !sub.is_empty() {
                dims.insert("sub_class".into(), json!(sub));
            }
            let mut obs = Observation::new(ts, metric);
            obs.value = value;
            obs.movement = Some(label.clone());
            obs.vehicle_class = Some(vehicle_class.clone());
            obs.segment = segment_id.clone();
            obs.worksheet = Some(sheet.name.clone());
            obs.source_file = Some(source_file.to_string());
            obs.dimensions = dims;
            observations.push(obs);
        }
    }
    observations
}

static VOLUME_DIRECTION_HEADERS: &[&str] = &["nb", "sb", "eb", "wb"];

pub fn is_nycdot_atr_volume_sheet(sheet: &TableSheet) -> bool {
    let count_type = preamble_label_value(sheet, &["count type"]).unwrap_or_default();
    if count_type.trim().to_lowercase() != "atr" {
        return false;
    }
    let headers: HashSet<String> = sheet
        .headers
        .iter()
        .map(|h| h.trim().to_lowercase())
        .collect();
    if !headers.contains("date") || !headers.contains("time") {
        return false;
    }
    headers.contains("count")
        || headers.contains("volume")
        || headers.iter().any(|h| VOLUME_DIRECTION_HEADERS.contains(&h.as_str()))
}

fn find_col(headers: &[String], names: &[&str]) -> Option<String> {
    let wanted: HashSet<String> = names.iter().map(|n| n.to_lowercase()).collect();
    for h in headers {
        if wanted.contains(&h.trim().to_lowercase()) {
            return Some(h.clone());
        }
    }
    None
}

fn combine_date_time(date_raw: &Cell, time_raw: &Cell) -> Option<NaiveDateTime> {
    let date_part = parse_ts(date_raw)?;
    if let Some(t) = parse_time_only(time_raw) {
        return Some(date_part.date().and_time(t));
    }
    Some(date_part)
}

fn resolve_row_timestamp(
    row: &HashMap<String, String>,
    date_col: &str,
    time_col: Option<&str>,
    study_date: NaiveDate,
) -> Option<NaiveDateTime> {
    if let Some(tc) = time_col {
        if tc != date_col {
            let combined = combine_date_time(
                &Cell::String(row.get(date_col)?.clone()),
                &Cell::String(row.get(tc)?.clone()),
            );
            if combined.is_some() {
                return combined;
            }
        }
    }
    let date_cell = Cell::String(row.get(date_col)?.clone());
    if let Some(parsed) = parse_ts(&date_cell) {
        if parsed.time() != NaiveTime::from_hms_opt(0, 0, 0).unwrap() {
            return Some(parsed);
        }
        if let Some(tc) = time_col {
            if tc != date_col {
                if let Some(t) = parse_time_only(&Cell::String(row.get(tc)?.clone())) {
                    return Some(parsed.date().and_time(t));
                }
            }
        }
        return Some(study_date.and_time(parsed.time()));
    }
    None
}

pub fn extract_volume_sheet(
    sheet: &TableSheet,
    meta: &mut StudyMetadata,
    source_file: &str,
) -> Vec<Observation> {
    let headers = &sheet.headers;
    let Some(date_col) = find_col(headers, &["date"]) else {
        return Vec::new();
    };
    let time_col = find_col(headers, &["time"]);
    let study_date = study_date_from_nycdot_sheet(sheet, &[]);
    if meta.study_date.is_none() {
        meta.study_date = study_date.and_hms_opt(0, 0, 0);
    }

    let segment_id = preamble_label_value(sheet, &["segment id", "segment_id"])
        .or_else(|| label_value(&sheet_matrix_cells(sheet), &["segment id"]));
    if meta.segment_id.is_none() {
        meta.segment_id = segment_id.clone();
    }

    let sheet_direction = preamble_label_value(sheet, &["direction", "dir"])
        .and_then(|d| movement_token_from_text(Some(&d)));
    let sheet_vehicle_class = preamble_label_value(sheet, &["vehicle class", "vehicle_class"]);

    let val_col = find_col(headers, &["count", "volume", "value"]);
    let mut wide_cols: Vec<(String, String)> = Vec::new();
    if val_col.is_none() {
        for h in headers {
            let key = h.trim().to_lowercase();
            if VOLUME_DIRECTION_HEADERS.contains(&key.as_str()) {
                wide_cols.push((h.clone(), h.trim().to_uppercase()));
            }
        }
    }

    let mut observations = Vec::new();
    for row in &sheet.rows {
        let Some(ts) = resolve_row_timestamp(row, &date_col, time_col.as_deref(), study_date) else {
            continue;
        };
        if meta.study_date.is_none() {
            meta.study_date = Some(ts);
        }

        if !wide_cols.is_empty() {
            for (header, direction) in &wide_cols {
                let value = row.get(header).and_then(|s| parse_decimal_cell(&Cell::String(s.clone())));
                if !is_present_obs_value(&value) {
                    continue;
                }
                let movement = movement_token_from_text(Some(direction)).unwrap_or_else(|| direction.clone());
                let mut obs = Observation::new(ts, "Volume Count");
                obs.value = value;
                obs.movement = Some(movement.clone());
                obs.direction = Some(direction.clone());
                obs.vehicle_class = sheet_vehicle_class.clone();
                obs.segment = segment_id.clone();
                obs.worksheet = Some(sheet.name.clone());
                obs.source_file = Some(source_file.to_string());
                sync_obs_movement(&mut obs);
                observations.push(obs);
            }
            continue;
        }

        let Some(val_col) = val_col.as_ref() else {
            continue;
        };
        let value = row.get(val_col).and_then(|s| parse_decimal_cell(&Cell::String(s.clone())));
        if !is_present_obs_value(&value) {
            continue;
        }
        let mut obs = Observation::new(ts, "Volume Count");
        obs.value = value;
        obs.movement = sheet_direction.clone();
        obs.direction = sheet_direction.clone();
        obs.vehicle_class = sheet_vehicle_class.clone();
        obs.segment = segment_id.clone();
        obs.worksheet = Some(sheet.name.clone());
        obs.source_file = Some(source_file.to_string());
        sync_obs_movement(&mut obs);
        observations.push(obs);
    }
    observations
}

pub fn finish_nycdot_extract(
    extractor_id: &str,
    _deliverable_type: &str,
    source_file: &str,
    mut meta: StudyMetadata,
    observations: Vec<Observation>,
    sheets_used: Vec<String>,
    workbook: &crate::deliverable::readers::RawWorkbook,
    extra_workbook_sheets: bool,
) -> anyhow::Result<crate::deliverable::canonical::CanonicalDataset> {
    if observations.is_empty() {
        anyhow::bail!("{extractor_id}: no observations produced for {source_file}");
    }
    if sheets_used.len() == 1 {
        meta.worksheet = Some(sheets_used[0].clone());
    }
    meta.extras.insert("worksheets".into(), json!(sheets_used.clone()));
    if extra_workbook_sheets {
        meta.extras.insert(
            "workbook_sheets".into(),
            json!(workbook.sheets.iter().map(|s| s.name.clone()).collect::<Vec<_>>()),
        );
    }
    if meta.project_id.is_none() {
        meta.project_id = parse_project_code(Some(source_file));
    }
    Ok(crate::deliverable::canonical::CanonicalDataset {
        metadata: meta,
        observations,
        source_format: "excel".into(),
        extractor_id: extractor_id.to_string(),
        warnings: Vec::new(),
    })
}
