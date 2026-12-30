//! Rail, water and platforms (plan step 5g), mapped as their own ways and drawn as street features
//! ([`crate::markings`]): a port of today's `geometry/railway.ts`, `water.ts` and the platforms of `rail_features.ts`.
//!
//! - Track (wiki: Key:railway, Key:gauge, Key:tracks, Key:electrified, Key:embedded): ballast, sleepers and rails at the
//!   track's gauge (`gauge` in mm, else the kind's usual: 1435 standard, 600 narrow gauge, 184 miniature), `tracks=n`
//!   side by side 1.9 m apart, a third rail (`electrified=rail`) or fourth (`4th_rail`) beside; tram track set in the
//!   road (`embedded`, trams unless `embedded=no`) has no ballast or sleepers and is drawn over the road. Out of use
//!   (`disused`) with rusty rails over faded, weedy ballast; heritage (`preserved`, `usage=tourism`) with wooden
//!   sleepers in a warmer brown; being built (`construction`) as ballast with dashed rails and no sleepers yet; only a
//!   course left or planned (`abandoned`, `razed`, `proposed`) as the trackbed's dashed outline; a monorail as its beam.
//!   In a tunnel or under a roof: faded.
//! - Watercourses (wiki: Key:waterway): at their `width` (or `est_width`), else the kind's usual (a river 10 m, a stream
//!   1.5, a canal 12, a drain 2, a ditch 1); in a culvert or tunnel, or a pressurised pipe, as dashed walls; dry part of
//!   the year (`intermittent=yes`, `seasonal`) paler, with dashed banks. Weirs, dams, lock gates, sluice gates and
//!   waterfalls mapped as lines across the water as bands.
//! - Water areas (wiki: Key:water, Tag:natural=water): `natural=water` with any `water=*` (its 20 documented values),
//!   and the legacy `landuse=reservoir`, `landuse=basin`, `waterway=riverbank` and `waterway=dock` read as water, filled
//!   with a bank line round them; `water=wastewater` murkier; dry part of the year (`intermittent=yes`, `seasonal`, the
//!   obsolete `water=intermittent`) paler with a dashed bank; covered (`covered=yes`, `location=underground`) faint, its
//!   bank dashed. A multipolygon's inner rings (islands) are left dry.
//! - Platforms (`railway=platform`, `public_transport=platform` as an area, or a line at its `width`, else 3 m): paved,
//!   with the white coping and yellow safety line on the sides that face a track ([`crate::fixtures`]).

use crate::markings::{Fill, Marking, Pattern};
use crate::paint::Stroke;
use crate::store::Tags;
use crate::surfaces::{self, Texture};
use crate::tags::profile::Dash;
use crate::tags::{tag, units};

const RAILWAY_TRACK_KINDS: [&str; 8] = [
    "rail",
    "light_rail",
    "subway",
    "tram",
    "narrow_gauge",
    "miniature",
    "funicular",
    "monorail",
];

const BALLAST: [u8; 4] = [122, 116, 108, 217];
const SLAB: [u8; 4] = [170, 170, 166, 230];
const SLEEPER: [u8; 4] = [184, 182, 175, 230];
const RAIL: [u8; 4] = [62, 64, 70, 255];
/// tram rails in the road: bright steel against its surface
const TRAM_RAIL: [u8; 4] = [200, 205, 212, 255];
const COURSE: [u8; 4] = [122, 116, 108, 64];
const COURSE_EDGE: [u8; 4] = [200, 192, 180, 179];
const CONDUCTOR: [u8; 4] = [236, 196, 80, 255];
const BEAM: [u8; 4] = [175, 175, 170, 240];
/// a disused line's rusty rails and weedy ballast, a heritage line's wooden sleepers
const RUST: [u8; 4] = [150, 88, 52, 255];
const WEEDY: [u8; 4] = [128, 136, 104, 200];
const TIMBER: [u8; 4] = [116, 86, 60, 230];
const WATER: [u8; 4] = surfaces::WATER;
const BANK: [u8; 4] = surfaces::BANK;
/// water there part of the year, and what comes out of a sewage works
const DRY: [u8; 4] = [120, 170, 205, 102];
const WASTEWATER: [u8; 4] = [96, 130, 110, 153];

