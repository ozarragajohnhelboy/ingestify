//! Minimal port of `app/count_data/lookups.py` + `app/text_chars.py` helpers used
//! by the config-driven extractor. Covers the five functions requested in the
//! task plus the tiny support helpers they need (TMC/ped lookup tables,
//! approach label mapping, ASCII validation).

use std::collections::HashSet;

use once_cell::sync::Lazy;
use regex::Regex;

use super::canonical::Observation;

// ─── TMC / ped movement tables (parity with job_trans_store + nds_crosswalk).
//
// Any token here is considered a valid "resolves to entry/exit" movement, so
// `movement_token_from_text` returns it as a canonical movement code.

static TMC_BASE: Lazy<HashSet<&'static str>> = Lazy::new(|| {
    [
        "NT", "ST", "ET", "WT", // through
        "NL", "NR", "SL", "SR", "EL", "ER", "WL", "WR", // left/right
        "NU", "SU", "EU", "WU", // u-turns
    ]
    .into_iter()
    .collect()
});

static PED_CROSSWALK: Lazy<HashSet<&'static str>> = Lazy::new(|| {
    // NEB/NWB/… from nds_crosswalk; parse_manual_count_movement maps these to peds.
    [
        "NEB", "NWB", "SEB", "SWB", "ENB", "ESB", "WNB", "WSB",
    ]
    .into_iter()
    .collect()
});

static APPROACH_TO_THROUGH: Lazy<HashSet<&'static str>> =
    Lazy::new(|| ["NB", "SB", "EB", "WB"].into_iter().collect());

static FLOW_TOKENS: Lazy<HashSet<&'static str>> =
    Lazy::new(|| ["IN", "OUT"].into_iter().collect());

static SKIP_MOVEMENT_HEADER_TOKENS: Lazy<HashSet<&'static str>> = Lazy::new(|| {
    [
        "TOTAL", "TOTALS", "SUM", "ALL", "DATE", "TIME", "INTERVAL", "NOTES", "NOTE", "CLASS",
        "COUNT", "VOLUME", "SPEED", "LANE", "VALUE",
    ]
    .into_iter()
    .collect()
});

static AGGREGATE_MOVEMENT_TOKENS: Lazy<HashSet<&'static str>> = Lazy::new(|| {
    [
        "TOTAL",
        "TOTALS",
        "SUM",
        "ALL",
        "GRAND TOTAL",
        "DAILY TOTAL",
        "DAILY TOTALS",
    ]
    .into_iter()
    .collect()
});

static DIRECTION_LABELS: Lazy<Vec<(&'static str, &'static str)>> = Lazy::new(|| {
    vec![
        ("northbound", "NB"),
        ("southbound", "SB"),
        ("eastbound", "EB"),
        ("westbound", "WB"),
        ("nb", "NB"),
        ("sb", "SB"),
        ("eb", "EB"),
        ("wb", "WB"),
    ]
});

/// `app/text_chars.is_ascii_movement_or_direction` — permits letters, digits,
/// space, `_` and `-` only.
pub fn is_ascii_movement_or_direction(text: &str) -> bool {
    let value = text.trim();
    if value.is_empty() {
        return true;
    }
    if !value.is_ascii() {
        return false;
    }
    value
        .chars()
        .all(|c| c.is_ascii_alphanumeric() || c.is_ascii_whitespace() || c == '_' || c == '-')
}

/// True for TOTAL/SUM/… rollup labels (never persisted as a plottable movement).
pub fn is_aggregate_movement_label(value: Option<&str>) -> bool {
    let Some(raw) = value else { return false };
    let text = raw.trim().to_uppercase();
    if text.is_empty() {
        return false;
    }
    if AGGREGATE_MOVEMENT_TOKENS.contains(text.as_str()) {
        return true;
    }
    text.contains("TOTAL")
}

/// `cod_form_utils.approach_from_direction_label` — "Northbound" → "NB", etc.
pub fn approach_from_direction_label(value: &str) -> Option<&'static str> {
    let text = value.trim().to_lowercase();
    if text.is_empty() {
        return None;
    }
    for (label, code) in DIRECTION_LABELS.iter() {
        if text == *label {
            return Some(*code);
        }
    }
    for (label, code) in DIRECTION_LABELS.iter() {
        if label.len() > 2 && text.contains(label) {
            return Some(*code);
        }
    }
    None
}

