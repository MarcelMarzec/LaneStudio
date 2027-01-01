//! Mapped road markings (plan step 4a) and street features (step 5a): ways and areas tagged
//! [`road_marking=*`](https://wiki.openstreetmap.org/wiki/Key:road_marking), drawn as tagged with the region's sizes
//! where the tags say none.
//!
//! - Lines: `lane_divider`, `edge_line`, `stop_line` and `crossing_edge` ways, by `stroke=solid|dashed|double_solid|
//!   double_dashed|sharks_teeth|zigzag` (or `stroke:left` and `stroke:right`, seen along the way), `width`,
//!   `colour` and `dasharray` (dash and gap in metres, as today's renderer reads it). With no `stroke`, a lane divider is the region's lane line and the rest are continuous.
//! - Areas: `restriction` and `crossing` closed ways, outlined by `stroke` (continuous where untagged, as the wiki's
//!   example assumes) and filled by `pattern=stripes|crosshatch|x|chevron|solid` (a restriction area with none:
//!   stripes; `zigzag` draws the stripes as zigzags, `chessboard` fills every other square, as symbols). A
//!   multipolygon relation tagged as a marking or a street feature is drawn as each outer ring with its inner rings as
//!   holes.
//! - Arrows: `arrow` ways from the arrow's base along its direction, one arrow per `arrow=*` value, as long as the way;
//!   a turn ban's icon (`no_right_turn`, `no_left_turn`, `no_straight_on`, `no_u_turn`, as `restriction=*` names them)
//!   is its arrow crossed out.
//!
//! Sharks' teeth point to the right of the way, as the wiki says. Zigzags and teeth are drawn as symbols, not to a
//! diagram's drawing.
//!
//! Street features mapped as their own ways are filed here too (step 5a), as [`street_feature`] reads them: footways,
//! paths, cycleways and bridleways at their width (a pavement mapped as its own way, `footway=sidewalk`, in the
//! pavement's colour, as the road's side tagged `sidewalk:<side>=separate` leaves it to), parking spaces
//! (`amenity=parking_space`) in the layers of [`crate::values`], and street parking areas (`amenity=parking` with
//! `parking=street_side|lane|layby|on_kerb|half_on_kerb|shoulder`, with today's badge), kerbs (`barrier=kerb`), and gantries over the road (`man_made=gantry`, step 5c).

use std::collections::{HashMap, HashSet};

use crate::labels::Label;
use crate::paint::Stroke;
use crate::regions::tag;
use crate::roadside;
use crate::signs;
use crate::store::{Id, MemberKind, Relation, Store, Tags};
use crate::surfaces::{self, Look, Texture};
use crate::tags::lists::split_list;
use crate::tags::profile::{Dash, Profile};
use crate::tags::units;
use crate::tiles::{TileKey, tile_of};
use crate::values;

/// How a line marking runs along its way
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Pattern {
    Line,
    Zigzag,
    /// triangles pointing to the way's right
    Teeth,
}

/// What fills an area marking
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Fill {
    None,
    Stripes,
    Crosshatch,
    X,
    Chevron,
    Solid,
    /// stripes drawn as zigzags
    Zigzag,
    /// squares of a chessboard, every other one filled
    Chessboard,
    /// lines along the area and across it
    Grid,
}

/// A mapped marking, ready to mesh
#[derive(Clone, Debug, PartialEq)]
pub struct Marking {
    /// its nodes, longitude and latitude; an area's ring is closed (first point repeated)
    pub points: Vec<(f64, f64)>,
    pub area: bool,
    /// the lines along it, each offset to its right in metres
    pub lines: Vec<(Stroke, Pattern)>,
    pub fill: Fill,
    /// a fill's stripes: their width, the space from one to the next and their angle to the area's long side
    pub hatch: (f64, f64, f64),
    pub colour: [u8; 4],
    /// the colour under a pattern that has one: a solar panel's face, a construction site's ground
    pub ground: Option<[u8; 4]>,
    /// an arrow way's `arrow=*` values
    pub arrows: Vec<String>,
    /// words drawn at its middle from zoom 19 (a parking space's symbols and band)
    pub words: Vec<Label>,
    /// drawn only from zoom 18, where it is wider than a pixel or two (paths and parking)
    pub detail_only: bool,
    /// a path's width: filled in `colour` that wide along its way
    pub band: f64,
    /// drawn under the roads (a road area, a pavement, an island), not painted over them
    pub under: bool,
    /// an area's holes: a multipolygon relation's inner rings inside its outer one, each closed
    pub holes: Vec<Vec<(f64, f64)>>,
    /// the way its stripes run or its chevrons point, a bearing in degrees: its `direction=*`, or for chevrons back at
    /// the traffic on the road beside it; along its long side where `None`
    pub faces: Option<f64>,
    /// how its fill and band are drawn: a surface ([`crate::surfaces`]), or paint
    pub texture: Texture,
    /// parts of its band in a look of their own, from and to so many metres right of its way: the side of a segregated
    /// path people walk on, a ramp up steps
    pub parts: Vec<(f64, f64, Look)>,
    /// its band's ends are rounded
    pub round: bool,
}

impl Marking {
    /// How large an area is, near enough to draw larger ones first; 0 for a line
    pub fn size(&self) -> f64 {
        if !self.area {
            return 0.0;
        }
        let (mut lo, mut hi) = ([f64::INFINITY; 2], [f64::NEG_INFINITY; 2]);
        for p in &self.points {
            lo = [lo[0].min(p.0), lo[1].min(p.1)];
            hi = [hi[0].max(p.0), hi[1].max(p.1)];
        }
        (hi[0] - lo[0]) * (hi[1] - lo[1])
    }
}

/// Hatching's bars, crosshatching's lines and the bars of an X or a zigzag, as today's layer draws them wherever the
/// area is: how wide, how far from one to the next, and their angle to the area's long side
pub(crate) const HATCH: (f64, f64, f64) = (0.3, 1.5, -45.0);
const CROSSHATCH: (f64, f64, f64) = (0.2, 1.8, 45.0);
const CROSS: (f64, f64, f64) = (0.3, 1.0, 0.0);
const ZIGZAG: (f64, f64, f64) = (0.2, 1.0, 0.0);
/// chevrons are turned to a road this near the area's middle
const CHEVRON_REACH_M: f64 = 25.0;

/// A colour from `colour=*`: a few names and `#rrggbb`; white is the region's paint
pub fn read_colour(value: Option<&str>, white: [u8; 4]) -> [u8; 4] {
    let named: [u8; 3] = match value.map(str::trim) {
        None | Some("white") => return white,
        Some("yellow") => [255, 204, 0],
        Some("red") => [214, 40, 40],
        Some("blue") => [40, 90, 214],
        Some("green") => [40, 160, 80],
        Some("orange") => [255, 140, 0],
        Some("black") => [20, 20, 20],
        Some(hex) => match hex.strip_prefix('#').filter(|h| h.len() == 6) {
            Some(h) => {
                let byte = |i: usize| u8::from_str_radix(&h[i..i + 2], 16).unwrap_or(255);
                [byte(0), byte(2), byte(4)]
            }
            None => return white,
        },
    };
    [named[0], named[1], named[2], white[3]]
}

/// A marking's tags with the wiki's legacy values read as today's (never written): `solid_stop_line`, `dash`,
/// `solid_lane_divider`, `solid_road_edge`, `solid_crossing_edge`, `gore_chevron`, `box_junction` and
/// `left|right|through` arrows
fn read_legacy(tags: &Tags) -> Tags {
    let (kind, extra): (&str, (&str, &str)) = match tag(tags, "road_marking") {
        Some("solid_stop_line") => ("stop_line", ("stroke", "solid")),
        Some("dash") => ("lane_divider", ("stroke", "dashed")),
        Some("solid_lane_divider") => ("lane_divider", ("stroke", "solid")),
        Some("solid_road_edge") => ("edge_line", ("stroke", "solid")),
        Some("solid_crossing_edge") => ("crossing_edge", ("stroke", "solid")),
        Some("gore_chevron") => ("restriction", ("pattern", "chevron")),
        Some("box_junction") => ("restriction", ("pattern", "crosshatch")),
        Some(v @ ("left" | "right" | "through")) => ("arrow", ("arrow", v)),
        _ => return tags.clone(),
    };
    let mut out: Tags = tags.iter().filter(|(k, _)| k != "road_marking").cloned().collect();
    out.push(("road_marking".to_owned(), kind.to_owned()));
    if tag(tags, extra.0).is_none() {
        out.push((extra.0.to_owned(), extra.1.to_owned()));
    }
    out
}