/// Whether a way is rail, water or a platform these functions draw
pub fn is_feature(tags: &Tags) -> bool {
    track(tags).is_some()
        || channel_width(tag(tags, "waterway").unwrap_or("")).is_some()
        || barrier(tag(tags, "waterway").unwrap_or("")).is_some()
        || is_platform(tags)
        || is_water_area(tags)
}

/// Key:water's documented values (read 21 December 2026), each drawn as water
const WATER_VALUES: [&str; 20] = [
    "cenote",
    "lagoon",
    "lake",
    "oxbow",
    "rapids",
    "river",
    "stream",
    "stream_pool",
    "basin",
    "canal",
    "ditch",
    "drain",
    "fish_pass",
    "harbour",
    "lock",
    "moat",
    "pond",
    "reflecting_pool",
    "reservoir",
    "wastewater",
];

/// An area of water: `natural=water` (with or without `water=*`), or a legacy tag for one
pub(crate) fn is_water_area(tags: &Tags) -> bool {
    tag(tags, "natural") == Some("water")
        || matches!(tag(tags, "landuse"), Some("reservoir" | "basin"))
        || matches!(tag(tags, "waterway"), Some("riverbank" | "dock"))
}

/// A water area's fill and bank
fn water_area(tags: &Tags, points: Vec<(f64, f64)>) -> Marking {
    let kind = tag(tags, "water").unwrap_or("");
    let dry = tag(tags, "intermittent") == Some("yes") || !no(tag(tags, "seasonal")) || kind == "intermittent";
    let hidden = tag(tags, "covered") == Some("yes") || tag(tags, "location") == Some("underground");
    let base = if kind == "wastewater" && WATER_VALUES.contains(&kind) {
        WASTEWATER
    } else {
        WATER
    };
    let (colour, bank) = if hidden {
        (faded(base, 0.35), dashed(0.0, 0.3, 2.0, 2.0, BANK))
    } else if dry {
        (DRY, dashed(0.0, 0.3, 2.0, 1.5, BANK))
    } else {
        (base, solid(0.0, 0.15, surfaces::SHORE))
    };
    Marking {
        points,
        area: true,
        lines: vec![bank],
        fill: Fill::Solid,
        hatch: (0.0, 0.0, 0.0),
        colour,
        ground: None,
        arrows: vec![],
        words: vec![],
        detail_only: false,
        band: 0.0,
        under: true,
        holes: vec![],
        faces: None,
        texture: Texture::Plain,
        parts: vec![],
        round: false,
    }
}

/// A way with a track laid on it: not only the course of one gone or planned
pub(crate) fn is_track(tags: &Tags) -> bool {
    track(tags).is_some_and(|(_, status)| status != "course")
}

pub(crate) fn is_channel(tags: &Tags) -> bool {
    channel_width(tag(tags, "waterway").unwrap_or("")).is_some()
}

/// A watercourse's width, tagged or its kind's usual
pub(crate) fn channel_across(tags: &Tags) -> Option<f64> {
    let usual = channel_width(tag(tags, "waterway")?)?;
    Some(
        metres(tags, "width")
            .or_else(|| metres(tags, "est_width"))
            .unwrap_or(usual),
    )
}

/// A track's gauge from its way's tags alone
pub(crate) fn track_gauge(tags: &Tags) -> f64 {
    gauge(tags, track(tags).map_or("rail", |(kind, _)| kind))
}

/// How many tracks a way has, and from the middle of one to the next
fn tracks(tags: &Tags, gauge: f64) -> (usize, f64) {
    let count = tag(tags, "tracks").and_then(|t| t.parse::<usize>().ok()).unwrap_or(1);
    (count.clamp(1, 8), gauge + 1.9)
}

/// How far the outermost rail is from the way
pub(crate) fn track_reach(tags: &Tags) -> f64 {
    let gauge = track_gauge(tags);
    let (count, spacing) = tracks(tags, gauge);
    (count - 1) as f64 * spacing / 2.0 + gauge / 2.0
}

/// Whether a track in the open has an overhead line, laid or in use
pub(crate) fn has_wire(tags: &Tags) -> bool {
    tag(tags, "electrified") == Some("contact_line")
        && !covered(tags)
        && track(tags).is_some_and(|(_, status)| !matches!(status, "course" | "construction"))
}