/// True when `token` resolves to an entry/exit mapping (TMC or ped crosswalk).
///
/// Mirror of `lookups._entry_exit_lookup` but returns a boolean — the config
/// extractor only cares whether the token is "known" to the system.
fn resolves_to_entry_exit(token: &str) -> bool {
    if token.is_empty() {
        return false;
    }
    // Standard TMC base code (NT/NL/NR/NU/…) or approach alias (NB/SB/EB/WB).
    if TMC_BASE.contains(token) || APPROACH_TO_THROUGH.contains(token) {
        return true;
    }
    // Pedestrian crosswalk codes (NEB/NWB/…).
    if PED_CROSSWALK.contains(token) {
        return true;
    }
    // Three-char full TMC like "NBL" → compact "NL".
    if token.len() == 3 {
        let bytes = token.as_bytes();
        if matches!(bytes[0], b'N' | b'S' | b'E' | b'W')
            && bytes[1] == b'B'
            && matches!(bytes[2], b'L' | b'T' | b'R' | b'U')
        {
            let compact = format!("{}{}", bytes[0] as char, bytes[2] as char);
            return TMC_BASE.contains(compact.as_str());
        }
    }
    false
}

static WORD_SPLIT_RE: Lazy<Regex> = Lazy::new(|| Regex::new(r"[\s_/\-]+").unwrap());

/// Normalize NB / Northbound / NBL / NEB → canonical movement token.
pub fn movement_token_from_text(value: Option<&str>) -> Option<String> {
    let text = value?.trim();
    if text.is_empty() || !is_ascii_movement_or_direction(text) {
        return None;
    }
    let upper = text.to_uppercase();

    // Composites like "EB IN" — return the approach token only.
    if upper.contains(' ') {
        let first = upper.split_whitespace().next().unwrap_or("");
        if !FLOW_TOKENS.contains(first) {
            if let Some(nested) = movement_token_from_text(Some(first)) {
                return Some(nested);
            }
        }
    }

    if resolves_to_entry_exit(&upper) {
        return Some(upper);
    }

    if let Some(approach) = approach_from_direction_label(text) {
        if resolves_to_entry_exit(approach) {
            return Some(approach.to_string());
        }
    }

    for part in WORD_SPLIT_RE.split(&upper) {
        if part.is_empty()
            || SKIP_MOVEMENT_HEADER_TOKENS.contains(part)
            || FLOW_TOKENS.contains(part)
        {
            continue;
        }
        if resolves_to_entry_exit(part) {
            return Some(part.to_string());
        }
        if let Some(approach) = approach_from_direction_label(part) {
            if resolves_to_entry_exit(approach) {
                return Some(approach.to_string());
            }
        }
    }
    None
}

/// Movement token derived from a column header (NB/NL/Northbound/…), excluding
/// obviously non-movement headers like TOTAL/COUNT/CLASS.
pub fn header_movement_token(header: Option<&str>) -> Option<String> {
    let text = header?.trim();
    if text.is_empty() {
        return None;
    }
    let upper = text.to_uppercase();
    if SKIP_MOVEMENT_HEADER_TOKENS.contains(upper.as_str()) {
        return None;
    }
    movement_token_from_text(Some(text))
}

static FHWA_CLASS_RE: Lazy<Regex> = Lazy::new(|| {
    Regex::new(r"^(?:fhwa|class|cls|c|f|type|bin)?[\s_\-#]*([0-9]{1,2})$").unwrap()
});

/// Map "CLASS 1", "Bin 5", "F7", "9", … → FHWA 1-15.
pub fn fhwa_class_number_from_text(value: Option<&str>) -> Option<i64> {
    let text = value?.trim().to_lowercase();
    if text.is_empty() {
        return None;
    }
    let caps = FHWA_CLASS_RE.captures(&text)?;
    let number: i64 = caps.get(1)?.as_str().parse().ok()?;
    if (1..=15).contains(&number) {
        Some(number)
    } else {
        None
    }
}

/// Return the IN/OUT flow token tied to an observation (checks direction then movement).
fn obs_flow_token(obs: &Observation) -> Option<&'static str> {
    for raw in [obs.direction.as_deref(), obs.movement.as_deref()] {
        if let Some(text) = raw {
            let upper = text.trim().to_uppercase();
            if upper == "IN" {
                return Some("IN");
            }
            if upper == "OUT" {
                return Some("OUT");
            }
        }
    }
    None
}

