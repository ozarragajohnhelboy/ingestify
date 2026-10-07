//! NYCDOT ATR volume sheets.

use crate::deliverable::canonical::StudyMetadata;
use crate::deliverable::readers::RawWorkbook;
use crate::deliverable::types::DeliverableExtractor;

use super::extract_util::{parse_project_code, source_basename};
use super::nycdot_grid::{extract_volume_sheet, finish_nycdot_extract, is_nycdot_atr_volume_sheet};

pub struct NycdotVolumeAdapter;

impl NycdotVolumeAdapter {
    pub const ID: &'static str = "nycdot_volume";
    pub const DELIVERABLE_TYPE: &'static str = "ATR Volume";
    pub const PRIORITY: i32 = 94;
    pub const MIN_CONFIDENCE: f64 = 0.5;
}

impl DeliverableExtractor for NycdotVolumeAdapter {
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
        if workbook.sheets.iter().any(is_nycdot_atr_volume_sheet) {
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
            project_id: parse_project_code(project_hint.or(Some(&source_file))),
            source_file: Some(source_file.clone()),
            ..Default::default()
        };
        let mut observations = Vec::new();
        let mut sheets_used = Vec::new();

        for sheet in &workbook.sheets {
            if !is_nycdot_atr_volume_sheet(sheet) {
                continue;
            }
            let sheet_obs = extract_volume_sheet(sheet, &mut meta, &source_file);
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