/// A way's marking, or `None` when it is not one Lane Studio draws
pub fn marking(tags: &Tags, points: Vec<(f64, f64)>, profile: Option<&Profile>) -> Option<Marking> {
    let tags = &read_legacy(tags);
    let kind = tag(tags, "road_marking")?;
    let paint = profile.and_then(|p| p.paint.as_ref());
    let white = paint.map_or([235, 235, 235, 235], |p| p.colour);
    let colour = read_colour(tag(tags, "colour"), white);
    let closed = points.len() > 3 && points.first() == points.last();
    let (base, area) = match kind {
        "lane_divider" => (crate::paint::LANE_LINE, false),
        "edge_line" => (crate::paint::SOLID_LINE, false),
        "stop_line" => (crate::paint::STOP_LINE, false),
        "crossing_edge" => (paint.map_or(Dash::PLAIN, |p| p.solid), false),
        "restriction" | "crossing" if closed => (paint.map_or(Dash::PLAIN, |p| p.solid), true),
        "arrow" if points.len() >= 2 => {
            let arrows: Vec<String> = tag(tags, "arrow")
                .map(|v| split_list(v).iter().map(|s| s.trim().to_owned()).collect())
                .unwrap_or_default();
            return Some(Marking {
                points,
                area: false,
                lines: vec![],
                fill: Fill::None,
                hatch: (0.0, 0.0, 0.0),
                colour,
                ground: None,
                arrows,
                words: vec![],
                detail_only: false,
                band: 0.0,
                under: false,
                holes: vec![],
                faces: None,
                texture: Texture::Paint,
                parts: vec![],
                round: false,
            });
        }
        _ => return None,
    };
    let width = tag(tags, "width")
        .and_then(|v| units::parse_value("width", v))
        .and_then(|v| v.number())
        .filter(|w| *w > 0.0 && *w <= 2.0);
    // `dasharray=<mark>,<gap>` in metres, as today's renderer reads it, gives the dashes
    let array: Vec<f64> = tag(tags, "dasharray")
        .map(|v| {
            v.split([',', ';', ' '])
                .filter_map(|n| n.trim().parse().ok())
                .filter(|n: &f64| *n > 0.0)
                .collect()
        })
        .unwrap_or_default();
    let mut dash = Dash {
        width: width.unwrap_or(base.width),
        ..base
    };
    if let [mark, gap, ..] = array[..] {
        (dash.mark, dash.gap) = (mark, gap);
    }
    // continuous unless the tags say otherwise, or it is a lane divider
    let continuous = Dash { gap: 0.0, ..dash };
    let dashed = if dash.gap != 0.0 {
        dash
    } else {
        Dash {
            mark: crate::paint::LANE_LINE.mark,
            gap: crate::paint::LANE_LINE.gap,
            ..dash
        }
    };
    let spacing = paint.map_or(0.15, |p| p.double_spacing);
    // (a width in pixels takes no room of its own)
    let apart = (dash.width.max(0.0) + spacing) / 2.0;
    let stroke = |d: Dash, offset: f64| Stroke {
        offset,
        dash: d,
        colour,
    };
    let one = |value: &str, offset: f64| -> Option<(Stroke, Pattern)> {
        Some(match value {
            "solid" => (stroke(continuous, offset), Pattern::Line),
            "dashed" => (stroke(dashed, offset), Pattern::Line),
            "zigzag" => (stroke(continuous, offset), Pattern::Zigzag),
            "sharks_teeth" => (stroke(continuous, offset), Pattern::Teeth),
            _ => return None,
        })
    };
    let lines: Vec<(Stroke, Pattern)> = match (tag(tags, "stroke:left"), tag(tags, "stroke:right")) {
        (Some(l), Some(r)) => [one(l, -apart), one(r, apart)].into_iter().flatten().collect(),
        _ => match tag(tags, "stroke") {
            Some("double_solid") => vec![one("solid", -apart), one("solid", apart)]
                .into_iter()
                .flatten()
                .collect(),
            Some("double_dashed") => vec![one("dashed", -apart), one("dashed", apart)]
                .into_iter()
                .flatten()
                .collect(),
            Some(v) => one(v, 0.0).into_iter().collect(),
            None => vec![(stroke(dash, 0.0), Pattern::Line)],
        },
    };
    let fill = match (area, tag(tags, "pattern")) {
        (false, _) => Fill::None,
        (true, Some("stripes")) => Fill::Stripes,
        (true, Some("crosshatch")) => Fill::Crosshatch,
        (true, Some("x")) => Fill::X,
        (true, Some("chevron")) => Fill::Chevron,
        (true, Some("solid")) => Fill::Solid,
        (true, Some("zigzag")) => Fill::Zigzag,
        (true, Some("chessboard")) => Fill::Chessboard,
        (true, None) if kind == "restriction" => Fill::Stripes,
        (true, _) => Fill::None,
    };
    let hatch = match fill {
        Fill::Crosshatch => CROSSHATCH,
        Fill::X => CROSS,
        Fill::Zigzag => ZIGZAG,
        _ => HATCH,
    };
    let faces = tag(tags, "direction").and_then(crate::fixtures::bearing);
    Some(Marking {
        points,
        area,
        lines,
        fill,
        hatch,
        colour,
        ground: None,
        arrows: vec![],
        words: vec![],
        detail_only: false,
        band: 0.0,
        under: false,
        holes: vec![],
        faces,
        texture: Texture::Paint,
        parts: vec![],
        round: false,
    })
}

/// Paths drawn at their width, with their width in metres where none is tagged (today's `pathWidths`; the wiki gives
/// none), and a path walked and cycled alike
const PATH_WIDTHS: [(&str, f64); 8] = [
    // a race track (`highway=raceway`), drawn as a grey band at its width
    ("raceway", 12.0),
    ("footway", 2.0),
    ("path", 1.5),
    ("cycleway", 2.0),
    ("steps", 2.0),
    ("pedestrian", 4.0),
    ("bridleway", 2.5),
    ("corridor", 2.0),
];
const SHARED_PATH_M: f64 = 2.5;
/// how big a picture painted on a parking space is, in metres
const SPACE_PICTURE_M: f64 = 1.5;
/// A longer name than this is words, not a number, and has iD's label alone
const SPACE_NUMBER_MOST: usize = 8;
/// Whether a way is a street feature [`street_feature`] reads
pub fn is_street_feature(tags: &Tags) -> bool {
    tag(tags, "road_marking").is_some()
        || matches!(tag(tags, "amenity"), Some("parking_space" | "parking"))
        || tag(tags, "barrier") == Some("kerb")
        || (tag(tags, "man_made") == Some("gantry") && tag(tags, "area") != Some("yes"))
        || tag(tags, "highway").is_some_and(|h| PATH_WIDTHS.iter().any(|(k, _)| *k == h))
        || area_kind(tags).is_some()
        || crate::features::is_feature(tags)
        || values::line(tags).is_some()
        || crate::works::is_area(tags)
}

/// What a path's tags say about climbing it (step 5i), as words at its middle from zoom 19: steps' count, handrails
/// and ramps (wiki: Tag:highway=steps, Key:step_count, Key:handrail, Key:ramp), and any path's incline
fn path_words(tags: &Tags, highway: &str) -> Option<String> {
    let mut words: Vec<String> = Vec::new();
    let yes = |v: Option<&str>| v.is_some_and(|v| v != "no");
    if highway == "steps" {
        match tag(tags, "step_count") {
            Some(n) => words.push(format!("{n} steps")),
            None => words.push("steps".to_owned()),
        }
        let rails: Vec<&str> = [
            (tag(tags, "handrail:left"), "left"),
            (tag(tags, "handrail:right"), "right"),
            (tag(tags, "handrail:center"), "middle"),
        ]
        .into_iter()
        .filter(|(v, _)| yes(*v))
        .map(|(_, side)| side)
        .collect();
        if !rails.is_empty() {
            words.push(format!("handrail {}", rails.join(", ")));
        } else if yes(tag(tags, "handrail")) {
            words.push("handrail".to_owned());
        }
        let ramps: Vec<&str> = [
            (tag(tags, "ramp:bicycle"), "bicycle"),
            (tag(tags, "ramp:stroller"), "pram"),
            (tag(tags, "ramp:wheelchair"), "wheelchair"),
            (tag(tags, "ramp:luggage"), "luggage"),
        ]
        .into_iter()
        .filter(|(v, _)| yes(*v))
        .map(|(_, what)| what)
        .collect();
        if !ramps.is_empty() {
            words.push(format!("ramp {}", ramps.join(", ")));
        } else if yes(tag(tags, "ramp")) {
            words.push("ramp".to_owned());
        }
        if tag(tags, "flat_steps") == Some("yes") {
            words.push("flat steps".to_owned());
        }
    }
    // `incline=up|down` or a gradient, looking along the way
    match tag(tags, "incline") {
        None | Some("no") => {}
        Some("up") => words.push("up ↑".to_owned()),
        Some("down") => words.push("down ↓".to_owned()),
        Some("up/down") => words.push("up and down".to_owned()),
        Some(v) => words.push(format!("incline {v}")),
    }
    // what the path is for (wiki: Key:footway, Key:bridleway, Key:path, Key:pedestrian, Key:bicycle:designated:type,
    // Key:bicycle:physical)
    match tag(tags, "footway") {
        Some("residential") => words.push("home access".to_owned()),
        Some("service") => words.push("service path".to_owned()),
        _ => {}
    }
    match tag(tags, "bridleway") {
        Some("crossing") => words.push("bridleway crossing".to_owned()),
        Some("sidepath") => words.push("bridleway beside the road".to_owned()),
        Some("link") => words.push("bridleway link".to_owned()),
        _ => {}
    }
    if tag(tags, "path") == Some("climbing_access") {
        words.push("climbing access".to_owned());
    }
    if tag(tags, "pedestrian") == Some("crossing") {
        words.push("crossing".to_owned());
    }
    if tag(tags, "bicycle:designated:type") == Some("mtb") {
        words.push("MTB".to_owned());
    }
    match tag(tags, "bicycle:physical") {
        Some("no") => words.push("can't be cycled".to_owned()),
        Some("carried") => words.push("cycles carried".to_owned()),
        _ => {}
    }
    // a cycleway beside a road (`cycleway=sidepath`)
    if tag(tags, "cycleway") == Some("sidepath") {
        words.push("beside the road".to_owned());
    }
    // its tactile guide's kind, pattern and whether it is misplaced
    match tag(tags, "tactile_indicator") {
        Some("guide") => words.push("tactile guide".to_owned()),
        Some(v) if v != "no" && v != "yes" => words.push(format!("tactile {}", v.replace('_', " "))),
        _ => {}
    }
    if let Some(p) = tag(tags, "tactile_indicator:pattern:design") {
        words.push(format!("pattern {}", p.replace('_', " ")));
    }
    if tag(tags, "tactile_indicator:misplaced").is_some_and(|v| v != "no") {
        words.push("tactile misplaced".to_owned());
    }
    // and what any road's tags say that its drawing doesn't (`is_sidepath`, `lit=no`…)
    if let Some(facts) = crate::facts::road_words(tags) {
        words.push(facts);
    }
    if highway != "steps" && words.is_empty() {
        return None;
    }
    (!words.is_empty()).then(|| words.join(" · "))
}

