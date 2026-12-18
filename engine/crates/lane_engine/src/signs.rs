//! Signs drawn where they stand (plan step 5c): traffic signs ([`traffic_sign=*`](https://wiki.openstreetmap.org/wiki/Key:traffic_sign)),
//! variable message signs (`traffic_sign=variable_message`) and enforcement cameras (`highway=speed_camera`), as faces
//! the label layer draws at a fixed size on screen from zoom 18.
//!
//! - UK signs with a number are drawn as their sign: a speed limit's red ring with its number (`GB:670[30]`, or the
//!   node's `maxspeed`), the 20 and 40 zones, the national speed limit's white disc and black band (`GB:671`,
//!   `GB:675B`), the blue minimum speed (`GB:672`), weight, width and height limits as a red ring with their value, no
//!   entry (`GB:616`), stop (`GB:601.1`) and give way (`GB:602`).
//! - Other codes are a plate with the code (a UK code without its `GB:`), as today's renderer draws them.
//! - A sign on a road's way stands beyond the kerb of the traffic it faces ([`crate::crossings`]); one off the road
//!   where it is mapped. The faces are shapes, not the signs' full drawings.

use std::collections::HashMap;

use crate::labels::Label;
use crate::regions::tag;
use crate::store::{Id, Store, Tags};
use crate::tiles::{TileKey, tile_of};

/// How the label layer draws a sign's face (its `kind`, after the lane label's 0 and the shield's 1)
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Face {
    /// a box: a plate, a message sign or a camera
    Plate = 8,
    /// a disc in the background colour with a white middle, and the words: a prohibition
    Ring = 2,
    /// a disc in the background colour, and the words: a mandatory sign, stop
    Disc = 3,
    /// a white disc with a band across: the national speed limit
    Band = 4,
    /// a disc with a bar across in the words' colour: no entry
    Bar = 5,
    /// a triangle pointing up with a white middle: a warning
    Triangle = 6,
    /// a triangle pointing down with a white middle: give way
    Down = 7,
}

/// A sign's face: its shape, the words on it and its colours
#[derive(Clone, Debug, PartialEq)]
pub struct Sign {
    pub face: Face,
    pub label: Label,
}

const RED: [u8; 4] = [200, 16, 46, 255];
const BLUE: [u8; 4] = [0, 94, 184, 255];
const WHITE: [u8; 4] = [255, 255, 255, 255];
const BLACK: [u8; 4] = [20, 20, 20, 255];
const AMBER: [u8; 4] = [242, 196, 0, 255];
const DARK: [u8; 4] = [44, 47, 54, 240];

fn sign(face: Face, text: &str, background: [u8; 4], colour: [u8; 4]) -> Sign {
    Sign {
        face,
        label: Label {
            text: text.to_owned(),
            background,
            colour,
        },
    }
}

/// Whether a node is a sign this module draws
pub fn is_sign(tags: &Tags) -> bool {
    tag(tags, "traffic_sign").is_some_and(|v| v != "no" && v != "none")
        || tag(tags, "highway") == Some("speed_camera")
        || stop(tags).is_some()
}

/// The number at the start of a value: `30 mph` → `30`, `7.5` → `7.5`
fn number(value: &str) -> Option<&str> {
    let end = value
        .find(|c: char| !(c.is_ascii_digit() || c == '.'))
        .unwrap_or(value.len());
    (end > 0).then(|| &value[..end])
}

/// A stop's or station's sign (step 5g, wiki: Public transport): a bus stop's flag (`highway=bus_stop`, or a
/// platform with `bus=yes`), a tram stop's (`railway=tram_stop`, or a platform with `tram=yes`), and a station's name
/// board (`railway=station|halt`, `public_transport=station`); and a level crossing's and a railway signal's
fn stop(tags: &Tags) -> Option<Sign> {
    let platform = tag(tags, "public_transport") == Some("platform");
    if tag(tags, "highway") == Some("bus_stop") || (platform && tag(tags, "bus") == Some("yes")) {
        return Some(sign(Face::Disc, "BUS", RED, WHITE));
    }
    if tag(tags, "railway") == Some("tram_stop") || (platform && tag(tags, "tram") == Some("yes")) {
        return Some(sign(Face::Disc, "T", TRAM, WHITE));
    }
    // a level crossing's warning triangle beside the road (the barriers and lights are not drawn yet); a railway
    // signal's plate, with its `ref`
    if matches!(tag(tags, "railway"), Some("level_crossing" | "tram_level_crossing")) {
        return Some(sign(Face::Triangle, "", RED, BLACK));
    }
    if tag(tags, "railway") == Some("signal") {
        return Some(sign(Face::Plate, tag(tags, "ref").unwrap_or("SIG"), BLACK, WHITE));
    }
    if matches!(tag(tags, "railway"), Some("station" | "halt")) || tag(tags, "public_transport") == Some("station") {
        let name: String = tag(tags, "name")
            .unwrap_or("Station")
            .chars()
            .take(STATION_CHARS)
            .collect();
        return Some(sign(Face::Plate, &name, BLUE, WHITE));
    }
    None
}