/// The width of a platform mapped as a line
pub(crate) fn platform_width(tags: &Tags) -> f64 {
    metres(tags, "width")
        .or_else(|| metres(tags, "platform:width"))
        .unwrap_or(3.0)
}

pub(crate) fn is_platform(tags: &Tags) -> bool {
    tag(tags, "railway") == Some("platform")
        || tag(tags, "public_transport") == Some("platform")
        || tag(tags, "highway") == Some("platform")
}

fn no(value: Option<&str>) -> bool {
    value.is_none_or(|v| v == "no")
}

/// In a tunnel or under a roof
fn covered(tags: &Tags) -> bool {
    !no(tag(tags, "tunnel")) || tag(tags, "covered") == Some("yes")
}

/// Drawn over the roads: on a bridge or above them
pub(crate) fn raised(tags: &Tags) -> bool {
    !no(tag(tags, "bridge"))
        || tag(tags, "layer")
            .and_then(|l| l.parse::<i32>().ok())
            .is_some_and(|l| l > 0)
}

pub(crate) fn metres(tags: &Tags, key: &str) -> Option<f64> {
    tag(tags, key)
        .and_then(|v| units::parse_value("width", v))
        .and_then(|v| v.number())
        .filter(|w| *w > 0.0 && *w <= 2000.0)
}

fn solid(offset: f64, width: f64, colour: [u8; 4]) -> (Stroke, Pattern) {
    dashed(offset, width, 0.0, 0.0, colour)
}

fn dashed(offset: f64, width: f64, mark: f64, gap: f64, colour: [u8; 4]) -> (Stroke, Pattern) {
    (
        Stroke {
            offset,
            dash: Dash { width, mark, gap },
            colour,
        },
        Pattern::Line,
    )
}

fn faded(colour: [u8; 4], by: f64) -> [u8; 4] {
    [colour[0], colour[1], colour[2], (f64::from(colour[3]) * by) as u8]
}

/// A track's kind and status: active, preserved, disused, construction, or only a course (abandoned, razed, proposed)
fn track(tags: &Tags) -> Option<(&str, &'static str)> {
    let railway = tag(tags, "railway")?;
    let was = |value: Option<&str>| -> &str {
        value
            .and_then(|v| RAILWAY_TRACK_KINDS.iter().find(|k| **k == v))
            .copied()
            .unwrap_or("rail")
    };
    if let Some(kind) = RAILWAY_TRACK_KINDS.iter().find(|k| **k == railway) {
        let heritage = tag(tags, "usage") == Some("tourism") || tag(tags, "railway:preserved") == Some("yes");
        return Some((kind, if heritage { "preserved" } else { "active" }));
    }
    Some(match railway {
        "preserved" => ("rail", "preserved"),
        "disused" => (was(tag(tags, "disused:railway")), "disused"),
        "construction" => (
            was(tag(tags, "construction").or_else(|| tag(tags, "construction:railway"))),
            "construction",
        ),
        "abandoned" | "razed" => (
            was(tag(tags, "abandoned:railway").or_else(|| tag(tags, "razed:railway"))),
            "course",
        ),
        "proposed" => (
            was(tag(tags, "proposed").or_else(|| tag(tags, "proposed:railway"))),
            "course",
        ),
        _ => return None,
    })
}

/// The track gauge in metres: the first value of `gauge` (mm, or `standard`), else the kind's usual
pub fn gauge(tags: &Tags, kind: &str) -> f64 {
    let first = tag(tags, "gauge").map(|g| g.split(';').next().unwrap_or("").trim());
    let tagged = match first {
        Some("standard") => Some(1435.0),
        Some(v) => v.parse::<f64>().ok(),
        None => None,
    };
    let usual = match kind {
        "narrow_gauge" => 600.0,
        "miniature" => 184.0,
        _ => 1435.0,
    };
    tagged.filter(|mm| *mm > 100.0 && *mm < 3000.0).unwrap_or(usual) / 1000.0
}

