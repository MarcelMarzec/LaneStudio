//! Region profiles: the defaults a region's roads are drawn and routed with, as data files in
//! `engine/data/profiles/` (one per country, `gb.toml` first), never as code. A file is a small part of TOML:
//! `[sections]`, `key = number`, `key = "text"` and `#` comments.
//!
//! So far a profile gives the side traffic keeps to, lane widths by `highway=*` and the paint of the lines between
//! lanes (`[paint]`, step 4a); the rest of what the plan lists (tapers, kerb radii, signs, routing rules) arrives with
//! the phases that use it.
//!
//! Profiles are layered from general to specific (plan step 4c): a file names the one it `extends` (`world`, the
//! default, extends none), and the countries it covers (`countries = "GB IM"`). A country's profile is its file read
//! over its family's over the world's, key by key, so a file holds only what differs from its family.

use crate::json::Json;
use std::sync::OnceLock;

/// The profile files built in, by name
const FILES: &[(&str, &str)] = &[
    ("world", include_str!("../../../../data/profiles/world.toml")),
    ("gb", include_str!("../../../../data/profiles/gb.toml")),
    ("ie", include_str!("../../../../data/profiles/ie.toml")),
    ("europe", include_str!("../../../../data/profiles/europe.toml")),
    ("at", include_str!("../../../../data/profiles/at.toml")),
    ("de", include_str!("../../../../data/profiles/de.toml")),
    ("fr", include_str!("../../../../data/profiles/fr.toml")),
    ("es", include_str!("../../../../data/profiles/es.toml")),
    ("it", include_str!("../../../../data/profiles/it.toml")),
    ("be", include_str!("../../../../data/profiles/be.toml")),
    ("us", include_str!("../../../../data/profiles/us.toml")),
    ("nl", include_str!("../../../../data/profiles/nl.toml")),
];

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
    /// how road numbers are signed (`[shield]`), by the letters a number starts with (`A`, `AP`), the brackets it ends
    /// with (`(M)`), or the road's `highway=*`
    pub shields: Vec<(String, Shield)>,
    /// the files read, from the world's to the country's (`world`, `gb`)
    pub layers: Vec<String>,
    /// where each part's facts come from, by section (`[source]`: `paint = "…"`), the most specific file's
    pub sources: Vec<(String, String)>,
    /// how fast traffic goes in km/h by `highway=*` where no limit is tagged (`[speed]`, a routing guess)
    pub speeds: Vec<(String, f64)>,
    /// the limit each `CC:type` of road or zone sets, as `maxspeed` is tagged (`[maxspeed_type]`)
    pub speed_types: Vec<(String, String)>,
    /// who may use a road where its tags don't say, by `"<highway> <mode>"` (`[access_default]`)
    pub access_defaults: Vec<(String, String)>,
}

/// How a country signs a road's number (`[shield]`: `A = "#00703c"`, with `A_text`, `A_edge` and `A_shape` beside it)
#[derive(Clone, Debug, PartialEq)]
pub struct Shield {
    pub background: [u8; 4],
    pub text: [u8; 4],
    /// the line round it: black round black words, white round any other, unless the profile says
    pub edge: [u8; 4],
    /// `box` (a plate, the default), `hexagon`, `octagon`, or `interstate` and `us` (the United States' shields, with
    /// the number alone in them); the page draws each (modules/lanes/engine/pictures.ts, `SHIELDS`)
    pub shape: String,
}

const WHITE: [u8; 4] = [255; 4];
const BLACK: [u8; 4] = [0, 0, 0, 255];

impl Default for Shield {
    fn default() -> Shield {
        Shield {
            background: WHITE,
            text: BLACK,
            edge: BLACK,
            shape: "box".to_owned(),
        }
    }
}

