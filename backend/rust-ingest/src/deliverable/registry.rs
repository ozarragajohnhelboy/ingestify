//! Extractor registry — mirrors `app/ingest/extractors/registry.py`.

use include_dir::{include_dir, Dir};
use once_cell::sync::Lazy;
use std::path::Path;

use std::collections::HashSet;

use super::adapters;
use super::adapters::nds_adt_speed;
use super::config_extractor::ConfigDrivenExtractor;
use super::config_schema::{config_from_json_str, ExtractorConfig};
use super::canonical::CanonicalDataset;
use super::types::{DeliverableExtractor, RawWorkbook};

pub type Registry = ExtractorRegistry;

static CONFIG_DIR: Dir<'_> = include_dir!("$CARGO_MANIFEST_DIR/../app/ingest/extractors/configs");

pub struct ExtractorRegistry {
    extractors: Vec<Box<dyn DeliverableExtractor>>,
}

impl ExtractorRegistry {
    pub fn new() -> Self {
        let mut extractors: Vec<Box<dyn DeliverableExtractor>> = Vec::new();
        Self::load_config_extractors(&mut extractors);
        extractors.extend(adapters::code_adapters());
        Self { extractors }
    }

    fn load_config_extractors(out: &mut Vec<Box<dyn DeliverableExtractor>>) {
        let mut paths: Vec<_> = CONFIG_DIR
            .files()
            .filter(|f| {
                f.path()
                    .extension()
                    .and_then(|s| s.to_str())
                    == Some("json")
            })
            .collect();
        paths.sort_by_key(|f| f.path().to_string_lossy().to_string());
        for file in paths {
            let Some(text) = file.contents_utf8() else {
                continue;
            };
            let Ok(cfg) = config_from_json_str(text) else {
                continue;
            };
            out.push(Box::new(ConfigDrivenExtractor::new(cfg)));
        }
    }

    pub fn get(&self, extractor_id: &str) -> Option<&dyn DeliverableExtractor> {
        let needle = extractor_id.trim();
        if needle.is_empty() {
            return None;
        }
        self.extractors
            .iter()
            .find(|e| e.id() == needle)
            .map(|b| b.as_ref())
    }

    fn min_confidence(ext: &dyn DeliverableExtractor) -> f64 {
        ext.min_confidence()
    }

    pub fn rank_hinted(
        &self,
        workbook: &RawWorkbook,
        hint_ids: &[String],
        strict: bool,
    ) -> Vec<(&dyn DeliverableExtractor, f64)> {
        let mut hinted: Vec<(f64, i32, &dyn DeliverableExtractor)> = Vec::new();
        let mut seen = std::collections::HashSet::new();
        for extractor_id in hint_ids {
            let needle = extractor_id.trim();
            if needle.is_empty() || !seen.insert(needle.to_string()) {
                continue;
            }
            let Some(ext) = self.get(needle) else {
                continue;
            };
            let confidence = ext.matches(workbook);
            if confidence < Self::min_confidence(ext) {
                continue;
            }
            hinted.push((confidence, ext.priority(), ext));
        }
        if !hinted.is_empty() {
            hinted.sort_by(|a, b| {
                let ca = (a.0 * 100.0).round() as i64;
                let cb = (b.0 * 100.0).round() as i64;
                cb.cmp(&ca).then(b.1.cmp(&a.1))
            });
            return hinted
                .into_iter()
                .map(|(conf, _pri, ext)| (ext, conf))
                .collect();
        }
        if strict {
            return Vec::new();
        }
        self.rank(workbook)
    }

    pub fn rank(&self, workbook: &RawWorkbook) -> Vec<(&dyn DeliverableExtractor, f64)> {
        let mut ranked: Vec<(f64, i32, &dyn DeliverableExtractor)> = Vec::new();
        for ext in &self.extractors {
            if ext.id() == "legacy_parse_adapter" {
                continue;
            }
            let confidence = ext.matches(workbook);
            let ext_ref = ext.as_ref();
            if confidence < Self::min_confidence(ext_ref) {
                continue;
            }
            ranked.push((confidence, ext_ref.priority(), ext_ref));
        }
        ranked.sort_by(|a, b| {
            let ca = (a.0 * 100.0).round() as i64;
            let cb = (b.0 * 100.0).round() as i64;
            cb.cmp(&ca).then(b.1.cmp(&a.1))
        });
        ranked
            .into_iter()
            .map(|(conf, _pri, ext)| (ext, conf))
            .collect()
    }

