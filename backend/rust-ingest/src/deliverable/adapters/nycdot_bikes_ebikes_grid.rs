//! NYCDOT Bikes Peds Ebikes custom template.
//! Port of `NycdotBikesEbikesGridAdapter` in `app.ingest.extractors.adapters.nycdot_grid`.

use crate::deliverable::readers::{RawWorkbook, TableSheet};
use crate::deliverable::types::DeliverableExtractor;

use super::cod_form_utils::sheet_matrix_cells;
use super::nycdot_tmc_grid::{dir_row_index, is_bikes_ebikes_grid};

fn sheet_matches(sheet: &TableSheet) -> bool {
    let rows = sheet_matrix_cells(sheet);
    if let Some(didx) = dir_row_index(&rows, 2) {
        return is_bikes_ebikes_grid(&rows, didx);
    }
    false
}

pub struct NycdotBikesEbikesGridAdapter;

impl NycdotBikesEbikesGridAdapter {
    pub const ID: &'static str = "nycdot_bikes_ebikes_grid";
    pub const DELIVERABLE_TYPE: &'static str = "Bikes and Peds";
    pub const PRIORITY: i32 = 96;
    pub const MIN_CONFIDENCE: f64 = 0.5;
}

impl DeliverableExtractor for NycdotBikesEbikesGridAdapter {
    fn id(&self) -> &str { Self::ID }
    fn deliverable_type(&self) -> &str { Self::DELIVERABLE_TYPE }
    fn priority(&self) -> i32 { Self::PRIORITY }
    fn min_confidence(&self) -> f64 { Self::MIN_CONFIDENCE }

    fn matches(&self, workbook: &RawWorkbook) -> f64 {
        if workbook.source_kind != "excel" {
            return 0.0;
        }
        if workbook.sheets.iter().any(sheet_matches) {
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
        use crate::deliverable::canonical::StudyMetadata;
        use super::extract_util::{parse_project_code, source_basename};
        use super::nycdot_grid::{extract_bikes_ebikes_grid_sheet, finish_nycdot_extract};

        let source_file = source_basename(&workbook.filename);
        let mut meta = StudyMetadata {
            deliverable_type: Self::DELIVERABLE_TYPE.to_string(),
            project_id: parse_project_code(project_hint.or(Some(&source_file))),
            source_file: Some(source_file.clone()),
            ..Default::default()
        };
        let mut observations = Vec::new();
        let mut sheets_used = Vec::new();

        for sheet in &workbook.sheets {
            let sheet_obs = extract_bikes_ebikes_grid_sheet(sheet, &mut meta, &source_file);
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
