//! Shared types and the native extractor trait.

use serde_json::Value;

pub use super::canonical::CanonicalDataset;
pub use super::readers::{Cell, RawWorkbook, TableSheet};

pub trait DeliverableExtractor: Send + Sync {
    fn id(&self) -> &str;
    fn deliverable_type(&self) -> &str;
    fn priority(&self) -> i32;
    fn min_confidence(&self) -> f64;
    fn matches(&self, workbook: &RawWorkbook) -> f64;

    fn extract(
        &self,
        workbook: &RawWorkbook,
        project_hint: Option<&str>,
    ) -> anyhow::Result<CanonicalDataset> {
        let _ = (workbook, project_hint);
        anyhow::bail!("native extract not implemented for {}", self.id())
    }
}

pub fn cell_to_value(cell: &Cell) -> Value {
    match cell {
        Cell::Empty => Value::Null,
        Cell::String(s) => Value::String(s.clone()),
        Cell::Int(i) => Value::Number(serde_json::Number::from(*i)),
        Cell::Float(f) => serde_json::Number::from_f64(*f)
            .map(Value::Number)
            .unwrap_or(Value::Null),
        Cell::Bool(b) => Value::Bool(*b),
        Cell::DateTime(dt) => Value::String(dt.format("%Y-%m-%dT%H:%M:%S").to_string()),
        Cell::Date(d) => Value::String(d.format("%Y-%m-%d").to_string()),
        Cell::Time(t) => Value::String(t.format("%H:%M:%S").to_string()),
    }
}

pub fn norm_cell(value: &Value) -> String {
    match value {
        Value::Null => String::new(),
        Value::String(s) => s.trim().to_lowercase(),
        other => other.to_string().trim().to_lowercase(),
    }
}

pub fn cell_str(value: &Value) -> String {
    match value {
        Value::Null => String::new(),
        Value::String(s) => s.trim().to_string(),
        other => other.to_string().trim().trim_matches('"').to_string(),
    }
}

pub fn norm_upper(value: &Value) -> String {
    cell_str(value).to_uppercase()
}

pub fn matrix_contains_text(matrix: &[Vec<Value>], needle: &str) -> bool {
    let key = needle.to_lowercase();
    matrix
        .iter()
        .flat_map(|r| r.iter())
        .any(|c| norm_cell(c).contains(&key))
}

pub fn label_value(matrix: &[Vec<Value>], labels: &[&str]) -> Option<String> {
    let targets: Vec<String> = labels
        .iter()
        .map(|l| l.to_lowercase().trim_end_matches(':').to_string())
        .collect();
    for row in matrix {
        if row.is_empty() {
            continue;
        }
        let head = norm_cell(&row[0]).trim_end_matches(':').to_string();
        if !targets.iter().any(|t| t == &head) {
            continue;
        }
        for v in &row[1..] {
            let text = cell_str(v);
            if !text.is_empty() {
                return Some(text);
            }
        }
    }
    None
}

impl TableSheet {
    pub fn full_matrix(&self) -> Vec<Vec<Value>> {
        let mut out: Vec<Vec<Value>> = self
            .preamble_rows
            .iter()
            .map(|row| row.iter().map(cell_to_value).collect())
            .collect();
        if !self.headers.is_empty() {
            out.push(
                self.headers
                    .iter()
                    .map(|h| Value::String(h.clone()))
                    .collect(),
            );
        }
        for raw in &self.raw_rows {
            out.push(raw.iter().map(|c| Value::String(c.clone())).collect());
        }
        out
    }
}
