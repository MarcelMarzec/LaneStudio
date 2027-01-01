//! Signs drawn where they stand (plan step 5c): traffic signs ([`traffic_sign=*`](https://wiki.openstreetmap.org/wiki/Key:traffic_sign)),
//! variable message signs (`traffic_sign=variable_message`), enforcement cameras (`highway=speed_camera`, and the
//! devices of `type=enforcement` relations), stops and stations, and the points in the street of the table in
//! `engine/data/values.yaml`. Here is what each one is; the label layer draws its picture
//! (`modules/lanes/engine/pictures.ts`), from zoom 18.
//!
//! - A sign on a post ([`Face::Post`]) is named by its code as tagged (`GB:670`), with its value (`30`, from
//!   `GB:670[30]` or the node's `maxspeed`); several on one post (`GB:616;GB:954`) are drawn one above the other. A code
//!   without a drawing is a plate with the code (a UK one without its `GB:`).
//! - A point in the street ([`Face::Picture`]) is its picture on a badge, or on the ground at its size
//!   ([`Face::Ground`]: a tree, a lamp and its light).
//! - A sign on a road's way stands beyond the kerb of the traffic it faces ([`crate::crossings`]); one off the road
//!   where it is mapped.

use std::collections::HashMap;

use crate::labels::Label;
use crate::regions::tag;
use crate::store::{Id, MemberKind, Store, Tags};
use crate::tiles::{TileKey, tile_of};

/// How the label layer draws a sign's face (its `kind`, after the lane label's 0 and the shield's 1)
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Face {
    /// a traffic signal's head: a dark upright box with its red, amber and green lights
    Signal = 9,
    /// a level crossing's lights: a dark box with two red lights side by side
    Wigwag = 10,
    /// a railway signal: its head, given by the first part of the words before a `|` (a letter for each lamp from the
    /// top, `G`, `Y` and `R`; `S` a semaphore's stop arm, `D` a distant's, `W` a shunting signal's two white lights,
    /// `P` a post with a blank board), with the rest written under it when zoomed right in
    RailSignal = 11,
    /// two crossed arms: a railway crosses here
    Saltire = 12,
    /// a picture on a badge in the background colour: `picture|value|note`
    Picture = 13,
    /// signs on a post, lowest first, `code|value|note` each, with [`NEXT_FACE`] between them
    Post = 14,
    /// a picture on the ground, at its size: `picture|metres|note`
    Ground = 15,
    /// words with no box, for what a road's tags say that its drawing doesn't
    Note = 16,
    /// a direction sign, laid out by the page from its tags ([`crate::direction_signs`]); its angle is the way out from
    /// its road
    Direction = 17,
}

/// What separates the faces on one post in a label's words
pub const NEXT_FACE: char = '\u{1e}';
/// What separates a picture's words from the node it is of, so a click on it selects the node
pub const NODE_MARK: char = '\u{1f}';
/// The angle of a picture that faces no known way (a facing is in radians clockwise from north)
pub const NO_FACING: f64 = 1000.0;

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
    post("lanes-whistle", "", "")
}

/// A level crossing's light board, at the kerb where traffic stops for it, under a saltire at an open crossing
pub fn level_crossing_lights(saltire: bool) -> Sign {
    sign(Face::Wigwag, if saltire { "saltire" } else { "" }, BLACK, WHITE)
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
    /// the way it faces, in radians clockwise from north
    pub facing: Option<f64>,
    /// the node it is of
    pub node: Option<Id>,
}

impl Sign {
    pub fn new(face: Face, label: Label) -> Self {
        Self {
            face,
            label,
            facing: None,
            node: None,
        }
    }

    /// The same sign, standing for a node
    pub fn of(mut self, node: Id) -> Self {
        self.node = Some(node);
        self
    }

    /// The same sign, facing a way unless its own tags said which
    pub fn facing(mut self, bearing: Option<f64>) -> Self {
        self.facing = self.facing.or(bearing);
        self
    }
}

const RED: [u8; 4] = [200, 16, 46, 255];
const BLUE: [u8; 4] = [0, 94, 184, 255];
const WHITE: [u8; 4] = [255, 255, 255, 255];
const BLACK: [u8; 4] = [20, 20, 20, 255];
/// what a note's words are edged with
const NOTE_BACK: [u8; 4] = [40, 44, 52, 215];
const TRAM: [u8; 4] = [0, 122, 61, 255];

