//! What the lane layer labels (plan step 4b): each lane's destinations, and road numbers as shields in the region's
//! sign colours. The words and where they go are worked out here; the renderer places them so none overlap, and draws
//! them from signed-distance glyphs (`modules/lanes/engine/text.ts`).
//!
//! - A lane's label (as today's `laneLabel`): its `destination:ref:lanes`, `destination:int_ref:lanes` and
//!   `destination:lanes` (or `destination:street:lanes`) values with the sign's arrow, symbol and country (or, on a
//!   one-way road with no lane values, the road's `destination:ref` and `destination` on its middle lane), in its sign's
//!   colour (`destination:colour:lanes`, or the road's `destination:colour`); then its `maxspeed:lanes`, restrictions
//!   (`hgv:lanes`, `maxheight:lanes`, `maxwidth:lanes`, `maxweight:lanes`) and payment (`toll:lanes`,
//!   `payment:cash:lanes`, `payment:cards:lanes`), and on each direction's middle lane the road's lorry and advised
//!   limits and lorry overtaking ban. Words are `{_lanes.labels.*}` keys the page translates. From zoom 19.
//! - A road's numbers: a plate for each in its `ref`, as the country signs them (the profile's `[shield]`). From
//!   zoom 16.

use crate::regions::tag;
use crate::store::Tags;
use crate::tags::lanes::Lane;
use crate::tags::profile::Profile;

/// A label's words and colours
#[derive(Clone, Debug, PartialEq)]
pub struct Label {
    pub text: String,
    pub background: [u8; 4],
    pub colour: [u8; 4],
}

const DARK: [u8; 4] = [40, 44, 52, 235];

/// Whether a label has no colour of its own behind it (a destination's, a limit's board)
pub fn is_plain(label: &Label) -> bool {
    label.background[..3] == DARK[..3]
}

const WHITE: [u8; 4] = [255, 255, 255, 255];
const BLACK: [u8; 4] = [0, 0, 0, 255];

/// A sign colour from a `*:colour` value: the wiki's names and `#rrggbb`
pub fn sign_colour(value: &str) -> Option<[u8; 4]> {
    let rgb: [u8; 3] = match value.trim() {
        "white" => [255, 255, 255],
        "black" => [0, 0, 0],
        "blue" => [29, 92, 168],
        "green" => [0, 112, 60],
        "yellow" => [255, 210, 0],
        "brown" => [120, 70, 40],
        "red" => [200, 30, 40],
        "orange" => [240, 130, 0],
        "grey" | "gray" => [128, 128, 128],
        hex => {
            let h = hex.strip_prefix('#').filter(|h| h.len() == 6)?;
            let byte = |i: usize| u8::from_str_radix(&h[i..i + 2], 16).ok();
            [byte(0)?, byte(2)?, byte(4)?]
        }
    };
    Some([rgb[0], rgb[1], rgb[2], 255])
}

/// Black or white, whichever reads on a background
fn text_on(background: [u8; 4]) -> [u8; 4] {
    let light = 0.299 * f64::from(background[0]) + 0.587 * f64::from(background[1]) + 0.114 * f64::from(background[2]);
    if light > 150.0 { BLACK } else { WHITE }
}

/// A list's items, trimmed, without empty ones
fn items(value: &str) -> Vec<&str> {
    value.split(';').map(str::trim).filter(|v| !v.is_empty()).collect()
}

/// The directions a road number can end with, as signs write them, and in words as the United States and Canada do
const DIRECTIONS: [(&str, &str); 10] = [
    ("N", "north"),
    ("NE", "northeast"),
    ("E", "east"),
    ("SE", "southeast"),
    ("S", "south"),
    ("SW", "southwest"),
    ("W", "west"),
    ("NW", "northwest"),
    ("CW", "clockwise"),
    ("ACW", "anticlockwise"),
];

