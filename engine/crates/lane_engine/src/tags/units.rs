//! Numbers with units, for every key the wiki gives units for (wiki: Map features/Units, Key:maxspeed,
//! Key:maxweight, Key:maxheight, read 17 December 2026).
//!
//! A value is a number, then a space and a unit, or no unit for the key's default (`maxweight=3.5` is tonnes,
//! `maxspeed=50` km/h, `width=3` metres); lengths may be feet and inches written `14'6"`, with no spaces. Words such as
//! `none`, `default` or `GB:nsl_single` are read as words. Spellings the wiki doesn't list (`kph`, `lb`, `ft`, a
//! comma for the decimal point, `14' 6"`) are read, and reported, and [`format`] writes them as the wiki does
//! without changing what they mean. Digits are kept as written (`maxheight=4.30` stays `4.30`).

use super::keys::{Key, Part};
use super::lists::{split_lanes, split_list};
use crate::json::Json;

/// What a value measures; each has the unit a number without one is in
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Quantity {
    /// lengths, widths and heights, in metres
    Length,
    /// distances over land, in kilometres
    Distance,
    /// speeds, in km/h
    Speed,
    /// weights, in tonnes
    Weight,
    /// durations, in minutes
    Duration,
    /// small lengths such as a railway's gauge, in millimetres
    Gauge,
    Voltage,
    Frequency,
    Power,
    Volume,
    FlowRate,
    Pressure,
    /// slopes, in percent (`up` and `down` are words)
    Incline,
    /// whole numbers, as `wheels` and `occupants` in a condition
    Count,
}

impl Quantity {
    pub fn as_str(self) -> &'static str {
        match self {
            Quantity::Length => "length",
            Quantity::Distance => "distance",
            Quantity::Speed => "speed",
            Quantity::Weight => "weight",
            Quantity::Duration => "duration",
            Quantity::Gauge => "gauge",
            Quantity::Voltage => "voltage",
            Quantity::Frequency => "frequency",
            Quantity::Power => "power",
            Quantity::Volume => "volume",
            Quantity::FlowRate => "flow_rate",
            Quantity::Pressure => "pressure",
            Quantity::Incline => "incline",
            Quantity::Count => "count",
        }
    }

    /// The unit a number without one is in, as the wiki writes it
    pub fn default_unit(self) -> &'static str {
        match self {
            Quantity::Length => "m",
            Quantity::Distance => "km",
            Quantity::Speed => "km/h",
            Quantity::Weight => "t",
            Quantity::Duration => "minutes",
            Quantity::Gauge => "mm",
            Quantity::Voltage => "V",
            Quantity::Frequency => "Hz",
            Quantity::Power => "W",
            Quantity::Volume => "m³",
            Quantity::FlowRate => "m³/s",
            Quantity::Pressure => "bar",
            Quantity::Incline => "%",
            Quantity::Count => "",
        }
    }
}

/// A unit: its symbol as the wiki writes it, and how many of the quantity's base unit one of it is
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Unit {
    pub symbol: &'static str,
    pub factor: f64,
}

const FOOT: f64 = 0.3048;
const INCH: f64 = 0.0254;