/// A painted line's look: its width, and its marks and gaps (a gap of 0: continuous), in metres, or where they are
/// negative in CSS pixels, the same size at every zoom ([`Dash::px`])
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

    /// a line sized in CSS pixels, as wide at every zoom; its marks and gaps keep their place on the road, and change
    /// by doubling halfway between two zooms
    pub const fn px(width: f64, mark: f64, gap: f64) -> Dash {
        Dash {
            width: -width,
            mark: -mark,
            gap: -gap,
        }
    }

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
    /// the lines between the two directions (centre, warning and double lines): `centre_colour`, else `colour`
    pub centre_colour: [u8; 4],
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
    /// the roads with an edge line at their kerbs, and its colour (Ireland's are yellow)
    pub edge_roads: Vec<String>,
    pub edge_colour: [u8; 4],
    /// the length of a lane's turn arrow, and on faster roads, in metres
    pub arrow: f64,
    pub arrow_fast: f64,
    /// the line across an approach where traffic stops (at signals or a stop sign), and a give-way line's two
    /// lines with the space between them
    pub stop: Dash,
    pub give_way: Dash,
    pub give_way_spacing: f64,
    /// how many broken lines a give-way line has: two in Great Britain, one in Ireland
    pub give_way_lines: u8,
    /// a give-way line of triangles pointing at the traffic it faces, as Italy's (`give_way_shape = "teeth"`): each
    /// tooth `give_way.width` high on a `give_way.mark` base, `give_way.gap` apart
    pub give_way_teeth: bool,
    /// the stripes hatching a restriction area: each line, the space from one to the next, and their angle in
    /// degrees to the area's long side
    pub hatch: Dash,
    pub hatch_spacing: f64,
    pub hatch_angle: f64,
    /// lines along the kerb where waiting or stopping is banned, as Great Britain's yellow and red lines; `None`
    /// where the country paints none (signs say it), and the restriction is drawn as a faint hint
    pub kerb: Option<KerbPaint>,
    /// how a crossing with signals and no `crossing:markings` is marked (`lines`, or the UK's `dots`, its studs)
    pub signal_crossing: String,
    /// words painted in bus lanes and in the box at a bus stop, where the region paints any
    pub bus_lane_words: Option<String>,
    pub bus_stop_words: Option<String>,
    /// how many 2 m zigzag marks stand on each approach to a crossing's controlled area, where the region has one
    pub crossing_zigzags: Option<u32>,
}

/// The lines along the kerb for a parking restriction (`[paint]` `kerb`, `kerb_spacing`, `kerb_inset`,
/// `no_waiting_colour`, `no_stopping_colour`)
#[derive(Clone, Debug, PartialEq)]
pub struct KerbPaint {
    /// each line
    pub line: Dash,
    /// from one line of a pair to the other, centre to centre, and from the kerb to the nearer line's centre
    pub spacing: f64,
    pub inset: f64,
    pub no_waiting: [u8; 4],
    /// no stopping's colour, where it has lines of its own (London's red routes)
    pub no_stopping: Option<[u8; 4]>,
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

/// A file's sections in the order written, each with its keys in order (a list, not a map: there are few, and a
/// map's code would add to the engine's download)
#[derive(Clone, Debug, Default)]
struct Sections(Vec<(String, Vec<(String, Value)>)>);

impl Sections {
    fn get(&self, name: &str) -> Option<&Vec<(String, Value)>> {
        self.0.iter().find(|(n, _)| n == name).map(|(_, keys)| keys)
    }

    /// a section's keys, added empty where the file has none yet
    fn section(&mut self, name: &str) -> &mut Vec<(String, Value)> {
        let at = match self.0.iter().position(|(n, _)| n == name) {
            Some(at) => at,
            None => {
                self.0.push((name.to_owned(), Vec::new()));
                self.0.len() - 1
            }
        };
        &mut self.0[at].1
    }
}

/// Reads the TOML a profile is written in: sections of `key = value`
fn read(text: &str) -> Result<Sections, String> {
    let mut sections = Sections::default();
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
        // a quoted key (`"671 dual"`) holds a space
        let key = key.trim();
        let key = key.strip_prefix('"').and_then(|k| k.strip_suffix('"')).unwrap_or(key);
        sections.section(&section).push((key.to_owned(), value));
    }
    Ok(sections)
}

