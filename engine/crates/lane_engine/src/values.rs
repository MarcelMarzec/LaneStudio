//! One table of values (plan: Semicolons and colons): `engine/data/values.yaml` gives each value of a list key its
//! layer, its word, its colour and its status on the wiki, so a combination nobody has mapped yet draws from the
//! table with no code of its own. Parking spaces first (step 5a).

use std::sync::OnceLock;

use crate::store::Tags;
use crate::tags::lists::split_list;
use crate::tags::tag;

const VALUES: &str = include_str!("../../../data/values.yaml");

/// Which layer a value is drawn on
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Layer {
    /// what a space is for: its fill
    Fill,
    /// the vehicle or person it is for: a word or symbol
    Symbol,
    /// who else is kept out: a band with its word
    Band,
    /// a point in the street: a plate with its word (step 5i)
    Plate,
    /// a point in the street: a disc with its word
    Disc,
    /// a word added to the plate of the point it describes
    Detail,
    /// a line feature (a wall, a fence, a hedge): a stroke at the row's width, solid or dashed
    Line,
    /// a point drawn as a plate only when detail rows add words (a traffic signal's sound and vibration)
    Badge,
}

/// A row of the table
#[derive(Clone, Debug, PartialEq)]
pub struct Entry {
    pub key: String,
    pub value: String,
    pub layer: Layer,
    pub word: String,
    pub colour: Option<[u8; 4]>,
    pub status: String,
    /// a line row's width, mark and gap in metres (`line:<width>[:<mark>:<gap>]`; no gap is solid)
    pub dash: [f64; 3],
}

/// `#rrggbb`, opaque
fn colour(text: &str) -> Option<[u8; 4]> {
    let h = text.strip_prefix('#').filter(|h| h.len() == 6)?;
    let byte = |i: usize| u8::from_str_radix(&h[i..i + 2], 16).ok();
    Some([byte(0)?, byte(2)?, byte(4)?, 255])
}

/// Reads the table's text: keys on lines of their own, their values indented as `value: "layer | word | colour |
/// status"`
pub fn read(text: &str) -> Result<Vec<Entry>, String> {
    let mut out = Vec::new();
    let mut key = String::new();
    for (n, line) in text.lines().enumerate() {
        let trimmed = line.trim();
        if trimmed.is_empty() || trimmed.starts_with('#') {
            continue;
        }
        if !line.starts_with(' ') {
            key = trimmed
                .strip_suffix(':')
                .ok_or(format!("line {}: a key ends in :", n + 1))?
                .to_owned();
            continue;
        }
        let (value, row) = trimmed
            .split_once(": ")
            .ok_or(format!("line {}: a value is `value: \"…\"`", n + 1))?;
        let row = row.trim().trim_matches('"');
        let parts: Vec<&str> = row.split('|').map(str::trim).collect();
        let [layer, word, c, status] = parts[..] else {
            return Err(format!("line {}: a row has four parts", n + 1));
        };
        let mut params = layer.split(':');
        let layer = params.next().unwrap_or("");
        let numbers: Vec<f64> = params.filter_map(|p| p.parse().ok()).collect();
        let dash = match numbers[..] {
            [w] => [w, 0.0, 0.0],
            [w, m, g] => [w, m, g],
            _ => [0.0; 3],
        };
        if layer == "line" && dash[0] <= 0.0 {
            return Err(format!("line {}: a line row is `line:<width>[:<mark>:<gap>]`", n + 1));
        }
        out.push(Entry {
            key: key.clone(),
            value: value.trim().trim_matches('"').to_owned(),
            dash,
            layer: match layer {
                "fill" => Layer::Fill,
                "symbol" => Layer::Symbol,
                "band" => Layer::Band,
                "plate" => Layer::Plate,
                "disc" => Layer::Disc,
                "detail" => Layer::Detail,
                "line" => Layer::Line,
                "badge" => Layer::Badge,
                _ => return Err(format!("line {}: no layer `{layer}`", n + 1)),
            },
            word: word.to_owned(),
            colour: if c.is_empty() {
                None
            } else {
                Some(colour(c).ok_or(format!("line {}: `{c}` is not a colour", n + 1))?)
            },
            status: status.to_owned(),
        });
    }
    Ok(out)
}

fn table() -> &'static [Entry] {
    static TABLE: OnceLock<Vec<Entry>> = OnceLock::new();
    TABLE.get_or_init(|| read(VALUES).unwrap_or_default())
}

