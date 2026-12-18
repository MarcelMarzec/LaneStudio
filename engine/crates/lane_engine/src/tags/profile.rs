//! Region profiles: the defaults a region's roads are drawn and routed with, as data files in
//! `engine/data/profiles/` (one per country, `gb.toml` first), never as code. A file is a small part of TOML:
//! `[sections]`, `key = number`, `key = "text"` and `#` comments.
//!
//! So far a profile gives the side traffic keeps to, lane widths by `highway=*` and the paint of the lines between
//! lanes (`[paint]`, step 4a); the rest of what the plan lists (tapers, kerb radii, signs, routing rules) arrives with
//! the phases that use it.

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
    /// how the lines between lanes look, where the profile says
    pub paint: Option<Paint>,
    /// road number shields by `highway=*` (links as their road): background and text colour (`[shield]`)
    pub shields: Vec<(String, [u8; 4], [u8; 4])>,
}

/// A painted line's look, in metres: its width, and its marks and gaps (a gap of 0: continuous)
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Dash {
    pub width: f64,
    pub mark: f64,
    pub gap: f64,
}

impl Dash {
    /// a thin continuous line, for a region whose rules no profile gives yet
    pub const PLAIN: Dash = Dash {
        width: 0.15,
        mark: 0.0,
        gap: 0.0,
    };

    /// `"width mark gap"` in metres, or `"width"` for a continuous line
    fn read(text: &str) -> Result<Dash, String> {
        let numbers = text
            .split_whitespace()
            .map(|n| {
                n.parse::<f64>()
                    .map_err(|_| format!("`{text}` is not a width, mark and gap"))
            })
            .collect::<Result<Vec<f64>, String>>()?;
        match numbers[..] {
            [width] => Ok(Dash {
                width,
                mark: 0.0,
                gap: 0.0,
            }),
            [width, mark, gap] => Ok(Dash { width, mark, gap }),
            _ => Err(format!("`{text}` is not a width, mark and gap")),
        }
    }
}

/// The lines between lanes (`[paint]`): each a [`Dash`], the faster form over `fast_over_kmh`
#[derive(Clone, Debug, PartialEq)]
pub struct Paint {
    /// red, green, blue and alpha
    pub colour: [u8; 4],
    /// lines take their faster form on roads whose `maxspeed` is over this; with none tagged, on `fast_roads`
    pub fast_over_kmh: f64,
    pub fast_roads: Vec<String>,
    pub lane: Dash,
    pub lane_fast: Dash,
    pub centre: Dash,
    pub centre_fast: Dash,
    pub warning: Dash,
    pub warning_fast: Dash,
    /// a lane line no lane may cross
    pub solid: Dash,
    /// each line of a double line (its broken form), and the space between the two
    pub double: Dash,
    pub double_spacing: f64,
    pub bus: Dash,
    pub edge: Dash,
    pub edge_motorway: Dash,
    /// the roads with an edge line at their kerbs
    pub edge_roads: Vec<String>,
    /// the length of a lane's turn arrow, and on faster roads, in metres
    pub arrow: f64,
    pub arrow_fast: f64,
    /// the line across an approach where traffic stops (at signals or a stop sign), and a give-way line's two
    /// lines with the space between them
    pub stop: Dash,
    pub give_way: Dash,
    pub give_way_spacing: f64,
    /// the stripes hatching a restriction area: each line, the space from one to the next, and their angle in
    /// degrees to the area's long side
    pub hatch: Dash,
    pub hatch_spacing: f64,
    pub hatch_angle: f64,
}

/// `#rrggbb` as four bytes, opaque
fn read_colour(text: &str) -> Result<[u8; 4], String> {
    let hex = text
        .strip_prefix('#')
        .filter(|h| h.len() == 6)
        .ok_or(format!("`{text}` is not a colour"))?;
    let byte = |i: usize| u8::from_str_radix(&hex[i..i + 2], 16).map_err(|_| format!("`{text}` is not a colour"));
    Ok([byte(0)?, byte(2)?, byte(4)?, 255])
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
        let number = |section: &str, key: &str| {
            sections
                .get(section)
                .and_then(|s| s.iter().find(|(k, _)| k == key))
                .and_then(|(_, v)| match v {
                    Value::Number(n) => Some(*n),
                    Value::Text(_) => None,
                })
        };
        let paint = match sections.get("paint") {
            None => None,
            Some(_) => {
                let dash = |key: &str| Dash::read(&text("paint", key).ok_or(format!("[paint] has no `{key}`"))?);
                let words = |key: &str| {
                    text("paint", key)
                        .unwrap_or_default()
                        .split_whitespace()
                        .map(str::to_owned)
                        .collect::<Vec<_>>()
                };
                Some(Paint {
                    colour: read_colour(&text("paint", "colour").unwrap_or_else(|| "#ffffff".to_owned()))?,
                    fast_over_kmh: number("paint", "fast_over_mph").map_or(f64::INFINITY, |mph| mph * 1.609_344),
                    fast_roads: words("fast_roads"),
                    lane: dash("lane")?,
                    lane_fast: dash("lane_fast")?,
                    centre: dash("centre")?,
                    centre_fast: dash("centre_fast")?,
                    warning: text("paint", "warning").map_or(dash("centre"), |t| Dash::read(&t))?,
                    warning_fast: text("paint", "warning_fast").map_or(dash("centre_fast"), |t| Dash::read(&t))?,
                    solid: dash("solid")?,
                    double: dash("double")?,
                    double_spacing: number("paint", "double_spacing").unwrap_or(0.0),
                    bus: dash("bus")?,
                    edge: dash("edge")?,
                    edge_motorway: dash("edge_motorway")?,
                    edge_roads: words("edge_roads"),
                    arrow: number("paint", "arrow").unwrap_or(4.0),
                    arrow_fast: number("paint", "arrow_fast").unwrap_or(6.0),
                    stop: text("paint", "stop").map_or(Ok(Dash::PLAIN), |t| Dash::read(&t))?,
                    give_way: text("paint", "give_way").map_or(Ok(Dash::PLAIN), |t| Dash::read(&t))?,
                    give_way_spacing: number("paint", "give_way_spacing").unwrap_or(0.0),
                    hatch: text("paint", "hatch").map_or(Ok(Dash::PLAIN), |t| Dash::read(&t))?,
                    hatch_spacing: number("paint", "hatch_spacing").unwrap_or(3.0),
                    hatch_angle: number("paint", "hatch_angle").unwrap_or(45.0),
                })
            }
        };
        Ok(Profile {
            country: text("profile", "country").unwrap_or_default(),
            name: text("profile", "name").unwrap_or_default(),
            drive_side: text("profile", "drive_side").unwrap_or_default(),
            lane_widths,
            paint,
            shields: sections
                .get("shield")
                .map(|s| {
                    s.iter()
                        .filter(|(k, _)| !k.ends_with("_text"))
                        .filter_map(|(k, v)| {
                            let Value::Text(background) = v else {
                                return None;
                            };
                            let text = text("shield", &format!("{k}_text")).unwrap_or_else(|| "#000000".to_owned());
                            Some((k.clone(), read_colour(background).ok()?, read_colour(&text).ok()?))
                        })
                        .collect()
                })
                .unwrap_or_default(),
        })
    }

    /// A road number shield's background and text colour for a road of this `highway=*` (a link as its road)
    pub fn shield(&self, highway: &str) -> Option<([u8; 4], [u8; 4])> {
        let class = highway.trim_end_matches("_link");
        self.shields
            .iter()
            .find(|(h, _, _)| h == class)
            .map(|(_, b, t)| (*b, *t))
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
