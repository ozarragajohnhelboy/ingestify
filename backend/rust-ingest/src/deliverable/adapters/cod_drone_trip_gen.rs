//! CoD drone trip-generation workbooks (IN/OUT columns with approach labels).
//! Port of `app.ingest.extractors.adapters.cod_drone_trip_gen`.

use crate::deliverable::canonical::{Observation, StudyMetadata};
use crate::deliverable::numeric::{is_present_obs_value, parse_decimal_cell};
use crate::deliverable::readers::{Cell, RawWorkbook, TableSheet};
use crate::deliverable::types::DeliverableExtractor;

use super::cod_form_utils::{
    approach_from_direction_label, flow_from_header, is_direction_row, is_in_out_row,
    label_value, location_index_from_filename, matrix_contains_text, parse_bracket_location_id,
    sheet_matrix_cells, study_date_from_matrix, timestamp_from_row,
};
use super::extract_util::{finish_workbook_extract, parse_project_code, source_basename};

struct ColumnMeta {
    header: String,
    flow: String,
    approach: String,
    location_index: Option<String>,
}

struct SheetLayout {
    time_col: String,
    column_meta: Vec<ColumnMeta>,
    data_start: usize,
    matrix: Vec<Vec<Cell>>,
}

fn resolve_layout(sheet: &TableSheet) -> Option<SheetLayout> {
    let matrix = sheet_matrix_cells(sheet);
    if !matrix_contains_text(&matrix, "trip generation") {
        return None;
    }

    let mut location_row: Option<Vec<String>> = None;
    for row in &sheet.preamble_rows {
        let row_cells: Vec<String> = row.iter().map(|c| c.as_string()).collect();
        if row_cells
            .iter()
            .any(|c| parse_bracket_location_id(c).is_some())
        {
            location_row = Some(row_cells);
        }
    }

    let headers_as_str: Vec<String> = sheet.headers.iter().map(|h| h.trim().to_string()).collect();
    if !is_in_out_row(&headers_as_str) {
        return None;
    }

    let direction_row = sheet.raw_rows.iter().take(3).find_map(|row| {
        let cells: Vec<Cell> = row.iter().map(|c| Cell::String(c.clone())).collect();
        if is_direction_row(&cells) {
            Some(row.clone())
        } else {
            None
        }
    })?;

    let time_col = headers_as_str
        .iter()
        .find(|h| {
            let u = h.trim().to_uppercase();
            u == "TIME" || u == "COL"
        })
        .cloned()
        .or_else(|| headers_as_str.first().cloned())?;

    let mut column_meta = Vec::new();
    let mut current_location: Option<String> = None;
    for (idx, header) in sheet.headers.iter().enumerate() {
        let loc_cell = location_row
            .as_ref()
            .and_then(|r| r.get(idx))
            .map(|s| s.as_str())
            .unwrap_or("");
        if let Some(parsed) = parse_bracket_location_id(loc_cell) {
            current_location = Some(parsed);
        }
        let Some(flow) = flow_from_header(header) else {
            continue;
        };
        let direction_cell = direction_row.get(idx).map(|s| s.as_str()).unwrap_or("");
        let Some(approach) = approach_from_direction_label(direction_cell) else {
            continue;
        };
        column_meta.push(ColumnMeta {
            header: header.clone(),
            flow: flow.to_string(),
            approach: approach.to_string(),
            location_index: current_location.clone(),
        });
    }
    if column_meta.is_empty() {
        return None;
    }

    let data_start = if sheet
        .raw_rows
        .first()
        .is_some_and(|row| {
            let cells: Vec<Cell> = row.iter().map(|c| Cell::String(c.clone())).collect();
            is_direction_row(&cells)
        }) {
        1
    } else {
        0
    };

    Some(SheetLayout {
        time_col,
        column_meta,
        data_start,
        matrix,
    })
}

fn extract_sheet(
    sheet: &TableSheet,
    layout: &SheetLayout,
    meta: &mut StudyMetadata,
    project_hint: Option<&str>,
    source_file: &str,
) -> Vec<Observation> {
    let study_date = study_date_from_matrix(&layout.matrix);
    if let Some(sd) = study_date {
        if meta.study_date.is_none() {
            meta.study_date = sd.and_hms_opt(0, 0, 0);
        }
    }

    if meta.project_id.is_none() {
        meta.project_id = label_value(
            &layout.matrix,
            &["project id", "project #", "prj #"],
        )
        .as_deref()
        .and_then(|s| parse_project_code(Some(s)))
        .or_else(|| parse_project_code(project_hint))
        .or_else(|| parse_project_code(Some(&sheet.name)));
    }
    if meta.station_id.is_none() {
        meta.station_id = label_value(
            &layout.matrix,
            &["location id", "loc #", "location#"],
        )
        .and_then(|s| super::cod_form_utils::parse_location_index(&s))
        .or_else(|| location_index_from_filename(source_file));
    }
    if meta.location_on.is_none() {
        meta.location_on = label_value(&layout.matrix, &["location"]);
    }

    let mut observations = Vec::new();
    let study_date = study_date.or_else(|| meta.study_date.map(|d| d.date()));

    for row in sheet.rows.iter().skip(layout.data_start) {
        let Some(ts) = timestamp_from_row(row, &layout.time_col, study_date) else {
            continue;
        };
        if meta.study_date.is_none() {
            meta.study_date = Some(ts);
        }
        for col in &layout.column_meta {
            let raw = row.get(&col.header).map(|s| Cell::String(s.clone()));
            let value = raw.as_ref().and_then(|c| parse_decimal_cell(c));
            if !is_present_obs_value(&value) {
                continue;
            }
            let mut obs = Observation::new(ts, "Volume Count");
            obs.value = value;
            obs.movement = Some(col.approach.clone());
            obs.direction = Some(col.flow.clone());
            obs.segment = col.location_index.clone();
            obs.worksheet = Some(sheet.name.clone());
            obs.source_file = Some(source_file.to_string());
            observations.push(obs);
        }
    }
    observations
}

pub struct CodDroneTripGenAdapter;

impl CodDroneTripGenAdapter {
    pub const ID: &'static str = "cod_drone_trip_gen";
    pub const DELIVERABLE_TYPE: &'static str = "Drone";
    pub const PRIORITY: i32 = 92;
    pub const MIN_CONFIDENCE: f64 = 0.5;
}

impl DeliverableExtractor for CodDroneTripGenAdapter {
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
        if workbook.sheets.iter().any(|s| resolve_layout(s).is_some()) {
            0.9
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
            source_file: Some(source_file.clone()),
            ..Default::default()
        };
        let mut observations = Vec::new();
        let mut sheets_used = Vec::new();

        for sheet in &workbook.sheets {
            let Some(layout) = resolve_layout(sheet) else {
                continue;
            };
            let sheet_obs = extract_sheet(sheet, &layout, &mut meta, project_hint, &source_file);
            if !sheet_obs.is_empty() {
                observations.extend(sheet_obs);
                sheets_used.push(sheet.name.clone());
            }
        }

        finish_workbook_extract(
            Self::ID,
            Self::DELIVERABLE_TYPE,
            &source_file,
            meta,
            observations,
            Vec::new(),
            sheets_used,
        )
        .map(|mut ds| {
            ds.source_format = workbook.source_kind.clone();
            ds
        })
    }
}