fn sign(face: Face, text: &str, background: [u8; 4], colour: [u8; 4]) -> Sign {
    Sign::new(
        face,
        Label {
            text: text.to_owned(),
            background,
            colour,
        },
    )
}

/// words that can stand between the marks of a picture's label
fn clean(text: &str) -> String {
    text.chars()
        .filter(|c| !matches!(c, '|' | '\u{1e}' | '\u{1f}'))
        .collect()
}

/// A sign on a post: its code or drawing, its value and a note
fn post(code: &str, value: &str, note: &str) -> Sign {
    let text = format!("{}|{}|{}", clean(code), clean(value), clean(note));
    sign(Face::Post, &text, WHITE, BLACK)
}

/// A limit's sign where its stretch starts, by the key it is tagged with (`maxheight`)
pub fn limit_sign(key: &str, value: &str) -> Sign {
    post(&format!("limit:{}", key.split(':').next().unwrap_or(key)), value, "")
}

/// Marks a label among a marking's words that is a picture (`as_word`)
const PICTURE_WORD: char = '\u{1d}';

/// Pictures painted on the ground this many metres across: a parking space's wheelchair
pub fn painted(pictures: &[String], metres: f64) -> Sign {
    sign(Face::Ground, &format!("{}|{metres}|", pictures.join("+")), WHITE, WHITE)
}

/// A picture painted on the road this many metres across, in a colour: a symbol, words (`write:BUS LANE`) or a limit
/// (`roundel:30`, `roundel:national`, `roundel:motorway`, `roundel:min:30`)
pub fn on_road(picture: &str, metres: f64, colour: [u8; 4]) -> Sign {
    let metres = (metres * 100.0).round() / 100.0;
    sign(Face::Ground, &format!("{}|{metres}|", clean(picture)), WHITE, colour)
}

/// A parking badge: a P, with what else it says under it
pub fn parking_badge(words: &str) -> Sign {
    badge("maki-parking", words.trim_start_matches("P · "), BLUE)
}

/// A sign as one of a marking's words, which `from_word` reads back
pub fn as_word(sign: Sign) -> Label {
    let kind = if sign.face == Face::Ground { 'g' } else { 'p' };
    Label {
        text: format!("{PICTURE_WORD}{kind}{}", sign.label.text),
        ..sign.label
    }
}

/// The sign a marking's word is, if it is one
pub fn from_word(word: &Label) -> Option<Sign> {
    let rest = word.text.strip_prefix(PICTURE_WORD)?;
    let face = if rest.starts_with('g') {
        Face::Ground
    } else {
        Face::Picture
    };
    Some(Sign::new(
        face,
        Label {
            text: rest[1..].to_owned(),
            ..word.clone()
        },
    ))
}

/// A picture on a badge
pub(crate) fn badge(picture: &str, note: &str, background: [u8; 4]) -> Sign {
    sign(Face::Picture, &format!("{picture}||{}", clean(note)), background, WHITE)
}

/// Whether a node is a sign this module draws
pub fn is_sign(tags: &Tags) -> bool {
    (tag(tags, "traffic_sign").is_some_and(|v| v != "no" && v != "none") && tag(tags, "road_marking").is_none())
        || tag(tags, "highway") == Some("speed_camera")
        || exit_number(tags).is_some()
        || stop(tags).is_some()
}

/// A motorway junction's number (`highway=motorway_junction` with `ref=*`)
fn exit_number(tags: &Tags) -> Option<&str> {
    (tag(tags, "highway") == Some("motorway_junction"))
        .then(|| tag(tags, "ref"))
        .flatten()
        .filter(|r| r.len() <= 8)
}

/// The number at the start of a value: `30 mph` → `30`, `7.5` → `7.5`
fn number(value: &str) -> Option<&str> {
    let end = value
        .find(|c: char| !(c.is_ascii_digit() || c == '.'))
        .unwrap_or(value.len());
    (end > 0).then(|| &value[..end])
}

const COMPASS: [&str; 16] = [
    "N", "NNE", "NE", "ENE", "E", "ESE", "SE", "SSE", "S", "SSW", "SW", "WSW", "W", "WNW", "NW", "NNW",
];