/// A value's row, or `None` when the table doesn't list it
pub fn lookup(key: &str, value: &str) -> Option<&'static Entry> {
    table().iter().find(|e| e.key == key && e.value == value)
}

/// A point in the street (step 5i): its face's layer ([`Layer::Plate`] or [`Layer::Disc`]), its words with the
/// details the node's other tags add, and its colour
#[derive(Clone, Debug, PartialEq)]
pub struct Point {
    pub layer: Layer,
    pub word: String,
    pub colour: [u8; 4],
}

/// the keys of the table's point rows, so a node with none of them is passed over at once
fn point_keys() -> &'static [String] {
    static KEYS: OnceLock<Vec<String>> = OnceLock::new();
    KEYS.get_or_init(|| {
        let mut keys: Vec<String> = Vec::new();
        for e in table()
            .iter()
            .filter(|e| matches!(e.layer, Layer::Plate | Layer::Disc | Layer::Badge))
        {
            if !keys.contains(&e.key) {
                keys.push(e.key.clone());
            }
        }
        keys
    })
}

/// The words the table's detail rows add for a node's or way's tags: a "*" row's word with the value in place of its
/// * (left out for `yes`; `no` adds nothing)
pub fn details(tags: &Tags) -> Vec<String> {
    let mut out = Vec::new();
    for e in table().iter().filter(|e| e.layer == Layer::Detail) {
        let Some(v) = tag(tags, &e.key) else { continue };
        let detail = if e.value == "*" {
            if v == "no" {
                continue;
            }
            let v = if v == "yes" {
                String::new()
            } else {
                v.replace('_', " ").to_uppercase()
            };
            e.word.replace('*', &v).trim().to_owned()
        } else if e.value == v {
            e.word.clone()
        } else {
            continue;
        };
        if !detail.is_empty() {
            out.push(detail);
        }
    }
    out
}

/// A line feature (step 5i): its stroke's width, mark and gap, its colour, and its words when its details add any
#[derive(Clone, Debug, PartialEq)]
pub struct Line {
    pub dash: [f64; 3],
    pub colour: [u8; 4],
    pub words: Option<String>,
}

fn line_keys() -> &'static [String] {
    static KEYS: OnceLock<Vec<String>> = OnceLock::new();
    KEYS.get_or_init(|| {
        let mut keys: Vec<String> = Vec::new();
        for e in table().iter().filter(|e| e.layer == Layer::Line) {
            if !keys.contains(&e.key) {
                keys.push(e.key.clone());
            }
        }
        keys
    })
}

/// The line a way is, from the table's line rows: the first that matches, with a later matching row's look in its
/// place (`wall=brick` on `barrier=wall`); words only when a detail row adds to the row's word
pub fn line(tags: &Tags) -> Option<Line> {
    let keys = line_keys();
    if !tags.iter().any(|(k, _)| keys.contains(k)) {
        return None;
    }
    let mut rows = table()
        .iter()
        .filter(|e| e.layer == Layer::Line && tag(tags, &e.key) == Some(e.value.as_str()));
    let first = rows.next()?;
    let mut look = first;
    let mut words = vec![first.word.clone()];
    for e in rows {
        look = e;
        words.push(e.word.clone());
    }
    let extra = details(tags);
    let more = words.len() > 1 || !extra.is_empty();
    words.extend(extra);
    let text: String = words.join(" ").chars().take(POINT_CHARS).collect();
    Some(Line {
        dash: look.dash,
        colour: look.colour.or(first.colour).unwrap_or([138, 143, 152, 255]),
        words: more.then_some(text),
    })
}

/// a point's longest words
const POINT_CHARS: usize = 28;

