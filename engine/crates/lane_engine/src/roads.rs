//! Roads: the engine's third stage begins. Each road from the [`Network`] gets its shape: its nodes in metres in a
//! frame of its own, the road's width along each segment, and its [reference line](crate::reference), rebuilt only
//! for the roads a batch changed.
//!
//! A way's width is its `width` tag where that reads as a width (wiki: Key:width), otherwise its lanes (as the lane
//! model counts them, untagged roads included) times the region profile's lane width for its `highway=*`. Lane
//! sections and the fit of the lanes onto the line come in step 2c.

use std::collections::{HashMap, HashSet};

use crate::crossings;
use crate::fit::{self, Meetings, RoadEnd, Section, SectionLines, guessed, lay, placement_errors, sections};
use crate::geo::{EARTH_RADIUS_M, distance_m};
use crate::heads::{self, Head};
use crate::json::Json;
use crate::junctions::{self, Across, Stop};
use crate::labels;
use crate::network::{Changes, Network, Road, RoadId, is_lane_road};
use crate::paint::{self, Stroke};
use crate::reference::{Point, ReferenceLine, reference_line};
use crate::regions::{Arm, Arms, Regions, is_junction_road};
use crate::reservation::{Halves, Reservation};
use crate::store::{Id, Store, Tags};
use crate::tags::lanes::{Direction, DriveSide, built_highway, parse_lanes};
use crate::tags::profile::Profile;
use crate::tags::{tag, units};

/// The width of a lane where neither the tags nor the profile give one, in metres
const FALLBACK_LANE_WIDTH: f64 = 3.0;
/// How much further than its lanes reach a road's bends are rounded, in metres
const REACH_MARGIN_M: f64 = 0.5;
/// How far a traced road area may stray from the drawing
const OUTLINE_TOLERANCE_M: f64 = 0.1;

/// The point halfway along a line
fn middle(points: &[Point]) -> Point {
    let lengths: Vec<f64> = points
        .windows(2)
        .map(|w| ((w[1][0] - w[0][0]).powi(2) + (w[1][1] - w[0][1]).powi(2)).sqrt())
        .collect();
    let mut left = lengths.iter().sum::<f64>() / 2.0;
    for (w, l) in points.windows(2).zip(&lengths) {
        if left <= *l && *l > 0.0 {
            let t = left / l;
            return [w[0][0] + (w[1][0] - w[0][0]) * t, w[0][1] + (w[1][1] - w[0][1]) * t];
        }
        left -= l;
    }
    points.first().copied().unwrap_or([0.0, 0.0])
}

/// A point of a road's way moved onto the middle of its lanes, where `placement` lays them off the way
fn on_lanes(section: &Section, laid: &SectionLines, point: Point) -> Point {
    crossings::middle_of_lanes(section, laid, point).map_or(point, |(at, _)| at)
}

/// A road's shape
#[derive(Clone, Debug, PartialEq)]
pub struct RoadShape {
    /// the frame's origin: longitude and latitude in degrees, at the road's first node
    pub origin: (f64, f64),
    /// the road's nodes in metres, east and north of the origin
    pub points: Vec<Point>,
    /// the road's width along each segment between its nodes, in metres
    pub widths: Vec<f64>,
    pub line: ReferenceLine,
    /// its lane sections, one per piece of a way, in order along the road
    pub sections: Vec<Section>,
    /// each section's lane edges along the line
    pub lanes: Vec<SectionLines>,
    /// for each section, how far its lanes are from where placement puts them, at each end it fixes
    pub placement: Vec<Vec<f64>>,
    /// where its lanes stop at its first and last node: short of them, at the mouths of the junctions there
    pub stops: [Stop; 2],
    /// how far short of them they stop as drawn: further where a mapped area opens out into the junction
    pub mouths: [f64; 2],
    /// for each section, the lines painted along each of its lane edges, left kerb first (step 4a, [`crate::paint`])
    pub paint: Vec<Vec<Vec<Stroke>>>,
    /// for each section, the lines along its roadside on the road's left and right: the lanes' outer edge first, then
    /// each strip's outer line ([`paint::roadside_strokes`])
    pub roadside: Vec<[Vec<Vec<Stroke>>; 2]>,
    /// the crossings and traffic calming on its nodes ([`crossings::road_marks`])
    pub marks: Vec<crossings::Mark>,
    /// the turning heads, passing places and emergency bays on its nodes ([`crate::heads`])
    pub heads: Vec<Head>,
    /// for each section, the structures it is on or in ([`crate::structures`]), seen along the road
    pub structures: Vec<Vec<crate::structures::Structure>>,
    /// the signs on its nodes, beside the road ([`crate::signs`])
    pub signs: Vec<(Point, crate::signs::Sign)>,
    /// words painted on it at its nodes (`road_marking=text`, a symbol's name, a painted speed limit): where, and the
    /// words, facing the way they are read
    pub words: Vec<(Point, crate::signs::Sign)>,
    /// for each section, whether it is a road being built, drawn striped ([`crate::works`])
    pub building: Vec<bool>,
    /// for each section, the colour of its lanes' arrows, and whether its traffic keeps left
    pub arrows: Vec<[u8; 4]>,
    pub keep_left: Vec<bool>,
    /// whether each section is a roundabout's ring
    pub rings: Vec<bool>,
    /// whether nothing joins it at its first and last node, and it is drawn rounded there
    pub dead_ends: [bool; 2],
    /// what it is drawn over: roads of a lower layer (`layer=*`, else a bridge over the ground and a tunnel under it),
    /// then of a lesser class, so that a drive ends at the edge of its street
    pub order: (i32, usize),
    /// for each section, each lane's arrows (as `looks`): its `turn:lanes` value, else a vehicle's own
    /// (`turn:bus:lanes`…), else the road's `turn` for its direction ([`lane_turn`])
    pub turns: Vec<Vec<Option<String>>>,
    /// for each section, each lane's look, left to right along the road (as `section.refs()`)
    pub looks: Vec<Vec<paint::Look>>,
    /// for each section, each lane's label (as `looks`)
    pub labels: Vec<Vec<Option<labels::Label>>>,
    /// where the road's numbers can be shown along it
    pub numbers: Vec<RoadNumber>,
    /// the gaps between it and the other carriageway of its street ([`crate::reservation`])
    pub reservations: Vec<Reservation>,
    /// the sections with another carriageway beside most of them
    pub between: Vec<usize>,
}

/// A place a road's numbers can be shown: on its line, from a zoom, and how much it matters when labels collide
#[derive(Clone, Debug, PartialEq)]
pub struct RoadNumber {
    pub at: Point,
    pub zoom: u32,
    pub priority: f32,
    pub label: labels::Label,
}

/// A road's name leaves its way for the middle of its lanes where they are this far off it
const NAME_OFF_M: f64 = 0.75;
/// Places for a road's numbers are about this far apart: some are on screen however far in the map is, and the page
/// leaves out those too near another
const NUMBERS_EVERY_M: f64 = 150.0;
/// the least of a road that shows its number, in pixels
const NUMBERED_ROAD_PX: f64 = 80.0;

/// Where a road's numbers can be shown: evenly along it, the one nearest its middle first and from the furthest out
fn road_numbers(
    store: &Store,
    points: &[Point],
    sections: &[Section],
    lanes: &[SectionLines],
    latitude: f64,
) -> Vec<RoadNumber> {
    let steps: Vec<f64> = points
        .windows(2)
        .map(|w| crate::hypot(w[1][0] - w[0][0], w[1][1] - w[0][1]))
        .collect();
    let length: f64 = steps.iter().sum();
    if length <= 0.0 {
        return Vec::new();
    }
    // the zoom at which the whole road is long enough
    let metres_per_pixel = 2.0 * std::f64::consts::PI * 6_378_137.0 * latitude.to_radians().cos() / 256.0;
    let long_enough = (NUMBERED_ROAD_PX * metres_per_pixel / length)
        .log2()
        .ceil()
        .clamp(16.0, 24.0) as u32;
    let count = (length / NUMBERS_EVERY_M).round().max(1.0) as usize;
    let mut out = Vec::new();
    for k in 0..count {
        let mut left = length * (k as f64 + 0.5) / count as f64;
        let Some(i) = steps.iter().position(|step| {
            let here = left <= *step && *step > 0.0;
            if !here {
                left -= step;
            }
            here
        }) else {
            continue;
        };
        let Some((section, laid, way)) = sections
            .iter()
            .zip(lanes)
            .find(|(s, _)| (s.from..s.to).contains(&i))
            .and_then(|(s, l)| Some((s, l, store.way(s.way)?)))
        else {
            continue;
        };
        let Some(label) = labels::shield(&way.tags, store.profile(section.way)) else {
            continue;
        };
        let (a, b, t) = (points[i], points[i + 1], left / steps[i]);
        let middle = k == count / 2;
        let on_way = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
        out.push(RoadNumber {
            at: on_lanes(section, laid, on_way),
            zoom: if middle { long_enough } else { long_enough.max(17) },
            priority: labels::shield_priority(&way.tags) + if middle { 0.5 } else { 0.0 },
            label,
        });
    }
    out
}

/// Every road with its shape, kept up to date batch by batch
#[derive(Debug)]
pub struct Roads {
    pub network: Network,
    shapes: HashMap<RoadId, RoadShape>,
    /// another number for a road each time its shape is worked out ([`crate::stamp`])
    stamps: HashMap<RoadId, u64>,
    /// each road's sections as the fit leaves them, before it meets the roads it carries on into
    bases: HashMap<RoadId, Base>,
    /// the junctions of the car roads, those roads' arms at each node, and the nodes whose junction the last batch
    /// changed
    regions: Regions,
    arms: Arms,
    changed_regions: HashSet<Id>,
    /// which roads carry on into which at each node, and what each road does at its first and last node to meet them;
    /// each pair's meeting is kept while neither road changes ([`Carried`])
    joints: HashMap<Id, Joint>,
    carried: HashMap<EndOf, (Carried, Meetings)>,
    meetings: HashMap<RoadId, Meetings>,
    /// each road end by its node, way and the way's next node, and both of a road's; and the roads ending at each node
    /// (but for loops)
    ends: HashMap<EndKey, EndOf>,
    keys: HashMap<RoadId, [EndKey; 2]>,
    at_node: HashMap<Id, Vec<EndOf>>,
    /// where each road stops at the nodes others meet it at ([`junctions::stops_at`]), and each road's stops by them
    mouths: HashMap<Id, Vec<(EndKey, Stop)>>,
    stops: HashMap<RoadId, [Stop; 2]>,
    /// each road's bounds (west, south, east, north)
    bounds: HashMap<RoadId, [f64; 4]>,
    /// mapped carriageway areas (`area:highway=<road>`): their bounds and rings, longitude and latitude; closed ways
    /// by way id, multipolygon relations by relation id
    areas: HashMap<Id, Area>,
    multipolygons: HashMap<Id, Area>,
    /// the ways with nothing on them a road takes notice of when last looked at ([`is_plain`])
    plain: HashSet<Id>,
    /// the one-way roads that could be half of a dual carriageway
    halves: Halves,
}

/// A road's sections, and how long each is in metres
#[derive(Clone, Debug)]
struct Base {
    sections: Vec<Section>,
    lengths: Vec<f64>,
}

impl Base {
    fn end(&self, at_end: bool) -> RoadEnd<'_> {
        RoadEnd {
            sections: &self.sections,
            lengths: &self.lengths,
            at_end,
            held: false,
        }
    }
}

/// A two-way road's end where it splits, and the two carriageways' ends there
type Split = (EndOf, [EndOf; 2]);

/// A road's first end (`false`) or its last
type EndOf = (RoadId, bool);

/// A road's end, by its node, its way there and the way's next node
type EndKey = (Id, Id, Id);

/// The roads that carry each other on past a node (and whether straight past a driveway), and the split there
#[derive(Clone, Debug, Default, PartialEq)]
struct Joint {
    pairs: Vec<(EndOf, EndOf, bool)>,
    split: Option<Split>,
}

impl Joint {
    fn roads(&self) -> impl Iterator<Item = RoadId> {
        let pairs = self.pairs.iter().flat_map(|(a, b, _)| [a.0, b.0]);
        pairs.chain(self.split.iter().flat_map(|(a, [l, r])| [a.0, l.0, r.0]))
    }

    /// Whether a road end carries on here
    fn holds(&self, end: EndOf) -> bool {
        self.pairs.iter().any(|(a, b, _)| *a == end || *b == end)
    }

    /// Whether a road end is one of the carriageways of a split here
    fn splits(&self, end: EndOf) -> bool {
        self.split.is_some_and(|(_, sides)| sides.contains(&end))
    }
}

static NO_MEETINGS: Meetings = [vec![], vec![]];

/// The road end another carries on from: which, whether each is held at its own other end, and whether they run
/// straight past a driveway rather than through a junction
#[derive(Clone, Copy, Debug, PartialEq)]
struct Carried {
    to: EndOf,
    held: [bool; 2],
    through: bool,
}

/// A road carries on through a junction into one within this many degrees of straight on, and past a driveway within
/// [`PAST_DEG`]
const CARRY_DEG: f64 = 35.0;
const PAST_DEG: f64 = 20.0;
/// A road between junctions shorter than this, in metres, gives each no more than this share of itself
const SHORT_ROAD_M: f64 = 25.0;
const SHORT_SHARE: f64 = 0.36;
/// A road splits into two carriageways within this many degrees of straight on
const SPLIT_DEG: f64 = 60.0;
/// How far out from a node a road's direction there is measured, in metres
const AIM_M: f64 = 8.0;