/// A signed road number and the direction it ends with, as its letters: `A46(S)`, `M25 (CW)` or `I 95 South`; the
/// number whole where it ends with none (`A1(M)`, or `(A46)`, a road the way only leads to)
pub fn split_direction(number: &str) -> (&str, Option<&'static str>) {
    let number = number.trim();
    let split = match number.strip_suffix(')') {
        Some(inside) => inside.rsplit_once('('),
        None => number.rsplit_once(' '),
    };
    let Some((before, end)) = split.map(|(a, b)| (a.trim_end(), b.trim())) else {
        return (number, None);
    };
    let bracketed = number.ends_with(')');
    let found = DIRECTIONS
        .iter()
        .find(|(short, word)| bracketed && end.eq_ignore_ascii_case(short) || end.eq_ignore_ascii_case(word));
    match found {
        Some((short, _)) if !before.is_empty() => (before, Some(short)),
        _ => (number, None),
    }
}

/// The words of a destination label: road numbers first, then places
fn destination_text(refs: Option<&str>, places: Option<&str>) -> Option<String> {
    let mut parts = vec![];
    if let Some(r) = refs.map(items).filter(|r| !r.is_empty()) {
        parts.push(r.join(" / "));
    }
    if let Some(p) = places.map(items).filter(|p| !p.is_empty()) {
        parts.push(p.join(", "));
    }
    (!parts.is_empty()).then(|| parts.join(" "))
}

/// A word the page puts in the reader's language: `{key}` or `{key|limit}` (`modules/lanes/engine/words.ts` reads
/// it from `_lanes.labels`)
fn word(key: &str, limit: Option<&str>) -> String {
    match limit {
        Some(l) => format!("{{{key}|{l}}}"),
        None => format!("{{{key}}}"),
    }
}

/// The arrow a direction sign shows beside a lane's destination (`destination:arrow:lanes`), and its symbol
/// (`destination:symbol:lanes`), as today's labels draw them
fn sign_marks(lane: &Lane) -> String {
    let first = |key: &str| lane.value(key).and_then(|v| items(v).first().copied());
    let arrow = match first("destination:arrow:lanes") {
        Some("left") => "←",
        Some("right") => "→",
        Some("through") => "↑",
        Some("slight_left") => "↖",
        Some("slight_right") => "↗",
        Some("sharp_left") => "↙",
        Some("sharp_right") => "↘",
        Some("reverse") => "↶",
        _ => "",
    };
    let symbol = match first("destination:symbol:lanes") {
        Some("airport") => "✈",
        Some("ferry") => "⛴",
        Some("hospital") => "H",
        Some("train_station" | "railway") => "⇌",
        Some("parking") => "P",
        Some("motorway") => "M",
        Some("centre" | "city_centre") => "◎",
        Some("industrial") => "⚙",
        Some("services" | "fuel") => "⛽",
        Some("tourism") => "✿",
        _ => "",
    };
    [arrow, symbol]
        .iter()
        .filter(|s| !s.is_empty())
        .copied()
        .collect::<Vec<_>>()
        .join(" ")
}

/// A lane's restrictions and payment as short words (as today's `laneRestrictions` and `lanePayment`): no lorries
/// (`hgv:lanes=no`), a crawler lane (`designated`), its height, width and weight limits, a toll and how it is paid
fn lane_notes(lane: &Lane) -> Vec<String> {
    let v = |key: &str| lane.value(key).map(str::trim).filter(|v| !v.is_empty() && *v != "none");
    let mut out = vec![];
    match v("hgv:lanes") {
        Some("no") => out.push(word("_lanes.labels.no_hgv", None)),
        Some("designated") => out.push(word("_lanes.labels.hgv", None)),
        _ => {}
    }
    if let Some(h) = v("maxheight:lanes") {
        out.push(format!("↕ {h}"));
    }
    if let Some(w) = v("maxwidth:lanes") {
        out.push(format!("↔ {w}"));
    }
    if let Some(w) = v("maxweight:lanes") {
        let unit = if w.ends_with(|c: char| c.is_ascii_digit()) {
            " t"
        } else {
            ""
        };
        out.push(format!("{w}{unit}"));
    }
    for (key, name) in [
        ("toll:lanes", "_lanes.labels.toll"),
        ("payment:cash:lanes", "_lanes.labels.cash"),
        ("payment:cards:lanes", "_lanes.labels.cards"),
    ] {
        if v(key) == Some("yes") {
            out.push(word(name, None));
        }
    }
    out
}

