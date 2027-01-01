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
    /// a point in the street: its picture on a badge in the row's colour (step 5i)
    Plate,
    /// the same (an older name for it)
    Disc,
    /// a point in the street drawn on the ground at its size, `ground:<metres>` across (a tree, a lamp and its light)
    Ground,
    /// a word added to the plate of the point it describes
    Detail,
    /// a line feature (a wall, a fence, a hedge): a stroke at the row's width, solid or dashed
    Line,
    /// a line of one picture on the ground, `row:<metres>` across each (a row of trees)
    Row,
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
    /// a line row's width, mark and gap in metres (`line:<width>[:<mark>:<gap>]`; no gap is solid); a ground row's size
    pub dash: [f64; 3],
    /// a point row's picture (`modules/lanes/engine/pictures.ts`): one of iD's icons (`temaki-bollard`) or a drawing
    /// of Lane Studio's (`lanes-stile`); in a detail row, the picture its value has in place of the point's
    pub picture: String,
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
        let (layer, word, c, status, picture) = match parts[..] {
            [layer, word, c, status] => (layer, word, c, status, ""),
            [layer, word, c, status, picture] => (layer, word, c, status, picture),
            _ => return Err(format!("line {}: a row has four parts, or five with a picture", n + 1)),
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
        if matches!(layer, "ground" | "row") && dash[0] <= 0.0 {
            return Err(format!("line {}: a {layer} row is `{layer}:<metres>`", n + 1));
        }
        if matches!(layer, "plate" | "disc" | "ground" | "row") && picture.is_empty() {
            return Err(format!("line {}: a point's row ends with its picture", n + 1));
        }
        out.push(Entry {
            key: key.clone(),
            value: value.trim().trim_matches('"').to_owned(),
            dash,
            picture: picture.to_owned(),
            layer: match layer {
                "fill" => Layer::Fill,
                "symbol" => Layer::Symbol,
                "band" => Layer::Band,
                "plate" => Layer::Plate,
                "disc" => Layer::Disc,
                "ground" => Layer::Ground,
                "detail" => Layer::Detail,
                "line" => Layer::Line,
                "row" => Layer::Row,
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

/// A point in the street (step 5i): its picture, the words its value and the node's other tags add (written small
/// under it when zoomed right in), its badge's colour, and its size in metres when it is drawn on the ground
#[derive(Clone, Debug, PartialEq)]
pub struct Point {
    pub picture: String,
    pub note: String,
    pub colour: [u8; 4],
    pub ground: Option<f64>,
}

/// Whether a row is a point's
fn is_point(e: &Entry) -> bool {
    matches!(e.layer, Layer::Plate | Layer::Disc | Layer::Ground | Layer::Badge)
}

/// the keys of the table's point rows, so a node with none of them is passed over at once
fn point_keys() -> &'static [String] {
    static KEYS: OnceLock<Vec<String>> = OnceLock::new();
    KEYS.get_or_init(|| {
        let mut keys: Vec<String> = Vec::new();
        for e in table().iter().filter(|e| is_point(e)) {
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

/// A line feature (step 5i): its stroke's width, mark and gap (none for a row of pictures alone, which [`row`] gives),
/// its colour, and its words when its details add any
#[derive(Clone, Debug, PartialEq)]
pub struct Line {
    pub dash: Option<[f64; 3]>,
    pub colour: [u8; 4],
    pub words: Option<String>,
}

fn line_keys() -> &'static [String] {
    static KEYS: OnceLock<Vec<String>> = OnceLock::new();
    KEYS.get_or_init(|| {
        let mut keys: Vec<String> = Vec::new();
        for e in table().iter().filter(|e| matches!(e.layer, Layer::Line | Layer::Row)) {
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
    let of = |layer: Layer| {
        table()
            .iter()
            .filter(move |e| e.layer == layer && tag(tags, &e.key) == Some(e.value.as_str()))
    };
    let mut rows = of(Layer::Line);
    let first = rows.next().or_else(|| of(Layer::Row).next())?;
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
        dash: (look.layer == Layer::Line).then_some(look.dash),
        colour: look.colour.or(first.colour).unwrap_or([138, 143, 152, 255]),
        words: more.then_some(text),
    })
}

/// The picture a way is a row of, and how far across each is in metres (a row of trees)
pub fn row(tags: &Tags) -> Option<(&'static str, f64)> {
    let mut rows = table().iter().filter(|e| e.layer == Layer::Row);
    rows.find(|e| tag(tags, &e.key) == Some(e.value.as_str()))
        .map(|e| (e.picture.as_str(), e.dash[0]))
}

/// a point's longest note
const POINT_CHARS: usize = 28;

/// The point a node is, from the table's point rows in their order, or `None`
pub fn point(tags: &Tags) -> Option<Point> {
    let keys = point_keys();
    if !tags.iter().any(|(k, _)| keys.contains(k)) {
        return None;
    }
    // (a "*" row is any value but `no`, its word's * the value: left out for `yes`)
    let row = table()
        .iter()
        .find(|e| is_point(e) && tag(tags, &e.key).is_some_and(|v| v == e.value || (e.value == "*" && v != "no")))?;
    let mut words = details(tags);
    if row.layer == Layer::Badge && words.is_empty() {
        return None;
    }
    if row.value == "*" {
        let v = tag(tags, &row.key).filter(|v| *v != "yes").unwrap_or("");
        let word = row.word.replace('*', &v.replace('_', " ")).trim().to_owned();
        if !v.is_empty() || row.layer == Layer::Badge {
            words.insert(0, word);
        }
    }
    // (a value with a picture of its own: a double gate's two leaves)
    let own = table()
        .iter()
        .find(|e| e.layer == Layer::Detail && !e.picture.is_empty() && tag(tags, &e.key) == Some(e.value.as_str()));
    let note: String = words.join(" · ").to_lowercase().chars().take(POINT_CHARS).collect();
    Some(Point {
        picture: own.unwrap_or(row).picture.clone(),
        note,
        colour: row.colour.unwrap_or([90, 98, 112, 255]),
        ground: (row.layer == Layer::Ground).then_some(row.dash[0]),
    })
}

/// A parking space's layers, from its `parking_space` list (or `access=private` with `private=employees`, which the
/// wiki gives as another way to say staff)
#[derive(Clone, Debug, PartialEq)]
pub struct Space {
    pub fill: [u8; 4],
    /// the symbols' words: up to two, then `+n`
    pub symbols: Vec<String>,
    /// the pictures painted on it: what it is for, then who (up to two)
    pub pictures: Vec<String>,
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
    let mut pictures = Vec::new();
    let mut band = None;
    let mut unknown = Vec::new();
    for v in values.iter().map(|v| v.trim()).filter(|v| !v.is_empty()) {
        match lookup("parking_space", v) {
            Some(e) => match e.layer {
                Layer::Fill => {
                    if fill.is_none() {
                        fill = Some(e);
                        if !e.picture.is_empty() {
                            pictures.push(e.picture.clone());
                        }
                    }
                }
                Layer::Symbol => {
                    if tint.is_none() {
                        tint = e.colour;
                    }
                    if e.picture.is_empty() {
                        symbols.push(e.word.clone());
                    } else {
                        pictures.push(e.picture.clone());
                    }
                }
                Layer::Band => {
                    if band.is_none() {
                        band = Some((e.word.clone(), e.colour.unwrap_or([240, 140, 30, 255])));
                    }
                }
                Layer::Plate
                | Layer::Disc
                | Layer::Ground
                | Layer::Detail
                | Layer::Line
                | Layer::Row
                | Layer::Badge => {}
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
    // LGVs and vans: `parking_space` has no value for them (wiki: Key:goods)
    if tag(tags, "goods") == Some("designated") {
        pictures.push("pinhead-compact_box_truck".to_owned());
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
        .or_else(|| lookup("parking_space", "normal"))
        .and_then(|e| {
            if e.value == "normal" {
                tint.or(e.colour)
            } else {
                e.colour
            }
        })
        .unwrap_or([106, 110, 120, 255]);
    pictures.dedup();
    pictures.truncate(2);
    Space {
        fill: [fill[0], fill[1], fill[2], 145],
        symbols,
        pictures,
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
        assert_eq!(a.pictures, ["maki-wheelchair"]);
        // (blue, as a disabled space is painted)
        assert_eq!(a.fill[..3], [0x28, 0x5a, 0xbe]);
        assert!(a.symbols.is_empty());
        assert_eq!(a.band.as_ref().unwrap().0, "STAFF");
        // an HGV delivery bay: the delivery fill and the HGV symbol
        let hgv = parking_space(&tags(&[("parking_space", "hgv;delivery")]));
        assert_eq!(hgv.fill[..3], [0xc8, 0xa0, 0x32]);
        assert_eq!(hgv.pictures.len(), 1);
        assert!(hgv.pictures[0].contains("truck"));
        // staff the other way the wiki gives
        let staff = parking_space(&tags(&[("access", "private"), ("private", "employees")]));
        assert_eq!(staff.band.unwrap().0, "STAFF");
        // three pictures: two; a value the wiki doesn't list is kept as unknown
        let many = parking_space(&tags(&[("parking_space", "disabled;parent;taxi;valet")]));
        assert_eq!(many.pictures, ["maki-wheelchair", "pinhead-stroller"]);
        assert_eq!(many.unknown, ["valet"]);
        let size = parking_space(&tags(&[("parking_space_IO", "back_in"), ("parking_space:length", "5")]));
        assert_eq!(size.symbols, ["BACK IN", "5 M LONG"]);
    }

    #[test]
    fn a_point_in_the_street_is_drawn_with_its_details() {
        assert_eq!(point(&tags(&[("highway", "residential")])), None);
        let p = |t: &[(&str, &str)]| point(&tags(t)).unwrap();
        let hydrant = p(&[("emergency", "fire_hydrant")]);
        assert_eq!(
            (hydrant.picture.as_str(), hydrant.note.as_str()),
            ("temaki-fire_hydrant", "")
        );
        assert_eq!(
            p(&[("amenity", "bicycle_parking"), ("bicycle_parking", "stands")]).note,
            "stands"
        );
        // a "*" detail is the value itself; no adds nothing
        assert_eq!(p(&[("barrier", "bollard"), ("bollard", "rising")]).note, "rising");
        assert_eq!(p(&[("amenity", "parking"), ("park_ride", "no")]).note, "");
        assert_eq!(p(&[("amenity", "parking"), ("park_ride", "yes")]).note, "p+r");
        // a detail with a picture of its own: a gate's two leaves
        let double = p(&[("barrier", "swing_gate"), ("swing_gate:type", "double")]);
        assert_eq!(
            (double.picture.as_str(), double.note.as_str()),
            ("lanes-swing-gate-double", "double")
        );
        // on the ground, at its size
        assert_eq!(p(&[("natural", "tree")]).ground, Some(6.0));
        // a badge only with its details
        assert_eq!(point(&tags(&[("highway", "traffic_signals")])), None);
        assert_eq!(
            p(&[("highway", "traffic_signals"), ("traffic_signals:sound", "yes")]).note,
            "sound"
        );
        // a "*" point row: any value but no, the value in its word
        assert_eq!(p(&[("sign", "notice")]).note, "sign notice");
        assert_eq!(p(&[("sign", "yes")]).note, "");
        assert_eq!(point(&tags(&[("sign", "no")])), None);
        assert_eq!(p(&[("turning_radius", "15")]).note, "bend radius 15 m");
        // a badge row for any value, drawn only with its details
        assert_eq!(point(&tags(&[("entrance", "main")])), None);
        assert_eq!(
            p(&[("entrance", "main"), ("entrance:ramp", "yes")]).note,
            "entrance main · ramp"
        );
        // a line: a wall at its width, its kind as words
        let wall = line(&tags(&[("barrier", "wall"), ("wall", "dry_stone")])).unwrap();
        assert_eq!(wall.words.as_deref(), Some("WALL DRY STONE"));
        assert!(wall.dash.unwrap()[0] > 0.0);
        // a row of trees has the tree's picture and no stroke, unless a fence runs along it
        let trees = ("natural", "tree_row");
        assert_eq!(row(&tags(&[trees])), Some(("tree", 6.0)));
        assert_eq!(line(&tags(&[trees])).unwrap().dash, None);
        assert!(line(&tags(&[trees, ("barrier", "fence")])).unwrap().dash.is_some());
        assert_eq!(line(&tags(&[("barrier", "hedge")])).unwrap().words, None);
        assert_eq!(line(&tags(&[("barrier", "kerb")])), None);
        assert!(read("barrier:\n  wall: \"line | x |  | documented\"\n").is_err());
        // every row of the table reads
        let table = read(VALUES).unwrap();
        assert!(table.iter().filter(|e| e.layer == Layer::Plate).count() > 100);
    }
}