    /// Match `IngestPipeline.extract()` ranking: hinted first, then non-hinted fallbacks.
    fn rank_for_extract(
        &self,
        workbook: &RawWorkbook,
        hints: &[String],
    ) -> Vec<(&dyn DeliverableExtractor, f64)> {
        let mut ranked = if hints.is_empty() {
            self.rank(workbook)
        } else {
            self.rank_hinted(workbook, hints, true)
        };
        if !hints.is_empty() {
            let hinted: HashSet<&str> = hints
                .iter()
                .map(|s| s.trim())
                .filter(|s| !s.is_empty())
                .collect();
            for (ext, conf) in self.rank(workbook) {
                if !hinted.contains(ext.id()) {
                    ranked.push((ext, conf));
                }
            }
        } else if nds_adt_speed::workbook_has_mph_input(workbook) {
            let preferred: Vec<_> = ranked
                .iter()
                .copied()
                .filter(|(ext, _)| ext.id() == "nds_adt_speed")
                .collect();
            if !preferred.is_empty() {
                return preferred;
            }
        }
        ranked
    }
}

pub static REGISTRY: Lazy<ExtractorRegistry> = Lazy::new(ExtractorRegistry::new);

impl ExtractorRegistry {
    pub fn global() -> &'static Self {
        &REGISTRY
    }

    pub fn detect_and_extract(
        &self,
        workbook: &RawWorkbook,
        project_hint: Option<&str>,
        hints: &[String],
    ) -> Option<(CanonicalDataset, f64, String)> {
        let ranked = self.rank_for_extract(workbook, hints);
        for (ext, confidence) in ranked {
            let Ok(dataset) = ext.extract(workbook, project_hint) else {
                continue;
            };
            if dataset.observations.is_empty() {
                continue;
            }
            return Some((dataset, confidence, ext.id().to_string()));
        }
        None
    }
}