/// A watercourse's usual width, or `None` for what is not one drawn (`link`, `fairway` and `flowline` are routes)
fn channel_width(waterway: &str) -> Option<f64> {
    Some(match waterway {
        "river" => 10.0,
        "stream" => 1.5,
        "tidal_channel" => 5.0,
        "canal" => 12.0,
        "drain" => 2.0,
        "ditch" => 1.0,
        "pressurised" => 1.0,
        "fish_pass" => 1.5,
        "canoe_pass" => 2.0,
        _ => return None,
    })
}

/// A barrier across the water mapped as a line: its band's width and colour
fn barrier(waterway: &str) -> Option<(f64, [u8; 4])> {
    Some(match waterway {
        "weir" => (1.0, [206, 206, 200, 255]),
        "dam" => (4.0, [178, 176, 168, 255]),
        "lock_gate" => (0.5, [60, 64, 70, 255]),
        "sluice_gate" | "floodgate" | "security_lock" | "check_dam" => (0.6, [60, 64, 70, 255]),
        "debris_screen" => (0.3, [60, 64, 70, 179]),
        "waterfall" => (0.8, [240, 248, 255, 240]),
        "rapids" => (5.0, [120, 190, 225, 217]),
        _ => return None,
    })
}

fn line(points: Vec<(f64, f64)>, band: f64, colour: [u8; 4], lines: Vec<(Stroke, Pattern)>, under: bool) -> Marking {
    Marking {
        points,
        area: false,
        lines,
        fill: Fill::None,
        hatch: (0.0, 0.0, 0.0),
        colour,
        ground: None,
        arrows: vec![],
        words: vec![],
        detail_only: false,
        band,
        under,
        holes: vec![],
        faces: None,
        texture: if under { Texture::Plain } else { Texture::Paint },
        parts: vec![],
        round: false,
    }
}

/// A way's drawing as rail, water or a platform, or `None`
pub fn feature(tags: &Tags, points: Vec<(f64, f64)>) -> Option<Marking> {
    if points.len() < 2 {
        return None;
    }
    if let Some((kind, status)) = track(tags) {
        return Some(rail(tags, kind, status, points));
    }
    if is_water_area(tags) {
        let closed = points.len() > 3 && points.first() == points.last();
        return closed.then(|| water_area(tags, points));
    }
    let waterway = tag(tags, "waterway").unwrap_or("");
    if let Some(usual) = channel_width(waterway) {
        let width = channel_across(tags).unwrap_or(usual);
        let dry = tag(tags, "intermittent") == Some("yes") || !no(tag(tags, "seasonal"));
        if covered(tags) || waterway == "pressurised" {
            let walls = vec![
                dashed(-width / 2.0, 0.2, 1.0, 1.0, BANK),
                dashed(width / 2.0, 0.2, 1.0, 1.0, BANK),
            ];
            return Some(line(points, width, faded(WATER, 0.35), walls, true));
        }
        let banks = if dry {
            vec![
                dashed(-width / 2.0, 0.15, 1.0, 0.8, BANK),
                dashed(width / 2.0, 0.15, 1.0, 0.8, BANK),
            ]
        } else {
            vec![]
        };
        return Some(line(points, width, if dry { DRY } else { WATER }, banks, true));
    }
    if let Some((width, colour)) = barrier(waterway) {
        return Some(line(points, width, colour, vec![], false));
    }
    if is_platform(tags) {
        let closed = points.len() > 3 && points.first() == points.last();
        if closed {
            return Some(Marking {
                points,
                area: true,
                lines: vec![],
                fill: Fill::Solid,
                hatch: (0.0, 0.0, 0.0),
                colour: surfaces::PLATFORM.colour,
                ground: None,
                arrows: vec![],
                words: vec![],
                detail_only: false,
                band: 0.0,
                under: true,
                holes: vec![],
                faces: None,
                texture: surfaces::PLATFORM.texture,
                parts: vec![],
                round: false,
            });
        }
        let mut platform = line(points, platform_width(tags), surfaces::PLATFORM.colour, vec![], true);
        platform.texture = surfaces::PLATFORM.texture;
        return Some(platform);
    }
    None
}