/// Units as the wiki lists them, per quantity, in its base unit: metres, km/h, tonnes, minutes, millimetres, volts,
/// hertz, watts, cubic metres, cubic metres a second, bar and percent
fn units(q: Quantity) -> &'static [Unit] {
    match q {
        Quantity::Length | Quantity::Distance => &[
            Unit {
                symbol: "m",
                factor: 1.0,
            },
            Unit {
                symbol: "km",
                factor: 1000.0,
            },
            Unit {
                symbol: "mi",
                factor: 1609.344,
            },
            Unit {
                symbol: "nmi",
                factor: 1852.0,
            },
            Unit {
                symbol: "yd",
                factor: 0.9144,
            },
        ],
        Quantity::Speed => &[
            Unit {
                symbol: "km/h",
                factor: 1.0,
            },
            Unit {
                symbol: "mph",
                factor: 1.609344,
            },
            Unit {
                symbol: "knots",
                factor: 1.852,
            },
        ],
        Quantity::Weight => &[
            Unit {
                symbol: "t",
                factor: 1.0,
            },
            Unit {
                symbol: "kg",
                factor: 0.001,
            },
            Unit {
                symbol: "st",
                factor: 0.907_184_74,
            },
            Unit {
                symbol: "lt",
                factor: 1.016_046_908_8,
            },
            Unit {
                symbol: "lbs",
                factor: 0.000_453_592_37,
            },
            Unit {
                symbol: "cwt",
                factor: 0.050_802_345_44,
            },
        ],
        Quantity::Duration => &[
            Unit {
                symbol: "seconds",
                factor: 1.0 / 60.0,
            },
            Unit {
                symbol: "minutes",
                factor: 1.0,
            },
            Unit {
                symbol: "hours",
                factor: 60.0,
            },
            Unit {
                symbol: "days",
                factor: 1440.0,
            },
            Unit {
                symbol: "weeks",
                factor: 10080.0,
            },
        ],
        Quantity::Gauge => &[Unit {
            symbol: "mm",
            factor: 1.0,
        }],
        Quantity::Voltage => &[Unit {
            symbol: "V",
            factor: 1.0,
        }],
        Quantity::Frequency => &[
            Unit {
                symbol: "Hz",
                factor: 1.0,
            },
            Unit {
                symbol: "kHz",
                factor: 1e3,
            },
            Unit {
                symbol: "MHz",
                factor: 1e6,
            },
        ],
        Quantity::Power => &[
            Unit {
                symbol: "W",
                factor: 1.0,
            },
            Unit {
                symbol: "kW",
                factor: 1e3,
            },
            Unit {
                symbol: "MW",
                factor: 1e6,
            },
            Unit {
                symbol: "GW",
                factor: 1e9,
            },
        ],
        Quantity::Volume => &[
            Unit {
                symbol: "m³",
                factor: 1.0,
            },
            Unit {
                symbol: "l",
                factor: 0.001,
            },
        ],
        Quantity::FlowRate => &[
            Unit {
                symbol: "m³/s",
                factor: 1.0,
            },
            Unit {
                symbol: "m³/h",
                factor: 1.0 / 3600.0,
            },
            Unit {
                symbol: "l/min",
                factor: 0.001 / 60.0,
            },
        ],
        Quantity::Pressure => &[Unit {
            symbol: "bar",
            factor: 1.0,
        }],
        Quantity::Incline => &[
            Unit {
                symbol: "%",
                factor: 1.0,
            },
            Unit {
                symbol: "‰",
                factor: 0.1,
            },
            Unit {
                symbol: "°",
                factor: f64::NAN,
            },
        ],
        Quantity::Count => &[],
    }
}

/// Spellings the wiki doesn't list but mappers write, and the unit each means
fn aliases(q: Quantity) -> &'static [(&'static str, &'static str, f64)] {
    match q {
        Quantity::Length | Quantity::Distance => &[
            ("cm", "m", 0.01),
            ("mm", "m", 0.001),
            ("ft", "'", FOOT),
            ("feet", "'", FOOT),
            ("foot", "'", FOOT),
            ("in", "\"", INCH),
            ("inches", "\"", INCH),
            ("miles", "mi", 1609.344),
            ("metres", "m", 1.0),
            ("meters", "m", 1.0),
        ],
        Quantity::Speed => &[
            ("kph", "km/h", 1.0),
            ("kmh", "km/h", 1.0),
            ("km/hr", "km/h", 1.0),
            ("knot", "knots", 1.852),
        ],
        Quantity::Weight => &[
            ("lb", "lbs", 0.000_453_592_37),
            ("tons", "st", 0.907_184_74),
            ("tonnes", "t", 1.0),
            ("kgs", "kg", 0.001),
        ],
        Quantity::Duration => &[
            ("second", "seconds", 1.0 / 60.0),
            ("s", "seconds", 1.0 / 60.0),
            ("sec", "seconds", 1.0 / 60.0),
            ("minute", "minutes", 1.0),
            ("min", "minutes", 1.0),
            ("mins", "minutes", 1.0),
            ("hour", "hours", 60.0),
            ("h", "hours", 60.0),
            ("hr", "hours", 60.0),
            ("day", "days", 1440.0),
            ("week", "weeks", 10080.0),
        ],
        Quantity::Gauge => &[("m", "mm", 1000.0)],
        Quantity::Voltage => &[("kV", "V", 1000.0), ("v", "V", 1.0)],
        Quantity::Volume => &[("L", "l", 0.001), ("m3", "m³", 1.0)],
        _ => &[],
    }
}