const TRAM: [u8; 4] = [0, 122, 61, 255];
/// a station's name board shows this much of its name
const STATION_CHARS: usize = 24;

/// The face of a sign node, or `None` when it isn't one
pub fn face(tags: &Tags) -> Option<Sign> {
    if let Some(stop) = stop(tags) {
        return Some(stop);
    }
    if tag(tags, "highway") == Some("speed_camera") {
        let speed = tag(tags, "maxspeed").and_then(number).unwrap_or("");
        let text = if speed.is_empty() {
            "CAM".to_owned()
        } else {
            format!("CAM {speed}")
        };
        return Some(sign(Face::Plate, &text, DARK, AMBER));
    }
    let value = tag(tags, "traffic_sign")?;
    if value == "no" || value == "none" {
        return None;
    }
    if value == "variable_message" {
        return Some(sign(Face::Plate, "VMS", BLACK, AMBER));
    }
    // the first sign on the post, and its bracketed value
    let first = value.split([';', ',']).next().unwrap_or(value).trim();
    let (code, bracket) = match first.split_once('[') {
        Some((code, rest)) => (code, rest.trim_end_matches(']')),
        None => (first, ""),
    };
    let on_node = |key: &str| tag(tags, key).unwrap_or("");
    let value_or = |key: &str| if bracket.is_empty() { on_node(key) } else { bracket };
    let ring = |text: &str| sign(Face::Ring, text, RED, BLACK);
    let Some(gb) = code.strip_prefix("GB:") else {
        // another country's sign, or a name such as city_limit: a plate with it
        return Some(sign(Face::Plate, code, WHITE, BLACK));
    };
    Some(match gb {
        "670" | "674" | "676" | "675A" => {
            let limit = number(value_or("maxspeed")).unwrap_or(match gb {
                "674" => "20",
                "676" => "40",
                _ => "",
            });
            ring(limit)
        }
        "671" | "675B" => sign(Face::Band, "", BLACK, BLACK),
        "672" => sign(Face::Disc, number(value_or("minspeed")).unwrap_or(""), BLUE, WHITE),
        "616" => sign(Face::Bar, "", RED, WHITE),
        "601.1" => sign(Face::Disc, "STOP", RED, WHITE),
        "602" => sign(Face::Down, "", RED, BLACK),
        "626" | "626.1" | "626.2A" | "622.1A" => {
            let key = match gb {
                "626.2A" => "maxweightrating",
                "622.1A" => "maxweightrating:hgv",
                _ => "maxweight",
            };
            let w = number(value_or(key)).unwrap_or("");
            ring(&if w.is_empty() { String::new() } else { format!("{w}t") })
        }
        "629" | "629A" => ring(value_or("maxwidth")),
        "629.1" => ring(value_or("maxlength")),
        "629.2" | "629.2A" => ring(value_or("maxheight")),
        _ => sign(Face::Plate, gb, WHITE, BLACK),
    })
}

/// Every sign node that stands off the roads, filed under its tile (those on a road are drawn with it)
#[derive(Debug, Default)]
pub struct SignTiles {
    signs: HashMap<Id, (TileKey, [f64; 2], Sign)>,
    by_tile: HashMap<TileKey, Vec<Id>>,
}

impl SignTiles {
    pub fn new() -> Self {
        Self::default()
    }