/// A road's end as it leaves its node: which way out, along which way, and whether that is one-way
struct Leaving<'a> {
    end: EndOf,
    out: Point,
    way: &'a crate::store::Way,
    oneway: bool,
}

/// Whether two ways are one road as far as their tags say: by its class or its name
fn kin(a: &crate::store::Way, b: &crate::store::Way) -> bool {
    let same = |key: &str| tag(&a.tags, key).is_some() && tag(&a.tags, key) == tag(&b.tags, key);
    same("highway") || same("name")
}

/// What is mapped round a road, in longitude and latitude: the rings of the carriageway areas near it, and the lines of
/// the other roads by them
type Round<'a> = (&'a [&'a Vec<Vec<(f64, f64)>>], &'a [[(f64, f64); 2]]);

/// Whether a way has nothing on it a road or junction takes notice of: no tags yet, or only a building's or an area's
fn is_plain(way: &crate::store::Way) -> bool {
    way.tags.iter().all(|(k, _)| k == "area" || k == "building")
}

/// A carriageway area's bounds (west, south, east, north) and ring
type Area = ([f64; 4], Vec<Vec<(f64, f64)>>);

fn bounds(points: impl Iterator<Item = (f64, f64)>) -> [f64; 4] {
    points.fold(
        [f64::INFINITY, f64::INFINITY, f64::NEG_INFINITY, f64::NEG_INFINITY],
        |b, (x, y)| [b[0].min(x), b[1].min(y), b[2].max(x), b[3].max(y)],
    )
}

fn overlaps(a: &[f64; 4], b: &[f64; 4]) -> bool {
    a[0] <= b[2] && b[0] <= a[2] && a[1] <= b[3] && b[1] <= a[3]
}

/// the lane keys a vehicle's own turns are in (wiki: Key:turn, its `turn:<vehicle>:lanes` forms), tried in this order
const VEHICLE_TURNS: [&str; 4] = [
    "turn:bus:lanes",
    "turn:psv:lanes",
    "turn:taxi:lanes",
    "turn:bicycle:lanes",
];

/// A lane's turn arrows: its own `turn:lanes` value, else the first vehicle's own turns for it, else the whole road's
/// `turn` (`turn:forward`, `turn:backward` on a two-way road; none for a lane used both ways). Blank and `none` draw
/// no arrows.
pub fn lane_turn(lane: &crate::tags::lanes::Lane, tags: &Tags, direction: Direction, oneway: bool) -> Option<String> {
    let given = |v: Option<&str>| v.map(str::trim).filter(|v| !v.is_empty()).map(str::to_owned);
    given(lane.value("turn:lanes"))
        .or_else(|| VEHICLE_TURNS.iter().find_map(|id| given(lane.value(id))))
        .or_else(|| match direction {
            _ if oneway => given(tag(tags, "turn")),
            Direction::Forward => given(tag(tags, "turn:forward")).or_else(|| given(tag(tags, "turn"))),
            Direction::Backward => given(tag(tags, "turn:backward")).or_else(|| given(tag(tags, "turn"))),
            Direction::BothWays => None,
        })
}

/// A way's ring when it is a mapped carriageway area
fn carriageway(store: &Store, id: Id) -> Option<Area> {
    let way = store.way(id)?;
    if way.nodes.len() < 4 || way.nodes.first() != way.nodes.last() {
        return None;
    }
    if crate::markings::area_kind(&way.tags) != Some(crate::markings::AreaKind::Carriageway) {
        return None;
    }
    let ring: Vec<(f64, f64)> = way
        .nodes
        .iter()
        .filter_map(|n| store.node(*n).map(|n| (n.lon, n.lat)))
        .collect();
    Some((bounds(ring.iter().copied()), vec![ring]))
}

/// A multipolygon relation's rings, outer and inner, when it is a mapped carriageway area (wiki: Key:area:highway
/// allows them)
fn carriageway_multipolygon(store: &Store, relation: &crate::store::Relation) -> Option<Area> {
    if tag(&relation.tags, "type") != Some("multipolygon")
        || crate::markings::area_kind(&relation.tags) != Some(crate::markings::AreaKind::Carriageway)
    {
        return None;
    }
    let (outers, inners) = crate::markings::rings(store, relation);
    if outers.is_empty() {
        return None;
    }
    let rings: Vec<Vec<(f64, f64)>> = outers.into_iter().chain(inners).collect();
    Some((bounds(rings.iter().flatten().copied()), rings))
}

impl Default for Roads {
    fn default() -> Self {
        Self::new()
    }
}

impl Roads {
    /// No roads yet: each is drawn with its own way's region profile ([`Store::profile`])
    pub fn new() -> Self {
        Self {
            network: Network::new(),
            shapes: HashMap::new(),
            stamps: HashMap::new(),
            bases: HashMap::new(),
            regions: Regions::default(),
            arms: Arms::new(is_junction_road),
            changed_regions: HashSet::new(),
            joints: HashMap::new(),
            carried: HashMap::new(),
            meetings: HashMap::new(),
            ends: HashMap::new(),
            keys: HashMap::new(),
            at_node: HashMap::new(),
            mouths: HashMap::new(),
            stops: HashMap::new(),
            bounds: HashMap::new(),
            areas: HashMap::new(),
            multipolygons: HashMap::new(),
            plain: HashSet::new(),
            halves: Halves::default(),
        }
    }

    pub fn shape(&self, id: RoadId) -> Option<&RoadShape> {
        self.shapes.get(&id)
    }

    /// The middle of a way's lanes along it, in longitude and latitude and in the way's order, where `placement` lays
    /// them off the way: its name goes there. `None` where they lie on the way, as most do
    pub fn name_line(&self, way: Id) -> Option<Vec<(f64, f64)>> {
        let mut pieces: Vec<(usize, Vec<(f64, f64)>)> = vec![];
        let mut off: f64 = 0.0;
        for &id in self.network.roads_of(way) {
            let Some(shape) = self.shapes.get(&id) else { continue };
            for (section, laid) in shape.sections.iter().zip(&shape.lanes) {
                let (true, Some(l), Some(r)) = (section.way == way, laid.edges.first(), laid.edges.last()) else {
                    continue;
                };
                for ends in &laid.ends {
                    if let (Some(l), Some(r)) = (ends.first(), ends.last()) {
                        off = off.max(((l + r) / 2.0).abs());
                    }
                }
                let mut line = middle_line(l, r);
                if section.reversed {
                    line.reverse();
                }
                pieces.push((section.span.0, line.iter().map(|p| shape.lon_lat(*p)).collect()));
            }
        }
        if off < NAME_OFF_M {
            return None;
        }
        pieces.sort_by_key(|(at, _)| *at);
        let mut line: Vec<_> = pieces.into_iter().flat_map(|(_, line)| line).collect();
        line.dedup();
        (line.len() > 1).then_some(line)
    }

    /// A lane's middle line over its way's nodes `span` (indexes into `way_nodes`, the way's own order), as the lane
    /// layer lays it, in longitude and latitude, in the direction its traffic drives (a backward lane against the
    /// way); empty where the lane isn't drawn there
    pub fn lane_line(
        &self,
        way: Id,
        way_nodes: &[Id],
        span: (usize, usize),
        lane: crate::tags::lanes::LaneRef,
    ) -> Vec<(f64, f64)> {
        let mut pieces: Vec<(usize, Vec<(f64, f64)>)> = vec![];
        for &id in self.network.roads_of(way) {
            let (Some(road), Some(shape)) = (self.network.road(id), self.shapes.get(&id)) else {
                continue;
            };
            for (section, lines) in shape.sections.iter().zip(&shape.lanes) {
                if section.way != way {
                    continue;
                }
                // where the section lies along its way
                let first = road.nodes[section.from];
                let last = road.nodes[section.to];
                let (Some(a), Some(b)) = (
                    way_nodes.iter().position(|&n| n == first),
                    way_nodes.iter().position(|&n| n == last),
                ) else {
                    continue;
                };
                let (a, b) = (a.min(b), a.max(b));
                if a < span.0 || b > span.1 {
                    continue;
                }
                let Some(k) = section.layout.refs.iter().position(|r| *r == lane) else {
                    continue;
                };
                // its edges in the way's order, then the lane's middle between them
                let edge = |e: usize| -> Vec<Point> {
                    let i = if section.reversed { lines.edges.len() - 1 - e } else { e };
                    let mut line = lines.edges.get(i).cloned().unwrap_or_default();
                    if section.reversed {
                        line.reverse();
                    }
                    line
                };
                let middle = middle_line(&edge(k), &edge(k + 1));
                pieces.push((a, middle.iter().map(|p| shape.lon_lat(*p)).collect()));
            }
        }
        pieces.sort_by_key(|(a, _)| *a);
        let mut line: Vec<(f64, f64)> = pieces.into_iter().flat_map(|(_, p)| p).collect();
        line.dedup();
        if lane.direction == crate::tags::lanes::Direction::Backward {
            line.reverse();
        }
        line
    }

    pub fn count(&self) -> usize {
        self.shapes.len()
    }

    /// Whether a batch can't change any road or junction, by the ways and nodes it changed, so that there is nothing to
    /// rebuild: only ways with nothing on them a road takes notice of ([`is_plain`]), now and when last looked at, moved.
    /// A line, an area or a building being drawn is one batch after another of these.
    pub fn unmoved_by(&self, store: &Store, ways: &[Id], nodes: &[Id]) -> bool {
        let plain = |id: &Id| self.plain.contains(id) && store.way(*id).is_some_and(is_plain);
        ways.iter().all(plain)
            && nodes
                .iter()
                .all(|&id| store.node(id).is_some_and(|n| n.tags.is_empty()) && store.ways_of(id).iter().all(plain))
            && ways.iter().all(|id| store.relations_of(*id).next().is_none())
    }

    /// Rebuilds the roads after a batch, with the ways it changed (as [`Store::take_dirty`] gives them), and the
    /// shapes of the roads that are new or were edited
    pub fn update(&mut self, store: &Store, dirty: &[Id]) -> Changes {
        // (a way in a relation isn't plain: taken out of it, or the relation gone, a road it was the area of changes)
        for &id in dirty {
            if store.way(id).is_some_and(is_plain) && store.relations_of(id).next().is_none() {
                self.plain.insert(id);
            } else {
                self.plain.remove(&id);
            }
        }
        let mut changes = self.network.update(store, dirty);
        let mut touched_nodes = self.arms.update(store, dirty);
        touched_nodes.extend(self.network.touched());
        self.changed_regions = self.regions.update(store, self.arms.at(), &touched_nodes);
        // carriageway areas edited, or with a road edited in them: the roads they held or hold are laid again
        let mut touched: Vec<[f64; 4]> = Vec::new();
        let mut edited: Vec<[f64; 4]> = Vec::new();
        let mapped = !self.areas.is_empty() || !self.multipolygons.is_empty();
        for id in &changes.removed {
            if let Some(shape) = self.shapes.remove(id).filter(|_| mapped) {
                edited.push(bounds(shape.points.iter().map(|p| shape.lon_lat(*p))));
            }
        }
        for &id in dirty {
            if let Some((b, _)) = self.areas.remove(&id) {
                touched.push(b);
            }
            if let Some(area) = carriageway(store, id) {
                touched.push(area.0);
                self.areas.insert(id, area);
            }
        }
        // and multipolygons with a changed member (a relation's own change marks its members), or gone
        let mut again: Vec<Id> = self
            .multipolygons
            .keys()
            .filter(|id| {
                store
                    .relation(**id)
                    .is_none_or(|r| carriageway_multipolygon(store, r).is_none())
            })
            .copied()
            .collect();
        again.extend(dirty.iter().flat_map(|way| store.relations_of(*way)).map(|(id, _)| id));
        again.sort_unstable();
        again.dedup();
        for id in again {
            if let Some((b, _)) = self.multipolygons.remove(&id) {
                touched.push(b);
            }
            if let Some(area) = store.relation(id).and_then(|r| carriageway_multipolygon(store, r)) {
                touched.push(area.0);
                self.multipolygons.insert(id, area);
            }
        }
        // where each road stops at its junctions: a road is rebuilt when an edit nearby moves its junction's mouths
        let laid = self.line_up(store, &mut changes);
        self.stop_roads(store, &mut changes, &laid, touched_nodes, &touched);
        let area_bounds: Vec<[f64; 4]> = self
            .areas
            .values()
            .chain(self.multipolygons.values())
            .map(|(b, _)| *b)
            .collect();
        if !area_bounds.is_empty() {
            let ids: std::collections::HashSet<RoadId> =
                changes.added.iter().chain(&changes.reshaped).copied().collect();
            edited.extend(ids.iter().filter_map(|id| self.bounds.get(id)));
            let held = |a: &&[f64; 4]| edited.iter().any(|e| overlaps(e, a));
            touched.extend(area_bounds.iter().filter(held));
        }
        if !touched.is_empty() {
            let done: HashSet<RoadId> = changes.added.iter().chain(&changes.reshaped).copied().collect();
            let here = self
                .bounds
                .iter()
                .filter(|(id, b)| !done.contains(id) && touched.iter().any(|t| overlaps(t, b)));
            changes.reshaped.extend(here.map(|(id, _)| *id));
        }
        let mut widths = HashMap::new();
        for &id in changes.added.iter().chain(&changes.reshaped) {
            if let Some(road) = self.network.road(id) {
                let ends = self.stops.get(&id).copied().unwrap_or_default();
                let b = self.bounds[&id];
                let held: Vec<&Area> = self
                    .areas
                    .values()
                    .chain(self.multipolygons.values())
                    .filter(|(a, _)| overlaps(a, &b))
                    .collect();
                let areas: Vec<&Vec<Vec<(f64, f64)>>> = held.iter().map(|(_, rings)| rings).collect();
                // the other roads by those areas
                let beside = |b: &[f64; 4]| held.iter().any(|(a, _)| overlaps(a, b));
                let others: Vec<[(f64, f64); 2]> = (self.bounds.iter().filter(|_| !held.is_empty()))
                    .filter(|(other, b)| **other != id && beside(b))
                    .filter_map(|(other, _)| self.network.road(*other))
                    .flat_map(|road| {
                        let at: Vec<(f64, f64)> = road
                            .nodes
                            .iter()
                            .filter_map(|n| store.node(*n))
                            .map(|n| (n.lon, n.lat))
                            .collect();
                        at.windows(2).map(|w| [w[0], w[1]]).collect::<Vec<_>>()
                    })
                    .collect();
                let meetings = self.meetings.get(&id).unwrap_or(&NO_MEETINGS);
                let laid = self.bases.get(&id).map_or(vec![], |b| b.sections.clone());
                if let Some(shape) = shape(store, road, laid, &mut widths, ends, meetings, (&areas, &others)) {
                    self.shapes.insert(id, shape);
                } else {
                    self.shapes.remove(&id);
                }
            }
        }
        // the gaps between carriageways: those of the roads changed, and of the roads beside them
        let edited = changes.removed.iter().chain(&changes.added).chain(&changes.reshaped);
        for id in self.halves.update(store, &self.shapes, edited.copied()) {
            let Some(shape) = self.shapes.get_mut(&id) else {
                continue;
            };
            let (found, between) = self.halves.beside(id, shape);
            if shape.reservations != found || shape.between != between {
                shape.reservations = found;
                shape.between = between;
                if !changes.added.contains(&id) && !changes.reshaped.contains(&id) {
                    changes.reshaped.push(id);
                }
            }
        }
        for id in &changes.removed {
            self.stamps.remove(id);
        }
        let laid = changes.added.iter().chain(&changes.reshaped);
        self.stamps.extend(laid.map(|id| (*id, crate::stamp())));
        changes
    }

