//! Legacy catch-all adapter.
//! Port of `app.ingest.extractors.adapters.legacy_parse.LegacyParseAdapter`.
//!
//! `matches()` reproduces the exact Python score tiers so the registry ranks
//! it last. Native `extract()` handles fixed-width PRN only; other legacy
//! layouts fall through as unsupported so the Python pipeline can parse them.

use crate::deliverable::legacy_parse::{looks_like_fixed_width_prn, parse_fixed_width_prn};
use crate::deliverable::types::{DeliverableExtractor, RawWorkbook};

use super::parsed_bridge::canonical_from_parsed_prn;

pub struct LegacyParseAdapter;

impl LegacyParseAdapter {
    pub const ID: &'static str = "legacy_parse_adapter";
    pub const DELIVERABLE_TYPE: &'static str = "Other Final Deliverable";
    pub const PRIORITY: i32 = 10;
    pub const MIN_CONFIDENCE: f64 = 0.25;
}

impl DeliverableExtractor for LegacyParseAdapter {
    fn id(&self) -> &str { Self::ID }
    fn deliverable_type(&self) -> &str { Self::DELIVERABLE_TYPE }
    fn priority(&self) -> i32 { Self::PRIORITY }
    fn min_confidence(&self) -> f64 { Self::MIN_CONFIDENCE }

    fn matches(&self, workbook: &RawWorkbook) -> f64 {
        match workbook.source_kind.as_str() {
            "text" => {
                if workbook.payload.is_some() || !workbook.sheets.is_empty() {
                    0.45
                } else {
                    0.0
                }
            }
            "csv" | "excel" => {
                if !workbook.sheets.is_empty() {
                    0.30
                } else {
                    0.0
                }
            }
            _ => 0.0,
        }
    }

    fn extract(
        &self,
        workbook: &RawWorkbook,
        project_hint: Option<&str>,
    ) -> anyhow::Result<crate::deliverable::types::CanonicalDataset> {
        let payload = workbook.payload.as_ref().ok_or_else(|| {
            anyhow::anyhow!("Legacy adapter requires original file bytes")
        })?;
        if looks_like_fixed_width_prn(&workbook.filename, payload) {
            if let Some(parsed) = parse_fixed_width_prn(&workbook.filename, payload) {
                return canonical_from_parsed_prn(
                    &parsed,
                    &workbook.filename,
                    Self::ID,
                    project_hint,
                );
            }
        }
        anyhow::bail!(
            "legacy_parse_adapter: no native parser for {}",
            workbook.filename
        )
    }
}