/// What a mapped road area is (wiki: Key:area:highway, a closed way beside the routable line): the road's
/// carriageway (`area:highway=<the road's highway>`, a junction, a turning circle), a pavement or other path area, a
/// cycleway, a traffic island, a verge, or painted over the road: hatching (`emergency`, `prohibited`; read, never
/// written: the wiki says `road_marking=restriction`), a bus or taxi area, a hard shoulder, a crossing
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum AreaKind {
    Carriageway,
    Pavement,
    Cycleway,
    Island,
    Verge,
    Hatched,
    Bus,
    Shoulder,
    Crossing,
    CycleCrossing,
}

pub fn area_kind(tags: &Tags) -> Option<AreaKind> {
    let value = tag(tags, "area:highway");
    let area = tag(tags, "area") == Some("yes");
    if matches!(value, Some("traffic_island" | "island"))
        || tag(tags, "highway") == Some("traffic_island")
        || (tag(tags, "traffic_calming") == Some("island") && area)
    {
        return Some(AreaKind::Island);
    }
    if let Some(value) = value {
        return Some(match value {
            "footway" if tag(tags, "footway") == Some("crossing") => AreaKind::Crossing,
            "cycleway" if tag(tags, "cycleway") == Some("crossing") => AreaKind::CycleCrossing,
            "footway" | "pedestrian" | "path" | "steps" | "bridleway" | "corridor" => AreaKind::Pavement,
            "cycleway" => AreaKind::Cycleway,
            "emergency" | "prohibited" => AreaKind::Hatched,
            "bus" | "bus_stop" | "taxi_stop" => AreaKind::Bus,
            "shoulder" => AreaKind::Shoulder,
            "verge" | "grass" => AreaKind::Verge,
            _ => AreaKind::Carriageway,
        });
    }
    let highway = tag(tags, "highway")?;
    if !area {
        return None;
    }
    if crate::network::LANE_ROAD_HIGHWAYS.contains(&highway) {
        Some(AreaKind::Carriageway)
    } else if matches!(highway, "pedestrian" | "footway" | "path") {
        Some(AreaKind::Pavement)
    } else {
        None
    }
}

/// A road area's drawing: filled under the roads, or painted over them
fn road_area(kind: AreaKind, tags: &Tags, points: Vec<(f64, f64)>, profile: Option<&Profile>) -> Marking {
    let white = profile
        .and_then(|p| p.paint.as_ref())
        .map_or([235, 235, 235, 235], |p| p.colour);
    let hatch = HATCH;
    // a surface by what it is made of where tagged, else in its kind's colour
    let made = |usual: Look| surfaces::tagged(tag(tags, "surface")).unwrap_or(usual);
    let none = (0.0, 0.0, 0.0);
    let painted = |colour: [u8; 4]| Look {
        colour,
        texture: Texture::Paint,
    };
    let (fill, look, hatch, under) = match kind {
        AreaKind::Carriageway => {
            let look = match surfaces::material(tag(tags, "surface")) {
                None | Some(surfaces::Material::Asphalt) => surfaces::ROAD_AREA,
                Some(m) => surfaces::of(m),
            };
            (Fill::Solid, look, none, true)
        }
        AreaKind::Pavement => (Fill::Solid, made(surfaces::PAVEMENT_AREA), none, true),
        AreaKind::Cycleway => {
            let coloured = roadside::surface_colour(tag(tags, "surface:colour")).map(surfaces::plain);
            (
                Fill::Solid,
                coloured.unwrap_or_else(|| made(surfaces::CYCLE_AREA)),
                none,
                true,
            )
        }
        AreaKind::Island => (Fill::Solid, surfaces::island(tags), none, true),
        AreaKind::Verge => (Fill::Solid, made(surfaces::VERGE), none, true),
        AreaKind::Hatched => (Fill::Stripes, painted(white), hatch, false),
        AreaKind::Bus => (Fill::Solid, painted(BUS_AREA), none, false),
        AreaKind::Shoulder => (Fill::Solid, painted(SHOULDER), none, false),
        // zebra bars, half a metre wide and apart, across the way people walk (the area's long side)
        AreaKind::Crossing => (Fill::Stripes, painted(white), (0.5, 1.0, 90.0), false),
        AreaKind::CycleCrossing => (Fill::Solid, painted([45, 170, 95, 90]), none, false),
    };
    let colour = look.colour;
    let edge = Stroke {
        offset: 0.0,
        dash: Dash {
            width: 0.0,
            mark: 0.0,
            gap: 0.0,
        },
        colour: if kind == AreaKind::Island {
            surfaces::ISLAND_KERB
        } else {
            PATH_EDGE
        },
    };
    Marking {
        points,
        area: true,
        // (a kerb round an island, a thin edge round what people walk on; a road's and a verge's edge is left to what
        // lies beside them)
        lines: if matches!(kind, AreaKind::Island | AreaKind::Pavement | AreaKind::Cycleway) {
            vec![(edge, Pattern::Line)]
        } else {
            vec![]
        },
        fill,
        hatch,
        colour,
        ground: None,
        arrows: vec![],
        words: vec![],
        detail_only: !under,
        band: 0.0,
        under,
        holes: vec![],
        faces: None,
        texture: look.texture,
        parts: vec![],
        round: false,
    }
}

/// Turns chevrons with no direction of their own to point back at the traffic on the nearest road
fn face_traffic(store: &Store, m: &mut Marking) {
    if m.fill != Fill::Chevron || m.faces.is_some() {
        return;
    }
    let ring = &m.points[..m.points.len() - 1];
    let n = ring.len() as f64;
    let middle = ring.iter().fold((0.0, 0.0), |a, p| (a.0 + p.0 / n, a.1 + p.1 / n));
    let north = crate::geo::EARTH_RADIUS_M.to_radians();
    let east = north * middle.1.to_radians().cos();
    let mut best = CHEVRON_REACH_M;
    for (_, way) in store.ways().filter(|(_, w)| crate::network::is_lane_road(w)) {
        let place = |id: Id| {
            store
                .node(id)
                .map(|n| [(n.lon - middle.0) * east, (n.lat - middle.1) * north])
        };
        for pair in way.nodes.windows(2) {
            let (Some(a), Some(b)) = (place(pair[0]), place(pair[1])) else {
                continue;
            };
            let e = [b[0] - a[0], b[1] - a[1]];
            let l2 = e[0] * e[0] + e[1] * e[1];
            if l2 < 1e-4 {
                continue;
            }
            let t = (-(a[0] * e[0] + a[1] * e[1]) / l2).clamp(0.0, 1.0);
            let d = crate::hypot(a[0] + e[0] * t, a[1] + e[1] * t);
            if d < best {
                best = d;
                let sign = if tag(&way.tags, "oneway") == Some("-1") {
                    1.0
                } else {
                    -1.0
                };
                m.faces = Some((sign * e[0]).atan2(sign * e[1]).to_degrees());
            }
        }
    }
}

