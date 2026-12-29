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
    /// a traffic signal's head: a dark upright box with its red, amber and green lights
    Signal = 9,
    /// a level crossing's lights: a dark box with two red lights side by side
    Wigwag = 10,
    /// a railway signal: its head, given by the first part of the words before a `|` (a letter for each lamp from the
    /// top, `G`, `Y` and `R`; `S` a semaphore's stop arm, `D` a distant's, `W` a shunting signal's two white lights),
    /// with the rest on a plate under it
    RailSignal = 11,
    /// two crossed arms: a railway crosses here
    Saltire = 12,
}

/// The saltire at an open level crossing
pub fn saltire() -> Sign {
    sign(Face::Saltire, "", RED, WHITE)
}

/// The miniature red and green lights at a crossing worked by its users
pub fn miniature_lights() -> Sign {
    sign(Face::RailSignal, "RG|", BLACK, WHITE)
}

/// A board telling a train's driver to sound the horn
pub fn whistle_board() -> Sign {
    sign(Face::Plate, "W", WHITE, BLACK)
}

/// A level crossing's pair of red lights, at the kerb where traffic stops for them
pub fn level_crossing_lights() -> Sign {
    sign(Face::Wigwag, "", BLACK, WHITE)
}

/// A traffic signal's head, standing at the kerb where traffic stops for it
pub fn signal_head() -> Sign {
    sign(Face::Signal, "", BLACK, WHITE)
}

/// A signal's head by the kind of signals (wiki: Key:traffic_signals): its label says `blinker` for a single flashing
/// amber, `emergency` for the two reds of an emergency vehicles' exit, `lane_control` for a lane's arrow and cross, and
/// nothing for ordinary signals
pub fn signal_head_for(tags: &Tags) -> Sign {
    let kind = tag(tags, "traffic_signals")
        .filter(|kind| matches!(*kind, "blinker" | "emergency" | "lane_control"))
        .unwrap_or_default();
    sign(Face::Signal, kind, BLACK, WHITE)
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
    (tag(tags, "traffic_sign").is_some_and(|v| v != "no" && v != "none") && tag(tags, "road_marking").is_none())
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
    // what the stop's tags add (wiki: Public transport, Key:request_stop, Key:pole, Key:flag): a request stop, its
    // pole and flag, a lift; then a plate instead of the flag's disc
    let mut extra: Vec<String> = Vec::new();
    if tag(tags, "request_stop") == Some("yes") {
        extra.push("REQUEST".to_owned());
    }
    if let Some(p) = tag(tags, "pole").filter(|p| *p != "no") {
        extra.push(format!("{} POLE", p.replace('_', " ").to_uppercase()));
    }
    if tag(tags, "flag") == Some("yes") {
        extra.push("FLAG".to_owned());
    }
    if tag(tags, "elevator") == Some("yes") {
        extra.push("LIFT".to_owned());
    }
    let with = |base: &str| -> String {
        let mut words = vec![base.to_owned()];
        words.extend(extra.iter().cloned());
        words.join(" · ").chars().take(SIGNAL_CHARS).collect()
    };
    if tag(tags, "highway") == Some("bus_stop") || (platform && tag(tags, "bus") == Some("yes")) {
        if !extra.is_empty() {
            return Some(sign(Face::Plate, &with("BUS"), RED, WHITE));
        }
        return Some(sign(Face::Disc, "BUS", RED, WHITE));
    }
    if tag(tags, "railway") == Some("tram_stop") || (platform && tag(tags, "tram") == Some("yes")) {
        return Some(sign(Face::Disc, "T", TRAM, WHITE));
    }
    // a platform or stop position for other vehicles: a plate naming them
    if platform || tag(tags, "public_transport") == Some("stop_position") {
        let vehicles: Vec<&str> = [
            (tag(tags, "train"), "TRAIN"),
            (tag(tags, "subway"), "SUBWAY"),
            (tag(tags, "light_rail"), "LIGHT RAIL"),
            (tag(tags, "trolleybus"), "TROLLEYBUS"),
            (tag(tags, "jeepney"), "JEEPNEY"),
        ]
        .into_iter()
        .filter(|(v, _)| *v == Some("yes"))
        .map(|(_, name)| name)
        .collect();
        if !vehicles.is_empty() {
            return Some(sign(Face::Plate, &with(&vehicles.join(" ")), BLUE, WHITE));
        }
    }
    // a level crossing's warning triangle beside the road (its barriers and lights are drawn with the road:
    // `crossings::level_crossing`); a railway signal's plate, with its `ref`
    if matches!(tag(tags, "railway"), Some("level_crossing" | "tram_level_crossing")) {
        // with its bells, chicane, supervision or kind (the table's detail rows), a plate saying so
        let details = crate::values::details(tags);
        if !details.is_empty() {
            let text: String = format!("LEVEL CROSSING {}", details.join(" "))
                .chars()
                .take(SIGNAL_CHARS)
                .collect();
            return Some(sign(Face::Plate, &text, RED, WHITE));
        }
        return Some(sign(Face::Triangle, "", RED, BLACK));
    }
    if tag(tags, "railway") == Some("signal") {
        let (text, low) = signal_words(tags);
        if let Some(head) = signal_kind(tags) {
            return Some(sign(Face::RailSignal, &format!("{head}|{text}"), BLACK, WHITE));
        }
        return Some(sign(if low { Face::Disc } else { Face::Plate }, &text, BLACK, WHITE));
    }
    if matches!(tag(tags, "railway"), Some("station" | "halt")) || tag(tags, "public_transport") == Some("station") {
        // its name (or its UIC name), and what kind of station it is when not a train station
        let mut name: String = tag(tags, "name")
            .or_else(|| tag(tags, "uic_name"))
            .unwrap_or("Station")
            .chars()
            .take(STATION_CHARS)
            .collect();
        // a train station's board is its name alone
        let kind = tag(tags, "station").filter(|k| *k != "train");
        if let Some(kind @ ("subway" | "light_rail" | "monorail" | "funicular" | "miniature")) = kind {
            name = format!("{name} · {}", kind.replace('_', " "));
        }
        return Some(sign(Face::Plate, &name, BLUE, WHITE));
    }
    None
}