/// A direction as a bearing in radians clockwise from north: degrees, a compass point, or the middle of a range
/// (`45-90`); none for `forward` and `backward`
pub fn bearing(value: &str) -> Option<f64> {
    let v = value.trim().to_uppercase();
    if let Some(i) = COMPASS.iter().position(|c| *c == v) {
        return Some((i as f64 * 22.5).to_radians());
    }
    if let Some((a, b)) = v.split_once('-')
        && let (Ok(a), Ok(b)) = (a.trim().parse::<f64>(), b.trim().parse::<f64>())
    {
        let b = if b < a { b + 360.0 } else { b };
        return Some(((a + b) / 2.0 % 360.0).to_radians());
    }
    v.parse::<f64>()
        .ok()
        .filter(|d| d.is_finite())
        .map(|d| d.rem_euclid(360.0).to_radians())
}

/// The way a node's tags say it faces
fn faces(tags: &Tags) -> Option<f64> {
    ["direction", "camera:direction", "traffic_sign:direction"]
        .iter()
        .find_map(|k| tag(tags, k).and_then(bearing))
}

/// A stop's or station's sign (step 5g, wiki: Public transport): a bus stop's flag (`highway=bus_stop`, or a
/// platform with `bus=yes`) and its shelter, a tram stop's (`railway=tram_stop`, or a platform with `tram=yes`), and a
/// station's (`railway=station|halt`, `public_transport=station`); and a level crossing's and a railway signal's
fn stop(tags: &Tags) -> Option<Sign> {
    let yes = |key: &str| tag(tags, key) == Some("yes");
    let platform = tag(tags, "public_transport") == Some("platform");
    // what the stop's tags add (wiki: Public transport, Key:request_stop, Key:pole, Key:flag): a request stop, its
    // pole and flag, a lift
    let mut extra: Vec<String> = Vec::new();
    if yes("request_stop") {
        extra.push("request".to_owned());
    }
    if let Some(p) = tag(tags, "pole").filter(|p| *p != "no") {
        extra.push(format!("{} pole", p.replace('_', " ")));
    }
    if yes("flag") {
        extra.push("flag".to_owned());
    }
    if yes("elevator") {
        extra.push("lift".to_owned());
    }
    let extra: String = extra.join(" · ").chars().take(SIGNAL_CHARS).collect();
    if tag(tags, "highway") == Some("bus_stop") || (platform && yes("bus")) {
        let picture = if yes("shelter") {
            "lanes-bus-shelter"
        } else {
            "lanes-bus-stop"
        };
        return Some(post(picture, "", &extra));
    }
    if tag(tags, "railway") == Some("tram_stop") || (platform && yes("tram")) {
        return Some(sign(Face::Picture, &format!("temaki-tram||{extra}"), TRAM, WHITE));
    }
    // a platform or stop position for other vehicles: the first of them
    if platform || tag(tags, "public_transport") == Some("stop_position") {
        let vehicle = [
            ("train", "temaki-train"),
            ("subway", "temaki-subway"),
            ("light_rail", "temaki-light_rail"),
            ("trolleybus", "temaki-trolleybus"),
            ("jeepney", "temaki-bus"),
        ]
        .into_iter()
        .find(|(key, _)| yes(key));
        if let Some((_, picture)) = vehicle {
            return Some(badge(picture, &extra, BLUE));
        }
    }
    // a level crossing's warning triangle beside the road (its barriers and lights are drawn with the road:
    // `crossings::level_crossing`), with its bells, chicane, supervision or kind (the table's detail rows)
    if matches!(tag(tags, "railway"), Some("level_crossing" | "tram_level_crossing")) {
        let details: String = crate::values::details(tags)
            .join(" · ")
            .to_lowercase()
            .chars()
            .take(SIGNAL_CHARS)
            .collect();
        return Some(post("lanes-level-crossing", "", &details));
    }
    if tag(tags, "railway") == Some("signal") {
        let words = signal_words(tags);
        let head = signal_kind(tags).unwrap_or_else(|| "P".to_owned());
        return Some(sign(
            Face::RailSignal,
            &format!("{head}|{}", clean(&words)),
            BLACK,
            WHITE,
        ));
    }
    if matches!(tag(tags, "railway"), Some("station" | "halt")) || tag(tags, "public_transport") == Some("station") {
        // what kind of station it is (its name is iD's label)
        let picture = match tag(tags, "station") {
            Some("subway") => "temaki-subway",
            Some("light_rail") => "temaki-light_rail",
            Some("monorail") => "temaki-monorail",
            Some("funicular") => "temaki-cable",
            Some("miniature") => "temaki-train_kids",
            _ if tag(tags, "amenity") == Some("bus_station") || (yes("bus") && !yes("train")) => "temaki-bus",
            _ => "temaki-train",
        };
        return Some(badge(picture, "", BLUE));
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
/// `:shape`, `:speed`, `:plates`…, `yes` as the sub key's name)
fn signal_words(tags: &Tags) -> String {
    let code = |v: &str| v.rsplit(':').next().unwrap_or(v).to_owned();
    let mut words: Vec<String> = tag(tags, "ref").map(|r| vec![r.to_owned()]).unwrap_or_default();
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
    words.join(" · ").chars().take(SIGNAL_CHARS).collect()
}

/// a signal's words longest
const SIGNAL_CHARS: usize = 40;

/// The picture of what grows somewhere and how wide it is in metres: a tree's kind of leaves, and its crown as measured
/// (wiki: Key:leaf_type, Key:diameter_crown); one tree and a row of them alike
pub(crate) fn growing<'a>(tags: &Tags, picture: &'a str, metres: f64) -> (&'a str, f64) {
    let across = tag(tags, "diameter_crown")
        .and_then(number)
        .and_then(|n| n.parse::<f64>().ok())
        .map_or(metres, |n| n.clamp(1.0, 40.0));
    let palm = tag(tags, "leaf_type") == Some("palm") || tag(tags, "genus") == Some("Phoenix");
    let picture = match (picture, tag(tags, "leaf_type")) {
        ("tree", _) if palm => "palm",
        ("tree", Some("needleleaved")) => "conifer",
        (name, _) => name,
    };
    (picture, across)
}

/// One of a way's row of pictures on the ground (a row of trees): a click on it selects the way
pub(crate) fn in_row(picture: &str, across: f64, way: Id) -> Sign {
    sign(
        Face::Ground,
        &format!("{picture}|{across}|{NODE_MARK}w{way}"),
        BLACK,
        WHITE,
    )
}

/// A point in the street (step 5i: a bench, a hydrant, a tree, a bollard…), from the table's point rows in
/// `engine/data/values.yaml`: its picture on a badge in the row's colour, or on the ground at its size
pub fn point_face(tags: &Tags) -> Option<Sign> {
    let p = crate::values::point(tags)?;
    let note = clean(&p.note);
    let made = match p.ground {
        Some(metres) => {
            let (picture, across) = growing(tags, &p.picture, metres);
            sign(Face::Ground, &format!("{picture}|{across}|{note}"), p.colour, WHITE)
        }
        // (what a crossing's or signal's tags add to its drawing)
        None if p.picture.is_empty() => sign(Face::Note, &note, NOTE_BACK, WHITE),
        None => {
            // (a street cabinet with what is in it on its door)
            let door = match tag(tags, "utility") {
                Some("power" | "street_lighting") if p.picture.ends_with("-street_cabinet") => "_bolt",
                Some("water") if p.picture.ends_with("-street_cabinet") => "_drop",
                _ => "",
            };
            sign(Face::Picture, &format!("{}{door}||{note}", p.picture), p.colour, WHITE)
        }
    };
    Some(made.facing(faces(tags)))
}

/// The value a sign's node gives it where the sign has none in brackets: a speed, weight or size of its own
fn value_on_node(tags: &Tags, code: &str) -> String {
    let keys: &[&str] = match code {
        "GB:670" | "GB:674" | "GB:676" | "GB:675A" | "maxspeed" => &["maxspeed"],
        "GB:672" | "minspeed" => &["minspeed"],
        "GB:626.2A" => &["maxweightrating", "maxweight"],
        "GB:622.1A" => &["maxweightrating:hgv", "maxweightrating:goods", "maxweightrating"],
        "GB:626" | "GB:626.1" => &["maxweight"],
        "GB:628.1" => &["maxaxleload"],
        "GB:629" | "GB:629A" => &["maxwidth"],
        "GB:629.1" => &["maxlength"],
        "GB:629.2" | "GB:629.2A" => &["maxheight"],
        "city_limit" => &["name"],
        "hazard" => &["hazard"],
        // another country's sign: the one limit its node has
        _ if !code.starts_with("GB:") => &[
            "maxspeed",
            "maxweight",
            "maxweightrating",
            "maxaxleload",
            "maxheight",
            "maxwidth",
            "maxlength",
            "minspeed",
        ],
        _ => &[],
    };
    keys.iter()
        .find_map(|k| Some((*k, tag(tags, k)?)))
        .map(|(key, v)| with_unit(key, v))
        .unwrap_or_default()
}

/// A limit as its sign shows it: a speed's number alone, a weight in tonnes as `3t`, a size as tagged
fn with_unit(key: &str, value: &str) -> String {
    match number(value) {
        Some(n) if key.ends_with("speed") => n.to_owned(),
        Some(n) if n.len() == value.trim().len() && (key.contains("weight") || key.contains("load")) => format!("{n}t"),
        _ => value.trim().to_owned(),
    }
}

/// The signs in a `traffic_sign=*` value, each its code and the value in its brackets: several are separated by `;`
/// or `,`, and a country given once counts for the numbers after it (`GB:616,954`)
fn codes(value: &str) -> Vec<(String, String)> {
    let mut out = vec![];
    let mut country = String::new();
    // (not at a comma inside brackets)
    let mut depth = 0;
    let parts = value.split(|c: char| {
        match c {
            '[' => depth += 1,
            ']' => depth -= 1,
            _ => {}
        }
        depth <= 0 && matches!(c, ';' | ',')
    });
    for part in parts {
        let mut part = part.trim();
        if let Some((prefix, rest)) = part.split_once(':')
            && (2..=3).contains(&prefix.len())
            && prefix.chars().all(|c| c.is_ascii_alphabetic())
        {
            country = prefix.to_uppercase();
            part = rest.trim();
        }
        let (code, bracket) = match part.split_once('[') {
            Some((code, rest)) => (code.trim(), rest.trim_end_matches(']').trim()),
            None => (part, ""),
        };
        if code.is_empty() {
            continue;
        }
        let known = code.starts_with(|c: char| c.is_ascii_digit()) || part != code || !country.is_empty();
        let named = code.chars().all(|c| c.is_ascii_lowercase() || c == '_');
        let full = if known && !named && !country.is_empty() {
            format!("{country}:{code}")
        } else {
            code.to_owned()
        };
        out.push((full, bracket.to_owned()));
    }
    out
}

/// The face of a sign node, or `None` when it isn't one
pub fn face(tags: &Tags) -> Option<Sign> {
    if let Some(stop) = stop(tags) {
        return Some(stop.facing(faces(tags)));
    }
    if tag(tags, "highway") == Some("speed_camera") {
        let speed = tag(tags, "maxspeed").and_then(number).unwrap_or("");
        return Some(post("lanes-camera", speed, "").facing(faces(tags)));
    }
    if let Some(number) = exit_number(tags) {
        return Some(post("lanes-exit", number, ""));
    }
    let value = ["traffic_sign", "traffic_sign:forward", "traffic_sign:backward"]
        .iter()
        .find_map(|k| tag(tags, k))?;
    // (a sign painted on the road is drawn with the markings)
    if value == "no" || value == "none" || tag(tags, "road_marking") == Some("traffic_sign") {
        return None;
    }
    if value == "variable_message" {
        return Some(post("lanes-message", "", "").facing(faces(tags)));
    }
    let on_post: Vec<String> = codes(value)
        .into_iter()
        .take(POST_SIGNS)
        .enumerate()
        .map(|(i, (code, bracket))| {
            // (the node's own limit is its first sign's)
            let value = if !bracket.is_empty() {
                let speed = matches!(code.as_str(), "GB:670" | "GB:672" | "GB:674" | "GB:676" | "maxspeed");
                number(&bracket)
                    .filter(|_| speed)
                    .map_or(bracket.clone(), str::to_owned)
            } else if i == 0 {
                value_on_node(tags, &code)
            } else {
                String::new()
            };
            format!("{}|{}|", clean(&code), clean(&value))
        })
        .collect();
    if on_post.is_empty() {
        return None;
    }
    let text = on_post.join(&NEXT_FACE.to_string());
    Some(sign(Face::Post, &text, WHITE, BLACK).facing(faces(tags)))
}

/// the most signs drawn on one post
const POST_SIGNS: usize = 4;

/// The enforcement cameras of `type=enforcement` relations: each device's node, with what it enforces and its limit
fn cameras(store: &Store) -> HashMap<Id, Sign> {
    let mut out = HashMap::new();
    for (_, relation) in store.relations() {
        if tag(&relation.tags, "type") != Some("enforcement") {
            continue;
        }
        for m in relation
            .members
            .iter()
            .filter(|m| m.kind == MemberKind::Node && m.role == "device")
        {
            let own = store.node(m.id).and_then(|n| tag(&n.tags, "maxspeed"));
            let limit = own
                .or_else(|| tag(&relation.tags, "maxspeed"))
                .and_then(number)
                .unwrap_or("");
            let picture = match tag(&relation.tags, "enforcement") {
                Some("average_speed") => "lanes-camera-average",
                Some("traffic_signals") => "lanes-camera-red-light",
                _ => "lanes-camera",
            };
            out.entry(m.id).or_insert_with(|| post(picture, limit, ""));
        }
    }
    out
}

/// A camera's face with what its enforcement relation and its road say: average speed or red light, and the limit
pub fn camera_face(store: &Store, id: Id, tags: &Tags) -> Option<Sign> {
    if tag(tags, "highway") != Some("speed_camera") {
        return None;
    }
    let on_road = || {
        let ways = store.ways_of(id).iter().filter_map(|w| store.way(*w));
        ways.filter_map(|w| tag(&w.tags, "maxspeed").and_then(number)).next()
    };
    let found = cameras(store).remove(&id).unwrap_or_else(|| {
        let limit = tag(tags, "maxspeed").and_then(number).or_else(on_road).unwrap_or("");
        post("lanes-camera", limit, "")
    });
    Some(found.facing(faces(tags)))
}

/// The destination sign relations' faces by their sign nodes, read from the store
fn destination_signs(store: &Store) -> HashMap<Id, Sign> {
    let mut out = HashMap::new();
    for (id, relation) in store.relations() {
        let Some(face) = crate::direction_signs::at_node(store, id, relation) else {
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
/// a barrier across the way (a bollard, a gate), as it changes where traffic can go, and what is drawn on the ground
pub const BARRIER_RANK: Rank = Rank {
    zoom: 18,
    priority: 5.0,
};
/// any other point in the street
pub const POINT_RANK: Rank = Rank {
    zoom: 18,
    priority: 4.0,
};
/// words of what a point's tags add, zoomed right in
const NOTE_RANK: Rank = Rank {
    zoom: 20,
    priority: 2.0,
};

/// The rank of a point in the street by its tags
pub fn point_rank(tags: &Tags) -> Rank {
    if tag(tags, "barrier").is_some_and(|v| v != "no") || crate::values::point(tags).is_some_and(|p| p.ground.is_some())
    {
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
    /// the networks the Layers pane hides
    pub hidden: crate::utilities::Hidden,
}

impl SignTiles {
    pub fn new() -> Self {
        Self::default()
    }

    /// Reads the nodes a batch changed again; returns the tiles whose signs changed
    pub fn update(&mut self, store: &Store, nodes: &[Id]) -> Vec<TileKey> {
        let mut tiles = vec![];
        let (destinations, cameras) = if nodes.is_empty() {
            (HashMap::new(), HashMap::new())
        } else {
            (destination_signs(store), cameras(store))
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
            if self.hidden.hides(&node.tags, *id) {
                continue;
            }
            // a sign on a road's way is drawn beside it, with the road; a point in the street (a bollard) where it is
            let ways: Vec<_> = store.ways_of(*id).iter().filter_map(|w| store.way(*w)).collect();
            let on_road = ways.iter().any(|w| tag(&w.tags, "highway").is_some());
            // (what is drawn as it is, across its road, its track or its water, needs no picture; what is written of
            // it stays)
            let on: Vec<&Tags> = ways.iter().map(|w| &w.tags).collect();
            let drawn = crate::fixtures::draws_node(&node.tags, &on)
                || (crate::barriers::is_barred(&node.tags) && ways.iter().any(|w| crate::network::is_lane_road(w)));
            let point = || {
                point_face(&node.tags)
                    .filter(|f| !drawn || f.face == Face::Note)
                    .map(|f| {
                        let rank = if f.face == Face::Note {
                            NOTE_RANK
                        } else {
                            point_rank(&node.tags)
                        };
                        (f, rank)
                    })
            };
            let camera = || camera_face(store, *id, &node.tags).or_else(|| cameras.get(id).cloned());
            let found = if on_road {
                let destination = || destinations.get(id).cloned().map(|f| (f, SIGN_RANK));
                (!is_sign(&node.tags)).then(|| destination().or_else(point)).flatten()
            } else {
                camera()
                    .or_else(|| face(&node.tags))
                    .or_else(|| destinations.get(id).cloned())
                    .map(|f| (f, SIGN_RANK))
                    .or_else(point)
            };
            let Some((sign, rank)) = found else {
                continue;
            };
            let tile = tile_of(node.lon, node.lat);
            tiles.push(tile);
            self.signs.insert(*id, (tile, [node.lon, node.lat], sign.of(*id), rank));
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
        assert_eq!(sign.face, Face::Direction);
        assert_eq!(
            sign.label.text,
            "relation||||\u{1e}destination=Boston;Spilsby\u{1e}destination:ref=A16\u{1e}colour:back=green\u{1f}r1"
        );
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
        store.set_node(4, node(0.0007, &[("barrier", "bollard")]));
        store.set_node(5, node(0.0008, &[]));
        store.set_way(
            11,
            Way {
                nodes: vec![4, 5],
                tags: tags(&[("highway", "footway")]),
            },
        );
        let mut signs = SignTiles::new();
        signs.update(&store, &[1, 2, 3, 4, 5]);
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
        // the road's bollard is drawn across it; the path's changes where people go, so it outranks the hydrant and shows from zoom 18
        assert!(faces.contains(&(Face::Picture, "temaki-bollard||".to_owned(), BARRIER_RANK)));
        assert!(faces.contains(&(Face::Picture, "temaki-fire_hydrant||".to_owned(), POINT_RANK)));
        assert_eq!(faces.len(), 2);
    }

    #[test]
    fn a_stop_says_what_its_tags_add() {
        let plain = face(&tags(&[("highway", "bus_stop")])).unwrap();
        assert_eq!(
            (plain.face, plain.label.text.as_str()),
            (Face::Post, "lanes-bus-stop||")
        );
        let shelter = face(&tags(&[("highway", "bus_stop"), ("shelter", "yes")])).unwrap();
        assert_eq!(shelter.label.text, "lanes-bus-shelter||");
        let request = face(&tags(&[
            ("highway", "bus_stop"),
            ("request_stop", "yes"),
            ("pole", "flag"),
        ]))
        .unwrap();
        assert_eq!(
            (request.face, request.label.text.as_str()),
            (Face::Post, "lanes-bus-stop||request · flag pole")
        );
        let train = face(&tags(&[("public_transport", "platform"), ("train", "yes")])).unwrap();
        assert_eq!(
            (train.face, train.label.text.as_str()),
            (Face::Picture, "temaki-train||")
        );
    }

    #[test]
    fn a_level_crossing_with_bells_says_so() {
        let bells = face(&tags(&[("railway", "level_crossing"), ("crossing:bell", "yes")])).unwrap();
        assert_eq!(
            (bells.face, bells.label.text.as_str()),
            (Face::Post, "lanes-level-crossing||bell")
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
        let platform = face(&tags(&[("public_transport", "platform"), ("tram", "yes")])).unwrap();
        assert_eq!(platform.label.text, "temaki-tram||");
        // (its name is iD's label)
        let station = face(&tags(&[("railway", "station"), ("name", "London Waterloo")])).unwrap();
        assert_eq!(
            (station.face, station.label.text.as_str()),
            (Face::Picture, "temaki-train||")
        );
        let tube = face(&tags(&[("railway", "station"), ("station", "subway")])).unwrap();
        assert_eq!(tube.label.text, "temaki-subway||");
        assert!(face(&tags(&[("public_transport", "platform")])).is_none());
        assert_eq!(
            face(&tags(&[("railway", "level_crossing")])).unwrap().label.text,
            "lanes-level-crossing||"
        );
    }

    #[test]
    fn signs_are_named_by_their_code_with_their_value() {
        let f = |t: &[(&str, &str)]| {
            let sign = face(&tags(t)).unwrap();
            assert_eq!(sign.face, Face::Post);
            sign.label.text
        };
        assert_eq!(f(&[("traffic_sign", "GB:670[30]")]), "GB:670|30|");
        assert_eq!(f(&[("traffic_sign", "GB:670"), ("maxspeed", "40 mph")]), "GB:670|40|");
        assert_eq!(
            f(&[("traffic_sign", "maxspeed"), ("maxspeed", "40 mph")]),
            "maxspeed|40|"
        );
        assert_eq!(f(&[("traffic_sign", "GB:616")]), "GB:616||");
        assert_eq!(
            f(&[("traffic_sign", "GB:626.2A"), ("maxweightrating", "3")]),
            "GB:626.2A|3t|"
        );
        assert_eq!(
            f(&[("traffic_sign", "GB:629.2"), ("maxheight", "14'6\"")]),
            "GB:629.2|14'6\"|"
        );
        assert_eq!(f(&[("traffic_sign", "DE:274[50]")]), "DE:274|50|");
        assert_eq!(f(&[("traffic_sign", "DE:274-50"), ("maxspeed", "50")]), "DE:274-50|50|");
        assert_eq!(f(&[("traffic_sign", "variable_message")]), "lanes-message||");
        assert_eq!(f(&[("traffic_sign:forward", "GB:602")]), "GB:602||");
        assert_eq!(
            f(&[("traffic_sign", "city_limit"), ("name", "Lincoln")]),
            "city_limit|Lincoln|"
        );
        assert_eq!(
            f(&[("highway", "speed_camera"), ("maxspeed", "50 mph")]),
            "lanes-camera|50|"
        );
        assert_eq!(f(&[("highway", "motorway_junction"), ("ref", "12")]), "lanes-exit|12|");
        assert!(face(&tags(&[("highway", "motorway_junction")])).is_none());
        assert!(face(&tags(&[("traffic_sign", "no")])).is_none());
        assert!(face(&tags(&[("highway", "crossing")])).is_none());
    }

    #[test]
    fn several_signs_share_a_post() {
        let on_post = |value: &str| face(&tags(&[("traffic_sign", value)])).unwrap().label.text;
        assert_eq!(on_post("GB:953;GB:954.4"), "GB:953||\u{1e}GB:954.4||");
        // a country counts for the numbers after it, and a comma inside brackets is the value's own
        assert_eq!(on_post("GB:616,954"), "GB:616||\u{1e}GB:954||");
        assert_eq!(on_post("DE:1042[16,18]"), "DE:1042|16,18|");
        assert_eq!(on_post("GB:956;hazard"), "GB:956||\u{1e}hazard||");
    }

    #[test]
    fn a_bearing_is_read_from_degrees_compass_points_and_ranges() {
        let degrees = |v: &str| bearing(v).map(|b| b.to_degrees().round());
        assert_eq!(degrees("90"), Some(90.0));
        assert_eq!(degrees("NW"), Some(315.0));
        assert_eq!(degrees("45-135"), Some(90.0));
        assert_eq!(degrees("350-10"), Some(0.0));
        assert_eq!(degrees("forward"), None);
    }

    #[test]
    fn a_camera_has_the_limit_and_kind_its_enforcement_relation_gives() {
        use crate::store::{Member, Node, Relation};
        let mut store = Store::new();
        let device = tags(&[("highway", "speed_camera"), ("direction", "S")]);
        store.set_node(
            9,
            Node {
                lon: 0.0,
                lat: 51.0,
                tags: device.clone(),
            },
        );
        assert_eq!(camera_face(&store, 9, &device).unwrap().label.text, "lanes-camera||");
        store.set_relation(
            1,
            Relation {
                members: vec![Member {
                    kind: MemberKind::Node,
                    id: 9,
                    role: "device".into(),
                }],
                tags: tags(&[
                    ("type", "enforcement"),
                    ("enforcement", "average_speed"),
                    ("maxspeed", "50 mph"),
                ]),
            },
        );
        let camera = camera_face(&store, 9, &device).unwrap();
        assert_eq!(camera.label.text, "lanes-camera-average|50|");
        assert!((camera.facing.unwrap() - std::f64::consts::PI).abs() < 1e-9);
    }

    #[test]
    fn a_tree_is_as_wide_as_its_crown() {
        let f = |t: &[(&str, &str)]| {
            let sign = point_face(&tags(t)).unwrap();
            assert_eq!(sign.face, Face::Ground);
            sign.label.text
        };
        assert_eq!(f(&[("natural", "tree")]), "tree|6|");
        assert_eq!(
            f(&[
                ("natural", "tree"),
                ("leaf_type", "needleleaved"),
                ("diameter_crown", "9.5 m")
            ]),
            "conifer|9.5|"
        );
        assert!(f(&[("highway", "street_lamp")]).starts_with("lamp|3|"));
    }
}