/// Singular spellings the wiki itself writes in its examples (`maxstay=1 hour`), read as documented
const SINGULAR_DURATIONS: &[(&str, &str)] = &[
    ("second", "seconds"),
    ("minute", "minutes"),
    ("hour", "hours"),
    ("day", "days"),
    ("week", "weeks"),
];

/// Which quantity a key's value is, by the key grammar: `maxweight:hgv:conditional` is a weight, `cycleway:left:width`
/// a length, `width:lanes` a length per lane
pub fn quantity_of(key: &str) -> Option<Quantity> {
    let key = Key::parse(key);
    let named = |name: &str| -> Option<Quantity> {
        Some(match name {
            "width" | "est_width" | "height" | "min_height" | "length" | "maxheight" | "maxwidth" | "maxlength"
            | "maxdraught" | "draught" | "depth" | "ele" | "kerb_height" => Quantity::Length,
            "distance" => Quantity::Distance,
            "maxspeed" | "minspeed" => Quantity::Speed,
            "maxweight" | "maxweightrating" | "maxaxleload" | "maxbogieweight" | "maxunladenweight" => Quantity::Weight,
            "duration" | "maxstay" | "interval" => Quantity::Duration,
            "gauge" => Quantity::Gauge,
            "voltage" => Quantity::Voltage,
            "frequency" => Quantity::Frequency,
            "volume" => Quantity::Volume,
            "flow_rate" => Quantity::FlowRate,
            "pressure" => Quantity::Pressure,
            "incline" => Quantity::Incline,
            _ => return None,
        })
    };
    // a subkey names the quantity where it is one (`cycleway:width`, `kerb:height`, `seamark:…:height`); otherwise the
    // base key does (`maxheight:physical`, `maxspeed:advisory`)
    let last_other = key.parts.iter().rev().find_map(|p| match p {
        Part::Other(o) => Some(o.as_str()),
        _ => None,
    });
    match last_other.and_then(named) {
        Some(q) if !matches!(q, Quantity::Speed | Quantity::Weight) => Some(q),
        _ => named(&key.base),
    }
}

/// Words a key documents as values in place of a number
fn known_words(key: &str) -> &'static [&'static str] {
    match Key::parse(key).base.as_str() {
        "maxspeed" => &["none", "signals", "walk", "variable"],
        "maxheight" | "maxwidth" | "maxlength" => &[
            "default",
            "below_default",
            "no_indications",
            "no_sign",
            "none",
            "unsigned",
        ],
        "maxweight" | "maxweightrating" | "maxaxleload" | "maxunladenweight" => &["none", "unsigned"],
        "maxstay" => &["no", "unlimited"],
        "incline" => &["up", "down"],
        _ => &[],
    }
}

/// Something written other than as the wiki writes it; [`format`] fixes each without changing the meaning
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Problem {
    /// a comma for the decimal point (`4,4`)
    CommaDecimal,
    /// no space between the number and its unit (`3m`, `30mph`)
    NoSpace,
    /// a space inside feet and inches (`14' 6"`)
    SpacedFeetInches,
    /// a spelling the wiki doesn't list, with the unit it means (`kph` for `km/h`)
    Alias { written: String, unit: String },
    /// a unit the key's quantity doesn't have
    UnknownUnit(String),
    /// a word the key doesn't document
    UnknownWord(String),
    /// `ele` and `depth` are in metres only
    MetresOnly,
    /// not a number, a unit or a word
    Unreadable,
}

impl Problem {
    pub fn code(&self) -> &'static str {
        match self {
            Problem::CommaDecimal => "comma_decimal",
            Problem::NoSpace => "no_space",
            Problem::SpacedFeetInches => "spaced_feet_inches",
            Problem::Alias { .. } => "alias",
            Problem::UnknownUnit(_) => "unknown_unit",
            Problem::UnknownWord(_) => "unknown_word",
            Problem::MetresOnly => "metres_only",
            Problem::Unreadable => "unreadable",
        }
    }
}

/// A value read: a number in a unit, a word, or nothing readable
#[derive(Clone, Debug, PartialEq)]
pub enum Reading {
    Number {
        /// in the quantity's default unit: metres, km/h, tonnes, minutes…
        value: f64,
        /// the digits as written, with a decimal point (`4.30`)
        digits: String,
        /// the unit's symbol as the wiki writes it, `""` when none was written, `'"` for feet and inches
        unit: String,
        /// feet and inches, as written, for `14'6"`
        feet_inches: Option<(String, String)>,
    },
    Word(String),
    Unreadable,
}