/// The point a node is, from the table's point rows in their order, or `None`
pub fn point(tags: &Tags) -> Option<Point> {
    let keys = point_keys();
    if !tags.iter().any(|(k, _)| keys.contains(k)) {
        return None;
    }
    // (a "*" row is any value but `no`, its word's * the value: left out for `yes`)
    let row = table().iter().find(|e| {
        matches!(e.layer, Layer::Plate | Layer::Disc | Layer::Badge)
            && tag(tags, &e.key).is_some_and(|v| v == e.value || (e.value == "*" && v != "no"))
    })?;
    let mut word = if row.value == "*" {
        let v = tag(tags, &row.key).unwrap_or("");
        let v = if v == "yes" {
            String::new()
        } else {
            v.replace('_', " ").to_uppercase()
        };
        row.word.replace('*', &v).trim().to_owned()
    } else {
        row.word.clone()
    };
    if row.layer != Layer::Disc {
        let extra = details(tags);
        if row.layer == Layer::Badge && extra.is_empty() {
            return None;
        }
        for detail in extra {
            word.push(' ');
            word.push_str(&detail);
        }
    }
    let word: String = word.chars().take(POINT_CHARS).collect();
    Some(Point {
        layer: if row.layer == Layer::Badge {
            Layer::Plate
        } else {
            row.layer
        },
        word,
        colour: row.colour.unwrap_or([90, 98, 112, 255]),
    })
}

/// A parking space's layers, from its `parking_space` list (or `access=private` with `private=employees`, which the
/// wiki gives as another way to say staff)
#[derive(Clone, Debug, PartialEq)]
pub struct Space {
    pub fill: [u8; 4],
    /// the symbols' words: up to two, then `+n`
    pub symbols: Vec<String>,
    /// the band's word and colour
    pub band: Option<(String, [u8; 4])>,
    /// values the table doesn't list
    pub unknown: Vec<String>,
}