fn resolve_obs_movement(obs: &Observation) -> Option<String> {
    let approach = movement_token_from_text(obs.movement.as_deref())
        .or_else(|| movement_token_from_text(obs.direction.as_deref()));
    let flow = obs_flow_token(obs);
    if let Some(app) = &approach {
        if let Some(f) = flow {
            return Some(format!("{app} {f}"));
        }
        return Some(app.clone());
    }
    if let Some(f) = flow {
        return Some(f.to_string());
    }
    for raw in [obs.movement.as_deref(), obs.direction.as_deref()] {
        if let Some(text) = raw {
            let upper = text.trim().to_uppercase();
            if !upper.is_empty() {
                return Some(upper);
            }
        }
    }
    None
}

/// Normalize movement/direction without dropping flow (IN/OUT).
pub fn sync_obs_movement(obs: &mut Observation) {
    if let Some(m) = &obs.movement {
        if !is_ascii_movement_or_direction(m) {
            obs.movement = None;
        }
    }
    if let Some(d) = &obs.direction {
        if !is_ascii_movement_or_direction(d) {
            obs.direction = None;
        }
    }
    let Some(resolved) = resolve_obs_movement(obs) else {
        return;
    };
    let flow = obs_flow_token(obs);
    obs.movement = Some(resolved);
    if let Some(f) = flow {
        let direction_is_flow = obs
            .direction
            .as_deref()
            .map(|d| {
                let u = d.trim().to_uppercase();
                u == "IN" || u == "OUT"
            })
            .unwrap_or(false);
        if !direction_is_flow {
            obs.direction = Some(f.to_string());
        }
    }
}

/// Normalize a leg/side label (West, w, WEST) to N/S/E/W — Python `leg_cardinal_token`.
pub fn leg_cardinal_token(value: Option<&str>) -> Option<String> {
    let text = value?.trim().to_uppercase();
    if text.is_empty() {
        return None;
    }
    match text.as_str() {
        "N" | "NORTH" | "NORTHBOUND" => Some("N".into()),
        "S" | "SOUTH" | "SOUTHBOUND" => Some("S".into()),
        "E" | "EAST" | "EASTBOUND" => Some("E".into()),
        "W" | "WEST" | "WESTBOUND" => Some("W".into()),
        _ => None,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn tmc_tokens_are_recognized() {
        assert_eq!(movement_token_from_text(Some("NB")).as_deref(), Some("NB"));
        assert_eq!(movement_token_from_text(Some("nb")).as_deref(), Some("NB"));
        assert_eq!(movement_token_from_text(Some("NT")).as_deref(), Some("NT"));
        assert_eq!(
            movement_token_from_text(Some("NBL")).as_deref(),
            Some("NBL")
        );
        assert_eq!(
            movement_token_from_text(Some("Northbound")).as_deref(),
            Some("NB")
        );
    }

    #[test]
    fn composite_returns_first_approach() {
        assert_eq!(
            movement_token_from_text(Some("EB IN")).as_deref(),
            Some("EB")
        );
    }

    #[test]
    fn ped_crosswalk_tokens_resolve() {
        assert_eq!(
            movement_token_from_text(Some("NEB")).as_deref(),
            Some("NEB")
        );
    }

    #[test]
    fn skip_headers_do_not_resolve() {
        assert!(movement_token_from_text(Some("Total")).is_none());
        assert!(movement_token_from_text(Some("Count")).is_none());
    }

    #[test]
    fn aggregate_label_detects_total() {
        assert!(is_aggregate_movement_label(Some("Total")));
        assert!(is_aggregate_movement_label(Some("Daily Total")));
        assert!(!is_aggregate_movement_label(Some("NB")));
    }

    #[test]
    fn fhwa_class_parses_variants() {
        assert_eq!(fhwa_class_number_from_text(Some("Class 1")), Some(1));
        assert_eq!(fhwa_class_number_from_text(Some("FHWA13")), Some(13));
        assert_eq!(fhwa_class_number_from_text(Some("Bin 5")), Some(5));
        assert_eq!(fhwa_class_number_from_text(Some("F7")), Some(7));
        assert_eq!(fhwa_class_number_from_text(Some("16")), None);
    }

    #[test]
    fn header_movement_token_filters_noise() {
        assert_eq!(header_movement_token(Some("NB")).as_deref(), Some("NB"));
        assert!(header_movement_token(Some("TOTAL")).is_none());
    }

    #[test]
    fn sync_normalizes_direction_only() {
        let mut obs = Observation::new(
            chrono::NaiveDate::from_ymd_opt(2026, 1, 1)
                .unwrap()
                .and_hms_opt(0, 0, 0)
                .unwrap(),
            "Volume Count",
        );
        obs.direction = Some("Northbound".into());
        sync_obs_movement(&mut obs);
        assert_eq!(obs.movement.as_deref(), Some("NB"));
    }
}
