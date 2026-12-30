//! What a road's or an area's state adds to its drawing: building work, and motorways run by signs.
//!
//! - **Being built** (wiki: Key:construction, Lifecycle prefix): a construction site (`landuse=construction`) as bare
//!   ground behind its fence, a building going up (`building=construction`) in scaffolding, any other area being built
//!   (`construction:amenity=parking`…) striped as works. A road being built is drawn as what it will be, striped, with
//!   dashed orange kerbs.
//! - **Roadworks** on a road that stays open (`construction=minor`): cones along both kerbs.
//! - **Active traffic management** (wiki: Key:active_traffic_management): a dotted blue line along both sides of the
//!   road, and a board naming the scheme, or that its limit is variable (`maxspeed:variable`).
//! - **Solar panels** (`power=generator` with `generator:source=solar`): their modules.
//! - **Average speed cameras** (wiki: Relation:enforcement, `enforcement=average_speed`): the stretch they time.

use crate::crossings::{Mark, line, outlined};
use crate::fit::SectionLines;
use crate::labels::Label;
use crate::markings::{Fill, Marking, Pattern};
use crate::paint::{Kind, Stroke};
use crate::store::{Id, MemberKind, Relation, Store, Tags};
use crate::surfaces::Texture;
use crate::tags::profile::Dash;
use crate::tags::tag;

/// an orange works' edge, as today's
pub const WORKS_EDGE: [u8; 4] = [255, 140, 26, 255];
const STRIPES: [u8; 4] = [242, 196, 0, 120];
const FUTURE_STRIPES: [u8; 4] = [242, 196, 0, 60];
const SCAFFOLD_EDGE: [u8; 4] = [170, 176, 184, 255];
const GROUND: [u8; 4] = [176, 148, 106, 115];
const FENCE: [u8; 4] = [205, 210, 214, 240];
const SCAFFOLD: [u8; 4] = [190, 196, 204, 200];
const PANEL: [u8; 4] = [28, 48, 92, 235];
const THERMAL: [u8; 4] = [30, 32, 38, 235];
const CELLS: [u8; 4] = [190, 205, 230, 140];
const CONE: [u8; 4] = [255, 106, 0, 255];
/// half a cone's width, in metres
const CONE_M: f64 = 0.35;
const MANAGED: [u8; 4] = [111, 208, 255, 255];
const MANAGED_BOARD: [u8; 4] = [11, 79, 147, 240];
const TIMED: [u8; 4] = [255, 140, 0, 153];

/// Main keys whose features may be tagged as being built with the lifecycle prefix
const LIFECYCLE_KEYS: [&str; 17] = [
    "amenity",
    "leisure",
    "shop",
    "tourism",
    "man_made",
    "power",
    "aeroway",
    "waterway",
    "office",
    "craft",
    "healthcare",
    "emergency",
    "public_transport",
    "barrier",
    "sport",
    "historic",
    "military",
];

/// What an area of building work, or of solar panels, is
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Area {
    Site,
    Building,
    Future,
    Panels,
    Thermal,
}

fn kind(tags: &Tags) -> Option<Area> {
    let set = |v: Option<&str>| v.is_some_and(|v| v != "no");
    if tag(tags, "power") == Some("generator") && tag(tags, "generator:source") == Some("solar") {
        let thermal = tag(tags, "generator:method") == Some("thermal");
        return Some(if thermal { Area::Thermal } else { Area::Panels });
    }
    if tag(tags, "landuse") == Some("construction") {
        return Some(Area::Site);
    }
    let building = tag(tags, "building");
    if building == Some("construction") || (building.is_none() && set(tag(tags, "construction:building"))) {
        return Some(Area::Building);
    }
    let future = LIFECYCLE_KEYS.iter().any(|key| match tag(tags, key) {
        None => set(tag(tags, &format!("construction:{key}"))),
        // (a common mistake, read as what it means)
        Some("construction") => tag(tags, "construction").is_some_and(|v| v != "yes"),
        _ => false,
    });
    future.then_some(Area::Future)
}

/// Whether a way or multipolygon is drawn by [`area`]
pub fn is_area(tags: &Tags) -> bool {
    kind(tags).is_some()
}

fn stroke(width: f64, mark: f64, gap: f64, colour: [u8; 4]) -> (Stroke, Pattern) {
    let dash = Dash { width, mark, gap };
    (
        Stroke {
            offset: 0.0,
            dash,
            colour,
        },
        Pattern::Line,
    )
}

/// An area of building work or solar panels, from its closed outline
pub fn area(tags: &Tags, points: Vec<(f64, f64)>) -> Option<Marking> {
    let kind = kind(tags)?;
    if points.len() < 4 || points.first() != points.last() {
        return None;
    }
    let (ground, fill, hatch, colour, edge) = match kind {
        Area::Site => (
            Some(GROUND),
            Fill::None,
            (0.0, 0.0, 0.0),
            GROUND,
            stroke(0.25, 2.5, 0.5, FENCE),
        ),
        Area::Building => (
            None,
            Fill::Grid,
            (0.15, 1.5, 0.0),
            SCAFFOLD,
            stroke(0.35, 0.0, 0.0, SCAFFOLD_EDGE),
        ),
        Area::Future => (
            None,
            Fill::Stripes,
            (0.6, 2.0, 45.0),
            FUTURE_STRIPES,
            stroke(0.25, 1.5, 1.0, WORKS_EDGE),
        ),
        // modules of about 1 by 1.7 m, along the area's length
        Area::Panels | Area::Thermal => {
            let face = if kind == Area::Panels { PANEL } else { THERMAL };
            let edge = stroke(0.08, 0.0, 0.0, [170, 186, 210, 255]);
            (Some(face), Fill::Grid, (0.05, 1.6, 0.0), CELLS, edge)
        }
    };
    Some(Marking {
        points,
        area: true,
        lines: vec![edge],
        fill,
        hatch,
        colour,
        ground,
        arrows: vec![],
        words: vec![],
        detail_only: kind != Area::Site,
        band: 0.0,
        under: kind == Area::Site,
        holes: vec![],
        faces: None,
        texture: Texture::Paint,
        parts: vec![],
        round: false,
    })
}