pub fn parking_space(tags: &Tags) -> Space {
    let values = tag(tags, "parking_space").map(split_list).unwrap_or_default();
    let mut fill = None;
    let mut tint = None;
    let mut symbols = Vec::new();
    let mut band = None;
    let mut unknown = Vec::new();
    for v in values.iter().map(|v| v.trim()).filter(|v| !v.is_empty()) {
        match lookup("parking_space", v) {
            Some(e) => match e.layer {
                Layer::Fill => {
                    if fill.is_none() {
                        fill = Some(e);
                    }
                }
                Layer::Symbol => {
                    symbols.push(e.word.clone());
                    tint = tint.or(e.colour);
                }
                Layer::Band => {
                    if band.is_none() {
                        band = Some((e.word.clone(), e.colour.unwrap_or([240, 140, 30, 255])));
                    }
                }
                Layer::Plate | Layer::Disc | Layer::Detail | Layer::Line | Layer::Badge => {}
            },
            None => unknown.push(v.to_owned()),
        }
    }
    if band.is_none()
        && tag(tags, "access") == Some("private")
        && tag(tags, "private") == Some("employees")
        && let Some(e) = lookup("parking_space", "staff")
    {
        band = Some((e.word.clone(), e.colour.unwrap_or([240, 140, 30, 255])));
    }
    // how it is driven in and out (wiki: Key:parking_space_IO), and its size (`parking_space:length`, `:width`)
    match tag(tags, "parking_space_IO") {
        Some("drive_through") => symbols.push("DRIVE THROUGH".to_owned()),
        Some("back_in") => symbols.push("BACK IN".to_owned()),
        Some("back_out") => symbols.push("BACK OUT".to_owned()),
        _ => {}
    }
    match (tag(tags, "parking_space:length"), tag(tags, "parking_space:width")) {
        (Some(l), Some(w)) => symbols.push(format!("{l} × {w} M")),
        (Some(l), None) => symbols.push(format!("{l} M LONG")),
        (None, Some(w)) => symbols.push(format!("{w} M WIDE")),
        (None, None) => {}
    }
    if symbols.len() > 2 {
        let more = symbols.len() - 2;
        symbols.truncate(2);
        symbols.push(format!("+{more}"));
    }
    let fill = fill
        .and_then(|e| e.colour)
        .or(tint)
        .or_else(|| lookup("parking_space", "normal")?.colour)
        .unwrap_or([106, 110, 120, 255]);
    Space {
        fill: [fill[0], fill[1], fill[2], 145],
        symbols,
        band,
        unknown,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tags(pairs: &[(&str, &str)]) -> Tags {
        pairs.iter().map(|(k, v)| ((*k).to_owned(), (*v).to_owned())).collect()
    }

    #[test]
    fn the_table_reads_and_lists_the_wikis_parking_space_values() {
        let table = read(VALUES).unwrap();
        let spaces = table.iter().filter(|e| e.key == "parking_space").count();
        assert_eq!(spaces, 22);
        assert!(read("parking_space:\n  normal: \"fill | x\"\n").is_err());
    }

    #[test]
    fn a_space_draws_each_value_on_its_layer_in_any_order() {
        let a = parking_space(&tags(&[("parking_space", "disabled;staff")]));
        let b = parking_space(&tags(&[("parking_space", "staff;disabled")]));
        assert_eq!(a, b);
        assert_eq!(a.symbols, ["♿"]);
        assert_eq!(a.band.as_ref().unwrap().0, "STAFF");
        // an HGV delivery bay: the delivery fill and the HGV symbol
        let hgv = parking_space(&tags(&[("parking_space", "hgv;delivery")]));
        assert_eq!(hgv.fill[..3], [0xc8, 0xa0, 0x32]);
        assert_eq!(hgv.symbols, ["HGV"]);
        // staff the other way the wiki gives
        let staff = parking_space(&tags(&[("access", "private"), ("private", "employees")]));
        assert_eq!(staff.band.unwrap().0, "STAFF");
        // three symbols: two, then +1; a value the wiki doesn't list is kept as unknown
        let many = parking_space(&tags(&[("parking_space", "disabled;parent;taxi;valet")]));
        assert_eq!(many.symbols, ["♿", "PARENT", "+1"]);
        assert_eq!(many.unknown, ["valet"]);
        let size = parking_space(&tags(&[("parking_space_IO", "back_in"), ("parking_space:length", "5")]));
        assert_eq!(size.symbols, ["BACK IN", "5 M LONG"]);
    }

    #[test]
    fn a_point_in_the_street_is_drawn_with_its_details() {
        assert_eq!(point(&tags(&[("highway", "residential")])), None);
        let hydrant = point(&tags(&[("emergency", "fire_hydrant")])).unwrap();
        assert_eq!((hydrant.layer, hydrant.word.as_str()), (Layer::Disc, "H"));
        let stands = point(&tags(&[("amenity", "bicycle_parking"), ("bicycle_parking", "stands")])).unwrap();
        assert_eq!((stands.layer, stands.word.as_str()), (Layer::Plate, "BIKE P STANDS"));
        // a "*" detail is the value itself; no adds nothing
        let bollard = point(&tags(&[("barrier", "bollard"), ("bollard", "rising")])).unwrap();
        assert_eq!(bollard.word, "BOLLARD RISING");
        let plain = point(&tags(&[("amenity", "parking"), ("park_ride", "no")])).unwrap();
        assert_eq!(plain.word, "P");
        let ride = point(&tags(&[("amenity", "parking"), ("park_ride", "yes")])).unwrap();
        assert_eq!(ride.word, "P P+R");
        // a badge only with its details
        assert_eq!(point(&tags(&[("highway", "traffic_signals")])), None);
        let sound = point(&tags(&[
            ("highway", "traffic_signals"),
            ("traffic_signals:sound", "yes"),
        ]))
        .unwrap();
        assert_eq!((sound.layer, sound.word.as_str()), (Layer::Plate, "SIGNALS SOUND"));
        // a "*" point row: any value but no, the value in its word
        assert_eq!(point(&tags(&[("sign", "notice")])).unwrap().word, "SIGN NOTICE");
        assert_eq!(point(&tags(&[("sign", "yes")])).unwrap().word, "SIGN");
        assert_eq!(point(&tags(&[("sign", "no")])), None);
        assert_eq!(
            point(&tags(&[("turning_radius", "15")])).unwrap().word,
            "BEND RADIUS 15 M"
        );
        // a badge row for any value, drawn only with its details
        assert_eq!(point(&tags(&[("entrance", "main")])), None);
        assert_eq!(
            point(&tags(&[("entrance", "main"), ("entrance:ramp", "yes")]))
                .unwrap()
                .word,
            "ENTRANCE MAIN RAMP"
        );
        // a line: a wall at its width, its kind as words
        let wall = line(&tags(&[("barrier", "wall"), ("wall", "dry_stone")])).unwrap();
        assert_eq!(wall.words.as_deref(), Some("WALL DRY STONE"));
        assert!(wall.dash[0] > 0.0);
        assert_eq!(line(&tags(&[("barrier", "hedge")])).unwrap().words, None);
        assert_eq!(line(&tags(&[("barrier", "kerb")])), None);
        assert!(read("barrier:\n  wall: \"line | x |  | documented\"\n").is_err());
        // every row of the table reads
        let table = read(VALUES).unwrap();
        assert!(table.iter().filter(|e| e.layer == Layer::Plate).count() > 100);
    }
}