/// A railway signal's head ([`Face::RailSignal`]), for a main, distant or shunting signal: as many lights as
/// `railway:signal:main:states` lists (3 when it doesn't), in the order a Network Rail head has them, and red over
/// green for other countries' (`DE-ESO:hp`)
fn signal_kind(tags: &Tags) -> Option<String> {
    let set = |key: &str| tag(tags, key).filter(|v| *v != "no");
    let (kind, code) = match (set("railway:signal:main"), set("railway:signal:distant")) {
        (Some(code), _) => ("main", code),
        (None, Some(code)) => ("distant", code),
        (None, None) => {
            let shunting = set("railway:signal:shunting").or(set("railway:signal:minor"));
            return shunting.map(|_| "W".to_owned());
        }
    };
    let distant = kind == "distant";
    let of = |part: &str| tag(tags, &format!("railway:signal:{kind}:{part}"));
    if of("form") == Some("semaphore") {
        return Some(if distant { "D" } else { "S" }.to_owned());
    }
    let states = of("states").map_or(0, |s| s.split(';').filter(|s| !s.trim().is_empty()).count());
    let abroad = code.contains(':') && !code.starts_with("GB");
    let head = match (distant, states) {
        (true, _) if abroad => "YG",
        (true, _) => "GY",
        (false, 1..=2) if abroad => "RG",
        (false, _) if abroad => "RGY",
        (false, 1 | 2) => "GR",
        (false, 0 | 3) => "GYR",
        (false, _) => "YGYR",
    };
    Some(head.to_owned())
}