/// A way's drawing as a street feature: a road marking ([`marking`]), a path, a parking space or a street parking
/// area, or `None`
pub fn street_feature(tags: &Tags, points: Vec<(f64, f64)>, profile: Option<&Profile>) -> Option<Marking> {
    if tag(tags, "road_marking").is_some() {
        return marking(tags, points, profile);
    }
    // rail, water and platforms (step 5g)
    if crate::features::is_feature(tags) {
        return crate::features::feature(tags, points);
    }
    let closed = points.len() > 3 && points.first() == points.last();
    if closed && let Some(kind) = area_kind(tags) {
        let mut area = road_area(kind, tags, points, profile);
        if kind == AreaKind::Hatched {
            area.faces = tag(tags, "direction").and_then(crate::fixtures::bearing);
        }
        return Some(area);
    }
    // a gantry over the road (step 5c): its beam, as wide as a gantry's walkway; its signs are nodes on it
    if tag(tags, "man_made") == Some("gantry") {
        return Some(Marking {
            points,
            area: false,
            lines: vec![],
            fill: Fill::None,
            hatch: (0.0, 0.0, 0.0),
            colour: GANTRY,
            ground: None,
            arrows: vec![],
            words: vec![],
            detail_only: true,
            band: GANTRY_M,
            under: false,
            holes: vec![],
            faces: None,
            texture: Texture::Paint,
            parts: vec![],
            round: false,
        });
    }
    let plain = |width: f64, gap: f64, colour: [u8; 4]| Stroke {
        offset: 0.0,
        dash: Dash {
            width,
            mark: if gap > 0.0 { gap } else { 0.0 },
            gap,
        },
        colour,
    };
    let area = |look: Look, lines: Vec<(Stroke, Pattern)>, words: Vec<Label>| Marking {
        points: points.clone(),
        area: true,
        lines,
        fill: Fill::Solid,
        hatch: (0.0, 0.0, 0.0),
        colour: look.colour,
        ground: None,
        arrows: vec![],
        words,
        detail_only: false,
        band: 0.0,
        under: true,
        holes: vec![],
        faces: None,
        texture: look.texture,
        parts: vec![],
        round: false,
    };
    match tag(tags, "amenity") {
        Some("parking_space") if closed => {
            let space = values::parking_space(tags);
            let mut lines = vec![(plain(0.1, 0.0, [235, 235, 235, 220]), Pattern::Line)];
            // one label: the symbols, then the band's word, then ? for a value the table doesn't list
            let mut text: Vec<String> = space.symbols.clone();
            let mut background = [40, 90, 190, 230];
            let mut colour = [255, 255, 255, 255];
            if let Some((word, band)) = &space.band {
                lines.push((plain(0.3, 0.0, *band), Pattern::Line));
                text.push(word.clone());
                background = *band;
                colour = [30, 30, 30, 255];
            }
            if !space.unknown.is_empty() {
                lines.push((plain(0.15, 0.5, [255, 255, 255, 230]), Pattern::Line));
                text.push("?".to_owned());
            }
            let mut words = vec![];
            if !space.pictures.is_empty() {
                words.push(signs::as_word(signs::painted(&space.pictures, SPACE_PICTURE_M)));
            }
            // its number: the one painted on it, else the operator's (wiki: Tag:amenity=parking_space)
            if let Some(number) = tag(tags, "name").or_else(|| tag(tags, "ref"))
                && !number.is_empty()
                && number.chars().count() <= SPACE_NUMBER_MOST
            {
                words.push(Label {
                    text: number.to_owned(),
                    background: [40, 44, 52, 220],
                    colour: [255, 255, 255, 255],
                });
            }
            if !text.is_empty() {
                words.push(Label {
                    text: text.join(" "),
                    background,
                    colour,
                });
            }
            return Some(area(surfaces::plain(space.fill), lines, words));
        }
        Some("parking")
            if closed
                && matches!(
                    tag(tags, "parking"),
                    Some("street_side" | "lane" | "layby" | "on_kerb" | "half_on_kerb" | "shoulder")
                ) =>
        {
            // painted bays (`markings=yes`) a solid outline, else dashed
            let gap = if tag(tags, "markings") == Some("yes") { 0.0 } else { 0.5 };
            let outline = (plain(0.1, gap, [235, 235, 235, 200]), Pattern::Line);
            let get = |k: &str| tag(tags, k);
            let words = roadside::badge(get, roadside::kept_for(get))
                .map(|text| signs::as_word(signs::parking_badge(&text)))
                .into_iter()
                .collect();
            return Some(area(surfaces::STREET_PARKING, vec![outline], words));
        }
        // a car park: what it is made of, the spaces and aisles mapped on it over it; a building's or one underground
        // is left to the building over it
        Some("parking")
            if closed && surfaces::building(tags).is_none() && tag(tags, "parking") != Some("underground") =>
        {
            let look = surfaces::tagged(tag(tags, "surface"))
                .filter(|_| surfaces::material(tag(tags, "surface")) != Some(surfaces::Material::Asphalt))
                .unwrap_or(surfaces::CAR_PARK);
            return Some(area(
                look,
                vec![(plain(0.0, 0.0, [150, 158, 170, 230]), Pattern::Line)],
                vec![],
            ));
        }
        _ => {}
    }
    // a kerb mapped as its own way (`barrier=kerb`, wiki: Key:kerb): a grey line, dashed where lowered or flush
    if tag(tags, "barrier") == Some("kerb") && points.len() >= 2 {
        let line = crate::paint::kerb_stroke(tag(tags, "kerb"));
        return Some(Marking {
            points,
            area: false,
            lines: vec![(line, Pattern::Line)],
            fill: Fill::None,
            hatch: (0.0, 0.0, 0.0),
            colour: line.colour,
            ground: None,
            arrows: vec![],
            words: vec![],
            detail_only: true,
            band: 0.0,
            under: false,
            holes: vec![],
            faces: None,
            texture: Texture::Paint,
            parts: vec![],
            round: false,
        });
    }
    // a wall, fence, hedge or other line feature from the table of values (step 5i)
    if let Some(l) = values::line(tags)
        && points.len() >= 2
    {
        // (a row of trees has no stroke: its trees are drawn with the fixtures)
        let stroke = l.dash.map(|[width, mark, gap]| Stroke {
            offset: 0.0,
            dash: Dash { width, mark, gap },
            colour: l.colour,
        });
        return Some(Marking {
            points,
            area: false,
            lines: stroke.map(|s| (s, Pattern::Line)).into_iter().collect(),
            fill: Fill::None,
            hatch: (0.0, 0.0, 0.0),
            colour: l.colour,
            ground: None,
            arrows: vec![],
            words: l
                .words
                .map(|text| Label {
                    text,
                    background: [50, 54, 62, 225],
                    colour: [255, 255, 255, 255],
                })
                .into_iter()
                .collect(),
            detail_only: true,
            band: 0.0,
            under: false,
            holes: vec![],
            faces: None,
            texture: Texture::Paint,
            parts: vec![],
            round: false,
        });
    }
    if let Some(works) = crate::works::area(tags, points.clone()) {
        return Some(works);
    }
    // a path at its width: a crossing is left to its road's crossing markings (step 5b), an area to iD
    path(tags, points)
}

/// A thin line down each side of what people walk on, and of what they cycle on
const PATH_EDGE: [u8; 4] = [105, 80, 45, 217];
const CYCLE_EDGE: [u8; 4] = [20, 90, 50, 217];

