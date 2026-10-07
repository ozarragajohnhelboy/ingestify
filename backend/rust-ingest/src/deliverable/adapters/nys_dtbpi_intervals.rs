//! NYS DTBPI / DTBPI-style CSV with I0-1..I23-4 interval columns.
//! Second adapter from `app.ingest.extractors.adapters.nds_screenline_bikes_peds`.

use crate::deliverable::canonical::StudyMetadata;
use crate::deliverable::readers::RawWorkbook;
use crate::deliverable::types::DeliverableExtractor;

use super::extract_util::{finish_workbook_extract, parse_project_code, source_basename};
pub use super::nds_screenline_bikes_peds::{extract_nys_dtbpi_sheet, sheet_has_nys_dtbpi_layout};

pub struct NysDtbpiIntervalsAdapter;

impl NysDtbpiIntervalsAdapter {
    pub const ID: &'static str = "nys_dtbpi_intervals";
    pub const DELIVERABLE_TYPE: &'static str = "Bikes and Peds";
    pub const PRIORITY: i32 = 86;
    pub const MIN_CONFIDENCE: f64 = 0.55;
}

impl DeliverableExtractor for NysDtbpiIntervalsAdapter {
    fn id(&self) -> &str { Self::ID }
    fn deliverable_type(&self) -> &str { Self::DELIVERABLE_TYPE }
    fn priority(&self) -> i32 { Self::PRIORITY }
    fn min_confidence(&self) -> f64 { Self::MIN_CONFIDENCE }

    fn matches(&self, workbook: &RawWorkbook) -> f64 {
        if !matches!(workbook.source_kind.as_str(), "csv" | "excel" | "text") {
            return 0.0;
        }
        if workbook.sheets.iter().any(sheet_has_nys_dtbpi_layout) {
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
            project_id: parse_project_code(project_hint),
            source_file: Some(source_file.clone()),
            interval_min: Some(15),
            ..Default::default()
        };
        let mut observations = Vec::new();
        let mut warnings = Vec::new();
        let mut sheets_used = Vec::new();

        for sheet in &workbook.sheets {
            let (sheet_obs, sheet_warnings) =
                extract_nys_dtbpi_sheet(sheet, &mut meta, &source_file, project_hint);
            warnings.extend(sheet_warnings);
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
            warnings,
            sheets_used,
        )
        .map(|mut ds| {
            ds.source_format = workbook.source_kind.clone();
            ds
        })
    }
}