/// A railway signal's words (step 5i, wiki: OpenRailwayMap/Tagging/Signal): its `ref`, then each
/// `railway:signal:<kind>=<country>:<code>` as the kind and its code, each with its sub keys' values (`:states`,
/// `:shape`, `:speed`, `:plates`…, `yes` as the sub key's name); and whether it is a low (dwarf) signal, drawn as a disc
fn signal_words(tags: &Tags) -> (String, bool) {
    let code = |v: &str| v.rsplit(':').next().unwrap_or(v).to_owned();
    let mut words: Vec<String> = tag(tags, "ref").map(|r| vec![r.to_owned()]).unwrap_or_default();
    let mut low = false;
    let signal: Vec<(&str, &str)> = tags
        .iter()
        .filter_map(|(k, v)| Some((k.strip_prefix("railway:signal:")?, v.as_str())))
        .collect();
    // (`direction` and `position` say where it faces and stands, not a kind)
    for (kind, value) in signal
        .iter()
        .filter(|(k, _)| !k.contains(':') && !matches!(*k, "direction" | "position"))
    {
        if *value == "no" {
            continue;
        }
        let mut word = (*kind).replace('_', " ");
        if *value != "yes" {
            word = format!("{word} {}", code(value));
        }
        for (key, sub) in &signal {
            let Some(part) = key.strip_prefix(kind).and_then(|k| k.strip_prefix(':')) else {
                continue;
            };
            if part.ends_with("height") && matches!(*sub, "low" | "dwarf") {
                low = true;
            }
            match *sub {
                "no" | "normal" => {}
                "yes" => word = format!("{word} {}", part.replace('_', " ")),
                // a list of states, shapes or plates: their codes
                v => {
                    let codes: Vec<String> = v.split(';').map(|x| code(x.trim())).collect();
                    word = format!("{word} {}", codes.join("/"));
                }
            }
        }
        words.push(word);
    }
    if words.is_empty() {
        words.push("SIG".to_owned());
    }
    (words.join(" · ").chars().take(SIGNAL_CHARS).collect(), low)
}

/// a signal's words longest
const SIGNAL_CHARS: usize = 40;

const TRAM: [u8; 4] = [0, 122, 61, 255];
/// a station's name board shows this much of its name
const STATION_CHARS: usize = 24;

