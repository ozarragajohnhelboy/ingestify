//! NYCDOT Peds presentation grid (`Start Time` + numbered sidewalk/crossing cols).

use crate::deliverable::canonical::StudyMetadata;
use crate::deliverable::readers::{RawWorkbook, TableSheet};
use crate::deliverable::types::DeliverableExtractor;

use super::cod_form_utils::sheet_matrix_cells;
use super::extract_util::parse_project_code;
use super::nycdot_grid::{extract_peds_grid_sheet, finish_nycdot_extract};

fn header_row_idx(rows: &[Vec<crate::deliverable::readers::Cell>]) -> Option<usize> {
    for (i, row) in rows.iter().enumerate() {
        let cells: Vec<String> = row.iter().map(|c| c.as_string()).collect();
        if cells
            .first()
            .map(|c| c.to_lowercase() == "start time")
            .unwrap_or(false)
            && cells
                .iter()
                .skip(1)
                .filter(|c| !c.is_empty() && c.chars().all(|ch| ch.is_ascii_digit()))
                .count()
                >= 2
        {
            return Some(i);
        }
    }
    None
}

fn sheet_has_peds_grid(sheet: &TableSheet) -> bool {
    header_row_idx(&sheet_matrix_cells(sheet)).is_some()
}

pub struct NycdotPedsGridAdapter;

impl NycdotPedsGridAdapter {
    pub const ID: &'static str = "nycdot_peds_grid";
    pub const DELIVERABLE_TYPE: &'static str = "Bikes and Peds";
    pub const PRIORITY: i32 = 94;
    pub const MIN_CONFIDENCE: f64 = 0.5;
}

impl DeliverableExtractor for NycdotPedsGridAdapter {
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
        if workbook.sheets.iter().any(sheet_has_peds_grid) {
            0.7
        } else {
            0.0
        }
    }

    fn extract(
        &self,
        workbook: &RawWorkbook,
        project_hint: Option<&str>,
    ) -> anyhow::Result<crate::deliverable::canonical::CanonicalDataset> {
        let source_file = super::extract_util::source_basename(&workbook.filename);
        let mut meta = StudyMetadata {
            deliverable_type: Self::DELIVERABLE_TYPE.to_string(),
            project_id: parse_project_code(project_hint),
            source_file: Some(source_file.clone()),
            ..Default::default()
        };
        let mut observations = Vec::new();
        let mut sheets_used = Vec::new();

        for sheet in &workbook.sheets {
            let sheet_obs = extract_peds_grid_sheet(sheet, &mut meta, &source_file);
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
            true,
        )
    }
}