/// A path at its width in its own colour, or what it is made of (`surface=*`): under the roads, unless on a bridge or
/// above them
///
/// One walked and cycled together has bands of both colours; a segregated one its two sides, each its own width and
/// surface (`footway:width`, `cycleway:width`, `footway:surface`, `cycleway:surface`; which side is which isn't
/// tagged: people on the left, as today's layer has it). Steps have their treads, and their ramp along the right.
fn path(tags: &Tags, points: Vec<(f64, f64)>) -> Option<Marking> {
    let highway = tag(tags, "highway")?;
    let default = PATH_WIDTHS.iter().find(|(k, _)| *k == highway)?.1;
    if tag(tags, "area") == Some("yes") || points.len() < 2 {
        return None;
    }
    // (a crossing's path shows between the pavement and the road, which lies over it with the crossing's paint)
    let crossing = tag(tags, "footway") == Some("crossing")
        || tag(tags, "cycleway") == Some("crossing")
        || tag(tags, "path") == Some("crossing");
    let designated = |k: &str| tag(tags, k) == Some("designated");
    let foot = designated("foot") || highway == "footway";
    let bike = designated("bicycle") || highway == "cycleway";
    let size = |key: &str| {
        tag(tags, key)
            .and_then(|v| units::parse_value("width", v))
            .and_then(|v| v.number())
            .filter(|w| *w > 0.2 && *w <= 30.0)
    };
    let mapped = size("width").or_else(|| size("est_width"));
    let segregated = foot && bike && tag(tags, "segregated") == Some("yes");
    let mut foot_width = 0.0;
    let width = if segregated {
        let (cycle_part, foot_part) = (size("cycleway:width"), size("footway:width"));
        let cycle = cycle_part.or_else(|| Some(mapped? - foot_part?)).unwrap_or(2.0);
        foot_width = foot_part.unwrap_or_else(|| mapped.map_or(2.0, |w| w - cycle));
        // (parts that don't fit the width tagged share it)
        if let Some(w) = mapped.filter(|w| foot_width < 0.5 || w - foot_width < 0.5) {
            foot_width = w / 2.0;
        }
        mapped.unwrap_or(foot_width + cycle)
    } else {
        mapped.unwrap_or(if foot && bike { SHARED_PATH_M } else { default })
    };
    let assumed =
        mapped.is_none() && !(segregated && size("cycleway:width").is_some() && size("footway:width").is_some());
    let sidewalk = tag(tags, "footway") == Some("sidewalk") || tag(tags, "path") == Some("sidewalk");
    // (a pedestrian street or steps that cycles may use is still for walking)
    let cycles = bike && !foot && !matches!(highway, "pedestrian" | "steps");
    let a = |alpha: u8| if assumed { alpha.min(153) } else { alpha };
    let coloured = roadside::surface_colour(
        tag(tags, "cycleway:surface:colour").or_else(|| tag(tags, "surface:colour").filter(|_| highway == "cycleway")),
    );
    let surface = |key: &str| tag(tags, key).or_else(|| tag(tags, "surface"));
    let own = surfaces::tagged(surface(if segregated { "cycleway:surface" } else { "surface" }));
    let mut look = match (coloured, own) {
        (Some(c), _) => surfaces::plain(c),
        (None, Some(look)) if highway != "raceway" => look,
        _ if segregated => surfaces::CYCLE_AREA,
        _ if foot && bike => Look {
            colour: [225, 215, 195, 153],
            texture: Texture::Shared,
        },
        _ => surfaces::plain(match highway {
            "raceway" => surfaces::ROAD_AREA.colour,
            _ if sidewalk => [236, 205, 150, a(204)],
            _ if cycles => [45, 170, 95, a(191)],
            "pedestrian" => [240, 215, 170, a(191)],
            "bridleway" => [175, 125, 70, a(178)],
            "path" => [205, 180, 130, a(178)],
            _ => [236, 205, 150, a(204)],
        }),
    };
    let mut parts = vec![];
    if segregated {
        let mut side = surfaces::PAVEMENT;
        side.colour[3] = 204;
        let side = surfaces::tagged(surface("footway:surface")).unwrap_or(side);
        parts.push((-width / 2.0, -width / 2.0 + foot_width, side));
    }
    // a link between paths (`footway|path|cycleway=link`) is narrow; a desire line or a trail is a fainter band with dashed edges (wiki: Key:path,
    // Key:footway); an access aisle beside a disabled parking space has white dashed edges
    let kind = tag(tags, "footway")
        .or_else(|| tag(tags, "path"))
        .or_else(|| tag(tags, "cycleway").filter(|_| highway == "cycleway"));
    // (an alley between buildings is narrow too; a cycleway's `cycling_width` where no width is mapped)
    let width = match kind {
        Some("link") => width.min(1.0),
        Some("alley") => width.min(1.5),
        _ if bike && tag(tags, "width").is_none() => tag(tags, "cycling_width")
            .and_then(|v| units::parse_value("width", v))
            .and_then(|v| v.number())
            .filter(|w| *w > 0.2 && *w <= 30.0)
            .unwrap_or(width),
        _ => width,
    };
    // a path across a traffic island (`footway=traffic_island`) in the island's colour
    if kind == Some("traffic_island") {
        look = surfaces::ISLAND;
    }
    let mut lines = vec![];
    let edges = |stroke_width: f64, mark: f64, gap: f64, c: [u8; 4]| {
        [-1.0, 1.0].map(|side| {
            (
                Stroke {
                    offset: side * width / 2.0,
                    dash: Dash {
                        width: stroke_width,
                        mark,
                        gap,
                    },
                    colour: c,
                },
                Pattern::Line,
            )
        })
    };
    match kind {
        Some("desire" | "trail") => {
            look.colour[3] /= 2;
            lines.extend(edges(0.1, 0.8, 0.8, [140, 110, 80, 200]));
        }
        Some("access_aisle") => lines.extend(edges(0.1, 0.5, 0.5, [245, 245, 245, 230])),
        _ if crossing => {}
        // (a hairline down each side)
        _ => lines.extend(edges(0.0, 0.0, 0.0, if cycles { CYCLE_EDGE } else { PATH_EDGE })),
    }
    let along = |offset: f64, dash: Dash, colour: [u8; 4]| (Stroke { offset, dash, colour }, Pattern::Line);
    if segregated {
        let line = Dash {
            width: 0.1,
            mark: 0.0,
            gap: 0.0,
        };
        lines.push(along(-width / 2.0 + foot_width, line, [255, 255, 255, 217]));
    }
    if highway == "steps" {
        // its treads (as many as it has isn't read: a line every half metre)
        let treads = Dash {
            width,
            mark: 0.12,
            gap: 0.38,
        };
        lines.push(along(0.0, treads, [92, 72, 46, 170]));
        // a ramp up them: a strip along the right, wider for wheelchairs
        let has = |k: &str| tag(tags, k).is_some_and(|v| v != "no");
        if [
            "ramp",
            "ramp:bicycle",
            "ramp:stroller",
            "ramp:wheelchair",
            "ramp:luggage",
        ]
        .iter()
        .any(|k| has(k))
        {
            let ramp = if tag(tags, "ramp:wheelchair") == Some("yes") {
                (width * 0.4).min(1.0)
            } else {
                (width * 0.3).min(0.45)
            };
            let strip = Dash {
                width: ramp,
                mark: 0.0,
                gap: 0.0,
            };
            lines.push(along(width / 2.0 - ramp / 2.0, strip, [196, 200, 206, 255]));
        }
    }
    // a tactile guide strip along it (wiki: Key:tactile_indicator, `tactile_paving=yes` on a path): a yellow line
    // down its middle
    let tactile = tag(tags, "tactile_indicator").or_else(|| tag(tags, "tactile_paving"));
    if tactile.is_some_and(|v| v != "no" && v != "incorrect") {
        lines.push((
            Stroke {
                offset: 0.0,
                dash: Dash {
                    width: 0.3,
                    mark: 0.0,
                    gap: 0.0,
                },
                colour: [236, 200, 60, 230],
            },
            Pattern::Line,
        ));
    }
    // underground or under a building: fainter
    if tag(tags, "tunnel").is_some_and(|v| v != "no") {
        look.colour[3] /= 2;
    }
    let words: Vec<Label> = path_words(tags, highway)
        .map(|text| Label {
            text,
            background: [50, 54, 62, 225],
            colour: [255, 255, 255, 255],
        })
        .into_iter()
        .collect();
    Some(Marking {
        points,
        area: false,
        lines,
        fill: Fill::None,
        hatch: (0.0, 0.0, 0.0),
        colour: look.colour,
        ground: None,
        arrows: vec![],
        words,
        detail_only: false,
        band: width,
        under: !crate::features::raised(tags),
        holes: vec![],
        faces: None,
        texture: look.texture,
        parts,
        round: !crossing,
    })
}

const GANTRY: [u8; 4] = [120, 124, 132, 230];
const BUS_AREA: [u8; 4] = [190, 50, 45, 110];
const SHOULDER: [u8; 4] = [120, 122, 128, 170];
const GANTRY_M: f64 = 1.2;

/// Every mapped marking, by its way, filed under the tile of its first node; a line crossing tiles (a river, a railway)
/// in a piece per tile it runs through ([`pieces`]), so it is drawn wherever it is in view
#[derive(Debug, Default)]
pub struct MarkingTiles {
    markings: HashMap<Id, Vec<(TileKey, Marking)>>,
    by_tile: HashMap<TileKey, Vec<Id>>,
    /// multipolygon relations drawn as markings or street features: each outer ring's, with its tile
    areas: HashMap<Id, Vec<(TileKey, Marking)>>,
    /// what stands on tracks, in water and on the ground ([`crate::fixtures`])
    pub fixtures: crate::fixtures::FixtureTiles,
    /// another number for a tile each time its markings change ([`crate::stamp`])
    stamps: HashMap<TileKey, u64>,
}

impl MarkingTiles {
    pub fn new() -> Self {
        Self::default()
    }