    /// Reads the nodes a batch changed again; returns the tiles whose signs changed
    pub fn update(&mut self, store: &Store, nodes: &[Id]) -> Vec<TileKey> {
        let mut tiles = vec![];
        for id in nodes {
            if let Some((tile, _, _)) = self.signs.remove(id) {
                tiles.push(tile);
                if let Some(ids) = self.by_tile.get_mut(&tile) {
                    ids.retain(|i| i != id);
                    if ids.is_empty() {
                        self.by_tile.remove(&tile);
                    }
                }
            }
            let Some(node) = store.node(*id) else { continue };
            // a sign on a road's way is drawn beside it, with the road
            if store
                .ways_of(*id)
                .iter()
                .any(|w| store.way(*w).is_some_and(|w| tag(&w.tags, "highway").is_some()))
            {
                continue;
            }
            let Some(sign) = face(&node.tags) else { continue };
            let tile = tile_of(node.lon, node.lat);
            tiles.push(tile);
            self.signs.insert(*id, (tile, [node.lon, node.lat], sign));
            let ids = self.by_tile.entry(tile).or_default();
            ids.push(*id);
            ids.sort_unstable();
        }
        tiles.sort_unstable();
        tiles.dedup();
        tiles
    }

    pub fn clear(&mut self) {
        self.signs.clear();
        self.by_tile.clear();
    }

    /// Every tile with a sign
    pub fn tiles(&self) -> Vec<TileKey> {
        let mut tiles: Vec<TileKey> = self.by_tile.keys().copied().collect();
        tiles.sort_unstable();
        tiles
    }

    /// The signs filed under a tile: where each stands (longitude, latitude) and its face
    pub fn in_tile(&self, key: TileKey) -> Vec<(&[f64; 2], &Sign)> {
        self.by_tile
            .get(&key)
            .into_iter()
            .flatten()
            .filter_map(|id| self.signs.get(id).map(|(_, at, s)| (at, s)))
            .collect()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tags(pairs: &[(&str, &str)]) -> Tags {
        pairs.iter().map(|(k, v)| ((*k).to_owned(), (*v).to_owned())).collect()
    }

    #[test]
    fn stops_and_stations_have_their_signs() {
        let bus = face(&tags(&[("highway", "bus_stop")])).unwrap();
        assert_eq!((bus.face, bus.label.text.as_str()), (Face::Disc, "BUS"));
        let platform = face(&tags(&[("public_transport", "platform"), ("tram", "yes")])).unwrap();
        assert_eq!(platform.label.text, "T");
        let station = face(&tags(&[("railway", "station"), ("name", "London Waterloo")])).unwrap();
        assert_eq!(
            (station.face, station.label.text.as_str()),
            (Face::Plate, "London Waterloo")
        );
        assert!(face(&tags(&[("public_transport", "platform")])).is_none());
        assert_eq!(
            face(&tags(&[("railway", "level_crossing")])).unwrap().face,
            Face::Triangle
        );
    }

    #[test]
    fn uk_signs_are_drawn_as_their_sign_and_others_as_plates() {
        let f = |t: &[(&str, &str)]| face(&tags(t)).unwrap();
        let limit = f(&[("traffic_sign", "GB:670[30]")]);
        assert_eq!((limit.face, limit.label.text.as_str()), (Face::Ring, "30"));
        assert_eq!(
            f(&[("traffic_sign", "GB:670"), ("maxspeed", "40 mph")]).label.text,
            "40"
        );
        assert_eq!(f(&[("traffic_sign", "GB:674")]).label.text, "20");
        assert_eq!(f(&[("traffic_sign", "GB:671")]).face, Face::Band);
        assert_eq!(f(&[("traffic_sign", "GB:616")]).face, Face::Bar);
        assert_eq!(
            f(&[("traffic_sign", "GB:626.2A"), ("maxweightrating", "3")]).label.text,
            "3t"
        );
        assert_eq!(
            f(&[("traffic_sign", "GB:629.2"), ("maxheight", "14'6\"")]).label.text,
            "14'6\""
        );
        let plate = f(&[("traffic_sign", "GB:953;GB:954.4")]);
        assert_eq!((plate.face, plate.label.text.as_str()), (Face::Plate, "953"));
        assert_eq!(f(&[("traffic_sign", "DE:274[50]")]).label.text, "DE:274");
        assert_eq!(f(&[("traffic_sign", "variable_message")]).label.text, "VMS");
        assert_eq!(
            f(&[("highway", "speed_camera"), ("maxspeed", "50 mph")]).label.text,
            "CAM 50"
        );
        assert!(face(&tags(&[("traffic_sign", "no")])).is_none());
        assert!(face(&tags(&[("highway", "crossing")])).is_none());
    }
}