    /// Another number whenever a road's shape may differ
    pub(crate) fn stamp(&self, id: RoadId) -> u64 {
        self.stamps.get(&id).copied().unwrap_or_default()
    }

    /// The junctions of the car roads
    pub fn regions(&self) -> &Regions {
        &self.regions
    }

    /// The nodes whose junction is another since the last batch
    pub(crate) fn changed_regions(&self) -> &HashSet<Id> {
        &self.changed_regions
    }

    /// The car roads' arms at each node
    pub(crate) fn arms(&self) -> &HashMap<Id, Vec<Arm>> {
        self.arms.at()
    }

    /// Files the roads a batch changed by their ends, and returns the nodes they end at, as they were and as they are
    fn file_ends(&mut self, store: &Store, changes: &Changes) -> HashSet<Id> {
        let mut nodes: HashSet<Id> = HashSet::new();
        for id in changes.removed.iter().chain(&changes.reshaped) {
            for (key, at_end) in self.keys.remove(id).into_iter().flatten().zip([false, true]) {
                nodes.insert(key.0);
                if self.ends.get(&key) == Some(&(*id, at_end)) {
                    self.ends.remove(&key);
                }
                if let Some(here) = self.at_node.get_mut(&key.0) {
                    here.retain(|end| end.0 != *id);
                    if here.is_empty() {
                        self.at_node.remove(&key.0);
                    }
                }
            }
        }
        for id in &changes.removed {
            self.bases.remove(id);
            self.meetings.remove(id);
            self.stops.remove(id);
            self.bounds.remove(id);
        }
        for &id in changes.added.iter().chain(&changes.reshaped) {
            let Some(road) = self.network.road(id) else { continue };
            let sections = sections(store, road);
            let lengths = sections.iter().map(|s| s.length).collect();
            self.bases.insert(id, Base { sections, lengths });
            let at = road.nodes.iter().filter_map(|n| store.node(*n)).map(|n| (n.lon, n.lat));
            self.bounds.insert(id, bounds(at));
            let n = road.nodes.len();
            let (Some(first), Some(last)) = (road.pieces.first(), road.pieces.last()) else {
                continue;
            };
            if n < 2 {
                continue;
            }
            let keys = [
                (road.nodes[0], first.way, road.nodes[1]),
                (road.nodes[n - 1], last.way, road.nodes[n - 2]),
            ];
            for (key, at_end) in keys.into_iter().zip([false, true]) {
                nodes.insert(key.0);
                self.ends.insert(key, (id, at_end));
                if !road.is_loop() {
                    self.at_node.entry(key.0).or_default().push((id, at_end));
                }
            }
            self.keys.insert(id, keys);
        }
        nodes
    }

    /// Lines each road up with the one it carries on into past the nodes others join it at, once the sections of the
    /// roads a batch changed are worked out again; a road that now lies elsewhere at an end joins the reshaped. Returns
    /// the nodes of the roads that changed or lie elsewhere
    fn line_up(&mut self, store: &Store, changes: &mut Changes) -> HashSet<Id> {
        let fresh: HashSet<RoadId> = changes.added.iter().chain(&changes.reshaped).copied().collect();
        let mut nodes = self.file_ends(store, changes);
        nodes.extend(self.changed_regions.iter().filter(|n| self.at_node.contains_key(n)));
        // which roads carry on into which at those nodes
        let mut roads = fresh.clone();
        for &node in &nodes {
            let was = self.joints.remove(&node);
            roads.extend(was.iter().flat_map(Joint::roads));
            let Some(ends) = self.at_node.get_mut(&node).filter(|ends| ends.len() >= 3) else {
                continue;
            };
            ends.sort_unstable();
            let through = self.regions.of(node).is_none();
            let ends = &self.at_node[&node];
            let joint = Joint {
                pairs: self
                    .carrying_on(store, ends, through)
                    .map(|(a, b)| (a, b, through))
                    .collect(),
                split: (ends.len() == 3).then(|| self.split_at(store, ends)).flatten(),
            };
            if joint != Joint::default() {
                roads.extend(joint.roads());
                self.joints.insert(node, joint);
            }
        }
        // how two roads meet depends on what each does at its other end, and a split on how its road meets another: so
        // the roads they meet, twice over, may lie elsewhere too
        for _ in 0..2 {
            let joints = roads.iter().filter_map(|id| self.keys.get(id)).flatten();
            let beside: Vec<RoadId> = joints
                .filter_map(|key| self.joints.get(&key.0))
                .flat_map(Joint::roads)
                .collect();
            roads.extend(beside);
        }
        roads.retain(|id| self.network.road(*id).is_some());
        self.carried.retain(|(id, _), (to, _)| {
            self.bases.contains_key(id)
                && self.bases.contains_key(&to.to.0)
                && !fresh.contains(id)
                && !fresh.contains(&to.to.0)
        });
        let mut paired: HashMap<RoadId, Meetings> = HashMap::new();
        for &id in &roads {
            let meetings = self.paired(id, &mut paired);
            let mut meetings = [meetings[0].clone(), meetings[1].clone()];
            for at_end in [false, true] {
                // where a two-way road splits into two carriageways, their outer kerbs run on from its own
                if let Some(m) = self.split_off((id, at_end), &mut paired) {
                    meetings[usize::from(at_end)].push(m);
                }
            }
            let none = meetings.iter().all(Vec::is_empty);
            let same = self.meetings.get(&id).map_or(none, |was| *was == meetings);
            if same {
                continue;
            }
            if none {
                self.meetings.remove(&id);
            } else {
                self.meetings.insert(id, meetings);
            }
            nodes.extend(self.keys[&id].iter().map(|key| key.0));
            if !fresh.contains(&id) {
                changes.reshaped.push(id);
            }
        }
        nodes
    }

    /// The joint at a road's end
    fn joint(&self, (id, at_end): EndOf) -> Option<&Joint> {
        self.joints.get(&self.keys.get(&id)?[usize::from(at_end)].0)
    }

