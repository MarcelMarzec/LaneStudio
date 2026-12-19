//! Numbers read exactly as JavaScript reads them, so the engine and `model/parse.ts` agree on every value until the
//! TypeScript model is retired.

/// JavaScript's `parseFloat`: leading spaces skipped, then the longest prefix that is a number; `NaN` when none
pub fn js_parse_float(value: &str) -> f64 {
    let s = value.trim_start_matches(|c: char| c.is_whitespace() || c == '\u{feff}');
    let b = s.as_bytes();
    let mut i = 0;
    if i < b.len() && (b[i] == b'+' || b[i] == b'-') {
        i += 1;
    }
    if s[i..].starts_with("Infinity") {
        return if b.first() == Some(&b'-') {
            f64::NEG_INFINITY
        } else {
            f64::INFINITY
        };
    }
    let digits_from = i;
    while i < b.len() && b[i].is_ascii_digit() {
        i += 1;
    }
    let mut seen = i > digits_from;
    if i < b.len() && b[i] == b'.' {
        let after = i + 1;
        let mut j = after;
        while j < b.len() && b[j].is_ascii_digit() {
            j += 1;
        }
        if j > after || seen {
            seen = seen || j > after;
            i = j;
        }
    }
    if !seen {
        return f64::NAN;
    }
    if i < b.len() && (b[i] == b'e' || b[i] == b'E') {
        let mut j = i + 1;
        if j < b.len() && (b[j] == b'+' || b[j] == b'-') {
            j += 1;
        }
        let from = j;
        while j < b.len() && b[j].is_ascii_digit() {
            j += 1;
        }
        if j > from {
            i = j;
        }
    }
    s[..i].parse().unwrap_or(f64::NAN)
}

/// A count such as `lanes=2`: `None` when untagged, `NaN` when it isn't a whole number (as `parse.ts`'s
/// `parseCount`)
pub fn parse_count(value: Option<&str>) -> Option<f64> {
    let value = value?;
    let t = value.trim();
    if !t.is_empty() && t.bytes().all(|c| c.is_ascii_digit()) {
        Some(t.parse().unwrap_or(f64::NAN))
    } else {
        Some(f64::NAN)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parse_float_reads_a_prefix_as_javascript_does() {
        assert_eq!(js_parse_float("4.5"), 4.5);
        assert_eq!(js_parse_float(" 4 m"), 4.0);
        assert_eq!(js_parse_float(".5"), 0.5);
        assert_eq!(js_parse_float("5."), 5.0);
        assert_eq!(js_parse_float("-2e3x"), -2000.0);
        assert_eq!(js_parse_float("1e"), 1.0);
        assert!(js_parse_float("m").is_nan());
        assert!(js_parse_float("").is_nan());
        assert!(js_parse_float(".").is_nan());
    }

    #[test]
    fn counts_are_whole_numbers() {
        assert_eq!(parse_count(Some(" 2 ")), Some(2.0));
        assert_eq!(parse_count(None), None);
        assert!(parse_count(Some("2.5")).unwrap().is_nan());
        assert!(parse_count(Some("")).unwrap().is_nan());
    }
}