    /// Reads the ways a batch changed again; returns the tiles whose markings changed
    pub fn update(&mut self, store: &Store, ways: &[Id]) -> Vec<TileKey> {
        let mut tiles = vec![];
        for id in ways {
            for (tile, _) in self.markings.remove(id).unwrap_or_default() {
                tiles.push(tile);
                if let Some(ids) = self.by_tile.get_mut(&tile) {
                    ids.retain(|i| i != id);
                    if ids.is_empty() {
                        self.by_tile.remove(&tile);
                    }
                }
            }
            let Some(way) = store.way(*id) else {
                continue;
            };
            if !is_street_feature(&way.tags) {
                continue;
            }
            let points: Vec<(f64, f64)> = way
                .nodes
                .iter()
                .filter_map(|n| store.node(*n))
                .map(|n| (n.lon, n.lat))
                .collect();
            if points.is_empty() {
                continue;
            }
            if let Some(mut m) = street_feature(&way.tags, points, store.profile(*id)) {
                face_traffic(store, &mut m);
                let filed = pieces(m);
                for (tile, _) in &filed {
                    tiles.push(*tile);
                    let ids = self.by_tile.entry(*tile).or_default();
                    if !ids.contains(id) {
                        ids.push(*id);
                        ids.sort_unstable();
                    }
                }
                self.markings.insert(*id, filed);
            }
        }
        // multipolygons: any with a changed member (a relation's own change marks its members) read again, and those
        // gone or no longer drawn dropped
        let changed: HashSet<Id> = ways.iter().copied().collect();
        let mut again: Vec<Id> = self
            .areas
            .keys()
            .filter(|id| store.relation(**id).is_none_or(|r| !is_drawn(r)))
            .copied()
            .collect();
        again.extend(
            store
                .relations()
                .filter(|(_, r)| is_drawn(r))
                .filter(|(_, r)| {
                    // (a stretch between two nodes: the ways they are on)
                    r.members.iter().any(|m| match m.kind {
                        MemberKind::Way => changed.contains(&m.id),
                        MemberKind::Node => store.ways_of(m.id).iter().any(|w| changed.contains(w)),
                        MemberKind::Relation => false,
                    })
                })
                .map(|(id, _)| id),
        );
        for id in again {
            for (tile, _) in self.areas.remove(&id).unwrap_or_default() {
                tiles.push(tile);
            }
            let Some(relation) = store.relation(id).filter(|r| is_drawn(r)) else {
                continue;
            };
            if crate::works::is_timed(relation) {
                let mut drawn = vec![];
                for (_, nodes) in crate::works::timed(store, relation) {
                    let points: Vec<(f64, f64)> = nodes
                        .iter()
                        .filter_map(|n| store.node(*n))
                        .map(|n| (n.lon, n.lat))
                        .collect();
                    if points.len() > 1 {
                        drawn.extend(pieces(crate::works::timed_line(points)));
                    }
                }
                tiles.extend(drawn.iter().map(|(tile, _)| *tile));
                if !drawn.is_empty() {
                    self.areas.insert(id, drawn);
                }
                continue;
            }
            let profile = relation
                .members
                .iter()
                .find(|m| m.kind == MemberKind::Way)
                .and_then(|m| store.profile(m.id));
            let (outers, inners) = rings(store, relation);
            let mut drawn = vec![];
            for outer in outers {
                let Some(&(lon, lat)) = outer.first() else { continue };
                let holes: Vec<Vec<(f64, f64)>> = inners
                    .iter()
                    .filter(|inner| inner.first().is_some_and(|p| inside_lonlat(*p, &outer)))
                    .cloned()
                    .collect();
                if let Some(mut m) = street_feature(&relation.tags, outer, profile) {
                    m.holes = holes;
                    face_traffic(store, &mut m);
                    let tile = tile_of(lon, lat);
                    tiles.push(tile);
                    drawn.push((tile, m));
                }
            }
            if !drawn.is_empty() {
                self.areas.insert(id, drawn);
            }
        }
        tiles.sort_unstable();
        tiles.dedup();
        self.stamps.extend(tiles.iter().map(|tile| (*tile, crate::stamp())));
        tiles
    }

    pub fn clear(&mut self) {
        self.markings.clear();
        self.by_tile.clear();
        self.areas.clear();
        self.fixtures.clear();
        self.stamps.clear();
    }

    /// Another number whenever a tile's markings may differ
    pub(crate) fn stamp(&self, key: TileKey) -> u64 {
        self.stamps.get(&key).copied().unwrap_or_default()
    }

    /// Every tile with a marking
    pub fn tiles(&self) -> Vec<TileKey> {
        let mut tiles: Vec<TileKey> = self.by_tile.keys().copied().collect();
        tiles.extend(self.areas.values().flatten().map(|(t, _)| *t));
        tiles.extend(self.fixtures.tiles());
        tiles.sort_unstable();
        tiles.dedup();
        tiles
    }

    /// The markings filed under a tile
    pub fn in_tile(&self, key: TileKey) -> Vec<&Marking> {
        self.by_tile
            .get(&key)
            .into_iter()
            .flatten()
            .filter_map(|id| self.markings.get(id))
            .flatten()
            .filter(|(t, _)| *t == key)
            .map(|(_, m)| m)
            .chain(self.areas.values().flatten().filter(|(t, _)| *t == key).map(|(_, m)| m))
            .collect()
    }
}

/// A marking filed by tile: an area, an arrow way or a line within one tile whole under its first node's tile; a line
/// crossing tiles cut where it crosses into the next, each piece (sharing its end with the next) under the tile its
/// segments' middles are in, its words kept on the longest piece
fn pieces(m: Marking) -> Vec<(TileKey, Marking)> {
    let first = m.points.first().copied().unwrap_or((0.0, 0.0));
    let whole = tile_of(first.0, first.1);
    if m.area || !m.arrows.is_empty() || m.points.len() < 2 {
        return vec![(whole, m)];
    }
    let middle = |a: (f64, f64), b: (f64, f64)| tile_of((a.0 + b.0) / 2.0, (a.1 + b.1) / 2.0);
    let mut runs: Vec<(TileKey, Vec<(f64, f64)>)> = vec![];
    for w in m.points.windows(2) {
        let tile = middle(w[0], w[1]);
        match runs.last_mut() {
            Some((t, run)) if *t == tile => run.push(w[1]),
            _ => runs.push((tile, vec![w[0], w[1]])),
        }
    }
    if runs.len() == 1 {
        return vec![(whole, m)];
    }
    let length = |run: &[(f64, f64)]| -> f64 {
        run.windows(2)
            .map(|w| crate::hypot(w[1].0 - w[0].0, w[1].1 - w[0].1))
            .sum()
    };
    let longest = (0..runs.len())
        .max_by(|&a, &b| length(&runs[a].1).total_cmp(&length(&runs[b].1)))
        .unwrap_or(0);
    runs.into_iter()
        .enumerate()
        .map(|(k, (tile, points))| {
            let mut piece = m.clone();
            piece.points = points;
            if k != longest {
                piece.words.clear();
            }
            (tile, piece)
        })
        .collect()
}

/// A `type=multipolygon` relation tagged as a marking or a street feature (wiki: Key:road_marking allows them)
fn is_drawn_multipolygon(relation: &Relation) -> bool {
    tag(&relation.tags, "type") == Some("multipolygon") && is_street_feature(&relation.tags)
}

/// Whether a relation is drawn with the markings: a multipolygon, or a stretch timed by average speed cameras
fn is_drawn(relation: &Relation) -> bool {
    is_drawn_multipolygon(relation) || crate::works::is_timed(relation)
}

/// A closed ring of longitudes and latitudes
pub(crate) type Ring = Vec<(f64, f64)>;

/// A multipolygon's outer and inner rings, its member ways joined end to end (a ring that doesn't close is left out),
/// longitude and latitude, each closed
pub(crate) fn rings(store: &Store, relation: &Relation) -> (Vec<Ring>, Vec<Ring>) {
    let join = |inner: bool| -> Vec<Ring> {
        let mut pieces: Vec<Vec<Id>> = relation
            .members
            .iter()
            .filter(|m| m.kind == MemberKind::Way && (m.role == "inner") == inner)
            .filter_map(|m| store.way(m.id))
            .filter(|w| w.nodes.len() >= 2)
            .map(|w| w.nodes.clone())
            .collect();
        let mut out = vec![];
        while let Some(mut ring) = pieces.pop() {
            while ring.first() != ring.last() {
                let end = *ring.last().unwrap_or(&0);
                let Some(k) = pieces
                    .iter()
                    .position(|p| p.first() == Some(&end) || p.last() == Some(&end))
                else {
                    break;
                };
                let mut next = pieces.swap_remove(k);
                if next.first() != Some(&end) {
                    next.reverse();
                }
                ring.extend(next.into_iter().skip(1));
            }
            if ring.len() > 3 && ring.first() == ring.last() {
                let points: Vec<(f64, f64)> = ring
                    .iter()
                    .filter_map(|n| store.node(*n))
                    .map(|n| (n.lon, n.lat))
                    .collect();
                if points.len() == ring.len() {
                    out.push(points);
                }
            }
        }
        out
    };
    (join(false), join(true))
}