/// The road's other limits, once per direction (on its middle lane): for lorries (`maxspeed:hgv`), advised
/// (`maxspeed:advisory`), at times (`maxspeed:conditional`), and lorries not overtaking (`overtaking:hgv=no`)
fn road_notes(tags: &Tags, direction: &str) -> Vec<String> {
    let own = |key: &str| tag(tags, &format!("{key}:{direction}")).or_else(|| tag(tags, key));
    let mut out = vec![];
    if let Some(l) = own("maxspeed:hgv") {
        out.push(word("_lanes.labels.hgv_limit", Some(l)));
    }
    if let Some(l) = own("maxspeed:advisory") {
        out.push(word("_lanes.labels.advisory", Some(l)));
    }
    if let Some(c) = own("maxspeed:conditional") {
        out.push(c.to_owned());
    }
    if tag(tags, "overtaking:hgv") == Some("no") {
        out.push(word("_lanes.labels.no_hgv_overtaking", None));
    }
    out
}

/// A lane's label, or `None` where nothing is tagged for it (as today's `laneLabel`): its destinations (or, on a
/// one-way road whose lanes have none, the road's), its sign's arrow and symbol, country and street, then its speed
/// limit (`maxspeed:lanes`), restrictions and payment, joined by " · ". `middle` is the direction (`forward`,
/// `backward`) when this is the middle lane of its direction, which also carries the road's other limits.
pub fn lane_label(lane: &Lane, tags: &Tags, country: &str, one_way: bool, middle: Option<&str>) -> Option<Label> {
    let v = |key: &str| lane.value(key).filter(|v| !v.trim().is_empty());
    let refs = [v("destination:ref:lanes"), v("destination:int_ref:lanes")]
        .into_iter()
        .flatten()
        .collect::<Vec<_>>()
        .join(";");
    let places = v("destination:lanes").or_else(|| v("destination:street:lanes"));
    let (mut destination, colour) = match destination_text(Some(refs.as_str()), places) {
        Some(text) => (Some(text), v("destination:colour:lanes")),
        // (a two-way road's say which way they are for)
        None => middle.map_or((None, None), |direction| {
            let of = |key: &str| {
                let plain = tag(tags, key).filter(|_| one_way);
                tag(tags, &format!("{key}:{direction}")).or(plain)
            };
            (
                destination_text(of("destination:ref"), of("destination")),
                of("destination:colour"),
            )
        }),
    };
    let signed = destination.is_some();
    if let Some(d) = destination.as_mut() {
        let marks = sign_marks(lane);
        if !marks.is_empty() {
            *d = format!("{marks} {d}");
        }
        if let Some(country) = v("destination:country:lanes").and_then(|c| items(c).first().copied()) {
            d.push_str(&format!(" ({country})"));
        }
    }
    let mut parts: Vec<String> = destination.into_iter().collect();
    parts.extend(v("maxspeed:lanes").map(str::to_owned));
    parts.extend(lane_notes(lane));
    if let Some(direction) = middle {
        parts.extend(road_notes(tags, direction));
    }
    if parts.is_empty() {
        return None;
    }
    let background = colour
        .and_then(|c| items(c).first().copied())
        .and_then(sign_colour)
        .unwrap_or_else(|| if signed { sign_back(country, tags) } else { DARK });
    Some(Label {
        text: parts.join(" · "),
        background,
        colour: text_on(background),
    })
}