    /// What a road does at each end to meet the one it carries on into there
    fn paired<'a>(&mut self, id: RoadId, paired: &'a mut HashMap<RoadId, Meetings>) -> &'a Meetings {
        paired.entry(id).or_insert_with(|| {
            let mut out: Meetings = Default::default();
            for at_end in [false, true] {
                let end = (id, at_end);
                let pair = self.joint(end).and_then(|joint| {
                    let mut pairs = joint.pairs.iter();
                    pairs.find(|(a, b, _)| *a == end || *b == end).copied()
                });
                let Some((a, b, through)) = pair else { continue };
                let holds = |(id, at_end): EndOf| {
                    let far = (id, !at_end);
                    self.joint(far).is_some_and(|joint| joint.holds(far))
                };
                let carried = Carried {
                    to: b,
                    held: [holds(a), holds(b)],
                    through,
                };
                let found = match self.carried.get(&a) {
                    Some((was, found)) if *was == carried => found,
                    _ => {
                        let (Some(base_a), Some(base_b)) = (self.bases.get(&a.0), self.bases.get(&b.0)) else {
                            continue;
                        };
                        let found = fit::carry(
                            RoadEnd {
                                held: carried.held[0],
                                ..base_a.end(a.1)
                            },
                            RoadEnd {
                                held: carried.held[1],
                                ..base_b.end(b.1)
                            },
                            through,
                        );
                        self.carried.insert(a, (carried, found));
                        &self.carried[&a].1
                    }
                };
                out[usize::from(at_end)].clone_from(&found[usize::from(end == b)]);
            }
            out
        })
    }

    /// How a carriageway's end runs on from the two-way road that splits into it, where one does
    fn split_off(&mut self, (id, at_end): EndOf, paired: &mut HashMap<RoadId, Meetings>) -> Option<fit::Meeting> {
        let joint = self.joint((id, at_end)).filter(|joint| joint.splits((id, at_end)))?;
        let (road, _) = joint.split?;
        let meetings = self.paired(road.0, paired);
        let base = self.bases.get(&road.0)?;
        let mut edges = fit::edges_at_end(base.end(road.1), meetings);
        let mut with = base.end(road.1).section().and_then(|s| s.with_road(0));
        if !road.1 {
            edges = edges.iter().rev().map(|e| -e).collect();
            with = base
                .end(false)
                .section()
                .and_then(|s| Some(!s.with_road(s.refs().len() - 1)?));
        }
        let base = self.bases.get(&id)?;
        let end = base.end(at_end);
        let section = end.section().filter(|s| !s.placed)?;
        let mut own = fit::edges_at_end(end, &NO_MEETINGS);
        if at_end {
            own = own.iter().rev().map(|e| -e).collect();
        }
        let on_left = section.with_road(0).map(|w| w != at_end) == with;
        let free = base.lengths.iter().sum();
        let far = (id, !at_end);
        let far_held = self
            .joint(far)
            .is_some_and(|joint| joint.holds(far) || joint.splits(far));
        let mut m = fit::split(&edges, &own, on_left, free, far_held)?;
        if at_end {
            m.delta[0] = -m.delta[0];
        }
        Some(m)
    }

    /// Works out where roads stop at their ends again: at the nodes touched and those of the roads laid again (`laid`),
    /// with the whole junctions these are in; every road by the mapped areas touched too. A road that stops elsewhere
    /// joins the reshaped.
    fn stop_roads(
        &mut self,
        store: &Store,
        changes: &mut Changes,
        laid: &HashSet<Id>,
        mut nodes: HashSet<Id>,
        areas: &[[f64; 4]],
    ) {
        nodes.extend(laid.iter().chain(&self.changed_regions));
        let whole: Vec<Id> = nodes
            .iter()
            .filter_map(|n| self.regions.of(*n))
            .flatten()
            .copied()
            .collect();
        nodes.extend(whole);
        for &node in &nodes {
            let lie = |key: &EndKey| self.planned(key);
            let stops = junctions::stops_at(store, &self.regions, self.arms.at(), self.network.arms(), node, &lie);
            if stops.is_empty() {
                self.mouths.remove(&node);
            } else {
                self.mouths.insert(node, stops);
            }
        }
        let mut roads: HashSet<RoadId> = changes.added.iter().chain(&changes.reshaped).copied().collect();
        roads.extend(
            nodes
                .iter()
                .filter_map(|n| self.at_node.get(n))
                .flatten()
                .map(|end| end.0),
        );
        let in_areas = self.bounds.iter().filter(|(_, b)| areas.iter().any(|a| overlaps(a, b)));
        roads.extend(in_areas.map(|(id, _)| *id));
        // (and those that run straight on into them past driveways, which a mouth may reach past: `carry_on`)
        let own = |id: RoadId| -> Option<[Stop; 2]> {
            Some(stops_of(store, self.network.road(id)?, &self.mouths, &|p| {
                self.in_area(p)
            }))
        };
        let mut stops: HashMap<RoadId, [Stop; 2]> = HashMap::new();
        let mut next: Vec<RoadId> = roads.into_iter().collect();
        while let Some(id) = next.pop() {
            if stops.contains_key(&id) {
                continue;
            }
            let Some(own) = own(id) else { continue };
            stops.insert(id, own);
            for (stop, key) in own.iter().zip(self.keys.get(&id).into_iter().flatten()) {
                if stop.mitre.is_some() {
                    next.extend(self.at_node.get(&key.0).into_iter().flatten().map(|end| end.0));
                }
            }
        }
        carry_on(store, &self.network, &mut stops);
        let done: HashSet<RoadId> = changes.added.iter().chain(&changes.reshaped).copied().collect();
        for (id, stops) in stops {
            if !done.contains(&id) && self.shapes.get(&id).is_some_and(|s| s.stops != stops) {
                changes.reshaped.push(id);
            }
            self.stops.insert(id, stops);
        }
    }

    /// A road's end as it leaves its node
    fn leaving<'a>(&self, store: &'a Store, (id, at_end): EndOf) -> Option<Leaving<'a>> {
        let road = self.network.road(id)?;
        let piece = if at_end {
            road.pieces.last()?
        } else {
            road.pieces.first()?
        };
        let n = road.nodes.len();
        let node = |k: usize| store.node(road.nodes[if at_end { n - 1 - k } else { k }]);
        let from = node(0)?;
        let north = EARTH_RADIUS_M.to_radians();
        let east = north * from.lat.to_radians().cos();
        let mut out = [0.0, 0.0];
        for k in 1..n {
            let to = node(k)?;
            out = [(to.lon - from.lon) * east, (to.lat - from.lat) * north];
            if crate::hypot(out[0], out[1]) >= AIM_M {
                break;
            }
        }
        Some(Leaving {
            end: (id, at_end),
            out: crate::reference::unit(out),
            way: store.way(piece.way)?,
            oneway: self
                .bases
                .get(&id)?
                .end(at_end)
                .section()?
                .layout
                .model
                .oneway
                .is_some(),
        })
    }

    /// The split at a node of three road ends, if it is one: a two-way road, and two one-way ones of its kind on ahead
    /// of it, one leaving the node and one arriving
    fn split_at(&self, store: &Store, ends: &[EndOf]) -> Option<Split> {
        let arms: Vec<Leaving> = ends.iter().filter_map(|e| self.leaving(store, *e)).collect();
        let [road] = arms.iter().filter(|a| !a.oneway).collect::<Vec<_>>()[..] else {
            return None;
        };
        let [l, r] = arms.iter().filter(|a| a.oneway).collect::<Vec<_>>()[..] else {
            return None;
        };
        // (whether its traffic leaves the node)
        let leaves = |a: &Leaving| -> Option<bool> {
            let with = self.bases.get(&a.end.0)?.end(a.end.1).section()?.with_road(0)?;
            Some(with != a.end.1)
        };
        let ahead = |a: &Leaving| -crate::reference::dot(road.out, a.out) > SPLIT_DEG.to_radians().cos();
        let ring = [road, l, r].iter().any(|a| crate::dressing::is_ring(&a.way.tags));
        let fits = !ring && ahead(l) && ahead(r) && kin(road.way, l.way) && kin(road.way, r.way);
        (fits && leaves(l)? != leaves(r)?).then_some((road.end, [l.end, r.end]))
    }

    /// Which of the road ends at a node carry each other on: the two straightest on of a kind, past a driveway only the
    /// road it joins
    fn carrying_on(
        &self,
        store: &Store,
        ends: &[EndOf],
        through: bool,
    ) -> impl Iterator<Item = (EndOf, EndOf)> + use<> {
        let arms: Vec<Leaving> = ends.iter().filter_map(|e| self.leaving(store, *e)).collect();
        let widest = if through { PAST_DEG } else { CARRY_DEG };
        let mut found: Vec<(f64, usize, usize)> = vec![];
        for (i, a) in arms.iter().enumerate() {
            for (j, b) in arms.iter().enumerate().skip(i + 1) {
                let turn = (-crate::reference::dot(a.out, b.out))
                    .clamp(-1.0, 1.0)
                    .acos()
                    .to_degrees();
                let ring = |arm: &Leaving| crate::dressing::is_ring(&arm.way.tags);
                let car = |arm: &Leaving| crate::regions::is_junction_road(arm.way);
                if a.end.0 != b.end.0
                    && turn < widest
                    && ring(a) == ring(b)
                    && car(a) == car(b)
                    && a.oneway == b.oneway
                    && kin(a.way, b.way)
                {
                    found.push((turn, i, j));
                }
            }
        }
        found.sort_by(|x, y| x.0.total_cmp(&y.0));
        let mut taken = vec![false; arms.len()];
        let mut out = vec![];
        for (_, i, j) in found {
            if !taken[i] && !taken[j] {
                taken[i] = true;
                taken[j] = true;
                out.push((arms[i].end, arms[j].end));
            }
        }
        out.into_iter()
    }

    /// How a road lies across where it leaves a node, by the node, its way and the way's next node, before it is laid
    fn planned(&self, key: &(Id, Id, Id)) -> Option<Across> {
        let &(id, at_end) = self.ends.get(key)?;
        let base = self.bases.get(&id)?;
        let meetings = self.meetings.get(&id).unwrap_or(&NO_MEETINGS);
        let edges = fit::edges_at_end(base.end(at_end), meetings);
        let section = if at_end {
            base.sections.last()?
        } else {
            base.sections.first()?
        };
        let k = if at_end { base.lengths.len() - 1 } else { 0 };
        let whole: f64 = base.lengths.iter().sum();
        // (a short road keeps enough of itself for its arrows)
        let share = if whole < SHORT_ROAD_M {
            SHORT_SHARE
        } else {
            junctions::MOUTH_SHARE
        };
        let room = (whole * share).min(fit::end_room(base.lengths[k], base.lengths.len()));
        Some(Across {
            room: Some(room),
            ..across(section, &edges, at_end)?
        })
    }

    /// How a road lies across where it leaves a node, as it is drawn: its kerbs as planned (where it stops comes from
    /// them), its lanes where they reach the junction's mouth
    pub fn across(&self, key: &(Id, Id, Id)) -> Option<Across> {
        let planned = self.planned(key)?;
        let &(id, at_end) = self.ends.get(key)?;
        let shape = self.shapes.get(&id)?;
        let k = if at_end {
            shape.sections.len().checked_sub(1)?
        } else {
            0
        };
        let laid = across(
            shape.sections.get(k)?,
            &shape.lanes.get(k)?.cuts[usize::from(at_end)],
            at_end,
        )?;
        Some(Across {
            edges: laid.edges,
            ..planned
        })
    }

    /// The outlines of the mapped carriageway areas that reach within some bounds (west, south, east, north)
    pub fn area_rings(&self, within: [f64; 4]) -> impl Iterator<Item = &Vec<(f64, f64)>> {
        self.areas
            .values()
            .chain(self.multipolygons.values())
            .filter(move |(b, _)| overlaps(b, &within))
            .flat_map(|(_, rings)| rings)
    }

    /// Whether a mapped carriageway area holds a point (longitude and latitude)
    fn in_area(&self, p: (f64, f64)) -> bool {
        self.areas
            .values()
            .chain(self.multipolygons.values())
            .any(|(b, rings)| {
                b[0] <= p.0 && p.0 <= b[2] && b[1] <= p.1 && p.1 <= b[3] && {
                    let rings: Vec<Vec<Point>> = rings
                        .iter()
                        .map(|ring| ring.iter().map(|&(x, y)| [x, y]).collect())
                        .collect();
                    crate::fit::inside_area([p.0, p.1], &rings)
                }
            })
    }

    /// A way's pieces as the lane layer draws them, as JSON (`WayPiece` in `engine/protocol.ts`), for what the page
    /// draws over the lanes (the selected lanes, their dividers, the roadside + buttons) and follows (the Route tool's
    /// lines): the places in the way's nodes each runs between, its lanes and their edges left to right, and each
    /// side's strips with their outer lines, all in the way's order, in longitude and latitude
    pub fn way_pieces(&self, way: Id) -> Json {
        let mut out: Vec<((usize, usize), Json)> = vec![];
        for &id in self.network.roads_of(way) {
            let Some(shape) = self.shapes.get(&id) else { continue };
            for (section, lines) in shape.sections.iter().zip(&shape.lanes) {
                if section.way != way || out.iter().any(|(span, _)| *span == section.span) {
                    continue;
                }
                let line = |points: &Vec<Point>| {
                    let point = |p: &Point| {
                        let (lon, lat) = shape.lon_lat(*p);
                        Json::Arr(vec![Json::Num(lon), Json::Num(lat)])
                    };
                    Json::Arr(if section.reversed {
                        points.iter().rev().map(point).collect()
                    } else {
                        points.iter().map(point).collect()
                    })
                };
                let mut edges: Vec<Json> = lines.edges.iter().map(line).collect();
                let mut sides: Vec<Json> = section
                    .road_strips()
                    .iter()
                    .zip(&lines.sides)
                    .map(|(strips, outer)| {
                        Json::Arr(
                            strips
                                .iter()
                                .zip(outer)
                                .map(|(strip, outer)| {
                                    Json::obj([
                                        ("kind", Some(strip.kind.as_str().into())),
                                        ("outer", Some(line(outer))),
                                    ])
                                })
                                .collect(),
                        )
                    })
                    .collect();
                if section.reversed {
                    edges.reverse();
                    sides.reverse();
                }
                let refs = section.layout.refs.iter();
                let refs = refs.map(|r| Json::Str(format!("{}:{}", r.direction.as_str(), r.index)));
                let right = sides.pop().unwrap_or(Json::Arr(vec![]));
                let left = sides.pop().unwrap_or(Json::Arr(vec![]));
                out.push((
                    section.span,
                    Json::obj([
                        ("from", Some(Json::Num(section.span.0 as f64))),
                        ("to", Some(Json::Num(section.span.1 as f64))),
                        ("refs", Some(Json::Arr(refs.collect()))),
                        ("edges", Some(Json::Arr(edges))),
                        ("left", Some(left)),
                        ("right", Some(right)),
                    ]),
                ));
            }
        }
        out.sort_by_key(|(span, _)| *span);
        Json::Arr(out.into_iter().map(|(_, json)| json).collect())
    }

    /// Every road's id, ways and shape in brief, as JSON, for tests and the yardstick
    pub fn summary_json(&self) -> Json {
        let mut ids: Vec<&RoadId> = self.shapes.keys().collect();
        ids.sort_unstable();
        Json::Arr(
            ids.into_iter()
                .filter_map(|id| {
                    let road = self.network.road(*id)?;
                    let shape = &self.shapes[id];
                    let mut ways: Vec<Json> = Vec::new();
                    for piece in &road.pieces {
                        let way = Json::Num(piece.way as f64);
                        if !ways.contains(&way) {
                            ways.push(way);
                        }
                    }
                    let mut json = shape.line.to_json();
                    if let Json::Obj(pairs) = &mut json {
                        pairs.insert(0, ("id".into(), Json::Num(f64::from(*id))));
                        pairs.insert(1, ("ways".into(), Json::Arr(ways)));
                        pairs.push(("nodes".into(), Json::Num(road.nodes.len() as f64)));
                        pairs.push(("points".into(), Json::Num(shape.line.points.len() as f64)));
                        let narrowest = shape.widths.iter().copied().fold(f64::INFINITY, f64::min);
                        let widest = shape.widths.iter().copied().fold(0.0, f64::max);
                        pairs.push(("narrowest".into(), Json::Num(narrowest)));
                        let guesses = shape.sections.iter().filter(|s| guessed(s)).count();
                        pairs.push(("guessed".into(), Json::Num(guesses as f64)));
                        pairs.push(("widest".into(), Json::Num(widest)));
                    }
                    Some(json)
                })
                .collect(),
        )
    }
}

impl RoadShape {
    /// A point of the shape (metres east and north of its origin) in longitude and latitude
    pub fn lon_lat(&self, p: Point) -> (f64, f64) {
        let metres_per_degree = EARTH_RADIUS_M.to_radians();
        let east = metres_per_degree * self.origin.1.to_radians().cos();
        (self.origin.0 + p[0] / east, self.origin.1 + p[1] / metres_per_degree)
    }

    /// A way's carriageway as the engine lays it (step 5f, Trace road area): one closed ring, longitude and latitude,
    /// for each run of its sections in this road, round its outer lane edges (the wiki's area:highway covers the
    /// lanes, not the shoulders, parking or pavements beside them)
    pub fn outline(&self, way: Id) -> Vec<Vec<(f64, f64)>> {
        let mut rings = vec![];
        let mut left: Vec<Point> = vec![];
        let mut right: Vec<Point> = vec![];
        let mut close = |left: &mut Vec<Point>, right: &mut Vec<Point>| {
            if left.len() > 1 && right.len() > 1 {
                // (within 10 cm of the drawing, with no nodes crowded together on the straights)
                let (l, r) = (
                    crate::mesh::simplify(left, OUTLINE_TOLERANCE_M),
                    crate::mesh::simplify(right, OUTLINE_TOLERANCE_M),
                );
                let mut ring: Vec<(f64, f64)> = l.iter().map(|p| self.lon_lat(*p)).collect();
                ring.extend(r.iter().rev().map(|p| self.lon_lat(*p)));
                ring.push(ring[0]);
                rings.push(ring);
            }
            left.clear();
            right.clear();
        };
        let mut previous: Option<usize> = None;
        for (k, (section, lines)) in self.sections.iter().zip(&self.lanes).enumerate() {
            if section.way != way {
                continue;
            }
            if previous.is_some_and(|p| p + 1 != k) {
                close(&mut left, &mut right);
            }
            previous = Some(k);
            let (Some(l), Some(r)) = (lines.edges.first(), lines.edges.last()) else {
                continue;
            };
            let skip = usize::from(!left.is_empty());
            left.extend(l.iter().skip(skip));
            right.extend(r.iter().skip(skip));
        }
        close(&mut left, &mut right);
        rings
    }

