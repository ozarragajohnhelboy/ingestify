//! NYCDOT TMC presentation grid (`DIR` row of numbered movement legs).
//! Port of `NycdotTmcGridAdapter` in `app.ingest.extractors.adapters.nycdot_grid`.

use crate::deliverable::readers::{Cell, RawWorkbook, TableSheet};
use crate::deliverable::types::DeliverableExtractor;

use super::cod_form_utils::sheet_matrix_cells;

static EBIKES_CLASS_TOKENS: &[&str] = &[
    "bicycles", "bicycle", "e-bikes", "e-bike", "ebikes", "ebike", "peds", "pedestrian",
    "pedestrians",
];

pub(super) fn dir_row_index(rows: &[Vec<Cell>], min_digits: usize) -> Option<usize> {
    for (i, row) in rows.iter().enumerate() {
        let cells: Vec<String> = row.iter().map(|c| c.as_string()).collect();
        let lowered: Vec<String> = cells.iter().map(|c| c.to_lowercase()).collect();
        let has_dir = lowered.iter().take(4).any(|c| c == "dir");
        let digits_count = cells
            .iter()
            .filter(|c| !c.is_empty() && c.chars().all(|ch| ch.is_ascii_digit()))
            .count();
        if has_dir && digits_count >= min_digits {
            return Some(i);
        }
    }
    None
}

fn has_sub_class_label(rows: &[Vec<Cell>], dir_idx: usize) -> bool {
    if dir_idx + 1 >= rows.len() {
        return false;
    }
    rows[dir_idx + 1]
        .iter()
        .map(|c| c.as_string().to_lowercase())
        .any(|c| c == "sub-class" || c == "subclass")
}

fn has_ebikes_classes(rows: &[Vec<Cell>], dir_idx: usize) -> bool {
    let end = std::cmp::min(dir_idx + 40, rows.len());
    for row in &rows[dir_idx + 2..end] {
        let cells: Vec<String> = row.iter().map(|c| c.as_string()).collect();
        if cells.len() < 3 {
            continue;
        }
        let class_token = cells[2].to_lowercase().trim().to_string();
        if EBIKES_CLASS_TOKENS.contains(&class_token.as_str()) {
            return true;
        }
        if class_token.starts_with("e-") || class_token.contains("bicycle") {
            return true;
        }
    }
    false
}

pub(super) fn is_bikes_ebikes_grid(rows: &[Vec<Cell>], dir_idx: usize) -> bool {
    has_sub_class_label(rows, dir_idx) || has_ebikes_classes(rows, dir_idx)
}

fn dir_row_tmc(sheet: &TableSheet) -> Option<usize> {
    let rows = sheet_matrix_cells(sheet);
    let didx = dir_row_index(&rows, 2)?;
    if is_bikes_ebikes_grid(&rows, didx) {
        return None;
    }
    Some(didx)
}

pub struct NycdotTmcGridAdapter;

impl NycdotTmcGridAdapter {
    pub const ID: &'static str = "nycdot_tmc_grid";
    pub const DELIVERABLE_TYPE: &'static str = "Turning Movement Count";
    pub const PRIORITY: i32 = 95;
    pub const MIN_CONFIDENCE: f64 = 0.5;
}

impl DeliverableExtractor for NycdotTmcGridAdapter {
    fn id(&self) -> &str { Self::ID }
    fn deliverable_type(&self) -> &str { Self::DELIVERABLE_TYPE }
    fn priority(&self) -> i32 { Self::PRIORITY }
    fn min_confidence(&self) -> f64 { Self::MIN_CONFIDENCE }

    fn matches(&self, workbook: &RawWorkbook) -> f64 {
        if workbook.source_kind != "excel" {
            return 0.0;
        }
        if workbook.sheets.iter().any(|s| dir_row_tmc(s).is_some()) {
            0.75
        } else {
            0.0
        }
    }

    fn extract(
        &self,
        workbook: &RawWorkbook,
        project_hint: Option<&str>,
    ) -> anyhow::Result<crate::deliverable::canonical::CanonicalDataset> {
        use crate::deliverable::canonical::StudyMetadata;
        use super::extract_util::{parse_project_code, source_basename};
        use super::nycdot_grid::{extract_tmc_grid_sheet, finish_nycdot_extract};

        let source_file = source_basename(&workbook.filename);
        let mut meta = StudyMetadata {
            deliverable_type: Self::DELIVERABLE_TYPE.to_string(),
            project_id: parse_project_code(project_hint),
            source_file: Some(source_file.clone()),
            ..Default::default()
        };
        let mut observations = Vec::new();
        let mut sheets_used = Vec::new();

        for sheet in &workbook.sheets {
            let sheet_obs = extract_tmc_grid_sheet(sheet, &mut meta, &source_file);
            if !sheet_obs.is_empty() {
                observations.extend(sheet_obs);
                sheets_used.push(sheet.name.clone());
            }
        }

        finish_nycdot_extract(
            Self::ID,
            Self::DELIVERABLE_TYPE,
            &source_file,
            meta,
            observations,
            sheets_used,
            workbook,
            false,
        )
    }
}
