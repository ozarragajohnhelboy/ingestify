//! Shared helpers for code-adapter `extract()` implementations.

use std::path::Path;

use once_cell::sync::Lazy;
use regex::Regex;
use serde_json::json;

use crate::deliverable::canonical::{CanonicalDataset, StudyMetadata};

static PROJECT_CODE_RE: Lazy<Regex> =
    Lazy::new(|| Regex::new(r"(?i)(?<yy>\d{2})-(?<code>[A-Z0-9]{6})").unwrap());

pub fn parse_project_code(hint: Option<&str>) -> Option<String> {
    let text = hint?.trim();
    if text.is_empty() {
        return None;
    }
    let caps = PROJECT_CODE_RE.captures(text).or_else(|| {
        Path::new(text)
            .file_name()
            .and_then(|s| s.to_str())
            .and_then(|name| PROJECT_CODE_RE.captures(name))
    })?;
    Some(format!(
        "{}-{}",
        caps.name("yy")?.as_str(),
        caps.name("code")?.as_str().to_uppercase()
    ))
}

pub fn source_basename(filename: &str) -> String {
    Path::new(filename)
        .file_name()
        .and_then(|s| s.to_str())
        .unwrap_or(filename)
        .to_string()
}

pub fn apply_worksheets_meta(meta: &mut StudyMetadata, sheets_used: &[String]) {
    if sheets_used.len() == 1 {
        meta.worksheet = Some(sheets_used[0].clone());
    }
    if !sheets_used.is_empty() {
        meta.extras.insert(
            "worksheets".into(),
            json!(sheets_used),
        );
    }
}

pub fn finish_workbook_extract(
    extractor_id: &str,
    _deliverable_type: &str,
    source_file: &str,
    mut meta: StudyMetadata,
    observations: Vec<crate::deliverable::canonical::Observation>,
    warnings: Vec<String>,
    sheets_used: Vec<String>,
) -> anyhow::Result<CanonicalDataset> {
    if observations.is_empty() {
        anyhow::bail!("{extractor_id}: no observations produced for {source_file}");
    }
    apply_worksheets_meta(&mut meta, &sheets_used);
    Ok(CanonicalDataset {
        metadata: meta,
        observations,
        source_format: "excel".into(),
        extractor_id: extractor_id.to_string(),
        warnings,
    })
}