/// Train protection and control systems a line can have (wiki: OpenRailwayMap/Tagging, Train protection): each key's
/// value is `yes`, `no` or a level or version
const RAILWAY_PROTECTION: [(&str, &str); 33] = [
    ("railway:acses", "ACSES"),
    ("railway:asfa", "ASFA"),
    ("railway:atb", "ATB"),
    ("railway:atc", "ATC"),
    ("railway:atms", "ATMS"),
    ("railway:ato", "ATO"),
    ("railway:atp", "ATP"),
    ("railway:aws", "AWS"),
    ("railway:cbtc", "CBTC"),
    ("railway:ctc", "CTC"),
    ("railway:ctcs", "CTCS"),
    ("railway:etcs", "ETCS"),
    ("railway:etms", "ETMS"),
    ("railway:gnt", "GNT"),
    ("railway:ktcs", "KTCS"),
    ("railway:kvb", "KVB"),
    ("railway:ls", "LS"),
    ("railway:lzb", "LZB"),
    ("railway:pa-135", "PA-135"),
    ("railway:ptc", "PTC"),
    ("railway:pzb", "PZB"),
    ("railway:scmt", "SCMT"),
    ("railway:shp", "SHP"),
    ("railway:sop", "SOP"),
    ("railway:ssc", "SSC"),
    ("railway:tcb", "TCB"),
    ("railway:tmacs", "TMACS"),
    ("railway:tow", "TOW"),
    ("railway:tpws", "TPWS"),
    ("railway:tvm", "TVM"),
    ("railway:twc", "TWC"),
    ("railway:zbs", "ZBS"),
    ("railway:block_section", "BLOCK"),
];

/// a track's words longest
const RAIL_WORDS_CHARS: usize = 90;

/// What a track's tags say that its drawing doesn't (step 5i), as words at its middle from zoom 19: its track and line
/// numbers, use and service, train protection, power, speeds, direction of running, radio and class
pub fn rail_words(tags: &Tags) -> String {
    let mut words: Vec<String> = Vec::new();
    let mut add = |w: String| {
        if !w.is_empty() {
            words.push(w);
        }
    };
    if let Some(r) = tag(tags, "railway:track_ref") {
        add(format!("Track {r}"));
    }
    if let Some(r) = tag(tags, "railway:ref") {
        add(r.to_owned());
    }
    if let Some(u @ ("main" | "branch" | "industrial" | "military" | "test" | "tourism")) = tag(tags, "usage") {
        add(u.to_owned());
    }
    // (Austria, Hungary and Slovenia's main and minor lines, wiki: Key:railway:track_type)
    if let Some(t) = tag(tags, "railway:track_type") {
        add(format!("{} line", t.replace('_', " ")));
    }
    if let Some(s @ ("siding" | "spur" | "yard" | "crossover")) = tag(tags, "service") {
        add(s.to_owned());
    }
    if tag(tags, "highspeed").is_some_and(|v| v != "no") {
        add("high speed".to_owned());
    }
    for (key, name) in RAILWAY_PROTECTION {
        match tag(tags, key) {
            None | Some("no") => {}
            Some("yes") => add(name.to_owned()),
            Some(v) => add(format!("{name} {v}")),
        }
    }
    // power: its voltage and frequency, and how it reaches the train
    if matches!(tag(tags, "electrified"), Some(e) if e != "no") {
        let mut power = String::new();
        if let Some(v) = tag(tags, "voltage").and_then(|v| v.split(';').next()?.trim().parse::<f64>().ok()) {
            power = if v >= 1000.0 {
                format!("{} kV", v / 1000.0)
            } else {
                format!("{v} V")
            };
        }
        if let Some(f) = tag(tags, "frequency").filter(|f| *f != "0") {
            power = format!("{power} {f} Hz");
        }
        match tag(tags, "electrified:contact_line") {
            Some("catenary") => power.push_str(" catenary"),
            Some("rail") => power.push_str(" third rail"),
            Some("trolley-type") => power.push_str(" trolley wire"),
            _ => {}
        }
        if let Some(a) = tag(tags, "railway:maximum_current") {
            power = format!("{power} {a} A");
        }
        add(power.trim().to_owned());
    }
    if let Some(v) = tag(tags, "maxspeed") {
        add(v.to_owned());
    }
    if let Some(v) = tag(tags, "maxspeed:freight") {
        add(format!("freight {v}"));
    }
    match tag(tags, "railway:bidirectional") {
        Some("regular") => add("both ways".to_owned()),
        Some("signals") => add("both ways signalled".to_owned()),
        Some("possible") => add("both ways possible".to_owned()),
        _ => {}
    }
    match tag(tags, "railway:preferred_direction") {
        Some("forward") => add("runs →".to_owned()),
        Some("backward") => add("runs ←".to_owned()),
        _ => {}
    }
    if let Some(m @ ("passenger" | "freight" | "mixed")) = tag(tags, "railway:traffic_mode") {
        add(m.to_owned());
    }
    if let Some(r) = tag(tags, "railway:radio").filter(|r| *r != "no") {
        add(r.to_uppercase());
    }
    for (value, name) in [
        (tag(tags, "railway:track_class"), "class"),
        (tag(tags, "loading_gauge"), "gauge"),
        (tag(tags, "passenger_lines"), "lines"),
        (tag(tags, "importance"), ""),
    ] {
        if let Some(v) = value {
            add(format!("{name} {v}").trim().to_owned());
        }
    }
    for (value, name) in [
        (tag(tags, "railway:tilting"), "tilting"),
        (tag(tags, "railway:interlaced"), "interlaced"),
        (tag(tags, "railway:local_operated"), "local"),
        (tag(tags, "rubber_tires"), "rubber tyres"),
        (tag(tags, "draisine"), "draisines"),
        (tag(tags, "railtrail"), "rail trail"),
    ] {
        if value.is_some_and(|v| v != "no") {
            add(name.to_owned());
        }
    }
    let text = words.join(" · ");
    text.chars().take(RAIL_WORDS_CHARS).collect()
}