/// Load configs from disk when running tests outside the embedded bundle path.
pub fn load_configs_from_disk(base: Option<&Path>) -> Vec<ExtractorConfig> {
    let base = base
        .map(std::path::PathBuf::from)
        .unwrap_or_else(|| std::path::PathBuf::from("app/ingest/extractors/configs"));
    let mut out = Vec::new();
    let Ok(entries) = std::fs::read_dir(&base) else {
        return out;
    };
    let mut paths: Vec<_> = entries
        .filter_map(|e| e.ok().map(|e| e.path()))
        .filter(|p| p.extension().and_then(|s| s.to_str()) == Some("json"))
        .collect();
    paths.sort();
    for path in paths {
        if let Ok(text) = std::fs::read_to_string(&path) {
            if let Ok(cfg) = config_from_json_str(&text) {
                out.push(cfg);
            }
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::deliverable::adapters::code_adapters;

    #[test]
    fn registry_loads_configs() {
        assert!(REGISTRY.get("tmc_long").is_some());
        assert!(REGISTRY.get("nds_tmc").is_some());
    }

    // Code-adapter parity tests — enforce the exact `_load_code_adapters`
    // order, priority, and min_confidence values from the Python registry so
    // ranking stays byte-identical with Python when the config-driven and
    // code-driven extractors both return hits for the same workbook.
    #[test]
    fn code_adapters_registered_in_python_order() {
        let ids: Vec<String> = code_adapters().into_iter().map(|e| e.id().to_string()).collect();
        assert_eq!(
            ids,
            vec![
                "ms3_ped_crosswalk",
                "la_od_peds_bikes",
                "nds_screenline_bikes_peds",
                "nys_dtbpi_intervals",
                "nds_average_daily",
                "nds_adt_speed",
                "cod_drone_trip_gen",
                "cod_gap_study",
                "nycdot_tmc_grid",
                "nycdot_peds_grid",
                "nycdot_peds_masterlist",
                "nycdot_bikes_ebikes_grid",
                "nycdot_volume",
                "nyc_vehicle_class",
                "prn_fixed_width",
                "legacy_parse_adapter",
            ]
            .into_iter()
            .map(String::from)
            .collect::<Vec<_>>()
        );
    }

    #[test]
    fn code_adapter_priorities_match_python() {
        let adapters = code_adapters();
        let get = |id: &str| adapters.iter().find(|e| e.id() == id).map(|e| e.priority());
        assert_eq!(get("ms3_ped_crosswalk"), Some(88));
        assert_eq!(get("la_od_peds_bikes"), Some(87));
        assert_eq!(get("nds_screenline_bikes_peds"), Some(89));
        assert_eq!(get("nys_dtbpi_intervals"), Some(86));
        assert_eq!(get("nds_average_daily"), Some(91));
        assert_eq!(get("nds_adt_speed"), Some(96));
        assert_eq!(get("cod_drone_trip_gen"), Some(92));
        assert_eq!(get("cod_gap_study"), Some(93));
        assert_eq!(get("nycdot_tmc_grid"), Some(95));
        assert_eq!(get("nycdot_peds_grid"), Some(94));
        assert_eq!(get("nycdot_peds_masterlist"), Some(91));
        assert_eq!(get("nycdot_bikes_ebikes_grid"), Some(96));
        assert_eq!(get("nycdot_volume"), Some(94));
        assert_eq!(get("nyc_vehicle_class"), Some(82));
        assert_eq!(get("prn_fixed_width"), Some(90));
        assert_eq!(get("legacy_parse_adapter"), Some(10));
    }

    #[test]
    fn code_adapter_min_confidence_matches_python() {
        let adapters = code_adapters();
        let get = |id: &str| adapters.iter().find(|e| e.id() == id).map(|e| e.min_confidence());
        assert!((get("ms3_ped_crosswalk").unwrap() - 0.55).abs() < 1e-9);
        assert!((get("la_od_peds_bikes").unwrap() - 0.55).abs() < 1e-9);
        assert!((get("nds_screenline_bikes_peds").unwrap() - 0.55).abs() < 1e-9);
        assert!((get("nys_dtbpi_intervals").unwrap() - 0.55).abs() < 1e-9);
        assert!((get("nds_average_daily").unwrap() - 0.55).abs() < 1e-9);
        assert!((get("nds_adt_speed").unwrap() - 0.55).abs() < 1e-9);
        assert!((get("cod_drone_trip_gen").unwrap() - 0.5).abs() < 1e-9);
        assert!((get("cod_gap_study").unwrap() - 0.5).abs() < 1e-9);
        assert!((get("nycdot_tmc_grid").unwrap() - 0.5).abs() < 1e-9);
        assert!((get("nycdot_peds_grid").unwrap() - 0.5).abs() < 1e-9);
        assert!((get("nycdot_peds_masterlist").unwrap() - 0.5).abs() < 1e-9);
        assert!((get("nycdot_bikes_ebikes_grid").unwrap() - 0.5).abs() < 1e-9);
        assert!((get("nycdot_volume").unwrap() - 0.5).abs() < 1e-9);
        assert!((get("nyc_vehicle_class").unwrap() - 0.5).abs() < 1e-9);
        assert!((get("prn_fixed_width").unwrap() - 0.5).abs() < 1e-9);
        assert!((get("legacy_parse_adapter").unwrap() - 0.25).abs() < 1e-9);
    }

    #[test]
    fn registry_includes_code_adapters() {
        assert!(REGISTRY.get("prn_fixed_width").is_some());
        assert!(REGISTRY.get("legacy_parse_adapter").is_some());
        assert!(REGISTRY.get("ms3_ped_crosswalk").is_some());
    }
}