    /// The shape in full, as JSON: the origin, the nodes and the reference line's points in metres, and the widths
    pub fn to_json(&self) -> Json {
        let points = |ps: &[Point]| {
            Json::Arr(
                ps.iter()
                    .map(|p| Json::Arr(vec![Json::Num(p[0]), Json::Num(p[1])]))
                    .collect(),
            )
        };
        let mut json = self.line.to_json();
        if let Json::Obj(pairs) = &mut json {
            pairs.insert(
                0,
                (
                    "origin".into(),
                    Json::Arr(vec![Json::Num(self.origin.0), Json::Num(self.origin.1)]),
                ),
            );
            pairs.push(("nodes".into(), points(&self.points)));
            pairs.push((
                "widths".into(),
                Json::Arr(self.widths.iter().map(|w| Json::Num(*w)).collect()),
            ));
            pairs.push(("line".into(), points(&self.line.points)));
        }
        json
    }
}

impl Roads {
    /// A road's lanes, as JSON, for the yardstick: each section as its way, its first and last node and its nodes in
    /// the way's order, its lanes and lane edges (left kerb first) in the way's order as longitude and latitude, and
    /// whether the fit guessed its place
    pub fn lanes_json(&self, id: RoadId) -> Option<Json> {
        let road = self.network.road(id)?;
        let shape = self.shapes.get(&id)?;
        let metres_per_degree = EARTH_RADIUS_M.to_radians();
        let east = metres_per_degree * shape.origin.1.to_radians().cos();
        let lon_lat = |p: &Point| {
            Json::Arr(vec![
                Json::Num(shape.origin.0 + p[0] / east),
                Json::Num(shape.origin.1 + p[1] / metres_per_degree),
            ])
        };
        let sections = shape
            .sections
            .iter()
            .zip(&shape.lanes)
            .zip(&shape.placement)
            .map(|((section, lines), placement)| {
                let mut nodes: Vec<Id> = road.nodes[section.from..=section.to].to_vec();
                // the lines between its lanes as far as they are painted (`SectionLines.paint_cut`)
                let n = lines.edges.len();
                let mut paint: Vec<Vec<Point>> = match lines.paint_cut {
                    Some([a, b]) if n > 2 => lines.edges[1..n - 1]
                        .iter()
                        .map(|e| crate::fit::cut_ends(e, a, b))
                        .collect(),
                    _ => vec![],
                };
                let mut edges = lines.edges.clone();
                let mut centre = lines.centre.clone();
                if section.reversed {
                    centre.reverse();
                    nodes.reverse();
                    edges.reverse();
                    for e in &mut edges {
                        e.reverse();
                    }
                    paint.reverse();
                    for e in &mut paint {
                        e.reverse();
                    }
                }
                let refs = &section.layout.refs;
                let lanes: Vec<Json> = refs
                    .iter()
                    .enumerate()
                    .map(|(k, r)| {
                        let mut ring: Vec<Json> = edges[k].iter().map(lon_lat).collect();
                        ring.extend(edges[k + 1].iter().rev().map(lon_lat));
                        let lane = &section.layout.model.lanes[r.direction.index()][r.index];
                        Json::obj([
                            ("ref", Some(format!("{}:{}", r.direction.as_str(), r.index).into())),
                            ("turn", Some(lane.value("turn:lanes").unwrap_or("").into())),
                            ("polygon", Some(Json::Arr(ring))),
                        ])
                    })
                    .collect();
                Json::obj([
                    ("way", Some(Json::Num(section.way as f64))),
                    (
                        "nodes",
                        Some(Json::Arr(nodes.iter().map(|n| Json::Num(*n as f64)).collect())),
                    ),
                    ("lanes", Some(Json::Arr(lanes))),
                    (
                        "paint",
                        Some(Json::Arr(
                            paint
                                .iter()
                                .map(|e| Json::Arr(e.iter().map(lon_lat).collect()))
                                .collect(),
                        )),
                    ),
                    (
                        "edges",
                        Some(Json::Arr(
                            edges
                                .iter()
                                .map(|e| Json::Arr(e.iter().map(lon_lat).collect()))
                                .collect(),
                        )),
                    ),
                    ("centre", Some(Json::Arr(centre.iter().map(lon_lat).collect()))),
                    ("placed", Some(section.placed.into())),
                    ("guessed", Some(guessed(section).into())),
                    ("fitted", Some(Json::Num(section.fitted))),
                    (
                        "placement",
                        Some(Json::Arr(placement.iter().map(|e| Json::Num(*e)).collect())),
                    ),
                ])
            })
            .collect();
        Some(Json::Arr(sections))
    }

    /// Every road's id, as the engine has them
    pub fn ids(&self) -> Vec<RoadId> {
        let mut ids: Vec<RoadId> = self.shapes.keys().copied().collect();
        ids.sort_unstable();
        ids
    }
}

/// A way's width in metres: its `width` tag, or its lanes times the profile's lane width
pub fn way_width(tags: &Tags, profile: Option<&Profile>) -> f64 {
    let tagged = tag(tags, "width")
        .and_then(|v| units::parse_value("width", v))
        .and_then(|v| v.number())
        .filter(|w| (1.0..=100.0).contains(w));
    if let Some(width) = tagged {
        return width;
    }
    let lanes: usize = parse_lanes(tags, DriveSide::Left).lanes.iter().map(Vec::len).sum();
    let highway = built_highway(tags).unwrap_or("road");
    let lane = profile
        .and_then(|p| p.lane_width(highway))
        .unwrap_or(FALLBACK_LANE_WIDTH);
    lanes.max(1) as f64 * lane
}

/// A section's edges (offsets to the right looking along the road) as they lie looking out from the node at one end
fn across(section: &Section, edges: &[f64], at_end: bool) -> Option<Across> {
    let (first, last) = (*edges.first()?, *edges.last()?);
    let strips = section.road_strips();
    let beside = |side: usize| -> f64 {
        let on_road = strips[side].iter().take_while(|s| paint::before_kerb(s));
        on_road.map(|s| s.width).sum()
    };
    let (l, r) = (first - beside(0), last + beside(1));
    Some(if at_end {
        Across {
            edges: edges.iter().rev().copied().collect(),
            kerbs: [r, l],
            room: None,
        }
    } else {
        Across {
            edges: edges.iter().map(|e| -e).collect(),
            kerbs: [-l, -r],
            room: None,
        }
    })
}

/// How far a road's lanes stop short of its first and last node: the mouth of the junction there (or, at a junction
/// node in no region, half the widest road meeting there)
fn stops_of(
    store: &Store,
    road: &Road,
    mouths: &HashMap<Id, Vec<(EndKey, Stop)>>,
    in_area: &dyn Fn((f64, f64)) -> bool,
) -> [Stop; 2] {
    if road.is_loop() || road.nodes.len() < 2 || road.pieces.is_empty() {
        return Default::default();
    }
    let n = road.nodes.len();
    let at = |node: Id, way: Id, next: Id| {
        let here = mouths.get(&node).into_iter().flatten();
        let mut mouth = here.filter(|(key, _)| *key == (node, way, next)).map(|(_, stop)| *stop);
        mouth.next_back().unwrap_or_else(|| Stop {
            mouth: half_widest(store, node).max(head_trim(store, road, node, way, in_area)),
            ..Stop::default()
        })
    };
    [
        at(road.nodes[0], road.pieces[0].way, road.nodes[1]),
        at(
            road.nodes[n - 1],
            road.pieces[road.pieces.len() - 1].way,
            road.nodes[n - 2],
        ),
    ]
}

/// A junction's mouth further out than the road there is long, where that road runs straight on past a driveway, stops
/// the road it runs on into: its lanes start at the mouth, not at the driveway inside the junction
fn carry_on(store: &Store, network: &Network, stops: &mut HashMap<RoadId, [Stop; 2]>) {
    // the two roads' ends at each driveway one runs straight past
    let mut across: HashMap<Id, Vec<(RoadId, usize)>> = HashMap::new();
    for road in stops.keys().filter_map(|id| network.road(*id)) {
        for (end, node) in [road.nodes.first(), road.nodes.last()].into_iter().enumerate() {
            if let Some(&node) = node
                && stops.get(&road.id).is_some_and(|s| s[end].mitre.is_some())
            {
                across.entry(node).or_default().push((road.id, end));
            }
        }
    }
    let long = |road: &Road| -> f64 {
        let at = |n: &Id| store.node(*n).map(|n| (n.lon, n.lat));
        let legs = road.nodes.windows(2);
        legs.filter_map(|w| Some(distance_m(at(&w[0])?, at(&w[1])?))).sum()
    };
    let mut from: Vec<(RoadId, usize)> = across.values().flatten().map(|&(id, end)| (id, 1 - end)).collect();
    while let Some((id, end)) = from.pop() {
        let Some(road) = network.road(id) else { continue };
        let over = stops[&id][end].mouth - long(road);
        let node = [road.nodes.first(), road.nodes.last()][1 - end];
        let next = node.and_then(|n| across.get(n)?.iter().find(|&&r| r != (id, 1 - end)));
        if let Some(&(next, at)) = next
            && let Some(ends) = stops.get_mut(&next)
            && over > ends[at].mouth
        {
            ends[at] = Stop {
                mouth: over,
                ..Stop::default()
            };
            from.push((next, at));
        }
    }
}

/// How far a dead end stops short of a turning head at `node`, its end ([`heads::end_trim`]), at most half its length;
/// 0 where a road area is mapped round the node, drawn in place of the head
fn head_trim(store: &Store, road: &Road, node: Id, way: Id, in_area: &dyn Fn((f64, f64)) -> bool) -> f64 {
    let (Some(n), Some(w)) = (store.node(node), store.way(way)) else {
        return 0.0;
    };
    if !heads::is_head(&n.tags) || heads::arms_at(store, node) != 1 || in_area((n.lon, n.lat)) {
        return 0.0;
    }
    let length: f64 = road
        .nodes
        .windows(2)
        .filter_map(|p| Some((store.node(p[0])?, store.node(p[1])?)))
        .map(|(a, b)| crate::geo::distance_m((a.lon, a.lat), (b.lon, b.lat)))
        .sum();
    heads::end_trim(&n.tags, way_width(&w.tags, store.profile(way))).min(length / 2.0)
}

/// Half the widest lane road meeting at a node where three or more road ends meet, else 0
fn half_widest(store: &Store, node: Id) -> f64 {
    let mut ends = 0;
    let mut widest: f64 = 0.0;
    for &w in store.ways_of(node) {
        let Some(way) = store.way(w).filter(|w| is_lane_road(w)) else {
            continue;
        };
        let last = way.nodes.len() - 1;
        ends += way
            .nodes
            .iter()
            .enumerate()
            .filter(|(_, n)| **n == node)
            .map(|(i, _)| if i == 0 || i == last { 1 } else { 2 })
            .sum::<u32>();
        widest = widest.max(way_width(&way.tags, store.profile(w)));
    }
    if ends >= 3 { widest / 2.0 } else { 0.0 }
}

