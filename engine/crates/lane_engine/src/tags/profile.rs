//! Region profiles: the defaults a region's roads are drawn and routed with, as data files in
//! `engine/data/profiles/` (one per country, `gb.toml` first), never as code. A file is a small part of TOML:
//! `[sections]`, `key = number`, `key = "text"` and `#` comments.
//!
//! So far a profile gives the side traffic keeps to and lane widths by `highway=*`; the rest of what the plan lists
//! (tapers, kerb radii, paint, signs, routing rules) arrives with the phases that use it.

use std::collections::HashMap;

/// The profiles built in, by country code
const FILES: &[(&str, &str)] = &[("GB", include_str!("../../../../data/profiles/gb.toml"))];

#[derive(Clone, Debug, Default, PartialEq)]
pub struct Profile {
    pub country: String,
    pub name: String,
    /// `left` or `right`
    pub drive_side: String,
    /// lane widths in metres by `highway=*`, for lanes with no width tagged
    pub lane_widths: Vec<(String, f64)>,
}

/// A value in a profile file
#[derive(Clone, Debug, PartialEq)]
enum Value {
    Number(f64),
    Text(String),
}

/// Reads the TOML a profile is written in: sections of `key = value`
fn read(text: &str) -> Result<HashMap<String, Vec<(String, Value)>>, String> {
    let mut sections: HashMap<String, Vec<(String, Value)>> = HashMap::new();
    let mut section = String::new();
    for (n, line) in text.lines().enumerate() {
        let line = match line.find(" #").or_else(|| line.starts_with('#').then_some(0)) {
            Some(at) => &line[..at],
            None => line,
        }
        .trim();
        if line.is_empty() {
            continue;
        }
        if let Some(name) = line.strip_prefix('[').and_then(|l| l.strip_suffix(']')) {
            section = name.trim().to_owned();
            continue;
        }
        let (key, value) = line.split_once('=').ok_or(format!("line {}: no `=`", n + 1))?;
        let value = value.trim();
        let value = match value.strip_prefix('"').and_then(|v| v.strip_suffix('"')) {
            Some(text) => Value::Text(text.to_owned()),
            None => Value::Number(
                value
                    .parse()
                    .map_err(|_| format!("line {}: `{value}` is not a number", n + 1))?,
            ),
        };
        sections
            .entry(section.clone())
            .or_default()
            .push((key.trim().to_owned(), value));
    }
    Ok(sections)
}

impl Profile {
    /// The profile for a country code (`GB`), or `None` where there is none yet
    pub fn for_country(country: &str) -> Option<Profile> {
        let (_, text) = FILES.iter().find(|(c, _)| c.eq_ignore_ascii_case(country))?;
        Some(Profile::from_toml(text).expect("a built-in profile reads"))
    }

    pub fn from_toml(text: &str) -> Result<Profile, String> {
        let sections = read(text)?;
        let text = |section: &str, key: &str| {
            sections
                .get(section)
                .and_then(|s| s.iter().find(|(k, _)| k == key))
                .and_then(|(_, v)| match v {
                    Value::Text(t) => Some(t.clone()),
                    Value::Number(_) => None,
                })
        };
        let lane_widths = sections
            .get("lane_width")
            .map(|s| {
                s.iter()
                    .filter_map(|(k, v)| match v {
                        Value::Number(n) => Some((k.clone(), *n)),
                        Value::Text(_) => None,
                    })
                    .collect()
            })
            .unwrap_or_default();
        Ok(Profile {
            country: text("profile", "country").unwrap_or_default(),
            name: text("profile", "name").unwrap_or_default(),
            drive_side: text("profile", "drive_side").unwrap_or_default(),
            lane_widths,
        })
    }

    /// The width of a lane with none tagged, on a road of this `highway=*`
    pub fn lane_width(&self, highway: &str) -> Option<f64> {
        self.lane_widths.iter().find(|(h, _)| h == highway).map(|(_, w)| *w)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_uk_profile_gives_its_lane_widths() {
        let gb = Profile::for_country("gb").unwrap();
        assert_eq!((gb.country.as_str(), gb.drive_side.as_str()), ("GB", "left"));
        assert_eq!(gb.lane_width("motorway"), Some(3.65));
        assert_eq!(gb.lane_width("living_street"), Some(2.4));
        assert_eq!(gb.lane_width("footway"), None);
        assert_eq!(gb.lane_widths.len(), 18);
        assert!(Profile::for_country("DE").is_none());
    }

    #[test]
    fn a_profile_that_does_not_read_says_where() {
        assert_eq!(
            Profile::from_toml("[lane_width]\nmotorway = wide").unwrap_err(),
            "line 2: `wide` is not a number"
        );
    }
}
