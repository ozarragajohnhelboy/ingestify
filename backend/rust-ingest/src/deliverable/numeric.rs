//! Shared numeric parsing — mirror of `app/ingest/numeric.py`.

use rust_decimal::prelude::FromPrimitive;
use rust_decimal::Decimal;
use std::str::FromStr;

use super::readers::Cell;

/// Parse an arbitrary cell value into a Decimal.
///
/// Mirrors Python `parse_decimal`:
/// - `None`/empty/`-`/`n/a` → `None`
/// - numeric cells (including 0) → preserved
/// - commas stripped from text
pub fn parse_decimal(raw: &Cell) -> Option<Decimal> {
    match raw {
        Cell::Empty => None,
        Cell::Int(i) => Some(Decimal::from(*i)),
        Cell::Float(f) => Decimal::from_f64_retain(*f),
        Cell::Bool(b) => Some(Decimal::from(if *b { 1 } else { 0 })),
        Cell::DateTime(_) | Cell::Date(_) | Cell::Time(_) => None,
        Cell::String(s) => parse_decimal_str(s),
    }
}

pub fn parse_decimal_str(raw: &str) -> Option<Decimal> {
    let cleaned = raw.trim().replace(',', "");
    if cleaned.is_empty() {
        return None;
    }
    let lower = cleaned.to_ascii_lowercase();
    if cleaned == "-" || lower == "n/a" {
        return None;
    }
    Decimal::from_str(&cleaned).ok().or_else(|| {
        // Decimal::from_str rejects "1e2"; fall through to f64.
        cleaned.parse::<f64>().ok().and_then(Decimal::from_f64_retain)
    })
}

/// `is_present_obs_value` in Python — just "not None".
pub fn is_present_obs_value(value: &Option<Decimal>) -> bool {
    value.is_some()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_integers_and_floats() {
        assert_eq!(parse_decimal_str("0"), Some(Decimal::new(0, 0)));
        assert_eq!(parse_decimal_str("12,345"), Some(Decimal::new(12345, 0)));
        assert_eq!(parse_decimal_str("1.5"), Some(Decimal::new(15, 1)));
    }

    #[test]
    fn rejects_blank_and_sentinels() {
        assert!(parse_decimal_str("").is_none());
        assert!(parse_decimal_str("  ").is_none());
        assert!(parse_decimal_str("-").is_none());
        assert!(parse_decimal_str("N/A").is_none());
        assert!(parse_decimal_str("n/a").is_none());
    }

    #[test]
    fn zero_int_cell_preserved() {
        assert_eq!(parse_decimal(&Cell::Int(0)), Some(Decimal::new(0, 0)));
    }
}