/// A road's shape, or `None` when a node is missing
fn shape(
    store: &Store,
    road: &Road,
    sections: Vec<Section>,
    widths: &mut HashMap<Id, f64>,
    stops: [Stop; 2],
    meetings: &Meetings,
    (areas, others): Round,
) -> Option<RoadShape> {
    let first = store.node(*road.nodes.first()?)?;
    let origin = (first.lon, first.lat);
    let metres_per_degree = EARTH_RADIUS_M.to_radians();
    let east = metres_per_degree * origin.1.to_radians().cos();
    let points = road
        .nodes
        .iter()
        .map(|id| {
            let node = store.node(*id)?;
            Some([(node.lon - origin.0) * east, (node.lat - origin.1) * metres_per_degree])
        })
        .collect::<Option<Vec<Point>>>()?;
    // each segment is as wide as twice the furthest its lanes reach from the way line, so offset lines never fold
    let mut segment_widths = Vec::with_capacity(points.len().saturating_sub(1));
    for piece in &road.pieces {
        let width = *widths.entry(piece.way).or_insert_with(|| {
            store
                .way(piece.way)
                .map_or(0.0, |w| way_width(&w.tags, store.profile(piece.way)))
        });
        segment_widths.extend(std::iter::repeat_n(width, piece.to.abs_diff(piece.from)));
    }
    for section in &sections {
        let ends = [section.along.first(), section.along.last()];
        let reach = ends
            .iter()
            .flatten()
            .flat_map(|&&f| section.edges_at(f))
            .fold(0.0_f64, |m, e| m.max(e.abs()));
        // (and as far as its ends move across to meet the roads they carry on into)
        let moved = [section.from == 0, section.to + 1 == points.len()]
            .into_iter()
            .zip(meetings)
            .filter(|(here, _)| *here)
            .flat_map(|(_, m)| m.iter().flat_map(|m| m.delta.iter()))
            .fold(0.0_f64, |m, d| m.max(d.abs()));
        let reach = reach + moved;
        // (and a little more, so the inner kerb of a bend is an arc, not a point)
        for w in segment_widths.iter_mut().take(section.to).skip(section.from) {
            *w = 2.0 * (reach + REACH_MARGIN_M);
        }
    }
    let line = reference_line(&points, &segment_widths);
    let to_m = |(lon, lat): &(f64, f64)| [(lon - origin.0) * east, (lat - origin.1) * metres_per_degree];
    let on = |rings: &&Vec<Vec<(f64, f64)>>| rings.iter().map(|ring| ring.iter().map(to_m).collect()).collect();
    let round = fit::Mapped {
        areas: areas.iter().map(on).collect(),
        others: others.iter().map(|s| [to_m(&s[0]), to_m(&s[1])]).collect(),
    };
    let (lanes, mouths) = lay(&sections, &line, &points, stops, meetings, &round);
    let placement = placement_errors(&sections, &lanes, &line, &points);
    let paint = sections
        .iter()
        .map(|section| {
            let Some(way) = store.way(section.way) else {
                return vec![];
            };
            let profile = store.profile(section.way);
            let edge = paint::has_edge_line(&way.tags, profile);
            let lanes = section.refs().len();
            let works = crate::works::being_built(&way.tags);
            (0..=lanes)
                .map(|k| match works && (k == 0 || k == lanes) {
                    true => vec![crate::works::works_kerb()],
                    false if let Some((_, median)) = section.median().filter(|(at, _)| *at == k) => {
                        paint::median_strokes(median, profile)
                    }
                    false => paint::strokes(paint::line_at(section, &way.tags, k, edge), profile),
                })
                .collect()
        })
        .collect();
    let building = sections
        .iter()
        .map(|s| store.way(s.way).is_some_and(|w| crate::works::being_built(&w.tags)))
        .collect();
    let structures = sections
        .iter()
        .map(|section| {
            let tags = store.way(section.way).map(|w| w.tags.clone()).unwrap_or_default();
            crate::structures::structures(&tags)
                .into_iter()
                .map(|s| if section.reversed { s.reversed() } else { s })
                .collect()
        })
        .collect();
    let mut signs = Vec::new();
    let mut marks = crossings::road_marks(store, &road.nodes, &points, &sections, &lanes, &mut signs);
    // (a head mapped as an area is drawn as that area)
    let mapped = |i: usize| {
        round
            .areas
            .iter()
            .any(|rings| crate::fit::inside_area(points[i], rings))
    };
    let heads = heads::heads(store, &road.nodes, &points, &sections, &lanes, &mapped);
    crossings::limit_signs(store, &points, &sections, &lanes, &mut signs);
    signs.extend(crate::direction_signs::beside_road(
        store,
        &road.nodes,
        &sections,
        &lanes,
    ));
    // a bridge's name and kind, and what the road's tags say that its lanes don't, on a board at the middle of its
    // section (step 5i)
    for (section, laid) in sections.iter().zip(&lanes) {
        let Some(way) = store.way(section.way) else { continue };
        let board: Vec<String> = [
            crate::structures::bridge_words(&way.tags),
            crate::facts::road_words(&way.tags),
        ]
        .into_iter()
        .flatten()
        .collect();
        if board.is_empty() {
            continue;
        }
        let words = board.join(" · ");
        let at = middle(&points[section.from..=section.to.min(points.len() - 1)]);
        let at = on_lanes(section, laid, at);
        signs.push((
            at,
            crate::signs::Sign::new(
                crate::signs::Face::Note,
                crate::labels::Label {
                    text: words,
                    background: [40, 44, 52, 215],
                    colour: [255, 255, 255, 255],
                },
            ),
        ));
    }
    let words = painted_words(store, &road.nodes, &points, &sections, &lanes);
    let roadside = sections
        .iter()
        .map(|section| {
            let profile = store.profile(section.way);
            let strips = section.road_strips();
            let kerbs = section.road_kerbs();
            [
                paint::roadside_strokes(strips[0], kerbs[0], 1.0, profile),
                paint::roadside_strokes(strips[1], kerbs[1], -1.0, profile),
            ]
        })
        .collect();
    let arrows = sections
        .iter()
        .map(|section| paint::arrow_colour(store.profile(section.way)))
        .collect();
    let turns = sections
        .iter()
        .map(|section| {
            let tags = store.way(section.way).map(|w| w.tags.clone()).unwrap_or_default();
            section
                .refs()
                .iter()
                .map(|r| {
                    let model = &section.layout.model;
                    lane_turn(
                        &model.lanes[r.direction.index()][r.index],
                        &tags,
                        r.direction,
                        model.oneway.is_some(),
                    )
                })
                .collect()
        })
        .collect();
    let looks: Vec<Vec<paint::Look>> = sections
        .iter()
        .map(|section| {
            let tags = store.way(section.way).map(|w| w.tags.clone()).unwrap_or_default();
            section
                .refs()
                .iter()
                .map(|r| {
                    let model = &section.layout.model;
                    let lane = &model.lanes[r.direction.index()][r.index];
                    let lane = paint::lane_at(lane, &tags, r.direction, r.index, model.oneway.is_some(), store.time());
                    paint::lane_look(&lane, &tags, r.direction)
                })
                .collect()
        })
        .collect();
    // the words, symbols and limits painted in its lanes, and what its state adds: works' cones, a managed road's edges
    // and board; under the crossings
    let kinds: Vec<Vec<paint::Kind>> = looks.iter().map(|l| l.iter().map(|l| l.kind).collect()).collect();
    let mut painted = crate::symbols::lane_symbols(store, &sections, &lanes, &kinds);
    painted.extend(crate::symbols::speed_marks(store, &sections, &lanes));
    for ((section, laid), kinds) in sections.iter().zip(&lanes).zip(&kinds) {
        let Some(way) = store.way(section.way) else { continue };
        crate::works::road_marks(&way.tags, kinds, laid, &mut painted);
        if let Some(label) = crate::works::board(&way.tags, kinds) {
            let at = middle(&points[section.from..=section.to.min(points.len() - 1)]);
            let at = on_lanes(section, laid, at);
            // (past the board of what its tags say, where it has one)
            let at = [at[0], at[1] + 6.0];
            signs.push((at, crate::signs::Sign::new(crate::signs::Face::Note, label)));
        }
    }
    painted.append(&mut marks);
    // the islands of a carriageway multipolygon the road runs round: its holes with the way through them
    for rings in round.areas.iter().filter(|rings| rings.len() > 1) {
        for hole in rings.iter().filter(|r| r.len() > 3) {
            let of_area = rings
                .iter()
                .filter(|r| fit::inside(hole[0], r) && !std::ptr::eq(*r, hole))
                .count();
            let through = lanes.iter().any(|l| l.centre.iter().any(|p| fit::inside(*p, hole)));
            if of_area % 2 == 1 && through {
                let (fill, kerb) = (crate::surfaces::ISLAND.colour, crate::surfaces::ISLAND_KERB);
                painted.push(crossings::outlined(hole.clone(), fill, kerb));
            }
        }
    }
    let marks = painted;
    let lane_labels = sections
        .iter()
        .map(|section| {
            let tags = store.way(section.way).map(|w| w.tags.clone()).unwrap_or_default();
            let one_way = section.layout.model.oneway.is_some();
            section
                .refs()
                .iter()
                .map(|r| {
                    let same_way = section.layout.model.lanes[r.direction.index()].len();
                    let middle = (r.index == same_way.saturating_sub(1) / 2).then_some(match r.direction {
                        crate::tags::lanes::Direction::Backward => "backward",
                        _ => "forward",
                    });
                    labels::lane_label(
                        &section.layout.model.lanes[r.direction.index()][r.index],
                        &tags,
                        store.profile(section.way).map_or("", |p| p.country.as_str()),
                        one_way,
                        middle,
                    )
                })
                .collect()
        })
        .collect();
    let numbers = road_numbers(store, &points, &sections, &lanes, origin.1);
    // (an end inside a mapped area is that area's, and a turning head has its own shape)
    let dead_end = |i: usize| {
        let id = road.nodes[i];
        // (one that a path runs on from is cut square, for the path to meet it)
        let highways = store.ways_of(id).iter().filter_map(|w| store.way(*w));
        let highways = highways.filter(|w| tag(&w.tags, "highway").is_some()).count();
        highways == 1
            && heads::arms_at(store, id) == 1
            && !mapped(i)
            && !store.node(id).is_some_and(|n| heads::is_head(&n.tags))
    };
    let dead_ends = [dead_end(0), dead_end(road.nodes.len() - 1)];
    let keep_left = sections
        .iter()
        .map(|s| store.drive_side(s.way) == crate::tags::lanes::DriveSide::Left)
        .collect();
    let rings = sections
        .iter()
        .map(|s| store.way(s.way).is_some_and(|w| crate::dressing::is_ring(&w.tags)))
        .collect();
    let order = sections
        .iter()
        .filter_map(|s| store.way(s.way))
        .map(|w| {
            (
                layer(&w.tags),
                crate::junctions::highway_rank(tag(&w.tags, "highway").unwrap_or("")),
            )
        })
        .max()
        .unwrap_or_default();
    Some(RoadShape {
        reservations: vec![],
        between: vec![],
        origin,
        points,
        widths: segment_widths,
        line,
        sections,
        lanes,
        placement,
        stops,
        mouths,
        paint,
        roadside,
        marks,
        heads,
        structures,
        signs,
        words,
        building,
        arrows,
        keep_left,
        dead_ends,
        order,
        rings,
        turns,
        looks,
        labels: lane_labels,
        numbers,
    })
}

/// A way's layer (wiki: Key:layer): its `layer=*`, else 1 for a bridge and -1 for a tunnel
fn layer(tags: &crate::store::Tags) -> i32 {
    let built = |key: &str| tag(tags, key).is_some_and(|v| v != "no");
    let tagged = tag(tags, "layer").and_then(|v| v.trim().parse().ok());
    tagged.unwrap_or(if built("bridge") {
        1
    } else if built("tunnel") {
        -1
    } else {
        0
    })
}

/// The words painted on a road node (as today's `nodeWords`): `inscription` (or `road_marking:text`), a symbol's name
/// (`road_marking=symbol` + `symbol=bus`: BUS), or a painted speed limit's number (`road_marking=traffic_sign` with
/// `traffic_sign=GB:670[30]` or `maxspeed=30 mph`). Pictogram symbols (a bicycle, a wheelchair) are not words.
pub fn node_words(tags: &crate::store::Tags) -> Option<String> {
    use crate::regions::tag;
    let kind = tag(tags, "road_marking")?;
    if let Some(text) = tag(tags, "inscription").or_else(|| tag(tags, "road_marking:text")) {
        return Some(text.to_owned());
    }
    const PICTOGRAMS: [&str; 10] = [
        "bicycle",
        "cycle",
        "cyclist",
        "bicycle_lane",
        "pedestrian",
        "wheelchair",
        "hov",
        "airport",
        "motorway",
        "",
    ];
    match kind {
        "symbol" => tag(tags, "symbol")
            .filter(|s| !PICTOGRAMS.contains(s))
            .map(|s| s.replace('_', " ").to_uppercase()),
        "traffic_sign" => {
            let sign = tag(tags, "traffic_sign").unwrap_or("");
            let bracketed = sign
                .split_once('[')
                .and_then(|(_, r)| r.split_once(']'))
                .map(|(n, _)| n);
            let digits = |v: &str| -> Option<String> {
                let d: String = v.chars().take_while(char::is_ascii_digit).collect();
                (!d.is_empty()).then_some(d)
            };
            bracketed
                .and_then(digits)
                .or_else(|| tag(tags, "maxspeed").and_then(digits))
        }
        _ => None,
    }
}

/// Words painted on a road's nodes ([`node_words`]), each read the way its way runs (against it with
/// `direction=backward`)
fn painted_words(
    store: &Store,
    nodes: &[Id],
    points: &[Point],
    sections: &[Section],
    lanes: &[SectionLines],
) -> Vec<(Point, crate::signs::Sign)> {
    let mut out = vec![];
    for (i, &id) in nodes.iter().enumerate() {
        let Some(node) = store.node(id) else { continue };
        let Some(text) = node_words(&node.tags) else { continue };
        let Some((section, laid)) = sections.iter().zip(lanes).find(|(s, _)| s.from <= i && i <= s.to) else {
            continue;
        };
        let (before, after) = (points[i.saturating_sub(1)], points[(i + 1).min(points.len() - 1)]);
        let d = crate::reference::sub(after, before);
        let l = crate::reference::len(d);
        if l < 1e-9 {
            continue;
        }
        let backward = crate::regions::tag(&node.tags, "direction") == Some("backward");
        let sign = if section.reversed != backward { -1.0 } else { 1.0 };
        let white = store
            .profile(section.way)
            .and_then(|p| p.paint.as_ref())
            .map_or([255; 4], |p| p.colour);
        // a painted sign with a number is its roundel
        let limit = crate::regions::tag(&node.tags, "road_marking") == Some("traffic_sign")
            && text.bytes().all(|b| b.is_ascii_digit());
        let name = format!("{}:{text}", if limit { "roundel" } else { "write" });
        let colour = crate::markings::read_colour(crate::regions::tag(&node.tags, "colour"), white);
        let bearing = (sign * d[0]).atan2(sign * d[1]);
        let size = if limit {
            crate::symbols::LIMIT_M
        } else {
            crate::symbols::words_width(&text)
        };
        out.push((
            on_lanes(section, laid, points[i]),
            crate::signs::on_road(&name, size, colour).facing(Some(bearing)),
        ));
    }
    out
}