/// The colour a country's direction signs have on a road of this class where none is tagged, as the page's `usualLook`
/// has it (`modules/lanes/model/destination_sign.ts`)
fn sign_back(country: &str, tags: &Tags) -> [u8; 4] {
    let class = tag(tags, "highway").unwrap_or("");
    let motorway = class.starts_with("motorway");
    let main = class.starts_with("trunk") || class.starts_with("primary");
    let name = match country {
        "US" | "CA" => "green",
        "IT" | "CH" if motorway => "green",
        _ if motorway => "blue",
        "NL" => "blue",
        "DE" if main => "yellow",
        // (Britain's primary routes are its trunk roads in OpenStreetMap: its other A roads' signs are white)
        "GB" | "IM" | "JE" | "GG" if class.starts_with("trunk") => "green",
        "IE" | "FR" if main => "green",
        _ => "white",
    };
    sign_colour(name).unwrap_or(DARK)
}

/// What separates the plates of a road with several numbers, as signs on one post are
const NEXT_PLATE: char = '\u{1e}';

/// A road's numbers as the country signs them, a plate for each: `A46|box|#00703c|#ffd200|#ffffff` (the number, its
/// plate's shape, and its background, text and edge colours); `None` with no `ref`, or on a slip road, which is signed
/// with where it leads
pub fn shield(tags: &Tags, profile: Option<&Profile>) -> Option<Label> {
    let highway = tag(tags, "highway").unwrap_or("");
    if highway.ends_with("_link") {
        return None;
    }
    let profile = profile.unwrap_or(Profile::world());
    let hex = |[r, g, b, _]: [u8; 4]| format!("#{r:02x}{g:02x}{b:02x}");
    let numbers = items(tag(tags, "ref")?);
    let first = profile.shield(highway, numbers.first()?);
    let plates: Vec<String> = numbers
        .iter()
        .map(|number| {
            let s = profile.shield(highway, number);
            let words = number.replace('|', "/");
            // (the United States' shields hold the number alone)
            let words = match s.shape.as_str() {
                "interstate" | "us" => words.trim_start_matches(|c: char| !c.is_ascii_digit()),
                _ => &words,
            };
            [words, &s.shape, &hex(s.background), &hex(s.text), &hex(s.edge)].join("|")
        })
        .collect();
    Some(Label {
        text: plates.join(&NEXT_PLATE.to_string()),
        background: first.background,
        colour: first.text,
    })
}