/// Whether a point is inside a closed ring of longitudes and latitudes (even-odd)
pub(crate) fn inside_lonlat(p: (f64, f64), ring: &[(f64, f64)]) -> bool {
    let mut odd = false;
    for w in ring.windows(2) {
        let (a, b) = (w[0], w[1]);
        if (a.1 > p.1) != (b.1 > p.1) && p.0 < a.0 + (p.1 - a.1) / (b.1 - a.1) * (b.0 - a.0) {
            odd = !odd;
        }
    }
    odd
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tags(pairs: &[(&str, &str)]) -> Tags {
        pairs.iter().map(|(k, v)| ((*k).to_owned(), (*v).to_owned())).collect()
    }

    const LINE: [(f64, f64); 2] = [(0.0, 0.0), (0.0, 0.001)];
    const SQUARE: [(f64, f64); 5] = [(0.0, 0.0), (0.0001, 0.0), (0.0001, 0.0001), (0.0, 0.0001), (0.0, 0.0)];

    #[test]
    fn a_marking_way_is_drawn_as_its_stroke_says() {
        let gb = Profile::for_country("GB");
        let m = |t: &[(&str, &str)]| marking(&tags(t), LINE.to_vec(), gb).unwrap();
        // a lane divider with no stroke is drawn as the roads' lane lines are
        let divider = m(&[("road_marking", "lane_divider")]);
        assert_eq!(divider.lines.len(), 1);
        assert_eq!(divider.lines[0].0.dash, crate::paint::LANE_LINE);
        let solid = m(&[("road_marking", "lane_divider"), ("stroke", "solid")]);
        assert_eq!(solid.lines[0].0.dash.gap, 0.0);
        let double = m(&[("road_marking", "lane_divider"), ("stroke", "double_solid")]);
        assert_eq!(double.lines.len(), 2);
        assert!(double.lines[0].0.offset < 0.0 && double.lines[1].0.offset > 0.0);
        // each side as seen along the way
        let sides = m(&[
            ("road_marking", "lane_divider"),
            ("stroke:left", "solid"),
            ("stroke:right", "dashed"),
        ]);
        assert_eq!(sides.lines[0].0.dash.gap, 0.0);
        assert!(sides.lines[1].0.dash.gap != 0.0);
        let teeth = m(&[("road_marking", "stop_line"), ("stroke", "sharks_teeth")]);
        assert_eq!(teeth.lines[0].1, Pattern::Teeth);
        // width and colour as tagged
        let yellow = m(&[("road_marking", "edge_line"), ("width", "0.3"), ("colour", "yellow")]);
        assert!((yellow.lines[0].0.dash.width - 0.3).abs() < 1e-9);
        assert_eq!(&yellow.colour[..3], &[255, 204, 0]);
        // dashes as `dasharray` gives them
        let array = m(&[("road_marking", "lane_divider"), ("dasharray", "2,4")]);
        assert_eq!((array.lines[0].0.dash.mark, array.lines[0].0.dash.gap), (2.0, 4.0));
        // unknown markings and nodes' values are left to others
        assert!(marking(&tags(&[("road_marking", "text")]), LINE.to_vec(), gb).is_none());
    }

    #[test]
    fn a_restriction_area_is_outlined_and_hatched() {
        let gb = Profile::for_country("GB");
        let area = marking(&tags(&[("road_marking", "restriction")]), SQUARE.to_vec(), gb).unwrap();
        assert!(area.area);
        assert_eq!(area.fill, Fill::Stripes);
        assert_eq!(area.lines[0].0.dash.gap, 0.0);
        let chevrons = marking(
            &tags(&[("road_marking", "restriction"), ("pattern", "chevron")]),
            SQUARE.to_vec(),
            gb,
        )
        .unwrap();
        assert_eq!(chevrons.fill, Fill::Chevron);
        // the same in every country, as the lines are
        let france = Profile::for_country("FR");
        let there = marking(&tags(&[("road_marking", "restriction")]), SQUARE.to_vec(), france).unwrap();
        assert_eq!(area.hatch, there.hatch);
        // an open way can't be an area
        assert!(marking(&tags(&[("road_marking", "restriction")]), LINE.to_vec(), gb).is_none());
        let arrow = marking(
            &tags(&[("road_marking", "arrow"), ("arrow", "through;right")]),
            LINE.to_vec(),
            gb,
        )
        .unwrap();
        assert_eq!(arrow.arrows, vec!["through", "right"]);
        // legacy values are read as today's
        let gore = marking(&tags(&[("road_marking", "gore_chevron")]), SQUARE.to_vec(), gb).unwrap();
        assert_eq!(gore.fill, Fill::Chevron);
        let left = marking(&tags(&[("road_marking", "left")]), LINE.to_vec(), gb).unwrap();
        assert_eq!(left.arrows, vec!["left"]);
    }

    #[test]
    fn a_multipolygon_marking_is_drawn_with_its_holes() {
        use crate::store::{Member, Node, Way};
        const M: f64 = 1.0 / 111_195.0;
        let mut store = Store::new();
        // an outer square of two halves (20 m) and an inner square (10 m)
        let corners = [
            (0.0, 0.0),
            (20.0, 0.0),
            (20.0, 20.0),
            (0.0, 20.0),
            (5.0, 5.0),
            (15.0, 5.0),
            (15.0, 15.0),
            (5.0, 15.0),
        ];
        for (k, (x, y)) in corners.iter().enumerate() {
            store.set_node(
                k as Id + 1,
                Node {
                    lon: 0.1 + x * M,
                    lat: 51.5 + y * M,
                    tags: vec![],
                },
            );
        }
        for (id, nodes) in [(10, vec![1, 2, 3]), (11, vec![3, 4, 1]), (12, vec![5, 6, 7, 8, 5])] {
            store.set_way(id, Way { nodes, tags: vec![] });
        }
        let member = |id: Id, role: &str| Member {
            kind: MemberKind::Way,
            id,
            role: role.to_owned(),
        };
        store.set_relation(
            20,
            Relation {
                members: vec![member(10, "outer"), member(11, "outer"), member(12, "inner")],
                tags: tags(&[
                    ("type", "multipolygon"),
                    ("road_marking", "restriction"),
                    ("pattern", "chessboard"),
                ]),
            },
        );
        let mut tiles = MarkingTiles::new();
        let dirty = store.take_dirty();
        let changed = tiles.update(&store, &dirty);
        assert_eq!(changed, vec![tile_of(0.1, 51.5)]);
        let drawn = tiles.in_tile(changed[0]);
        assert_eq!(drawn.len(), 1);
        assert!(drawn[0].area && drawn[0].fill == Fill::Chessboard);
        assert_eq!((drawn[0].points.len(), drawn[0].holes.len()), (5, 1));
        // the relation deleted: nothing left
        store.delete_relation(20);
        let dirty = store.take_dirty();
        assert_eq!(tiles.update(&store, &dirty), changed);
        assert!(tiles.tiles().is_empty());
    }

    #[test]
    fn a_long_line_is_filed_in_every_tile_it_runs_through() {
        use crate::store::{Node, Way};
        let mut store = Store::new();
        // a railway 6 km east, past three tiles' edges at zoom 14 (about 2.4 km wide here)
        for k in 0..=6 {
            store.set_node(
                k + 1,
                Node {
                    lon: 0.001 + k as f64 * 0.0145,
                    lat: 0.5,
                    tags: vec![],
                },
            );
        }
        store.set_way(
            10,
            Way {
                nodes: (1..=7).collect(),
                tags: tags(&[("railway", "rail"), ("usage", "main")]),
            },
        );
        let mut tiles = MarkingTiles::new();
        let dirty = store.take_dirty();
        let changed = tiles.update(&store, &dirty);
        assert!(changed.len() >= 3, "{changed:?}");
        let drawn: Vec<&Marking> = changed.iter().flat_map(|t| tiles.in_tile(*t)).collect();
        assert_eq!(drawn.len(), changed.len());
        // each piece ends where the next starts, and its words are drawn once
        for w in drawn.windows(2) {
            assert_eq!(w[0].points.last(), w[1].points.first());
        }
        assert_eq!(drawn.iter().filter(|m| !m.words.is_empty()).count(), 1);
        // deleted: gone from every tile
        store.delete_way(10);
        let dirty = store.take_dirty();
        tiles.update(&store, &dirty);
        assert!(tiles.tiles().is_empty());
    }

    #[test]
    fn markings_are_filed_under_their_tile_and_refiled_when_changed() {
        use crate::store::{Node, Way};
        let mut store = Store::new();
        for (id, (lon, lat)) in LINE.iter().enumerate() {
            store.set_node(
                id as Id + 1,
                Node {
                    lon: *lon,
                    lat: *lat,
                    tags: vec![],
                },
            );
        }
        store.set_way(
            10,
            Way {
                nodes: vec![1, 2],
                tags: tags(&[("road_marking", "lane_divider")]),
            },
        );
        let mut tiles = MarkingTiles::new();
        let dirty = store.take_dirty();
        let changed = tiles.update(&store, &dirty);
        assert_eq!(changed, vec![tile_of(0.0, 0.0)]);
        assert_eq!(tiles.in_tile(changed[0]).len(), 1);
        store.delete_way(10);
        let dirty = store.take_dirty();
        assert_eq!(tiles.update(&store, &dirty), changed);
        assert!(tiles.tiles().is_empty());
    }

    #[test]
    fn road_areas_are_drawn_under_the_road_or_painted_over_it() {
        let ring = vec![(0.0, 0.0), (0.0001, 0.0), (0.0001, 0.0001), (0.0, 0.0001), (0.0, 0.0)];
        let kind = |pairs: &[(&str, &str)]| area_kind(&tags(pairs));
        assert_eq!(kind(&[("area:highway", "primary")]), Some(AreaKind::Carriageway));
        assert_eq!(kind(&[("area:highway", "traffic_island")]), Some(AreaKind::Island));
        assert_eq!(
            kind(&[("area:highway", "footway"), ("footway", "crossing")]),
            Some(AreaKind::Crossing)
        );
        assert_eq!(
            kind(&[("highway", "service"), ("area", "yes")]),
            Some(AreaKind::Carriageway)
        );
        assert_eq!(kind(&[("highway", "service")]), None);
        let road = street_feature(&tags(&[("area:highway", "residential")]), ring.clone(), None).unwrap();
        assert!(road.under && road.area && road.fill == Fill::Solid && !road.detail_only);
        let hatched = street_feature(&tags(&[("area:highway", "prohibited")]), ring.clone(), None).unwrap();
        assert!(!hatched.under && hatched.fill == Fill::Stripes);
        // a pedestrian area is an area, not a path band along its outline
        let plaza = street_feature(&tags(&[("highway", "pedestrian"), ("area", "yes")]), ring, None).unwrap();
        assert!(plaza.under && plaza.band == 0.0);
    }

    #[test]
    fn steps_say_how_many_and_paths_their_incline() {
        let t = |pairs: &[(&str, &str)]| -> Tags {
            pairs.iter().map(|(k, v)| ((*k).to_owned(), (*v).to_owned())).collect()
        };
        assert_eq!(
            path_words(
                &t(&[
                    ("step_count", "12"),
                    ("handrail:left", "yes"),
                    ("ramp:bicycle", "yes"),
                    ("incline", "up")
                ]),
                "steps"
            )
            .as_deref(),
            Some("12 steps · handrail left · ramp bicycle · up ↑")
        );
        assert_eq!(path_words(&t(&[]), "footway"), None);
        assert_eq!(
            path_words(&t(&[("incline", "10%")]), "footway").as_deref(),
            Some("incline 10%")
        );
    }

    #[test]
    fn street_features_mapped_as_their_own_ways() {
        let gb = Profile::for_country("GB");
        let f = |t: &[(&str, &str)], p: &[(f64, f64)]| street_feature(&tags(t), p.to_vec(), gb);
        // a pavement mapped as its own way, at its width, in the pavement's colour
        let pavement = f(
            &[("highway", "footway"), ("footway", "sidewalk"), ("width", "3")],
            &LINE,
        )
        .unwrap();
        assert_eq!((pavement.band, pavement.colour), (3.0, [236, 205, 150, 204]));
        assert!(pavement.under && pavement.round && pavement.texture == Texture::Plain);
        let shared = f(
            &[("highway", "path"), ("foot", "designated"), ("bicycle", "designated")],
            &LINE,
        )
        .unwrap();
        assert_eq!(shared.band, SHARED_PATH_M);
        assert_eq!(f(&[("highway", "cycleway")], &LINE).unwrap().colour, [45, 170, 95, 153]);
        // a crossing's paint is the road's (step 5b), its path lies under the road
        let crossing = f(&[("highway", "footway"), ("footway", "crossing")], &LINE).unwrap();
        assert!(crossing.under && crossing.lines.is_empty());
        // a disabled staff space: its fill, the symbol and the band's word in one label
        let space = f(
            &[("amenity", "parking_space"), ("parking_space", "staff;disabled")],
            &SQUARE,
        )
        .unwrap();
        assert!(space.area && space.fill == Fill::Solid);
        let painted = signs::from_word(&space.words[0]).unwrap();
        assert_eq!(
            (painted.face, painted.label.text.as_str()),
            (signs::Face::Ground, "maki-wheelchair|1.5|")
        );
        assert_eq!(space.words[1].text, "STAFF");
        // a van's space (the wiki has no value for one) with its painted number, and no ref beside it
        let van = f(
            &[
                ("amenity", "parking_space"),
                ("goods", "designated"),
                ("name", "L6F-09"),
                ("ref", "77"),
            ],
            &SQUARE,
        )
        .unwrap();
        let painted = signs::from_word(&van.words[0]).unwrap();
        assert_eq!(painted.label.text, "pinhead-compact_box_truck|1.5|");
        assert_eq!((van.words.len(), van.words[1].text.as_str()), (2, "L6F-09"));
        // a value the table doesn't list: a ?, the space still drawn
        let odd = f(&[("amenity", "parking_space"), ("parking_space", "valet")], &SQUARE).unwrap();
        assert_eq!(odd.words[0].text, "?");
        assert!(f(&[("amenity", "parking"), ("parking", "street_side")], &SQUARE).is_some());
        // a car park under its spaces, gravel where it is
        let park = f(&[("amenity", "parking"), ("parking", "surface")], &SQUARE).unwrap();
        assert_eq!((park.colour, park.under), (surfaces::CAR_PARK.colour, true));
        let gravel = f(&[("amenity", "parking"), ("surface", "gravel")], &SQUARE).unwrap();
        assert_eq!(gravel.texture, Texture::Gravel);
        assert!(f(&[("amenity", "parking"), ("parking", "underground")], &SQUARE).is_none());
        let paid = f(
            &[
                ("amenity", "parking"),
                ("parking", "lane"),
                ("fee", "yes"),
                ("maxstay", "30 minutes"),
            ],
            &SQUARE,
        )
        .unwrap();
        assert_eq!(
            signs::from_word(&paid.words[0]).unwrap().label.text,
            "maki-parking||Pay · 30m"
        );
        let kerb = f(&[("barrier", "kerb"), ("kerb", "lowered")], &LINE).unwrap();
        assert_eq!(kerb.lines[0].0, crate::paint::kerb_stroke(Some("lowered")));
    }

    #[test]
    fn paths_by_what_they_are_made_of_and_who_shares_them() {
        let f = |t: &[(&str, &str)]| street_feature(&tags(t), LINE.to_vec(), None).unwrap();
        let brick = f(&[("highway", "footway"), ("surface", "paving_stones")]);
        assert_eq!(brick.texture, Texture::Paving);
        // over the roads on a bridge, under them otherwise
        assert!(brick.under && !f(&[("highway", "footway"), ("bridge", "yes")]).under);
        let both = [("highway", "path"), ("foot", "designated"), ("bicycle", "designated")];
        assert_eq!(f(&both).texture, Texture::Shared);
        let square = f(&[("highway", "pedestrian"), ("bicycle", "designated")]);
        assert_eq!(square.colour, f(&[("highway", "pedestrian")]).colour);
        // side by side, people on the left on their own surface, with a line between
        let mut apart = both.to_vec();
        apart.extend([
            ("segregated", "yes"),
            ("footway:width", "1.5"),
            ("cycleway:width", "2.5"),
        ]);
        apart.push(("footway:surface", "sett"));
        let apart = f(&apart);
        assert_eq!(apart.band, 4.0);
        assert_eq!((apart.parts[0].0, apart.parts[0].1), (-2.0, -0.5));
        assert_eq!(apart.parts[0].2.texture, Texture::Sett);
        assert!(apart.lines.iter().any(|(s, _)| s.offset == -0.5));
        // a cycleway in the colour it is painted; steps with their treads and a ramp
        let red = f(&[
            ("highway", "cycleway"),
            ("surface:colour", "red"),
            ("surface", "asphalt"),
        ]);
        assert_eq!(red.colour, [190, 50, 45, 230]);
        let steps = f(&[("highway", "steps"), ("ramp", "yes")]);
        assert!(
            steps
                .lines
                .iter()
                .any(|(s, _)| s.dash.width == steps.band && s.dash.gap > 0.0)
        );
        assert_eq!(steps.lines.len(), 4);
        assert_eq!(f(&[("highway", "pedestrian")]).band, 4.0);
    }
}