#[derive(Clone, Debug, PartialEq)]
pub struct Value {
    pub quantity: Quantity,
    pub reading: Reading,
    pub problems: Vec<Problem>,
}

/// The number at the start of `s` (digits with a `.` or `,` decimal mark, a sign for an incline), and the rest
fn number_prefix(s: &str, signed: bool) -> Option<(String, bool, &str)> {
    let b = s.as_bytes();
    let mut i = 0;
    if signed && i < b.len() && b[i] == b'-' {
        i += 1;
    }
    let start_digits = i;
    while i < b.len() && b[i].is_ascii_digit() {
        i += 1;
    }
    let mut comma = false;
    if i < b.len() && (b[i] == b'.' || b[i] == b',') && b.get(i + 1).is_some_and(u8::is_ascii_digit) {
        comma = b[i] == b',';
        i += 1;
        while i < b.len() && b[i].is_ascii_digit() {
            i += 1;
        }
    }
    if i == start_digits {
        return None;
    }
    Some((s[..i].replace(',', "."), comma, &s[i..]))
}

/// Feet and inches: `14'6"`, `12'`, with ′ and ″ read as ' and "; spaces reported
fn feet_inches(s: &str) -> Option<(String, String, bool)> {
    let s = s.replace(['′', '’'], "'").replace(['″', '”'], "\"");
    let (feet, rest) = s.split_once('\'')?;
    let feet = feet.trim_end();
    if feet.is_empty() || !feet.bytes().all(|c| c.is_ascii_digit() || c == b'.') {
        return None;
    }
    let spaced_feet = feet.len() != s.split_once('\'')?.0.len();
    let rest_trim = rest.trim_start();
    let spaced = spaced_feet || (rest_trim.len() != rest.len() && !rest_trim.is_empty());
    if rest_trim.is_empty() {
        return Some((feet.to_owned(), String::new(), spaced_feet));
    }
    let inches = rest_trim.strip_suffix('"')?.trim_end();
    if inches.is_empty() || !inches.bytes().all(|c| c.is_ascii_digit() || c == b'.') {
        return None;
    }
    let spaced = spaced || inches.len() != rest_trim.strip_suffix('"')?.len();
    Some((feet.to_owned(), inches.to_owned(), spaced))
}

/// Reads one value of a quantity; `words` are the words the key documents
pub fn parse_quantity(quantity: Quantity, value: &str, words: &[&str]) -> Value {
    let mut problems = Vec::new();
    let s = value.trim();
    let done = |reading, problems| Value {
        quantity,
        reading,
        problems,
    };

    if matches!(quantity, Quantity::Length | Quantity::Distance)
        && let Some((feet, inches, spaced)) = feet_inches(s)
    {
        if spaced {
            problems.push(Problem::SpacedFeetInches);
        }
        let metres = feet.parse::<f64>().unwrap_or(f64::NAN) * FOOT
            + if inches.is_empty() {
                0.0
            } else {
                inches.parse::<f64>().unwrap_or(f64::NAN) * INCH
            };
        let reading = Reading::Number {
            value: if quantity == Quantity::Distance {
                metres / 1000.0
            } else {
                metres
            },
            digits: feet.clone(),
            unit: "'\"".into(),
            feet_inches: Some((feet, inches)),
        };
        return done(reading, problems);
    }

    // a duration as hh:mm or hh:mm:ss, or in ISO 8601 (PT35M, P1D)
    if quantity == Quantity::Duration
        && let Some(minutes) = clock_duration(s).or_else(|| iso_duration(s))
    {
        let reading = Reading::Number {
            value: minutes,
            digits: s.to_owned(),
            unit: s.to_owned(),
            feet_inches: None,
        };
        return done(reading, problems);
    }

    let Some((digits, comma, rest)) = number_prefix(s, quantity == Quantity::Incline) else {
        if !s.is_empty()
            && s.chars()
                .all(|c| c.is_ascii_alphanumeric() || c == '_' || c == ':' || c == '-')
        {
            if !words.contains(&s) && !s.contains(':') {
                problems.push(Problem::UnknownWord(s.to_owned()));
            }
            return done(Reading::Word(s.to_owned()), problems);
        }
        problems.push(Problem::Unreadable);
        return done(Reading::Unreadable, problems);
    };
    if comma {
        problems.push(Problem::CommaDecimal);
    }
    let n: f64 = digits.parse().unwrap_or(f64::NAN);
    let written_unit = rest.trim_start();
    if written_unit.is_empty() {
        return done(
            Reading::Number {
                value: n,
                digits,
                unit: String::new(),
                feet_inches: None,
            },
            problems,
        );
    }
    if written_unit.len() == rest.len() && !matches!(written_unit, "%" | "‰" | "°") {
        problems.push(Problem::NoSpace);
    }
    let base = |factor: f64| -> f64 {
        if quantity == Quantity::Distance {
            n * factor / 1000.0
        } else {
            n * factor
        }
    };
    let singular = (quantity == Quantity::Duration)
        .then(|| {
            SINGULAR_DURATIONS
                .iter()
                .find(|(s, _)| *s == written_unit && n == 1.0)
                .map(|(_, p)| *p)
        })
        .flatten();
    let symbol = singular.unwrap_or(written_unit);
    if let Some(unit) = units(quantity).iter().find(|u| u.symbol == symbol) {
        let value = if unit.symbol == "°" {
            (n.to_radians()).tan() * 100.0
        } else {
            base(unit.factor)
        };
        return done(
            Reading::Number {
                value,
                digits,
                unit: written_unit.to_owned(),
                feet_inches: None,
            },
            problems,
        );
    }
    if let Some((written, unit, factor)) = aliases(quantity).iter().find(|(a, _, _)| *a == written_unit) {
        problems.push(Problem::Alias {
            written: (*written).to_owned(),
            unit: (*unit).to_owned(),
        });
        return done(
            Reading::Number {
                value: base(*factor),
                digits,
                unit: written_unit.to_owned(),
                feet_inches: None,
            },
            problems,
        );
    }
    problems.push(Problem::UnknownUnit(written_unit.to_owned()));
    done(
        Reading::Number {
            value: f64::NAN,
            digits,
            unit: written_unit.to_owned(),
            feet_inches: None,
        },
        problems,
    )
}