/// an overhead line's contact wire
const WIRE: [u8; 4] = [24, 26, 32, 220];
const RAIL_LABEL: [u8; 4] = [44, 47, 54, 235];
const RAIL_TEXT: [u8; 4] = [255, 255, 255, 255];

/// A track's ballast, sleepers, rails and conductor rails, as today's `trackShape` lays them
fn rail(tags: &Tags, kind: &str, status: &str, points: Vec<(f64, f64)>) -> Marking {
    let gauge = gauge(tags, kind);
    let embedded = matches!(tag(tags, "embedded"), Some("yes" | "partial"))
        || (kind == "tram" && tag(tags, "embedded") != Some("no"));
    let fade = if covered(tags) { 0.4 } else { 1.0 };
    // sizes scale with the gauge (a standard gauge sleeper is 2.6 m long, laid every 0.65 m)
    let k = (gauge / 1.435).clamp(0.35, 1.0);
    let sleeper = gauge * 1.81;
    let (count, spacing) = tracks(tags, gauge);
    let centres: Vec<f64> = (0..count)
        .map(|i| (i as f64 - (count - 1) as f64 / 2.0) * spacing)
        .collect();
    let half = sleeper / 2.0 + 0.5 * k;
    let across = (count - 1) as f64 * spacing;
    let under = !(embedded || raised(tags));
    let course = status == "course";
    if course {
        // only the trackbed, faint, with its outline dashed
        let edge = |d: f64| dashed(d, 0.15, 1.0, 1.0, faded(COURSE_EDGE, fade));
        return line(
            points,
            across + 2.0 * half,
            faded(COURSE, fade),
            vec![edge(-across / 2.0 - half), edge(across / 2.0 + half)],
            under,
        );
    }
    if kind == "monorail" {
        return line(points, across + 0.8, faded(BEAM, fade), vec![], under);
    }
    let mut lines = vec![];
    // slab track (`railway:ballastless=yes`): no sleepers, a concrete band
    let slab = tag(tags, "railway:ballastless") == Some("yes");
    let building = status == "construction";
    let (rail_colour, sleeper_colour) = match status {
        "disused" => (RUST, faded(SLEEPER, 0.7)),
        "preserved" => (RAIL, TIMBER),
        _ if embedded => (TRAM_RAIL, SLEEPER),
        _ if matches!(kind, "narrow_gauge" | "miniature") => (RAIL, TIMBER),
        _ => (RAIL, SLEEPER),
    };
    if !embedded && !slab {
        for &c in &centres {
            lines.push(dashed(c, sleeper, 0.26 * k, 0.39 * k, faded(sleeper_colour, fade)));
        }
    }
    let (mark, gap) = if building { (2.0, 1.5) } else { (0.0, 0.0) };
    for &c in &centres {
        lines.push(dashed(c - gauge / 2.0, 0.12, mark, gap, faded(rail_colour, fade)));
        lines.push(dashed(c + gauge / 2.0, 0.12, mark, gap, faded(rail_colour, fade)));
        // third rail beside the track; fourth rail in the middle and beside (the Underground)
        match tag(tags, "electrified") {
            Some("rail") => lines.push(solid(c + gauge / 2.0 + 0.41, 0.15, faded(CONDUCTOR, fade))),
            Some("4th_rail") => {
                lines.push(solid(c, 0.15, faded(CONDUCTOR, fade)));
                lines.push(solid(c - gauge / 2.0 - 0.41, 0.15, faded(CONDUCTOR, fade)));
            }
            _ => {}
        }
    }
    // the wire over each track of an overhead line (its masts are drawn where they are mapped)
    if tag(tags, "electrified") == Some("contact_line") && !building {
        lines.extend(centres.iter().map(|&c| dashed(c, 0.06, 1.2, 0.8, faded(WIRE, fade))));
    }
    let band = if embedded { 0.0 } else { across + 2.0 * half };
    let mut m = line(
        points,
        band,
        faded(
            match () {
                _ if slab => SLAB,
                _ if status == "disused" => WEEDY,
                _ if building => faded(BALLAST, 0.6),
                _ => BALLAST,
            },
            fade,
        ),
        lines,
        under,
    );
    let words = rail_words(tags);
    if !words.is_empty() {
        m.words.push(crate::labels::Label {
            text: words,
            background: RAIL_LABEL,
            colour: RAIL_TEXT,
        });
    }
    m
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tags(pairs: &[(&str, &str)]) -> Tags {
        pairs.iter().map(|(k, v)| ((*k).to_owned(), (*v).to_owned())).collect()
    }

    fn line_points() -> Vec<(f64, f64)> {
        vec![(0.0, 51.0), (0.001, 51.0)]
    }

    #[test]
    fn disused_heritage_and_new_lines_look_their_part() {
        let rails = |t: &[(&str, &str)]| {
            let m = feature(&tags(t), line_points()).unwrap();
            let sleepers = m.lines.iter().filter(|(s, _)| s.dash.width > 1.0).count();
            let rail = m.lines.iter().find(|(s, _)| s.dash.width == 0.12).unwrap().0;
            (rail.colour, rail.dash.mark, sleepers, m.colour)
        };
        let live = rails(&[("railway", "rail")]);
        let disused = rails(&[("railway", "disused")]);
        assert_eq!((disused.0, live.0), (RUST, RAIL));
        assert_eq!(disused.3, WEEDY);
        let heritage = rails(&[("railway", "rail"), ("usage", "tourism")]);
        assert_eq!((heritage.0, heritage.2), (RAIL, 1));
        let building = rails(&[("railway", "construction"), ("construction", "rail")]);
        assert_eq!((building.1, building.2), (2.0, 1));
    }

    #[test]
    fn track_is_laid_at_its_gauge_with_its_tracks_and_conductor_rails() {
        let two = feature(
            &tags(&[("railway", "rail"), ("tracks", "2"), ("electrified", "rail")]),
            line_points(),
        )
        .unwrap();
        // two sleeper lines, then for each track two rails and a third rail
        assert_eq!(two.lines.len(), 2 + 2 * 3);
        let offsets: Vec<f64> = two.lines.iter().skip(2).map(|(s, _)| s.offset).collect();
        assert!((offsets[1] - offsets[0] - 1.435).abs() < 1e-9, "{offsets:?}");
        assert!(two.under && two.band > 6.0);
        let narrow = feature(&tags(&[("railway", "narrow_gauge"), ("gauge", "610")]), line_points()).unwrap();
        assert!((narrow.lines[2].0.offset - narrow.lines[1].0.offset - 0.61).abs() < 1e-9);
        // a tram in the road: rails only, over the road
        let tram = feature(&tags(&[("railway", "tram")]), line_points()).unwrap();
        assert!(!tram.under && tram.band == 0.0 && tram.lines.len() == 2);
        // a course left: its faint bed and dashed outline
        let gone = feature(&tags(&[("railway", "abandoned")]), line_points()).unwrap();
        assert!(gone.band > 2.0 && gone.lines.iter().all(|(s, _)| s.dash.gap > 0.0));
        assert!(feature(&tags(&[("railway", "signal")]), line_points()).is_none());
    }

    #[test]
    fn a_track_s_facts_are_words_at_its_middle() {
        let t = tags(&[
            ("railway", "rail"),
            ("railway:track_ref", "2"),
            ("usage", "main"),
            ("railway:etcs", "2"),
            ("railway:pzb", "yes"),
            ("railway:lzb", "no"),
            ("electrified", "contact_line"),
            ("voltage", "15000"),
            ("frequency", "16.7"),
            ("electrified:contact_line", "catenary"),
            ("maxspeed", "160"),
            ("railway:bidirectional", "regular"),
        ]);
        assert_eq!(
            rail_words(&t),
            "Track 2 · main · ETCS 2 · PZB · 15 kV 16.7 Hz catenary · 160 · both ways"
        );
        let m = feature(&t, line_points()).unwrap();
        assert_eq!(m.words.len(), 1);
        // slab track has no sleepers
        let slab = feature(
            &tags(&[("railway", "rail"), ("railway:ballastless", "yes")]),
            line_points(),
        )
        .unwrap();
        assert_eq!(slab.lines.len(), 2);
        assert!(
            feature(&tags(&[("railway", "rail")]), line_points())
                .unwrap()
                .words
                .is_empty()
        );
    }

    #[test]
    fn water_areas_are_filled_with_a_bank_round_them() {
        let ring = vec![(0.0, 0.0), (0.001, 0.0), (0.001, 0.001), (0.0, 0.001), (0.0, 0.0)];
        let lake = feature(&tags(&[("natural", "water"), ("water", "lake")]), ring.clone()).unwrap();
        assert!(lake.area && lake.under && !lake.detail_only && lake.colour == WATER);
        assert_eq!(lake.lines[0].0.dash.mark, 0.0);
        let sewage = feature(&tags(&[("natural", "water"), ("water", "wastewater")]), ring.clone()).unwrap();
        assert_eq!(sewage.colour, WASTEWATER);
        let pond = feature(&tags(&[("natural", "water"), ("intermittent", "yes")]), ring.clone()).unwrap();
        assert!(pond.colour[3] < WATER[3] && pond.lines[0].0.dash.mark > 0.0);
        // legacy tags read, never written
        for (k, v) in [
            ("landuse", "reservoir"),
            ("landuse", "basin"),
            ("waterway", "riverbank"),
        ] {
            assert!(
                feature(&tags(&[(k, v)]), ring.clone()).is_some_and(|m| m.area),
                "{k}={v}"
            );
        }
        // an open way tagged as water is no area
        assert!(feature(&tags(&[("natural", "water")]), line_points()).is_none());
    }

    #[test]
    fn water_is_drawn_at_its_width_and_platforms_with_their_edges() {
        let river = feature(&tags(&[("waterway", "river")]), line_points()).unwrap();
        assert!((river.band - 10.0).abs() < 1e-9 && river.lines.is_empty());
        let stream = feature(
            &tags(&[("waterway", "stream"), ("width", "3"), ("intermittent", "yes")]),
            line_points(),
        )
        .unwrap();
        assert!((stream.band - 3.0).abs() < 1e-9 && stream.lines.len() == 2);
        let culvert = feature(&tags(&[("waterway", "ditch"), ("tunnel", "culvert")]), line_points()).unwrap();
        assert!(culvert.colour[3] < WATER[3]);
        assert!(feature(&tags(&[("waterway", "weir")]), line_points()).is_some_and(|m| !m.under));
        assert!(feature(&tags(&[("waterway", "fairway")]), line_points()).is_none());
        let ring = vec![(0.0, 0.0), (0.0001, 0.0), (0.0001, 0.0001), (0.0, 0.0)];
        let platform = feature(&tags(&[("railway", "platform")]), ring).unwrap();
        assert!(platform.area && platform.fill == Fill::Solid);
    }
}