/// A point in the street (step 5i: a bench, a hydrant, a tree, a bollard…), from the table's point rows in
/// `engine/data/values.yaml`: a plate or a disc in the row's colour, its words in black or white, whichever reads
pub fn point_face(tags: &Tags) -> Option<Sign> {
    let p = crate::values::point(tags)?;
    let [r, g, b, _] = p.colour;
    let light = 0.299 * f64::from(r) + 0.587 * f64::from(g) + 0.114 * f64::from(b) > 150.0;
    let face = if p.layer == crate::values::Layer::Disc {
        Face::Disc
    } else {
        Face::Plate
    };
    Some(sign(face, &p.word, p.colour, if light { BLACK } else { WHITE }))
}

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
    // (one painted on the road is painted: `road_marking=traffic_sign`)
    if value == "no" || value == "none" || tag(tags, "road_marking").is_some() {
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
        // another country's sign, or a name such as city_limit (with the way it faces, wiki: Key:city_limit): a plate
        // with it
        if code == "city_limit"
            && let Some(side @ ("begin" | "end")) = tag(tags, "city_limit")
        {
            return Some(sign(Face::Plate, &format!("city_limit {side}"), WHITE, BLACK));
        }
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

/// A destination sign's face where it stands (step 5h, wiki: Relation:destination_sign): a plate with its
/// `destination:ref` and destinations, in its `colour:back` and `colour:text` (white with black text untagged)
pub fn destination_face(tags: &Tags) -> Option<Sign> {
    let destination = tag(tags, "destination")?;
    let mut text = String::new();
    if let Some(r) = tag(tags, "destination:ref") {
        text.push_str(r);
        text.push(' ');
    }
    text.push_str(&destination.replace(';', " / "));
    let text: String = text.chars().take(DESTINATION_CHARS).collect();
    let back = crate::markings::read_colour(tag(tags, "colour:back"), WHITE);
    let dark = u32::from(back[0]) + u32::from(back[1]) + u32::from(back[2]) < 3 * 140;
    let colour = match tag(tags, "colour:text") {
        Some(v) => crate::markings::read_colour(Some(v), WHITE),
        None if dark => WHITE,
        None => BLACK,
    };
    Some(sign(Face::Plate, &text, back, colour))
}

/// a destination sign shows this much of its text
const DESTINATION_CHARS: usize = 32;

/// The destination sign relations' faces by their sign nodes, read from the store
fn destination_signs(store: &Store) -> HashMap<Id, Sign> {
    let mut out = HashMap::new();
    for (_, relation) in store.relations() {
        if tag(&relation.tags, "type") != Some("destination_sign") {
            continue;
        }
        let Some(face) = destination_face(&relation.tags) else {
            continue;
        };
        for m in &relation.members {
            if m.kind == crate::store::MemberKind::Node && m.role == "sign" {
                out.entry(m.id).or_insert_with(|| face.clone());
            }
        }
    }
    out
}

/// How much a face matters when faces crowd: a sign wins over a barrier, a barrier over other street furniture
/// (a bench, a bin, a camera), which also waits for zoom 19; the label layer keeps the one that matters most
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Rank {
    pub zoom: u32,
    pub priority: f32,
}

/// a sign, a stop or a destination sign
pub const SIGN_RANK: Rank = Rank {
    zoom: 18,
    priority: 8.0,
};
/// a barrier across the way (a bollard, a gate): it changes where traffic can go
pub const BARRIER_RANK: Rank = Rank {
    zoom: 18,
    priority: 5.0,
};
/// any other point in the street
pub const POINT_RANK: Rank = Rank {
    zoom: 19,
    priority: 4.0,
};

/// The rank of a point in the street by its tags
pub fn point_rank(tags: &Tags) -> Rank {
    if tag(tags, "barrier").is_some_and(|v| v != "no") {
        BARRIER_RANK
    } else {
        POINT_RANK
    }
}

/// Every sign node that stands off the roads, filed under its tile (those on a road are drawn with it)
#[derive(Debug, Default)]
pub struct SignTiles {
    signs: HashMap<Id, (TileKey, [f64; 2], Sign, Rank)>,
    by_tile: HashMap<TileKey, Vec<Id>>,
}

impl SignTiles {
    pub fn new() -> Self {
        Self::default()
    }

    /// Reads the nodes a batch changed again; returns the tiles whose signs changed
    pub fn update(&mut self, store: &Store, nodes: &[Id]) -> Vec<TileKey> {
        let mut tiles = vec![];
        let destinations = if nodes.is_empty() {
            HashMap::new()
        } else {
            destination_signs(store)
        };
        for id in nodes {
            if let Some((tile, _, _, _)) = self.signs.remove(id) {
                tiles.push(tile);
                if let Some(ids) = self.by_tile.get_mut(&tile) {
                    ids.retain(|i| i != id);
                    if ids.is_empty() {
                        self.by_tile.remove(&tile);
                    }
                }
            }
            let Some(node) = store.node(*id) else { continue };
            // a sign on a road's way is drawn beside it, with the road; a point in the street (a bollard) where it is
            let on_road = store
                .ways_of(*id)
                .iter()
                .any(|w| store.way(*w).is_some_and(|w| tag(&w.tags, "highway").is_some()));
            let point = || point_face(&node.tags).map(|f| (f, point_rank(&node.tags)));
            let found = if on_road {
                (!is_sign(&node.tags)).then(point).flatten()
            } else {
                face(&node.tags)
                    .or_else(|| destinations.get(id).cloned())
                    .map(|f| (f, SIGN_RANK))
                    .or_else(point)
            };
            let Some((sign, rank)) = found else {
                continue;
            };
            let tile = tile_of(node.lon, node.lat);
            tiles.push(tile);
            self.signs.insert(*id, (tile, [node.lon, node.lat], sign, rank));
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

    /// The signs filed under a tile: where each stands (longitude, latitude), its face and its rank
    pub fn in_tile(&self, key: TileKey) -> Vec<(&[f64; 2], &Sign, Rank)> {
        self.by_tile
            .get(&key)
            .into_iter()
            .flatten()
            .filter_map(|id| self.signs.get(id).map(|(_, at, s, r)| (at, s, *r)))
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
    fn a_destination_sign_is_drawn_at_its_sign_node() {
        use crate::store::{Member, MemberKind, Node, Relation};
        let mut store = Store::new();
        store.set_node(
            9,
            Node {
                lon: 0.0,
                lat: 51.0,
                tags: Tags::new(),
            },
        );
        let mut signs = SignTiles::new();
        let dirty = store.take_dirty_nodes();
        signs.update(&store, &dirty);
        assert!(signs.tiles().is_empty());
        store.set_relation(
            1,
            Relation {
                members: vec![Member {
                    kind: MemberKind::Node,
                    id: 9,
                    role: "sign".into(),
                }],
                tags: tags(&[
                    ("type", "destination_sign"),
                    ("destination", "Boston;Spilsby"),
                    ("destination:ref", "A16"),
                    ("colour:back", "green"),
                ]),
            },
        );
        let dirty = store.take_dirty_nodes();
        signs.update(&store, &dirty);
        let tile = signs.tiles()[0];
        let (_, sign, _) = signs.in_tile(tile)[0];
        assert_eq!(sign.label.text, "A16 Boston / Spilsby");
        assert_eq!(sign.label.colour, WHITE);
    }

    #[test]
    fn points_in_the_street_stand_where_they_are_mapped_even_on_a_road() {
        use crate::store::{Node, Way};
        let mut store = Store::new();
        let node = |lon: f64, t: &[(&str, &str)]| Node {
            lon,
            lat: 51.0,
            tags: tags(t),
        };
        store.set_node(1, node(0.0, &[("barrier", "bollard")]));
        store.set_node(2, node(0.001, &[]));
        store.set_node(3, node(0.0005, &[("emergency", "fire_hydrant")]));
        store.set_way(
            10,
            Way {
                nodes: vec![1, 2],
                tags: tags(&[("highway", "residential")]),
            },
        );
        let mut signs = SignTiles::new();
        signs.update(&store, &[1, 2, 3]);
        let faces: Vec<_> = signs
            .tiles()
            .into_iter()
            .flat_map(|t| {
                signs
                    .in_tile(t)
                    .into_iter()
                    .map(|(_, s, r)| (s.face, s.label.text.clone(), r))
                    .collect::<Vec<_>>()
            })
            .collect();
        // a bollard changes where traffic goes, so it outranks the hydrant and shows from zoom 18
        assert!(faces.contains(&(Face::Plate, "BOLLARD".to_owned(), BARRIER_RANK)));
        assert!(faces.contains(&(Face::Disc, "H".to_owned(), POINT_RANK)));
        assert_eq!(faces.len(), 2);
    }

    #[test]
    fn a_stop_says_what_its_tags_add() {
        let plain = face(&tags(&[("highway", "bus_stop")])).unwrap();
        assert_eq!(plain.face, Face::Disc);
        let request = face(&tags(&[
            ("highway", "bus_stop"),
            ("request_stop", "yes"),
            ("pole", "flag"),
        ]))
        .unwrap();
        assert_eq!(
            (request.face, request.label.text.as_str()),
            (Face::Plate, "BUS · REQUEST · FLAG POLE")
        );
        let train = face(&tags(&[("public_transport", "platform"), ("train", "yes")])).unwrap();
        assert_eq!(train.label.text, "TRAIN");
    }

    #[test]
    fn a_level_crossing_with_bells_says_so() {
        let bells = face(&tags(&[("railway", "level_crossing"), ("crossing:bell", "yes")])).unwrap();
        assert_eq!(
            (bells.face, bells.label.text.as_str()),
            (Face::Plate, "LEVEL CROSSING BELL")
        );
    }

    #[test]
    fn a_railway_signal_shows_its_kinds_and_their_states() {
        let main = face(&tags(&[
            ("railway", "signal"),
            ("ref", "C12"),
            ("railway:signal:main", "FR:CARRE"),
            ("railway:signal:main:states", "FR:C;FR:VL;FR:A"),
            ("railway:signal:main:clearing_light", "no"),
        ]))
        .unwrap();
        assert_eq!(
            (main.face, main.label.text.as_str()),
            (Face::RailSignal, "RGY|C12 · main CARRE C/VL/A")
        );
        let dwarf = face(&tags(&[
            ("railway", "signal"),
            ("railway:signal:shunting", "DE-ESO:sh"),
            ("railway:signal:shunting:height", "dwarf"),
        ]))
        .unwrap();
        assert_eq!(
            (dwarf.face, dwarf.label.text.as_str()),
            (Face::RailSignal, "W|shunting sh dwarf")
        );
        let head = |t: &[(&str, &str)]| signal_kind(&tags(t));
        assert_eq!(head(&[("railway:signal:main", "GB-NR:colour")]).as_deref(), Some("GYR"));
        assert_eq!(head(&[("railway:signal:distant", "GB-NR:d")]).as_deref(), Some("GY"));
        assert_eq!(
            head(&[
                ("railway:signal:main", "yes"),
                ("railway:signal:main:form", "semaphore")
            ])
            .as_deref(),
            Some("S")
        );
        assert_eq!(head(&[("railway:signal:speed_limit", "yes")]), None);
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