/// `1:30` or `1:30:00` as minutes
fn clock_duration(s: &str) -> Option<f64> {
    let parts: Vec<&str> = s.split(':').collect();
    if !(2..=3).contains(&parts.len())
        || parts
            .iter()
            .any(|p| p.is_empty() || !p.bytes().all(|c| c.is_ascii_digit()))
    {
        return None;
    }
    let n: Vec<f64> = parts.iter().map(|p| p.parse().unwrap_or(0.0)).collect();
    Some(n[0] * 60.0 + n[1] + n.get(2).map_or(0.0, |s| s / 60.0))
}

/// An ISO 8601 duration (`PT35M`, `P1DT2H`) as minutes
fn iso_duration(s: &str) -> Option<f64> {
    let rest = s.strip_prefix('P')?;
    let mut minutes = 0.0;
    let mut in_time = false;
    let mut number = String::new();
    let mut any = false;
    for c in rest.chars() {
        match c {
            'T' if number.is_empty() => in_time = true,
            '0'..='9' | '.' => number.push(c),
            _ => {
                let n: f64 = number.parse().ok()?;
                number.clear();
                any = true;
                minutes += n * match (c, in_time) {
                    ('W', false) => 10080.0,
                    ('D', false) => 1440.0,
                    ('H', true) => 60.0,
                    ('M', true) => 1.0,
                    ('S', true) => 1.0 / 60.0,
                    _ => return None,
                };
            }
        }
    }
    (any && number.is_empty()).then_some(minutes)
}

/// Reads a key's value: `None` where the key has no unit. A `*:lanes` value or a list gives one value per item:
/// use [`parse_values`] for those.
pub fn parse_value(key: &str, value: &str) -> Option<Value> {
    let quantity = quantity_of(key)?;
    let mut v = parse_quantity(quantity, value, known_words(key));
    let base = Key::parse(key).base;
    if matches!(base.as_str(), "ele" | "depth")
        && let Reading::Number { unit, .. } = &v.reading
        && !unit.is_empty()
        && unit != "m"
    {
        v.problems.push(Problem::MetresOnly);
    }
    Some(v)
}