/// The line half way between two lines that run side by side (each taken at the same share of its length)
pub fn middle_line(a: &[Point], b: &[Point]) -> Vec<Point> {
    let n = a.len().max(b.len());
    if n < 2 || a.len() < 2 || b.len() < 2 {
        return vec![];
    }
    let at = |line: &[Point], f: f64| -> Point {
        let lengths: Vec<f64> = line
            .windows(2)
            .map(|w| ((w[1][0] - w[0][0]).powi(2) + (w[1][1] - w[0][1]).powi(2)).sqrt())
            .collect();
        let total: f64 = lengths.iter().sum();
        let mut d = f * total;
        for (i, l) in lengths.iter().enumerate() {
            if d <= *l || i == lengths.len() - 1 {
                let t = if *l > 0.0 { (d / l).clamp(0.0, 1.0) } else { 0.0 };
                return [
                    line[i][0] + (line[i + 1][0] - line[i][0]) * t,
                    line[i][1] + (line[i + 1][1] - line[i][1]) * t,
                ];
            }
            d -= l;
        }
        line[line.len() - 1]
    };
    (0..n)
        .map(|i| {
            let f = i as f64 / (n - 1) as f64;
            let (p, q) = (at(a, f), at(b, f));
            [(p[0] + q[0]) / 2.0, (p[1] + q[1]) / 2.0]
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::store::{Node, Way};

    fn tags(pairs: &[(&str, &str)]) -> Tags {
        pairs.iter().map(|(k, v)| (k.to_string(), v.to_string())).collect()
    }

    #[test]
    fn a_line_being_drawn_moves_no_road_until_it_is_one() {
        let mut store = Store::new();
        let mut roads = Roads::new();
        let node = |lon: f64| Node {
            lon,
            lat: 53.0,
            tags: vec![],
        };
        for (id, lon) in [(1, 0.0), (2, 0.001), (3, 0.0005), (4, 0.0006)] {
            store.set_node(id, node(lon));
        }
        let way = |nodes: &[Id], t: &[(&str, &str)]| Way {
            nodes: nodes.to_vec(),
            tags: tags(t),
        };
        store.set_way(1, way(&[1, 2], &[("highway", "residential")]));
        store.set_way(2, way(&[3, 4], &[]));
        let batch = |store: &mut Store, roads: &mut Roads| {
            let (ways, nodes) = (store.take_dirty(), store.take_dirty_nodes());
            let unmoved = roads.unmoved_by(store, &ways, &nodes);
            if !unmoved {
                roads.update(store, &ways);
            }
            unmoved
        };
        // new: looked at once; then its end moves
        assert!(!batch(&mut store, &mut roads));
        store.set_node(4, node(0.0007));
        assert!(batch(&mut store, &mut roads));
        // the road's end moves, the line becomes a road, and stops being one
        store.set_node(2, node(0.002));
        assert!(!batch(&mut store, &mut roads));
        store.set_way(2, way(&[3, 4], &[("highway", "service")]));
        assert!(!batch(&mut store, &mut roads));
        assert_eq!(roads.count(), 2);
        store.set_way(2, way(&[3, 4], &[]));
        assert!(!batch(&mut store, &mut roads));
        assert_eq!(roads.count(), 1);
        // a member of a relation, which may be a carriageway
        store.set_relation(
            1,
            crate::store::Relation {
                members: vec![crate::store::Member {
                    kind: crate::store::MemberKind::Way,
                    id: 2,
                    role: "outer".into(),
                }],
                tags: tags(&[("type", "multipolygon")]),
            },
        );
        batch(&mut store, &mut roads);
        store.set_node(4, node(0.0008));
        assert!(!batch(&mut store, &mut roads));
        // and the relation deleted: the road it was the area of is laid again, once
        store.delete_relation(1);
        assert!(!batch(&mut store, &mut roads));
        store.set_node(4, node(0.0009));
        assert!(batch(&mut store, &mut roads));
    }

    #[test]
    fn a_bridge_is_over_the_road_it_crosses_and_a_tunnel_under_it() {
        let of = |pairs: &[(&str, &str)]| {
            let tags: Vec<_> = pairs.iter().map(|(k, v)| ((*k).to_owned(), (*v).to_owned())).collect();
            layer(&tags)
        };
        assert_eq!(of(&[("highway", "primary")]), 0);
        assert_eq!(of(&[("bridge", "yes")]), 1);
        assert_eq!(of(&[("tunnel", "yes")]), -1);
        assert_eq!(of(&[("bridge", "no")]), 0);
        // what is tagged comes first
        assert_eq!(of(&[("bridge", "yes"), ("layer", "3")]), 3);
    }

    #[test]
    fn words_painted_on_the_road_are_read_from_their_node() {
        let t = |pairs: &[(&str, &str)]| -> crate::store::Tags {
            pairs.iter().map(|(k, v)| ((*k).to_owned(), (*v).to_owned())).collect()
        };
        assert_eq!(
            node_words(&t(&[("road_marking", "text"), ("inscription", "SLOW")])).as_deref(),
            Some("SLOW")
        );
        assert_eq!(
            node_words(&t(&[("road_marking", "symbol"), ("symbol", "bus_stop")])).as_deref(),
            Some("BUS STOP")
        );
        assert_eq!(
            node_words(&t(&[("road_marking", "symbol"), ("symbol", "bicycle")])),
            None
        );
        let sign = t(&[("road_marking", "traffic_sign"), ("traffic_sign", "GB:670[30]")]);
        assert_eq!(node_words(&sign).as_deref(), Some("30"));
        let limit = t(&[("road_marking", "traffic_sign"), ("maxspeed", "20 mph")]);
        assert_eq!(node_words(&limit).as_deref(), Some("20"));
        assert_eq!(node_words(&t(&[("inscription", "SLOW")])), None);
    }

    #[test]
    fn a_way_is_as_wide_as_its_width_tag_or_its_lanes() {
        let gb = Profile::for_country("GB");
        assert_eq!(way_width(&tags(&[("highway", "primary"), ("width", "7.3")]), gb), 7.3);
        let lanes = way_width(&tags(&[("highway", "primary"), ("lanes", "4")]), gb);
        let one = gb.unwrap().lane_width("primary").unwrap();
        assert!((lanes - 4.0 * one).abs() < 1e-9);
        // untagged: two lanes for a two-way road
        let untagged = way_width(&tags(&[("highway", "primary")]), gb);
        assert!((untagged - 2.0 * one).abs() < 1e-9);
        // a width that isn't one is left out
        assert_eq!(
            way_width(&tags(&[("highway", "primary"), ("width", "wide"), ("lanes", "1")]), gb),
            one
        );
    }

    #[test]
    fn a_bent_road_gets_a_smooth_reference_line() {
        let mut store = Store::new();
        let node = |lon: f64, lat: f64| Node {
            lon,
            lat,
            tags: Tags::new(),
        };
        // an L of two ways, joined at n2, bending 90° at it
        store.set_node(1, node(0.0, 51.0));
        store.set_node(2, node(0.0, 51.001));
        store.set_node(3, node(0.0015, 51.001));
        store.set_way(
            10,
            Way {
                nodes: vec![1, 2],
                tags: tags(&[("highway", "primary")]),
            },
        );
        store.set_way(
            11,
            Way {
                nodes: vec![2, 3],
                tags: tags(&[("highway", "primary"), ("width", "12")]),
            },
        );
        let mut roads = Roads::new();
        let dirty = store.take_dirty();
        let changes = roads.update(&store, &dirty);
        assert_eq!(changes.added.len(), 1);
        let shape = roads.shape(changes.added[0]).unwrap();
        assert_eq!(shape.points.len(), 3);
        assert_eq!(shape.widths.len(), 2);
        assert!(shape.line.max_turn_deg() <= crate::reference::MAX_TURN_DEG + 1e-9);
        // the corner is rounded for the wider way
        assert!(shape.line.tightest >= 6.0 - 1e-9, "{}", shape.line.tightest);

        // moving a node rebuilds the road's line; deleting a way takes its road away
        store.set_node(3, node(0.002, 51.001));
        let dirty = store.take_dirty();
        let changes = roads.update(&store, &dirty);
        assert_eq!(changes.reshaped.len(), 1);
        store.delete_way(11);
        store.delete_way(10);
        let dirty = store.take_dirty();
        let changes = roads.update(&store, &dirty);
        assert_eq!((changes.removed.len(), roads.count()), (1, 0));
    }

    #[test]
    fn a_mouth_past_a_driveway_stops_the_road_beyond_it() {
        // a main road crosses at node 2; a driveway leaves the side road 4 m from it, inside the junction
        let mut store = Store::new();
        let east = 1.0 / (111_195.0 * 51f64.to_radians().cos());
        let north = 1.0 / 111_195.0;
        for (id, x, y) in [
            (1, 0.0, -80.0),
            (2, 0.0, 0.0),
            (3, 0.0, 80.0),
            (4, 4.0, 0.0),
            (5, 60.0, 0.0),
            (6, 4.0, 30.0),
        ] {
            let (lon, lat) = (x * east, 51.0 + y * north);
            store.set_node(
                id,
                Node {
                    lon,
                    lat,
                    tags: Tags::new(),
                },
            );
        }
        let mut way = |id, nodes: &[i64], t: &[(&str, &str)]| {
            store.set_way(
                id,
                Way {
                    nodes: nodes.to_vec(),
                    tags: tags(t),
                },
            );
        };
        way(10, &[1, 2, 3], &[("highway", "primary"), ("lanes", "4")]);
        way(11, &[2, 4, 5], &[("highway", "residential")]);
        way(12, &[4, 6], &[("highway", "service")]);
        let mut roads = Roads::new();
        roads.update(&store, &[1, 2, 3, 4, 5, 6, 10, 11, 12]);
        let beyond = roads
            .ids()
            .into_iter()
            .filter_map(|id| roads.shape(id))
            .find(|s| s.sections[0].way == 11 && s.points.len() == 2 && s.points[1][0].abs() > 50.0)
            .expect("the side road past the driveway");
        // the mouth is past the main road's 4 lanes, 4 m of it before the driveway
        let short = beyond.stops[0].mouth.max(beyond.stops[1].mouth);
        assert!(
            short > 3.0 && beyond.stops.iter().all(|s| s.mitre.is_none()),
            "{:?}",
            beyond.stops
        );
    }

    #[test]
    fn a_lane_is_drawn_as_its_conditional_says_at_the_maps_time() {
        let mut store = Store::new();
        let node = |lon: f64| Node {
            lon,
            lat: 51.0,
            tags: Tags::new(),
        };
        store.set_node(1, node(0.0));
        store.set_node(2, node(0.002));
        store.set_way(
            10,
            Way {
                nodes: vec![1, 2],
                tags: tags(&[
                    ("highway", "primary"),
                    ("oneway", "yes"),
                    ("lanes", "2"),
                    ("bus:lanes:conditional", "designated @ (Mo-Fr 07:00-10:00)|"),
                ]),
            },
        );
        let kind_at = |store: &mut Store, hour: Option<u32>| {
            let time =
                hour.and_then(|h| chrono::NaiveDate::from_ymd_opt(2026, 12, 14).and_then(|d| d.and_hms_opt(h, 0, 0)));
            store.set_time(time);
            let mut roads = Roads::new();
            let dirty = store.take_dirty();
            let changes = roads.update(store, &dirty);
            let shape = roads.shape(changes.added[0]).unwrap();
            shape.looks[0].iter().map(|l| l.kind).collect::<Vec<_>>()
        };
        // Monday 8 am: the left lane is a bus lane; at noon, and with no time, it isn't
        assert_eq!(kind_at(&mut store, Some(8))[0], paint::Kind::Bus);
        assert_ne!(kind_at(&mut store, Some(12))[0], paint::Kind::Bus);
        assert_ne!(kind_at(&mut store, None)[0], paint::Kind::Bus);
    }

    #[test]
    fn lanes_share_a_mapped_carriageway_area_s_width() {
        let mut store = Store::new();
        let m = EARTH_RADIUS_M.to_radians();
        let east = m * 51.0_f64.to_radians().cos();
        let at = |x: f64, y: f64| Node {
            lon: x / east,
            lat: 51.0 + y / m,
            tags: Tags::new(),
        };
        store.set_node(1, at(0.0, 0.0));
        store.set_node(2, at(100.0, 0.0));
        // a carriageway 9 m wide, its middle 1 m north of the way
        for (id, x, y) in [(11, 10.0, -3.5), (12, 90.0, -3.5), (13, 90.0, 5.5), (14, 10.0, 5.5)] {
            store.set_node(id, at(x, y));
        }
        store.set_way(
            10,
            Way {
                nodes: vec![1, 2],
                tags: tags(&[("highway", "unclassified"), ("lanes", "2")]),
            },
        );
        store.set_way(
            20,
            Way {
                nodes: vec![11, 12, 13, 14, 11],
                tags: tags(&[("area:highway", "unclassified")]),
            },
        );
        let mut roads = Roads::new();
        let dirty = store.take_dirty();
        let changes = roads.update(&store, &dirty);
        let shape = roads.shape(changes.added[0]).unwrap();
        let edges = &shape.lanes[0].edges;
        // halfway along, the kerbs are on the area's outline (north is the way's left)
        let mid = edges[0].iter().position(|p| (p[0] - 50.0).abs() < 2.1).unwrap();
        let (left, right) = (edges[0][mid][1], edges[edges.len() - 1][mid][1]);
        assert!(
            (left - 5.5).abs() < 0.05 && (right + 3.5).abs() < 0.05,
            "{left} {right}"
        );
        // and moving the area lays the road again
        store.set_node(13, at(90.0, 4.5));
        store.set_node(14, at(10.0, 4.5));
        let dirty = store.take_dirty();
        let changes = roads.update(&store, &dirty);
        assert_eq!(changes.reshaped.len(), 1);
        let shape = roads.shape(changes.reshaped[0]).unwrap();
        let left = shape.lanes[0].edges[0][mid][1];
        assert!((left - 4.5).abs() < 0.05, "{left}");
    }

    /// A store with a two-lane way 100 m east along y = 0 at 51° N, and a carriageway area round it from `ring`
    /// (x, y in metres), as a closed way or a multipolygon of two halves; and the road it makes
    fn road_in_area(ring: &[(f64, f64)], multipolygon: bool) -> (Store, Roads, RoadId) {
        use crate::store::{Member, MemberKind, Relation};
        let mut store = Store::new();
        let m = EARTH_RADIUS_M.to_radians();
        let east = m * 51.0_f64.to_radians().cos();
        let at = |x: f64, y: f64| Node {
            lon: x / east,
            lat: 51.0 + y / m,
            tags: Tags::new(),
        };
        store.set_node(1, at(0.0, 0.0));
        store.set_node(2, at(100.0, 0.0));
        store.set_way(
            10,
            Way {
                nodes: vec![1, 2],
                tags: tags(&[("highway", "unclassified"), ("lanes", "2")]),
            },
        );
        let ids: Vec<Id> = (0..ring.len() as Id).map(|i| 100 + i).collect();
        for (&id, &(x, y)) in ids.iter().zip(ring) {
            store.set_node(id, at(x, y));
        }
        let mut closed = ids.clone();
        closed.push(ids[0]);
        let area = tags(&[("area:highway", "unclassified")]);
        if multipolygon {
            let half = closed.len() / 2;
            store.set_way(
                20,
                Way {
                    nodes: closed[..=half].to_vec(),
                    tags: Tags::new(),
                },
            );
            store.set_way(
                21,
                Way {
                    nodes: closed[half..].to_vec(),
                    tags: Tags::new(),
                },
            );
            let tags = tags(&[("area:highway", "unclassified"), ("type", "multipolygon")]);
            let member = |id| Member {
                kind: MemberKind::Way,
                id,
                role: "outer".into(),
            };
            store.set_relation(
                30,
                Relation {
                    members: vec![member(20), member(21)],
                    tags,
                },
            );
        } else {
            store.set_way(
                20,
                Way {
                    nodes: closed,
                    tags: area,
                },
            );
        }
        let mut roads = Roads::new();
        let dirty = store.take_dirty();
        let changes = roads.update(&store, &dirty);
        let id = changes.added[0];
        (store, roads, id)
    }

    #[test]
    fn a_multipolygon_carriageway_area_holds_the_road_as_a_way_would() {
        let ring = [(10.0, -3.5), (90.0, -3.5), (90.0, 5.5), (10.0, 5.5)];
        let (_, roads, id) = road_in_area(&ring, true);
        let edges = &roads.shape(id).unwrap().lanes[0].edges;
        let mid = edges[0].iter().position(|p| (p[0] - 50.0).abs() < 2.1).unwrap();
        let (left, right) = (edges[0][mid][1], edges[edges.len() - 1][mid][1]);
        assert!(
            (left - 5.5).abs() < 0.05 && (right + 3.5).abs() < 0.05,
            "{left} {right}"
        );
        assert_eq!(roads.shape(id).unwrap().lanes[0].disagrees, None);
    }

    #[test]
    fn an_area_that_disagrees_with_its_way_is_flagged() {
        // too narrow for two lanes along its whole length
        let (_, roads, id) = road_in_area(&[(10.0, -1.0), (90.0, -1.0), (90.0, 1.5), (10.0, 1.5)], false);
        let found = roads.shape(id).unwrap().lanes[0].disagrees;
        assert!(
            matches!(found, Some(("area_narrow", p)) if (p[0] - 10.0).abs() < 0.1),
            "{found:?}"
        );
        // holding the road at both ends but bending 12 m north in the middle, where the way leaves it
        let bent = [
            (10.0, -3.5),
            (35.0, -3.5),
            (40.0, 8.5),
            (60.0, 8.5),
            (65.0, -3.5),
            (90.0, -3.5),
            (90.0, 3.5),
            (65.0, 3.5),
            (60.0, 15.5),
            (40.0, 15.5),
            (35.0, 3.5),
            (10.0, 3.5),
        ];
        let (_, roads, id) = road_in_area(&bent, false);
        let found = roads.shape(id).unwrap().lanes[0].disagrees;
        assert!(
            matches!(found, Some(("area_drift", p)) if p[0] > 34.0 && p[0] < 45.0),
            "{found:?}"
        );
    }

    #[test]
    fn a_blank_lane_takes_a_vehicle_s_turns_then_the_road_s() {
        let turns_of = |pairs: &[(&str, &str)]| {
            let mut store = Store::new();
            for (id, lon) in [(1, 0.0), (2, 0.001)] {
                store.set_node(
                    id,
                    Node {
                        lon,
                        lat: 51.0,
                        tags: Tags::new(),
                    },
                );
            }
            let mut all = vec![("highway", "primary"), ("oneway", "yes"), ("lanes", "2")];
            all.extend_from_slice(pairs);
            store.set_way(
                10,
                Way {
                    nodes: vec![1, 2],
                    tags: tags(&all),
                },
            );
            let mut roads = Roads::new();
            let dirty = store.take_dirty();
            let changes = roads.update(&store, &dirty);
            roads.shape(changes.added[0]).unwrap().turns[0].clone()
        };
        let some = |v: &str| Some(v.to_owned());
        assert_eq!(turns_of(&[("turn", "left")]), vec![some("left"), some("left")]);
        assert_eq!(
            turns_of(&[("turn", "left"), ("turn:lanes", "through|")]),
            vec![some("through"), some("left")]
        );
        assert_eq!(
            turns_of(&[("turn:lanes", "through|"), ("turn:bus:lanes", "|right")]),
            vec![some("through"), some("right")]
        );
        assert_eq!(turns_of(&[]), vec![None, None]);
    }

    #[test]
    fn a_bridge_and_a_cutting_are_carried_by_the_sections_they_tag() {
        use crate::structures::Structure;
        let mut store = Store::new();
        for (id, lon) in [(1, 0.0), (2, 0.001), (3, 0.002)] {
            store.set_node(
                id,
                Node {
                    lon,
                    lat: 51.0,
                    tags: Tags::new(),
                },
            );
        }
        store.set_way(
            10,
            Way {
                nodes: vec![1, 2],
                tags: tags(&[("highway", "unclassified"), ("bridge", "yes"), ("layer", "1")]),
            },
        );
        store.set_way(
            11,
            Way {
                nodes: vec![3, 2],
                tags: tags(&[("highway", "unclassified"), ("cutting", "left")]),
            },
        );
        let mut roads = Roads::new();
        let dirty = store.take_dirty();
        let changes = roads.update(&store, &dirty);
        let shape = roads.shape(changes.added[0]).unwrap();
        let all: Vec<Structure> = shape.structures.iter().flatten().copied().collect();
        assert!(all.contains(&Structure::Bridge), "{all:?}");
        // way 11 runs against the road, so its left is the road's right
        assert!(
            all.contains(&Structure::Cutting {
                left: false,
                right: true
            }),
            "{all:?}"
        );
    }

    #[test]
    fn a_limit_sign_stands_where_the_limited_stretch_starts() {
        let mut store = Store::new();
        let node = |lon: f64| Node {
            lon,
            lat: 51.0,
            tags: Tags::new(),
        };
        for (id, lon) in [(1, 0.0), (2, 0.001), (3, 0.002)] {
            store.set_node(id, node(lon));
        }
        store.set_way(
            10,
            Way {
                nodes: vec![1, 2],
                tags: tags(&[("highway", "unclassified")]),
            },
        );
        store.set_way(
            11,
            Way {
                nodes: vec![2, 3],
                tags: tags(&[("highway", "unclassified"), ("maxheight", "4.0")]),
            },
        );
        let mut roads = Roads::new();
        let dirty = store.take_dirty();
        let changes = roads.update(&store, &dirty);
        let shape = roads.shape(changes.added[0]).unwrap();
        let texts: Vec<&str> = shape.signs.iter().map(|s| s.1.label.text.as_str()).collect();
        // one for each direction of traffic entering the stretch: at its start, and at the road's end coming back
        assert_eq!(texts, ["limit:maxheight|4.0m|", "limit:maxheight|4.0m|"]);
        let x0 = shape.lanes[0].centre[0][0];
        let mut along: Vec<f64> = shape.signs.iter().map(|s| (s.0[0] - x0).abs()).collect();
        along.sort_by(f64::total_cmp);
        assert!(
            (along[0] - 71.0).abs() < 3.0 && (along[1] - 139.0).abs() < 3.0,
            "{along:?}"
        );
    }

    #[test]
    fn a_sign_on_the_road_stands_beside_it_by_the_traffic_it_faces() {
        let mut store = Store::new();
        let node = |lon: f64, lat: f64, t: &[(&str, &str)]| Node {
            lon,
            lat,
            tags: tags(t),
        };
        store.set_node(1, node(0.0, 51.0, &[]));
        store.set_node(
            2,
            node(0.001, 51.0, &[("traffic_sign", "GB:616"), ("direction", "backward")]),
        );
        store.set_node(
            3,
            node(0.002, 51.0, &[("traffic_sign", "GB:670[30]"), ("direction", "forward")]),
        );
        store.set_node(4, node(0.003, 51.0, &[]));
        store.set_way(
            10,
            Way {
                nodes: vec![1, 2, 3, 4],
                tags: tags(&[("highway", "service")]),
            },
        );
        store.set_drive_side(10, crate::tags::lanes::DriveSide::Left);
        let mut roads = Roads::new();
        let dirty = store.take_dirty();
        let changes = roads.update(&store, &dirty);
        let shape = roads.shape(changes.added[0]).unwrap();
        assert_eq!(shape.signs.len(), 2);
        let centre = shape.lanes[0].centre[0][1];
        // running east, keeping left: the forward traffic's sign on the north side, the backward one's on the south
        let by = |code: &str| shape.signs.iter().find(|s| s.1.label.text.starts_with(code)).unwrap();
        let (south, north) = (by("GB:616|"), by("GB:670|30"));
        // each facing the traffic it is for, coming from the west (forward) or the east
        assert!(
            (north.1.facing.unwrap().sin() + 1.0).abs() < 0.01,
            "{:?}",
            north.1.facing
        );
        assert!(
            (south.1.facing.unwrap().sin() - 1.0).abs() < 0.01,
            "{:?}",
            south.1.facing
        );
        assert_eq!((south.1.node, north.1.node), (Some(2), Some(3)));
        // each level with its node, 70 m and 140 m along
        let along = |s: &(Point, crate::signs::Sign)| (s.0[0] - shape.lanes[0].centre[0][0]).abs();
        let (a, b) = (along(south), along(north));
        assert!((a - 70.0).abs() < 2.0 || (a - 140.0).abs() < 2.0, "{a}");
        assert!((a - b).abs() > 60.0, "{a} {b}");
        assert!(
            south.0[1] < centre && north.0[1] > centre,
            "{:?} {:?} {centre}",
            south.0,
            north.0
        );
    }

    #[test]
    fn the_roadside_lies_outside_the_lanes_with_its_lines() {
        let mut store = Store::new();
        let node = |lon: f64, lat: f64| Node {
            lon,
            lat,
            tags: Tags::new(),
        };
        store.set_node(1, node(0.0, 51.0));
        store.set_node(2, node(0.002, 51.0));
        // running east, keeping left: a cycle lane and a pavement on the left (north), double yellow lines and a
        // pavement on the right
        store.set_way(
            10,
            Way {
                nodes: vec![1, 2],
                tags: tags(&[
                    ("highway", "residential"),
                    ("width", "9"),
                    ("cycleway:left", "lane"),
                    ("sidewalk", "both"),
                    ("parking:right:restriction", "no_parking"),
                ]),
            },
        );
        let mut roads = Roads::new();
        let dirty = store.take_dirty();
        let changes = roads.update(&store, &dirty);
        let shape = roads.shape(changes.added[0]).unwrap();
        let lines = &shape.lanes[0];
        assert_eq!((lines.sides[0].len(), lines.sides[1].len()), (2, 1));
        // the lanes share what the cycle lane leaves of the width: 7.5 m
        let section = &shape.sections[0];
        assert!((section.layout.total - 7.5).abs() < 1e-9);
        // the left pavement's outer line is the lanes' half, the cycle lane and the pavement north of the middle
        let north = lines.sides[0][1][0][1] - lines.centre[0][1];
        assert!((north - (3.75 + 1.5 + 2.0)).abs() < 0.05, "{north}");
        // paint: the cycle lane's line at the lanes' edge, the kerb beyond it; two yellow lines inside the right kerb
        let [left, right] = &shape.roadside[0];
        assert!(!left[0].is_empty() && !left[1].is_empty());
        let yellow = right[0].iter().filter(|s| s.colour == [0xf2, 0xc5, 0x00, 255]).count();
        assert_eq!(yellow, 2);
        assert!(right[0].iter().all(|s| s.offset <= 0.0));
    }
}
