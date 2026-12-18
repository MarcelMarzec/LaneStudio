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
        out.push(Entry {
            key: key.clone(),
            value: value.trim().to_owned(),
            layer: match layer {
                "fill" => Layer::Fill,
                "symbol" => Layer::Symbol,
                "band" => Layer::Band,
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
                Layer::Symbol => symbols.push(e.word.clone()),
                Layer::Band => {
                    if band.is_none() {
                        band = Some((e.word.clone(), e.colour.unwrap_or([240, 140, 30, 255])));
                    }
                }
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
    if symbols.len() > 2 {
        let more = symbols.len() - 2;
        symbols.truncate(2);
        symbols.push(format!("+{more}"));
    }
    let fill = fill
        .or_else(|| lookup("parking_space", "normal"))
        .and_then(|e| e.colour)
        .unwrap_or([106, 110, 120, 255]);
    Space {
        fill: [fill[0], fill[1], fill[2], 200],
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
    }
}