/// Reads every value in a key's value: one per lane for a `*:lanes` key, one per item for a list (`gauge=1435;1520`)
pub fn parse_values(key: &str, value: &str) -> Option<Vec<Value>> {
    quantity_of(key)?;
    let slots = if Key::parse(key).has_lanes() {
        split_lanes(value)
    } else {
        vec![value.to_owned()]
    };
    Some(
        slots
            .iter()
            .flat_map(|slot| split_list(slot))
            .map(|item| parse_value(key, &item).expect("a quantity"))
            .collect(),
    )
}

/// A value as the wiki writes it: a decimal point, a space before the unit, the wiki's spelling of the unit, feet and
/// inches with no spaces. A value already written so is returned unchanged; one that can't be read is too.
pub fn format(value: &Value, written: &str) -> String {
    match &value.reading {
        Reading::Word(w) => w.clone(),
        Reading::Unreadable => written.trim().to_owned(),
        Reading::Number {
            feet_inches: Some((feet, inches)),
            ..
        } => {
            if inches.is_empty() {
                format!("{feet}'")
            } else {
                format!("{feet}'{inches}\"")
            }
        }
        Reading::Number { digits, unit, .. } => {
            if value
                .problems
                .iter()
                .any(|p| matches!(p, Problem::UnknownUnit(_) | Problem::MetresOnly))
            {
                return written.trim().to_owned();
            }
            if value.quantity == Quantity::Duration && (clock_duration(unit).is_some() || iso_duration(unit).is_some())
            {
                return unit.clone();
            }
            let alias = value.problems.iter().find_map(|p| match p {
                Problem::Alias { unit, .. } => Some(unit.as_str()),
                _ => None,
            });
            match alias {
                // feet or inches written as words become feet and inches
                Some("'") => format!("{digits}'"),
                Some("\"") => format_inches(digits),
                // a smaller unit than the wiki's for length becomes the wiki's: 350 cm is 3.5 m
                Some(symbol) if value.quantity == Quantity::Length && matches!(unit.as_str(), "cm" | "mm") => {
                    let n: f64 = digits.parse().unwrap_or(f64::NAN) * if unit == "cm" { 0.01 } else { 0.001 };
                    format!("{} {symbol}", trim_number(n))
                }
                Some(symbol) => format!("{digits} {symbol}"),
                None if unit.is_empty() => digits.clone(),
                None if matches!(unit.as_str(), "%" | "‰" | "°") => format!("{digits}{unit}"),
                None => format!("{digits} {unit}"),
            }
        }
    }
}

fn format_inches(digits: &str) -> String {
    let n: f64 = digits.parse().unwrap_or(0.0);
    let feet = (n / 12.0).floor();
    format!("{}'{}\"", trim_number(feet), trim_number(n - feet * 12.0))
}

/// A number with no needless digits, rounded to a millionth
fn trim_number(n: f64) -> String {
    let r = (n * 1e6).round() / 1e6;
    format!("{r}")
}

impl Value {
    /// The number in the quantity's default unit, `None` for a word or a value that can't be read
    pub fn number(&self) -> Option<f64> {
        match &self.reading {
            Reading::Number { value, .. } if value.is_finite() => Some(*value),
            _ => None,
        }
    }