/// How much a road's shield matters when labels collide: motorways first
pub fn shield_priority(tags: &Tags) -> f32 {
    match tag(tags, "highway").map(|h| h.trim_end_matches("_link")) {
        Some("motorway") => 6.0,
        Some("trunk") => 5.0,
        Some("primary") => 4.0,
        Some("secondary") => 3.0,
        Some("tertiary") => 2.0,
        _ => 1.0,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tags(pairs: &[(&str, &str)]) -> Tags {
        pairs.iter().map(|(k, v)| ((*k).to_owned(), (*v).to_owned())).collect()
    }

    fn lane(pairs: &[(&str, &str)]) -> Lane {
        Lane {
            values: pairs.iter().map(|(k, v)| ((*k).to_owned(), (*v).to_owned())).collect(),
        }
    }

    #[test]
    fn a_lane_is_labelled_with_its_destinations_in_its_signs_colour() {
        let road = tags(&[("highway", "trunk")]);
        let label = lane_label(
            &lane(&[
                ("destination:lanes", "Leeds;York"),
                ("destination:ref:lanes", "A64"),
                ("destination:colour:lanes", "green"),
            ]),
            &road,
            "GB",
            false,
            None,
        )
        .unwrap();
        assert_eq!(label.text, "A64 Leeds, York");
        assert_eq!(label.background, [0, 112, 60, 255]);
        assert_eq!(label.colour, WHITE);
        // nothing tagged: no label, unless a one-way road gives its own
        assert!(lane_label(&lane(&[]), &road, "GB", false, None).is_none());
        let one_way = tags(&[("highway", "primary"), ("destination", "Hull")]);
        // (the road's own destination once, on the middle lane)
        assert_eq!(
            lane_label(&lane(&[]), &one_way, "GB", true, Some("forward"))
                .unwrap()
                .text,
            "Hull"
        );
        assert!(lane_label(&lane(&[]), &one_way, "GB", true, None).is_none());
        // in the country's own colour where none is tagged, and on a two-way road each way's own
        let two_way = tags(&[
            ("highway", "trunk"),
            ("destination:forward", "Hull"),
            ("destination:ref:backward", "A46(S)"),
        ]);
        let on = |country: &str, way: &str| lane_label(&lane(&[]), &two_way, country, false, Some(way)).unwrap();
        assert_eq!(on("GB", "forward").background, [0, 112, 60, 255]);
        assert_eq!(on("NL", "forward").background, [29, 92, 168, 255]);
        assert_eq!(on("GB", "backward").text, "A46(S)");
        // (Britain's other A roads have white signs)
        let sign = lane_label(&lane(&[]), &one_way, "GB", true, Some("forward")).unwrap();
        assert_eq!(sign.background, WHITE);
    }

    #[test]
    fn a_lanes_label_carries_its_limits_restrictions_and_the_roads_notes() {
        let road = tags(&[
            ("highway", "motorway"),
            ("maxspeed:hgv", "56 mph"),
            ("overtaking:hgv", "no"),
        ]);
        let l = lane(&[
            ("destination:lanes", "Leeds"),
            ("destination:arrow:lanes", "left"),
            ("destination:symbol:lanes", "airport"),
            ("maxspeed:lanes", "50 mph"),
            ("hgv:lanes", "no"),
            ("maxheight:lanes", "4.5"),
            ("toll:lanes", "yes"),
        ]);
        let middle = lane_label(&l, &road, "GB", true, Some("forward")).unwrap().text;
        assert_eq!(
            middle,
            "← ✈ Leeds · 50 mph · {_lanes.labels.no_hgv} · ↕ 4.5 · {_lanes.labels.toll} · {_lanes.labels.hgv_limit|56 mph} · {_lanes.labels.no_hgv_overtaking}"
        );
        let side = lane_label(&l, &road, "GB", true, None).unwrap().text;
        assert!(!side.contains("hgv_limit"));
        // a limit alone is a label
        assert_eq!(
            lane_label(&lane(&[("maxweight:lanes", "7.5")]), &road, "GB", false, None)
                .unwrap()
                .text,
            "7.5 t"
        );
    }

    #[test]
    fn a_roads_numbers_are_plates_in_the_countrys_colours() {
        let gb = Profile::for_country("GB");
        let road = |highway: &str, number: &str| shield(&tags(&[("highway", highway), ("ref", number)]), gb);
        assert_eq!(
            road("trunk", "A1;M62").unwrap().text,
            "A1|box|#00703c|#ffd200|#ffffff\u{1e}M62|box|#1d5ca8|#ffffff|#ffffff"
        );
        assert_eq!(
            road("secondary", "B1188").unwrap().text,
            "B1188|box|#ffffff|#000000|#000000"
        );
        // a slip road has none, nor a road with no number
        assert!(road("motorway_link", "M1").is_none());
        assert!(shield(&tags(&[("highway", "primary")]), gb).is_none());
        // no profile: the default's
        let plain = shield(&tags(&[("highway", "motorway"), ("ref", "E1")]), None).unwrap();
        assert_eq!(plain.text, "E1|box|#1d5ca8|#ffffff|#ffffff");
        let us = shield(
            &tags(&[("highway", "motorway"), ("ref", "I 80;US 101")]),
            Profile::for_country("US"),
        );
        assert!(us.unwrap().text.starts_with("80|interstate|"));
    }

    #[test]
    fn a_signed_number_ends_with_its_direction() {
        for (number, split) in [
            ("A46(S)", ("A46", Some("S"))),
            ("M25 (acw)", ("M25", Some("ACW"))),
            ("A1(M)(N)", ("A1(M)", Some("N"))),
            ("I 95 South", ("I 95", Some("S"))),
            ("A46 (south)", ("A46", Some("S"))),
            ("A1(M)", ("A1(M)", None)),
            ("(A346)", ("(A346)", None)),
            ("US 1 S", ("US 1 S", None)),
            ("A46", ("A46", None)),
        ] {
            assert_eq!(split_direction(number), split, "{number}");
        }
    }
}
