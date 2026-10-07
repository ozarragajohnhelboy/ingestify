//! Code adapters extending the config-driven extractor.
//!
//! Scope: only `nds_crosswalk` is ported — the Python `registry.py` lists this
//! as a helper (not a top-level adapter), invoked from `config_extractor.rs`
//! as a per-sheet fallback for `nds_tmc` workbooks. Other Python code adapters
//! remain authoritative in Python.

pub mod nds_crosswalk;

use crate::deliverable::types::DeliverableExtractor;

/// No native code adapters registered yet. The config-driven registry owns the
/// JSON-defined extractors; Python handles any legacy / specialized layouts.
pub fn code_adapters() -> Vec<Box<dyn DeliverableExtractor>> {
    Vec::new()
}