    pub fn to_json(&self) -> Json {
        let (kind, extra) = match &self.reading {
            Reading::Number {
                value,
                digits,
                unit,
                feet_inches,
            } => (
                "number",
                vec![
                    ("value", Some(Json::Num(*value))),
                    ("digits", Some(digits.as_str().into())),
                    ("unit", Some(unit.as_str().into())),
                    (
                        "feetInches",
                        feet_inches
                            .as_ref()
                            .map(|(f, i)| Json::Arr(vec![f.as_str().into(), i.as_str().into()])),
                    ),
                ],
            ),
            Reading::Word(w) => ("word", vec![("word", Some(w.as_str().into()))]),
            Reading::Unreadable => ("unreadable", vec![]),
        };
        let mut pairs: Vec<(String, Json)> = vec![
            ("quantity".into(), self.quantity.as_str().into()),
            ("kind".into(), kind.into()),
        ];
        pairs.extend(extra.into_iter().filter_map(|(k, v)| v.map(|v| (k.to_owned(), v))));
        pairs.push((
            "problems".into(),
            Json::Arr(self.problems.iter().map(|p| p.code().into()).collect()),
        ));
        Json::Obj(pairs)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn read(key: &str, value: &str) -> Value {
        parse_value(key, value).unwrap()
    }

    #[test]
    fn keys_have_quantities_by_the_grammar() {
        assert_eq!(quantity_of("maxweight:hgv:conditional"), Some(Quantity::Weight));
        assert_eq!(quantity_of("maxheight:physical"), Some(Quantity::Length));
        assert_eq!(quantity_of("cycleway:left:width"), Some(Quantity::Length));
        assert_eq!(quantity_of("width:lanes:forward"), Some(Quantity::Length));
        assert_eq!(quantity_of("maxspeed:advisory"), Some(Quantity::Speed));
        assert_eq!(quantity_of("maxstay:conditional"), Some(Quantity::Duration));
        assert_eq!(quantity_of("name"), None);
    }

    #[test]
    fn numbers_without_a_unit_are_in_the_default() {
        assert_eq!(read("maxweight", "5.5").number(), Some(5.5));
        assert_eq!(read("maxspeed", "50").number(), Some(50.0));
        assert_eq!(read("distance", "5").number(), Some(5.0));
        assert_eq!(
            read("maxheight", "4.30").reading,
            Reading::Number {
                value: 4.3,
                digits: "4.30".into(),
                unit: String::new(),
                feet_inches: None
            }
        );
    }

    #[test]
    fn units_convert_to_the_default() {
        assert!((read("maxweight", "10 st").number().unwrap() - 9.0718474).abs() < 1e-9);
        assert!((read("maxweight", "58420 lbs").number().unwrap() - 26.4987).abs() < 1e-3);
        assert!((read("maxspeed", "30 mph").number().unwrap() - 48.28032).abs() < 1e-9);
        assert!((read("maxheight", "14'6\"").number().unwrap() - 4.4196).abs() < 1e-9);
        assert!((read("maxheight", "12'").number().unwrap() - 3.6576).abs() < 1e-9);
        assert_eq!(read("distance", "500 m").number(), Some(0.5));
        assert_eq!(read("maxstay", "2 hours").number(), Some(120.0));
        assert_eq!(read("maxstay", "1 hour").number(), Some(60.0));
        assert_eq!(read("duration", "1:30").number(), Some(90.0));
        assert_eq!(read("duration", "PT35M").number(), Some(35.0));
    }

    #[test]
    fn words_are_read_as_words() {
        assert_eq!(
            read("maxheight", "below_default").reading,
            Reading::Word("below_default".into())
        );
        assert!(read("maxheight", "below_default").problems.is_empty());
        assert!(read("maxspeed", "GB:nsl_single").problems.is_empty());
        assert_eq!(
            read("maxweight", "heavy").problems,
            [Problem::UnknownWord("heavy".into())]
        );
    }

    #[test]
    fn spellings_the_wiki_does_not_list_are_reported_and_fixed() {
        let cases = [
            ("maxheight", "14' 6\"", "14'6\"", vec!["spaced_feet_inches"]),
            ("maxheight", "4,4", "4.4", vec!["comma_decimal"]),
            ("maxspeed", "30mph", "30 mph", vec!["no_space"]),
            ("maxspeed", "50 kph", "50 km/h", vec!["alias"]),
            ("width", "350 cm", "3.5 m", vec!["alias"]),
            ("maxheight", "13 ft", "13'", vec!["alias"]),
            ("maxweight", "7.5 lb", "7.5 lbs", vec!["alias"]),
            ("ele", "300 ft", "300 ft", vec!["alias", "metres_only"]),
            ("maxweight", "5 kN", "5 kN", vec!["unknown_unit"]),
        ];
        for (key, value, formatted, problems) in cases {
            let v = read(key, value);
            assert_eq!(
                v.problems.iter().map(Problem::code).collect::<Vec<_>>(),
                problems,
                "{value}"
            );
            assert_eq!(format(&v, value), formatted, "{value}");
            if !problems.contains(&"unknown_unit") && !problems.contains(&"metres_only") {
                let again = read(key, formatted);
                assert!(again.problems.is_empty(), "{formatted}");
                assert!(
                    (again.number().unwrap() - v.number().unwrap()).abs() < 1e-9,
                    "{formatted}"
                );
            }
        }
    }

    #[test]
    fn lanes_and_lists_give_a_value_each() {
        let values = parse_values("width:lanes", "3.5|3|2.75").unwrap();
        assert_eq!(
            values.iter().map(|v| v.number().unwrap()).collect::<Vec<_>>(),
            [3.5, 3.0, 2.75]
        );
        assert_eq!(parse_values("gauge", "1435;1520").unwrap().len(), 2);
    }
}