/// `over` read on top of `under`: each key of `over` replaces the same key of `under`, or is added
fn layer(under: &mut Sections, over: &Sections) {
    for (name, keys) in &over.0 {
        let section = under.section(name);
        for (key, value) in keys {
            match section.iter_mut().find(|(k, _)| k == key) {
                Some(slot) => slot.1 = value.clone(),
                None => section.push((key.clone(), value.clone())),
            }
        }
    }
}

fn text_of(sections: &Sections, section: &str, key: &str) -> Option<String> {
    sections
        .get(section)
        .and_then(|s| s.iter().find(|(k, _)| k == key))
        .and_then(|(_, v)| match v {
            Value::Text(t) => Some(t.clone()),
            Value::Number(_) => None,
        })
}

/// Every built-in profile, layered: the world's first, then one per file, each for the countries it lists
struct Registry {
    profiles: Vec<Profile>,
    /// each profile's sections as read over its family's, in the same order
    sections: Vec<Sections>,
    /// the index in `profiles` of each country code's profile
    countries: Vec<(String, usize)>,
}

#[inline(never)]
fn registry() -> &'static Registry {
    static REGISTRY: OnceLock<Registry> = OnceLock::new();
    REGISTRY.get_or_init(|| {
        let files: Vec<(&str, Sections)> = FILES
            .iter()
            .map(|(name, text)| {
                let sections = read(text).unwrap_or_else(|e| panic!("profile {name}: {e}"));
                (*name, sections)
            })
            .collect();
        let mut registry = Registry {
            profiles: Vec::new(),
            sections: Vec::new(),
            countries: Vec::new(),
        };
        let file = |name: &str| &files.iter().find(|(n, _)| *n == name).expect("a built-in profile").1;
        for (name, _) in FILES {
            // the chain from this file up to the world's, then read from the world's down
            let mut chain = vec![*name];
            while let Some(parent) = text_of(file(chain[chain.len() - 1]), "profile", "extends") {
                let parent = FILES
                    .iter()
                    .map(|(n, _)| *n)
                    .find(|n| *n == parent)
                    .unwrap_or_else(|| panic!("profile {name} extends `{parent}`, which is not built in"));
                assert!(!chain.contains(&parent), "profile {name} extends itself");
                chain.push(parent);
            }
            let mut sections = Sections::default();
            for name in chain.iter().rev() {
                layer(&mut sections, file(name));
            }
            let mut profile = Profile::from_sections(&sections).unwrap_or_else(|e| panic!("profile {name}: {e}"));
            profile.layers = chain.iter().rev().map(|n| (*n).to_owned()).collect();
            // a section's source is the most specific file's that has one
            profile.sources = sections
                .get("source")
                .map(|s| {
                    s.iter()
                        .filter_map(|(k, v)| match v {
                            Value::Text(t) => Some((k.clone(), t.clone())),
                            Value::Number(_) => None,
                        })
                        .collect()
                })
                .unwrap_or_default();
            let index = registry.profiles.len();
            for country in text_of(file(name), "profile", "countries")
                .unwrap_or_default()
                .split_whitespace()
            {
                registry.countries.push((country.to_ascii_uppercase(), index));
            }
            registry.profiles.push(profile);
            registry.sections.push(sections);
        }
        registry
    })
}

