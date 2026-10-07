//! Fixed-width MetroCount / agency PRN volume and class files.
//! Port of `app.ingest.extractors.adapters.prn_fixed_width`.

use crate::deliverable::legacy_parse::{looks_like_fixed_width_prn, parse_fixed_width_prn};
use crate::deliverable::types::{DeliverableExtractor, RawWorkbook};

use super::parsed_bridge::canonical_from_parsed_prn;

pub struct PrnFixedWidthAdapter;

impl PrnFixedWidthAdapter {
    pub const ID: &'static str = "prn_fixed_width";
    pub const DELIVERABLE_TYPE: &'static str = "PRN";
    pub const PRIORITY: i32 = 90;
    pub const MIN_CONFIDENCE: f64 = 0.5;
}

impl DeliverableExtractor for PrnFixedWidthAdapter {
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
        if workbook.source_kind != "text" && workbook.source_kind != "csv" {
            let name = workbook.filename.to_lowercase();
            if !name.ends_with(".prn") {
                return 0.0;
            }
        }
        let Some(payload) = workbook.payload.as_ref() else {
            return 0.0;
        };
        if looks_like_fixed_width_prn(&workbook.filename, payload) {
            0.9
        } else {
            0.0
        }
    }

    fn extract(
        &self,
        workbook: &RawWorkbook,
        project_hint: Option<&str>,
    ) -> anyhow::Result<crate::deliverable::types::CanonicalDataset> {
        let payload = workbook.payload.as_ref().ok_or_else(|| {
            anyhow::anyhow!(
                "{}: original file bytes required for {}",
                Self::ID,
                workbook.filename
            )
        })?;
        let parsed = parse_fixed_width_prn(&workbook.filename, payload).ok_or_else(|| {
            anyhow::anyhow!(
                "{}: no PRN interval rows in {}",
                Self::ID,
                workbook.filename
            )
        })?;
        canonical_from_parsed_prn(&parsed, &workbook.filename, Self::ID, project_hint)
    }
}