/// Whether a road is being built
pub fn being_built(tags: &Tags) -> bool {
    crate::tags::lanes::built_highway(tags) != tag(tags, "highway")
}

/// The stripes over a road being built, and how far apart they are
pub fn road_stripes() -> (Stroke, f64) {
    (stroke(0.8, 0.0, 0.0, STRIPES).0, 2.4)
}

/// The kerb of a road being built
pub fn works_kerb() -> Stroke {
    stroke(0.2, 1.5, 1.0, WORKS_EDGE).0
}

/// What the scheme a road is run by, or its variable limit, is called: `_lanes.labels.<this>` (as today's
/// `managedBadge`)
fn scheme(tags: &Tags, kinds: &[Kind]) -> Option<&'static str> {
    let set = |key: &str| tag(tags, key).is_some_and(|v| !v.is_empty() && v != "no");
    if set("active_traffic_management") {
        return Some(if kinds.contains(&Kind::Variable) {
            "dynamic_hard_shoulder"
        } else if tag(tags, "shoulder") == Some("no") {
            "all_lanes_running"
        } else {
            "controlled"
        });
    }
    let variable = [
        "maxspeed:variable",
        "maxspeed:variable:forward",
        "maxspeed:variable:backward",
    ]
    .iter()
    .any(|k| set(k));
    (variable || tag(tags, "maxspeed") == Some("signals")).then_some("variable_speed")
}

/// What a road section's state draws over it: cones along roadworks, and the dotted edges of a managed road
pub fn road_marks(tags: &Tags, kinds: &[Kind], laid: &SectionLines, out: &mut Vec<Mark>) {
    let (Some(left), Some(right)) = (laid.edges.first(), laid.edges.last()) else {
        return;
    };
    if tag(tags, "construction") == Some("minor") && tag(tags, "highway") != Some("construction") {
        // a cone every 6 m, half a metre in from the kerb (the left kerb's to its right, the right kerb's to its left)
        for (edge, by) in [(left, 0.5), (right, -0.5)] {
            let places = crate::mesh::along_line(&crate::mesh::offset_line(edge, by), 3.0);
            for (p, u) in places.into_iter().skip(1).step_by(2) {
                let [a, n] = [[u[0] * CONE_M, u[1] * CONE_M], [u[1] * CONE_M, -u[0] * CONE_M]];
                let at = |s: f64, t: f64| [p[0] + a[0] * s + n[0] * t, p[1] + a[1] * s + n[1] * t];
                let ring = vec![at(-1.0, -1.0), at(1.0, -1.0), at(1.0, 1.0), at(-1.0, 1.0)];
                out.push(outlined(ring, CONE, [255, 255, 255, 255]));
            }
        }
    }
    if scheme(tags, kinds).is_some_and(|s| s != "variable_speed") {
        for edge in [left, right] {
            out.push(line(edge.clone(), 0.2, 0.5, 1.5, MANAGED, false));
        }
    }
}

/// The board naming a managed road's scheme, or saying its limit is variable
pub fn board(tags: &Tags, kinds: &[Kind]) -> Option<Label> {
    scheme(tags, kinds).map(|s| Label {
        text: format!("{{_lanes.labels.{s}}}"),
        background: MANAGED_BOARD,
        colour: [255, 255, 255, 255],
    })
}

/// Whether a relation is a stretch timed by average speed cameras
pub fn is_timed(relation: &Relation) -> bool {
    tag(&relation.tags, "type") == Some("enforcement") && tag(&relation.tags, "enforcement") == Some("average_speed")
}

/// The lines a relation of average speed cameras times: its `section` ways, else the road between its `from` and `to`
/// nodes where both are on one way; each with the way it is on
pub fn timed(store: &Store, relation: &Relation) -> Vec<(Id, Vec<Id>)> {
    let of = |kind: MemberKind, role: &'static str| {
        let members = relation.members.iter();
        members.filter(move |m| m.kind == kind && m.role == role).map(|m| m.id)
    };
    let sections: Vec<(Id, Vec<Id>)> = of(MemberKind::Way, "section")
        .filter_map(|id| Some((id, store.way(id)?.nodes.clone())))
        .collect();
    if !sections.is_empty() {
        return sections;
    }
    let (Some(from), Some(to)) = (of(MemberKind::Node, "from").next(), of(MemberKind::Node, "to").next()) else {
        return vec![];
    };
    store
        .ways_of(from)
        .iter()
        .find_map(|&id| {
            let nodes = &store.way(id)?.nodes;
            let a = nodes.iter().position(|n| *n == from)?;
            let b = nodes.iter().position(|n| *n == to)?;
            Some((id, nodes[a.min(b)..=a.max(b)].to_vec()))
        })
        .into_iter()
        .collect()
}

/// A timed stretch: a broad dashed amber line over the road
pub fn timed_line(points: Vec<(f64, f64)>) -> Marking {
    Marking {
        points,
        area: false,
        lines: vec![stroke(1.6, 4.0, 2.7, TIMED)],
        fill: Fill::None,
        hatch: (0.0, 0.0, 0.0),
        colour: TIMED,
        ground: None,
        arrows: vec![],
        words: vec![],
        detail_only: false,
        band: 0.0,
        under: false,
        holes: vec![],
        faces: None,
        texture: Texture::Paint,
        parts: vec![],
        round: false,
    }
}