impl Profile {
    /// The profile for a country code (`GB`), or `None` where no file covers it yet
    pub fn for_country(country: &str) -> Option<&'static Profile> {
        Profile::built_in(country)
    }

    /// The built-in profile for a country code, or `None` where no file covers it yet
    pub fn built_in(country: &str) -> Option<&'static Profile> {
        let registry = registry();
        registry
            .countries
            .iter()
            .find(|(c, _)| c.eq_ignore_ascii_case(country))
            .map(|&(_, i)| &registry.profiles[i])
    }

    /// The profile a country's roads are drawn with: its own, or the world default where no file covers it
    pub fn of(country: &str) -> &'static Profile {
        Profile::built_in(country).unwrap_or(&registry().profiles[0])
    }

    /// The world default, the profile every other is read over
    pub fn world() -> &'static Profile {
        &registry().profiles[0]
    }

    /// Every built-in profile: the world default first
    pub fn all() -> &'static [Profile] {
        &registry().profiles
    }

    /// The country codes a built-in profile covers, as its file lists them
    pub fn countries_of(profile: &Profile) -> Vec<String> {
        let registry = registry();
        let Some(index) = registry.profiles.iter().position(|p| std::ptr::eq(p, profile)) else {
            return Vec::new();
        };
        registry
            .countries
            .iter()
            .filter(|(_, i)| *i == index)
            .map(|(c, _)| c.clone())
            .collect()
    }

    /// A country's profile as JSON for the Region rules pane: `layers`, `countries`, and `sections` with every key
    /// and value as read over its family's (the world default's where no file covers the country)
    pub fn rules_json(country: &str) -> String {
        let registry = registry();
        let index = registry
            .countries
            .iter()
            .find(|(c, _)| c.eq_ignore_ascii_case(country))
            .map_or(0, |&(_, i)| i);
        let profile = &registry.profiles[index];
        let words = |w: Vec<String>| Json::Arr(w.into_iter().map(Json::Str).collect());
        let sections = registry.sections[index]
            .0
            .iter()
            .map(|(name, keys)| {
                let keys = keys
                    .iter()
                    .map(|(k, v)| {
                        let v = match v {
                            Value::Number(n) => Json::Num(*n),
                            Value::Text(t) => Json::Str(t.clone()),
                        };
                        (k.clone(), v)
                    })
                    .collect();
                (name.clone(), Json::Obj(keys))
            })
            .collect();
        Json::Obj(vec![
            ("layers".to_owned(), words(profile.layers.clone())),
            ("countries".to_owned(), words(Profile::countries_of(profile))),
            ("sections".to_owned(), Json::Obj(sections)),
        ])
        .to_string()
    }

    /// The source a profile gives for one of its parts (`paint`, `lane_width`…)
    pub fn source(&self, part: &str) -> Option<&str> {
        self.sources.iter().find(|(k, _)| k == part).map(|(_, v)| v.as_str())
    }

    /// One profile file on its own, with no family under it
    pub fn from_toml(text: &str) -> Result<Profile, String> {
        Profile::from_sections(&read(text)?)
    }

    fn from_sections(sections: &Sections) -> Result<Profile, String> {
        let text = |section: &str, key: &str| text_of(sections, section, key);
        let numbers = |section: &str| -> Vec<(String, f64)> {
            sections
                .get(section)
                .map(|s| {
                    s.iter()
                        .filter_map(|(k, v)| match v {
                            Value::Number(n) => Some((k.clone(), *n)),
                            Value::Text(_) => None,
                        })
                        .collect()
                })
                .unwrap_or_default()
        };
        let texts = |section: &str| -> Vec<(String, String)> {
            sections
                .get(section)
                .map(|s| {
                    s.iter()
                        .filter_map(|(k, v)| match v {
                            Value::Text(t) => Some((k.clone(), t.clone())),
                            Value::Number(_) => None,
                        })
                        .collect()
                })
                .unwrap_or_default()
        };
        let lane_widths = numbers("lane_width");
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
                let colour = read_colour(&text("paint", "colour").unwrap_or_else(|| "#ffffff".to_owned()))?;
                Some(Paint {
                    colour,
                    centre_colour: text("paint", "centre_colour").map_or(Ok(colour), |t| read_colour(&t))?,
                    fast_over_kmh: number("paint", "fast_over_kmh")
                        .or_else(|| number("paint", "fast_over_mph").map(|mph| mph * 1.609_344))
                        .unwrap_or(f64::INFINITY),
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
                    edge_colour: text("paint", "edge_colour").map_or(Ok(colour), |t| read_colour(&t))?,
                    arrow: number("paint", "arrow").unwrap_or(4.0),
                    arrow_fast: number("paint", "arrow_fast").unwrap_or(6.0),
                    stop: text("paint", "stop").map_or(Ok(Dash::PLAIN), |t| Dash::read(&t))?,
                    give_way: text("paint", "give_way").map_or(Ok(Dash::PLAIN), |t| Dash::read(&t))?,
                    give_way_spacing: number("paint", "give_way_spacing").unwrap_or(0.0),
                    give_way_lines: number("paint", "give_way_lines").map_or(2, |n| n.clamp(1.0, 2.0) as u8),
                    give_way_teeth: text("paint", "give_way_shape").as_deref() == Some("teeth"),
                    hatch: text("paint", "hatch").map_or(Ok(Dash::PLAIN), |t| Dash::read(&t))?,
                    hatch_spacing: number("paint", "hatch_spacing").unwrap_or(3.0),
                    hatch_angle: number("paint", "hatch_angle").unwrap_or(45.0),
                    signal_crossing: text("paint", "signal_crossing").unwrap_or_else(|| "lines".to_owned()),
                    bus_lane_words: text("paint", "bus_lane_words"),
                    bus_stop_words: text("paint", "bus_stop_words"),
                    crossing_zigzags: number("paint", "crossing_zigzags").map(|n| n.clamp(0.0, 20.0) as u32),
                    kerb: match text("paint", "kerb") {
                        None => None,
                        Some(t) => Some(KerbPaint {
                            line: Dash::read(&t)?,
                            spacing: number("paint", "kerb_spacing").unwrap_or(0.1),
                            inset: number("paint", "kerb_inset").unwrap_or(0.2),
                            no_waiting: read_colour(
                                &text("paint", "no_waiting_colour").unwrap_or_else(|| "#f2c500".to_owned()),
                            )?,
                            no_stopping: text("paint", "no_stopping_colour")
                                .map(|c| read_colour(&c))
                                .transpose()?,
                        }),
                    },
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
                        .filter(|(k, _)| !["_text", "_edge", "_shape"].iter().any(|part| k.ends_with(part)))
                        .map(|(k, v)| {
                            let Value::Text(background) = v else {
                                return Err(format!("[shield] {k} is not a colour"));
                            };
                            let part = |name: &str| text("shield", &format!("{k}_{name}"));
                            let words = part("text").map_or(Ok(BLACK), |t| read_colour(&t))?;
                            let edge = if words == BLACK { BLACK } else { WHITE };
                            let shield = Shield {
                                background: read_colour(background)?,
                                text: words,
                                edge: part("edge").map_or(Ok(edge), |t| read_colour(&t))?,
                                shape: part("shape").unwrap_or_else(|| "box".to_owned()),
                            };
                            Ok((k.clone(), shield))
                        })
                        .collect::<Result<Vec<_>, String>>()
                })
                .transpose()?
                .unwrap_or_default(),
            layers: Vec::new(),
            sources: Vec::new(),
            speeds: numbers("speed"),
            access_defaults: texts("access_default"),
            speed_types: sections
                .get("maxspeed_type")
                .map(|s| {
                    s.iter()
                        .map(|(k, v)| {
                            let v = match v {
                                Value::Text(t) => t.clone(),
                                Value::Number(n) => n.to_string(),
                            };
                            (k.clone(), v)
                        })
                        .collect()
                })
                .unwrap_or_default(),
        })
    }

    /// How fast the router guesses traffic goes on a road of this `highway=*` with no limit tagged, in km/h
    pub fn speed(&self, highway: &str) -> Option<f64> {
        self.speeds.iter().find(|(h, _)| h == highway).map(|(_, s)| *s)
    }

    /// The limit a `CC:type` (`GB:nsl_single`, `DE:urban`) sets, as `maxspeed` is tagged (`60 mph`, `50`, `walk`)
    pub fn speed_type(&self, kind: &str) -> Option<&str> {
        self.speed_types
            .iter()
            .find(|(k, _)| k == kind)
            .map(|(_, v)| v.as_str())
    }

    /// Who of `mode` may use a road of this `highway=*` where its tags don't say, by the region's defaults
    pub fn access_default(&self, highway: &str, mode: &str) -> Option<&str> {
        let class = highway.trim_end_matches("_link");
        self.access_defaults
            .iter()
            .find(|(k, _)| k.split_once(' ') == Some((class, mode)))
            .map(|(_, v)| v.as_str())
    }

    /// How a road's number is signed: by the brackets it ends with (`A1(M)`: `(M)`), else the letters it starts with
    /// (`A46`: `A`), else the road's `highway=*` (a link as its road); black on white where the profile has none of them
    pub fn shield(&self, highway: &str, number: &str) -> Shield {
        let ending = number.find('(').map_or("", |at| &number[at..]);
        let letters = number
            .find(|c: char| !c.is_ascii_alphabetic())
            .map_or(number, |at| &number[..at]);
        let class = highway.trim_end_matches("_link");
        [ending, letters, class]
            .iter()
            .filter(|key| !key.is_empty())
            .find_map(|key| self.shields.iter().find(|(k, _)| k == key))
            .map(|(_, shield)| shield.clone())
            .unwrap_or_default()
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
        assert!(Profile::for_country("ZZ").is_none());
        assert_eq!(gb.layers, ["world", "gb"]);
        assert!(gb.source("paint").unwrap().contains("Traffic Signs Manual"));
    }

    #[test]
    fn a_country_with_no_file_is_drawn_with_the_world_default() {
        assert!(std::ptr::eq(Profile::of("ZZ"), Profile::world()));
        assert!(std::ptr::eq(Profile::of("im"), Profile::built_in("GB").unwrap()));
        assert_eq!(Profile::countries_of(Profile::of("GB")), ["GB", "IM", "JE", "GG"]);
    }

    #[test]
    fn a_file_is_read_over_the_one_it_extends() {
        let mut under = read("[paint]\nlane = \"0.1 1 5\"\ncentre = \"0.1 2 4\"").unwrap();
        layer(
            &mut under,
            &read("[paint]\nlane = \"0.12 3 9\"\n[shield]\nmotorway = \"#0000ff\"").unwrap(),
        );
        assert_eq!(text_of(&under, "paint", "lane").as_deref(), Some("0.12 3 9"));
        assert_eq!(text_of(&under, "paint", "centre").as_deref(), Some("0.1 2 4"));
        assert_eq!(text_of(&under, "shield", "motorway").as_deref(), Some("#0000ff"));
    }

    #[test]
    fn road_numbers_are_signed_as_each_country_signs_them() {
        let (blue, green, yellow) = ([0x1d, 0x5c, 0xa8, 255], [0, 0x70, 0x3c, 255], [0xff, 0xd2, 0, 255]);
        let red = [0xc8, 0x10, 0x2e, 255];
        let look = |country: &str, highway: &str, number: &str| {
            let s = Profile::of(country).shield(highway, number);
            (s.background, s.text, s.edge, s.shape)
        };
        let plate = |background, text, edge| (background, text, edge, "box".to_owned());
        // Great Britain: by the number's letter, whatever the road is mapped as
        assert_eq!(look("GB", "motorway", "M1"), plate(blue, WHITE, WHITE));
        assert_eq!(look("GB", "motorway", "A1(M)"), plate(blue, WHITE, WHITE));
        assert_eq!(look("GB", "trunk", "A46"), plate(green, yellow, WHITE));
        assert_eq!(look("GB", "primary", "A15"), plate(green, yellow, WHITE));
        assert_eq!(look("GB", "secondary", "B1188"), plate(WHITE, BLACK, BLACK));
        // the default is the same look by the road's class, for countries with no colours of their own
        assert_eq!(look("ZZ", "motorway_link", "A2"), plate(blue, WHITE, WHITE));
        assert_eq!(look("ZZ", "primary", "12"), plate(green, yellow, WHITE));
        assert_eq!(look("ZZ", "secondary", "120"), plate(WHITE, BLACK, BLACK));
        assert_eq!(
            look("DE", "motorway", "A 3"),
            (blue, WHITE, WHITE, "hexagon".to_owned())
        );
        assert_eq!(look("DE", "primary", "B 9"), plate(yellow, BLACK, BLACK));
        assert_eq!(look("IT", "motorway", "A1").3, "octagon");
        assert_eq!(look("IT", "tertiary", "SP12"), plate(blue, WHITE, WHITE));
        assert_eq!(look("FR", "motorway", "A 7"), plate(red, WHITE, WHITE));
        assert_eq!(look("FR", "secondary", "D 906"), plate(yellow, BLACK, BLACK));
        assert_eq!(look("NL", "motorway", "A2"), plate(red, WHITE, WHITE));
        assert_eq!(look("NL", "secondary", "N201"), plate(yellow, BLACK, BLACK));
        assert_eq!(look("US", "motorway", "I 80").3, "interstate");
        assert_eq!(look("US", "primary", "US 101").3, "us");
        assert_eq!(look("US", "primary", "CA 1"), plate(WHITE, BLACK, BLACK));
        // Spain: the letters it is sure of, the rest plain
        assert_eq!(look("ES", "motorway", "AP-7"), plate(blue, WHITE, WHITE));
        assert_eq!(look("ES", "primary", "M-501"), plate(WHITE, BLACK, BLACK));
    }

    #[test]
    fn belgiums_profile_loads_with_its_own_lines() {
        let be = Profile::of("BE");
        assert_eq!(be.layers, ["world", "europe", "be"]);
        assert_eq!(be.drive_side.as_str(), "right");
        let paint = be.paint.as_ref().unwrap();
        assert_eq!((paint.lane.width, paint.lane.mark, paint.lane.gap), (0.15, 2.5, 10.0));
        assert_eq!(paint.lane_fast.width, 0.2);
        assert!(paint.give_way_teeth);
        assert_eq!(
            (paint.give_way.width, paint.give_way.mark, paint.give_way.gap),
            (0.7, 0.5, 0.7)
        );
        assert_eq!((paint.hatch.width, paint.hatch_spacing), (0.4, 1.0));
    }

    #[test]
    fn irelands_profile_loads_with_its_own_lines() {
        let ie = Profile::of("IE");
        assert_eq!((ie.country.as_str(), ie.drive_side.as_str()), ("IE", "left"));
        assert_eq!(ie.layers, ["world", "ie"]);
        assert_eq!(ie.lane_width("motorway"), Some(3.5));
        assert_eq!(ie.lane_width("residential"), None);
        let paint = ie.paint.as_ref().unwrap();
        assert!((paint.fast_over_kmh - 80.0).abs() < 1e-9);
        assert_eq!(paint.give_way_lines, 1);
        assert_eq!(paint.edge_colour, [0xff, 0xd2, 0x00, 255]);
        assert_eq!(paint.centre_fast.mark, 3.0);
        assert_eq!(paint.centre_fast.gap, 9.0);
        assert!(ie.source("paint").unwrap().contains("chapter 7"));
        assert_eq!(ie.shield("trunk", "N4").text, [0xff, 0xd2, 0x00, 255]);
    }

    #[test]
    fn every_built_in_profile_loads_with_a_source_for_each_part() {
        for profile in Profile::all() {
            for part in ["drive_side", "lane_width", "paint"] {
                assert!(
                    profile.source(part).is_some(),
                    "{} has no source for {part}",
                    profile.name
                );
            }
            // a country's file (a family's covers none)
            if !Profile::countries_of(profile).is_empty() {
                assert!(
                    ["left", "right"].contains(&profile.drive_side.as_str()),
                    "{}",
                    profile.name
                );
                // a country with no paint of its own yet says why in its source
                assert!(
                    profile.paint.is_some() || profile.source("paint").is_some_and(|s| s.starts_with("None")),
                    "{} has no paint",
                    profile.name
                );
                assert!(!profile.country.is_empty(), "{} names no country", profile.name);
            }
            if let Some(paint) = &profile.paint {
                for dash in [
                    paint.lane,
                    paint.centre,
                    paint.stop,
                    paint.give_way,
                    paint.bus,
                    paint.edge,
                ] {
                    assert!(
                        dash.width > 0.0 && dash.width < 1.0 && dash.mark >= 0.0,
                        "{}: {dash:?}",
                        profile.name
                    );
                }
            }
        }
    }

    #[test]
    fn each_eu_country_reads_over_continental_europe() {
        for (code, give_way_gap) in [
            ("AT", 0.3),
            ("BE", 0.7),
            ("DE", 0.25),
            ("FR", 0.5),
            ("ES", 0.4),
            ("IT", 0.25),
        ] {
            let p = Profile::of(code);
            assert_eq!(p.country, code);
            assert_eq!(p.layers, ["world", "europe", &code.to_ascii_lowercase()]);
            assert_eq!(p.drive_side, "right");
            let paint = p.paint.as_ref().unwrap();
            assert_eq!(paint.colour, [255, 255, 255, 255]);
            assert_eq!((paint.give_way_lines, paint.give_way.gap), (1, give_way_gap));
            assert!(paint.stop.width >= 0.4);
        }
        assert_eq!(Profile::of("DE").lane_width("motorway"), Some(3.75));
        assert_eq!(Profile::of("DE").paint.as_ref().unwrap().lane_fast.gap, 12.0);
    }

    #[test]
    fn each_countrys_sign_table_loads() {
        let registry = registry();
        let mut tables = 0;
        for (profile, sections) in registry.profiles.iter().zip(&registry.sections) {
            let Some(signs) = sections.get("sign") else {
                continue;
            };
            tables += 1;
            for (code, value) in signs {
                let Value::Text(text) = value else {
                    panic!("{}: sign {code} is not text", profile.name);
                };
                let parts: Vec<&str> = text.split('|').map(str::trim).collect();
                assert_eq!(
                    parts.len(),
                    3,
                    "{}: sign {code} is not `name | tags | unit`",
                    profile.name
                );
                assert!(!parts[0].is_empty(), "{}: sign {code} has no name", profile.name);
                for tag in parts[1].split(" + ") {
                    let (key, value) = tag
                        .split_once('=')
                        .unwrap_or_else(|| panic!("{}: {code}: `{tag}`", profile.name));
                    assert!(
                        !key.trim().is_empty() && !value.trim().is_empty(),
                        "{}: {code}: `{tag}`",
                        profile.name
                    );
                }
                // a sign with a number on it gives its unit
                if parts[1].contains("=N") {
                    assert!(
                        !parts[2].is_empty(),
                        "{}: sign {code} has a number but no unit",
                        profile.name
                    );
                }
            }
        }
        assert!(tables >= 3);
        // the UK's, from the plan's table: 622.1A writes the gross weight rating of goods vehicles
        let gb = &registry.sections[registry.profiles.iter().position(|p| p.country == "GB").unwrap()];
        let goods = gb.get("sign").unwrap().iter().find(|(k, _)| k == "622.1A").unwrap();
        assert!(matches!(&goods.1, Value::Text(t) if t.contains("maxweightrating:hgv=N")));
    }

    #[test]
    fn a_profile_that_does_not_read_says_where() {
        assert_eq!(
            Profile::from_toml("[lane_width]\nmotorway = wide").unwrap_err(),
            "line 2: `wide` is not a number"
        );
    }
}
