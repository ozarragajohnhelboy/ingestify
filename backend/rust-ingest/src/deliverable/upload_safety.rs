//! Row/line caps — mirror of `app/ingest/upload_safety.py`.

pub const MAX_TABULAR_ROWS: usize = 50_000;
pub const MAX_TEXT_LINES: usize = 100_000;

pub fn cap_matrix_rows<T>(matrix: Vec<Vec<T>>) -> Vec<Vec<T>> {
    if matrix.len() <= MAX_TABULAR_ROWS {
        matrix
    } else {
        matrix.into_iter().take(MAX_TABULAR_ROWS).collect()
    }
}

pub fn cap_text_lines<'a>(lines: Vec<&'a str>) -> Vec<&'a str> {
    if lines.len() <= MAX_TEXT_LINES {
        lines
    } else {
        lines.into_iter().take(MAX_TEXT_LINES).collect()
    }
}
