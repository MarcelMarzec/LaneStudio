//! Junction geometry (plan step 3c): where each road stops at a junction (its mouth), the junction's surface, the
//! stop lines and one connector per lane movement, all solved for the whole junction region at once, so a junction of
//! several OSM nodes is one surface and its connectors run from the approach's stop line to the exit across all of
//! it, never a short curve between nodes a few metres apart.
//!
//! - **Mouths.** Each arm's kerbs run out as straight lines from its node; an arm stops where no other arm's kerbs
//!   cross its own any more, plus a corner of [`KERB_RADIUS_M`], and never past [`MOUTH_SHARE`] of the way to the
//!   next junction.
//! - **The surface** joins the arms' mouths in turn round the junction, each corner rounded where the kerbs meet.
//! - **Stop lines** run square across each approach's own lanes at its mouth.
//! - **Connectors**: each lane movement is a curve from the approach lane's place on its stop line to the exit
//!   lane's place on its mouth, leaving and arriving along the roads. Where the two directions meet ahead of both
//!   ends the curve is straights either side of the widest circular arc that fits the corner (its heading turns one
//!   way only, so it never loops or hooks); otherwise its handles are a third of the distance between its ends. The approach's lanes for an exit go to its lanes in order, so
//!   connectors from one approach never cross; where a tight corner still swings one across another, the fewest of
//!   the two are redrawn as plain curves (handles a third of the way between their ends) to part them.
//!
//! Lanes across a road are spread evenly over its width, the way line as its middle; the fit's offsets come later.

use std::collections::{HashMap, HashSet};

use crate::geo::EARTH_RADIUS_M;
use crate::movements::{ArmEnd, Junction, Link};
use crate::regions::{Arm, Regions, junction_arms, walk};
use crate::roads::way_width;
use crate::store::{Id, Store};
use crate::tags::lanes::DriveSide;
use crate::tags::profile::Profile;

/// how far before the last road inside a junction a lane starts moving across to its exit lane, in metres
const LEAVE_M: f64 = 10.0;
/// The radius of a junction's kerbs where they turn the corner, in metres
pub const KERB_RADIUS_M: f64 = 4.0;
/// The most of an arm's way to the next junction its mouth may take
pub const MOUTH_SHARE: f64 = 0.45;
/// How far along an arm another arm's kerbs are looked for, in metres
const REACH_M: f64 = 80.0;
/// How far a connector's guide may be straightened, in metres: jogs smaller than this are driven straight through
const SIMPLIFY_M: f64 = 1.0;

type P = [f64; 2];
/// A mouth: its left and right kerb points looking out, its middle and the arm's direction there
type Mouth = (P, P, P, P);

fn sub(a: P, b: P) -> P {
    [a[0] - b[0], a[1] - b[1]]
}
fn add(a: P, b: P) -> P {
    [a[0] + b[0], a[1] + b[1]]
}
fn mul(a: P, k: f64) -> P {
    [a[0] * k, a[1] * k]
}
fn cross(a: P, b: P) -> f64 {
    a[0] * b[1] - a[1] * b[0]
}
fn length(a: P) -> f64 {
    crate::hypot(a[0], a[1])
}
fn left(u: P) -> P {
    [-u[1], u[0]]
}
fn dot(a: P, b: P) -> f64 {
    a[0] * b[0] + a[1] * b[1]
}
fn unit(a: P) -> P {
    let l = length(a);
    if l > 0.0 { mul(a, 1.0 / l) } else { [0.0, 0.0] }
}

/// Where rays `a + t·u` and `b + s·v` meet: (t, s), or `None` when they're parallel
fn meet(a: P, u: P, b: P, v: P) -> Option<(f64, f64)> {
    let d = cross(u, v);
    if d.abs() < 1e-9 {
        return None;
    }
    let w = sub(b, a);
    Some((cross(w, v) / d, cross(w, u) / d))
}

/// One connector: from an approach lane to an exit lane, as points in longitude and latitude
#[derive(Clone, Debug, PartialEq)]
pub struct Connector {
    /// the approach's arm and lane (left to right, driving in)
    pub from: (usize, usize),
    /// the exit's arm and lane (left to right, driving out)
    pub to: (usize, usize),
    pub guessed: bool,
    /// no curve fits without folding, so it is drawn straight and wants a look
    pub flagged: bool,
    pub line: Vec<(f64, f64)>,
}

/// A junction's geometry, in longitude and latitude
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Geometry {
    /// how far along each arm its mouth is from its node, in metres
    pub mouths: Vec<f64>,
    /// a polygon round each node of the junction where roads meet
    pub surface: Vec<Vec<(f64, f64)>>,
    /// the pavement round each corner where both roads have one on that side: a band from the kerb's curve outwards
    /// ([`PAVEMENT_STEPS`] points along the kerb, then as many back along its outer edge), and whether either road's
    /// pavement width is assumed rather than tagged
    pub pavements: Vec<(Vec<(f64, f64)>, bool)>,
    /// its mini-roundabouts
    pub minis: Vec<Mini>,
    /// each approach's arm and its stop line, from its left end to its right, driving in
    pub stop_lines: Vec<(usize, [(f64, f64); 2])>,
    /// what each arm's traffic stops for, by arm ([`control`])
    pub controls: Vec<Control>,
    pub connectors: Vec<Connector>,
    /// where each lane meets the junction, at its mouth: every approach lane (`leaving` false) and exit lane, by its
    /// arm and its place from the left (driving in, or out), for the lane connector's nodes and rings
    pub lane_ends: Vec<LanePoint>,
    /// the region profile its lines are painted by: its first arm's road's
    pub profile: Option<&'static Profile>,
    /// its traffic keeps left (its first arm's road's), so a signal's head stands at a stop line's left end
    pub keep_left: bool,
}

/// A mini-roundabout at a node of a junction (wiki: Tag:highway=mini_roundabout): its circular carriageway and the
/// white disc in its middle, in longitude and latitude
#[derive(Clone, Debug, PartialEq)]
pub struct Mini {
    pub node: Id,
    pub circle: Vec<(f64, f64)>,
    pub disc: Vec<(f64, f64)>,
}

/// A mini-roundabout node's radius in metres: from `diameter=*`, else from the widest road there; `None` for any other
/// node
pub(crate) fn mini_radius(store: &Store, node: Id) -> Option<f64> {
    let tags = &store.node(node)?.tags;
    if crate::regions::tag(tags, "highway") != Some("mini_roundabout") {
        return None;
    }
    let tagged = crate::features::metres(tags, "diameter").map(|d| d / 2.0);
    let widest = store
        .ways_of(node)
        .iter()
        .filter_map(|&w| Some((w, store.way(w).filter(|w| crate::network::is_lane_road(w))?)))
        .map(|(id, w)| way_width(&w.tags, store.profile(id)))
        .fold(0.0, f64::max);
    Some(tagged.unwrap_or((widest * 0.8).clamp(5.0, 10.0)))
}

fn ring(at: P, r: f64, steps: usize) -> Vec<P> {
    (0..steps)
        .map(|i| {
            let t = i as f64 / steps as f64 * std::f64::consts::TAU;
            add(at, [r * t.cos(), r * t.sin()])
        })
        .collect()
}

/// A lane's end at a junction's edge ([`Geometry::lane_ends`])
#[derive(Clone, Debug, PartialEq)]
pub struct LanePoint {
    pub arm: usize,
    pub lane: usize,
    pub leaving: bool,
    pub point: (f64, f64),
}

/// A road across where it leaves a node, as it is drawn there: offsets from the way line in metres, left positive looking
/// out from the node
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Across {
    /// its lane edges, left to right
    pub edges: Vec<f64>,
    /// its kerbs: beyond the lanes where parking or a cycle lane lies between
    pub kerbs: [f64; 2],
    /// how far along it the junction there may reach, in metres, where the road runs on past its way's end
    pub room: Option<f64>,
}

/// How each road leaving a node lies across it, by the node, the road's way and the way's next node; `None` where it is
/// not drawn (its lanes are then taken to lie evenly either side of the way)
pub type Lie<'a> = &'a dyn Fn(&(Id, Id, Id)) -> Option<Across>;

/// An arm in metres: its node, its direction out, its half width, its path, and its lanes across
struct Shape {
    node: P,
    out: P,
    half: f64,
    /// its kerbs, its lane edges and the room it has for a mouth, as [`Across`]
    kerbs: [f64; 2],
    edges: Vec<f64>,
    room: Option<f64>,
    path: Vec<P>,
    /// the lanes across from its left kerb to its right, looking out: (arriving lane in driving order, or leaving)
    slots: Vec<Slot>,
    /// its lanes are used both ways, and are its only lanes ([`ArmEnd::shared`])
    shared: bool,
}

#[derive(Clone, Copy, PartialEq)]
enum Slot {
    Arriving(usize),
    Both,
    Leaving(usize),
}

impl Shape {
    /// Lays it across as it is drawn
    fn lies(&mut self, across: Option<Across>) {
        if let Some(across) = across.filter(|a| a.kerbs[0] - a.kerbs[1] > 0.1) {
            self.half = (across.kerbs[0] - across.kerbs[1]) / 2.0;
            self.kerbs = across.kerbs;
            self.edges = across.edges;
            self.room = across.room;
        }
    }

    /// The width of one of its lanes, in metres
    fn lane_width(&self) -> f64 {
        let lanes = self.slots.len().max(1) as f64;
        match (self.edges.first(), self.edges.last()) {
            (Some(l), Some(r)) if self.edges.len() == self.slots.len() + 1 => (l - r) / lanes,
            _ => 2.0 * self.half / lanes,
        }
    }

    /// The point `d` metres out along the arm and its direction there
    fn along(&self, d: f64) -> (P, P) {
        let mut walked = 0.0;
        for w in self.path.windows(2) {
            let step = length(sub(w[1], w[0]));
            if step > 0.0 && walked + step >= d {
                let u = mul(sub(w[1], w[0]), 1.0 / step);
                return (add(w[0], mul(u, d - walked)), u);
            }
            walked += step;
        }
        (add(self.node, mul(self.out, d)), self.out)
    }

    fn length(&self) -> f64 {
        self.path.windows(2).map(|w| length(sub(w[1], w[0]))).sum()
    }

    /// The middle of the arriving (or the leaving) lanes, as an offset from the way line, left positive looking out
    fn middle(&self, arriving: bool) -> f64 {
        let offsets: Vec<f64> = (0..self.slots.len())
            .filter_map(|k| match self.slots[k] {
                Slot::Arriving(_) if arriving => self.offset(self.slots[k]),
                Slot::Leaving(_) if !arriving => self.offset(self.slots[k]),
                _ => None,
            })
            .collect();
        if offsets.is_empty() {
            0.0
        } else {
            offsets.iter().sum::<f64>() / offsets.len() as f64
        }
    }

    /// The offset of a lane's middle from the way line, left positive looking out
    fn offset(&self, slot: Slot) -> Option<f64> {
        let k = match slot {
            // a shared lane arrives and leaves alike
            Slot::Arriving(i) | Slot::Leaving(i) if self.shared => Some(i).filter(|&i| i < self.slots.len()),
            _ => self.slots.iter().position(|s| *s == slot),
        }?;
        if self.edges.len() == self.slots.len() + 1 {
            return Some((self.edges[k] + self.edges[k + 1]) / 2.0);
        }
        let lane = 2.0 * self.half / self.slots.len() as f64;
        Some((self.kerbs[0] + self.kerbs[1]) / 2.0 + self.half - (k as f64 + 0.5) * lane)
    }
}

/// Where each road stops at each junction (its mouth), in metres along it from the node: by the node, the way and the
/// way's next node from it. Roads are cut back to these, so no lane line runs into a junction.
pub fn mouths(store: &Store, regions: &Regions, lie: Lie) -> HashMap<(Id, Id, Id), Stop> {
    let (arms, lanes) = (
        junction_arms(store),
        crate::regions::arms_of(store, crate::network::is_lane_road),
    );
    let nodes: HashSet<&Id> = arms.keys().chain(lanes.keys()).collect();
    let stops = nodes
        .into_iter()
        .flat_map(|n| stops_at(store, regions, &arms, &lanes, *n, lie));
    stops.collect()
}

/// Where each road stops at one node, in a junction or at a join ([`mouths`]); `arms` are the junctions' roads' and
/// `lanes` all lane roads'
pub(crate) fn stops_at(
    store: &Store,
    regions: &Regions,
    arms: &HashMap<Id, Vec<Arm>>,
    lanes: &HashMap<Id, Vec<Arm>>,
    node: Id,
    lie: Lie,
) -> Vec<((Id, Id, Id), Stop)> {
    let Some(nodes) = regions.of(node) else {
        return join_at(store, regions, lanes, node, lie).map_or(vec![], |join| join.stops);
    };
    let Some(first) = nodes.first().and_then(|n| store.node(*n)) else {
        return vec![];
    };
    let (lon0, lat0) = (first.lon, first.lat);
    let north = EARTH_RADIUS_M.to_radians();
    let east = north * lat0.to_radians().cos();
    let to_m = |id: &Id| store.node(*id).map(|n| [(n.lon - lon0) * east, (n.lat - lat0) * north]);
    let (keys, spokes) = spokes_at(store, arms, node, &to_m, lie);
    let refs: Vec<&Shape> = spokes.iter().collect();
    let reach = piece(&refs, mini_radius(store, node).unwrap_or(0.0)).0;
    let stop = |(mouth, _)| Stop {
        mouth,
        mitre: None,
        region: nodes.first().copied(),
    };
    keys.into_iter().zip(reach.into_iter().map(stop)).collect()
}

/// Where a road stops at a node
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct Stop {
    /// in metres along it from the node
    pub mouth: f64,
    /// where it runs straight on into another road: its end's right-hand normal looking out from the node, turned and
    /// lengthened to the bisector of the two, so their edges meet where the road bends there
    pub mitre: Option<P>,
    /// the junction it stops at, by its first node
    pub region: Option<Id>,
}

/// Where a road meets others at a node that is no junction of the car roads: a driveway or a parking aisle off a road,
/// or aisles among themselves
#[derive(Clone, Debug, PartialEq)]
pub struct Join {
    pub node: Id,
    pub ways: Vec<Id>,
    /// where each road stops, as [`mouths`] gives them
    pub stops: Vec<((Id, Id, Id), Stop)>,
    /// the road between them (longitude and latitude), empty where one road runs straight through
    pub surface: Vec<(f64, f64)>,
    /// its mini-roundabout
    pub mini: Option<Mini>,
}

/// a road runs straight through a join when its two sides there are within this many degrees of a straight line
const THROUGH_DEG: f64 = 20.0;

/// Every join: a road running straight through one is not cut there, so its lines go on past a driveway, and the
/// others stop at its kerb; elsewhere each road stops at a mouth, with the road surface between them, as at a junction
pub fn joins(store: &Store, regions: &Regions, lie: Lie) -> Vec<Join> {
    let arms = crate::regions::arms_of(store, crate::network::is_lane_road);
    arms.keys()
        .filter_map(|node| join_at(store, regions, &arms, *node, lie))
        .collect()
}

/// The join at a node, if there is one; `arms` are the lane roads'
pub(crate) fn join_at(
    store: &Store,
    regions: &Regions,
    arms: &HashMap<Id, Vec<Arm>>,
    node: Id,
    lie: Lie,
) -> Option<Join> {
    let here = arms.get(&node).filter(|a| a.len() >= 3 && regions.of(node).is_none())?;
    let north = EARTH_RADIUS_M.to_radians();
    let at = store.node(node)?;
    let (lon0, lat0) = (at.lon, at.lat);
    let east = north * lat0.to_radians().cos();
    let to_m = |id: &Id| store.node(*id).map(|n| [(n.lon - lon0) * east, (n.lat - lat0) * north]);
    let (keys, spokes) = spokes_at(store, arms, node, &to_m, lie);
    if spokes.len() != here.len() {
        return None;
    }
    let car = |k: &usize| store.way(keys[*k].1).is_some_and(crate::regions::is_junction_road);
    let passing = |k: &usize| keys.iter().filter(|key| key.1 == keys[*k].1).count() == 2;
    let pick = |test: &dyn Fn(&usize) -> bool| -> Vec<usize> { (0..keys.len()).filter(|k| test(k)).collect() };
    let through = Some(pick(&car))
        .filter(|t| t.len() == 2)
        .unwrap_or_else(|| pick(&passing));
    let straight = match through[..] {
        [a, b] => dot(spokes[a].out, spokes[b].out) < -THROUGH_DEG.to_radians().cos(),
        _ => false,
    };
    let mini = mini_radius(store, node);
    let disc = self::mini(store, node, &spokes.iter().collect::<Vec<_>>());
    let (stops, surface) = if straight && mini.is_none() {
        let a = through[0];
        let right = |p: P| [p[1], -p[0]];
        let stop = |k: usize| {
            if through.contains(&k) {
                let other = through[usize::from(through[0] == k)];
                let own = right(spokes[k].out);
                let bisector = unit(sub(own, right(spokes[other].out)));
                let longer = 1.0 / dot(bisector, own);
                let mitre = Some([bisector[0] * longer, bisector[1] * longer]);
                return Stop {
                    mitre,
                    ..Stop::default()
                };
            }
            // to the road's kerb, by the nearer of its own two sides
            let cos = dot(spokes[k].out, spokes[a].out).abs();
            let sin = (1.0 - cos * cos).max(0.0).sqrt().max(0.3);
            // (how far the road's kerb is on this one's side of it)
            let half = through
                .iter()
                .map(|&t| {
                    let [l, r] = spokes[t].kerbs;
                    if cross(spokes[t].out, spokes[k].out) > 0.0 {
                        l
                    } else {
                        -r
                    }
                })
                .fold(0.0, f64::max);
            let mouth = ((half - spokes[k].half * cos) / sin).clamp(0.0, (spokes[k].length() / 2.0).max(1.0));
            Stop {
                mouth,
                ..Stop::default()
            }
        };
        ((0..keys.len()).map(stop).collect::<Vec<Stop>>(), vec![])
    } else {
        let refs: Vec<&Shape> = spokes.iter().collect();
        let (reach, surface, _) = piece(&refs, mini.unwrap_or(0.0));
        let stops = reach.into_iter().map(|(mouth, _)| Stop {
            mouth,
            ..Stop::default()
        });
        (stops.collect(), surface)
    };
    let mut ways: Vec<Id> = keys.iter().map(|key| key.1).collect();
    ways.sort_unstable();
    ways.dedup();
    Some(Join {
        node,
        ways,
        mini: disc,
        stops: keys.into_iter().zip(stops).collect(),
        surface: surface
            .into_iter()
            .map(|p| (lon0 + p[0] / east, lat0 + p[1] / north))
            .collect(),
    })
}

/// The middle of the roads meeting at a node, from the node: nearest the middle of every carriageway, so where
/// `placement` moves them off their ways it moves too
fn heart(spokes: &[&Shape]) -> P {
    // (least squares over the spokes' middles, held to the node where they say nothing: along a straight road)
    let (mut xx, mut xy, mut yy, mut x, mut y) = (0.05, 0.0, 0.05, 0.0, 0.0);
    for s in spokes {
        let n = left(s.out);
        let off = (s.kerbs[0] + s.kerbs[1]) / 2.0;
        xx += n[0] * n[0];
        xy += n[0] * n[1];
        yy += n[1] * n[1];
        x += n[0] * off;
        y += n[1] * off;
    }
    let det = xx * yy - xy * xy;
    [(yy * x - xy * y) / det, (xx * y - xy * x) / det]
}

/// The mini-roundabout at a node, if it is one, in the middle of the roads meeting there
fn mini(store: &Store, node: Id, spokes: &[&Shape]) -> Option<Mini> {
    let r = mini_radius(store, node)?;
    let heart = heart(spokes);
    let at = store.node(node)?;
    let north = EARTH_RADIUS_M.to_radians();
    let east = north * at.lat.to_radians().cos();
    let round = |r: f64, steps: usize| -> Vec<(f64, f64)> {
        ring(heart, r, steps)
            .into_iter()
            .map(|p| (at.lon + p[0] / east, at.lat + p[1] / north))
            .collect()
    };
    Some(Mini {
        node,
        circle: round(r, 40),
        disc: round((r * 0.35).clamp(1.0, 4.0), 24),
    })
}

/// A join's surface and mini-roundabout as a junction's geometry, with no lines or lanes through it; `None` where it
/// has neither
pub fn join_geometry(join: &Join) -> Option<Geometry> {
    let minis: Vec<Mini> = join.mini.clone().into_iter().collect();
    if join.surface.is_empty() && minis.is_empty() {
        return None;
    }
    Some(Geometry {
        surface: vec![join.surface.clone()],
        minis,
        ..Geometry::default()
    })
}

/// Every road leaving a node (its spokes), each keyed by the node, its way and the way's next node from it
type Spokes = (Vec<(Id, Id, Id)>, Vec<Shape>);
fn spokes_at(
    store: &Store,
    arms: &HashMap<Id, Vec<Arm>>,
    node: Id,
    to_m: &dyn Fn(&Id) -> Option<P>,
    lie: Lie,
) -> Spokes {
    let mut keys = vec![];
    let mut spokes = vec![];
    for arm in arms.get(&node).into_iter().flatten() {
        let path = walk(store, arms, arm).nodes;
        if let (Some(&next), Some(mut spoke)) = (path.get(1), link_shape(store, arm.way, &path, to_m)) {
            spoke.lies(lie(&(node, arm.way, next)));
            keys.push((node, arm.way, next));
            spokes.push(spoke);
        }
    }
    (keys, spokes)
}

/// Solves a junction's geometry
pub fn geometry(store: &Store, junction: &Junction) -> Option<Geometry> {
    geometry_with(store, &junction_arms(store), junction, &|_| None)
}

/// Solves a junction's geometry with its lanes where the roads lay them (as `placement` and the fit do)
pub fn geometry_on(store: &Store, roads: &crate::roads::Roads, junction: &Junction) -> Option<Geometry> {
    geometry_with(store, &junction_arms(store), junction, &|k| roads.across(k))
}

/// Solves a junction's geometry with every node's arms (`junction_arms`), read once for all the junctions solved
pub(crate) fn geometry_with(
    store: &Store,
    all_arms: &HashMap<Id, Vec<Arm>>,
    junction: &Junction,
    lie: Lie,
) -> Option<Geometry> {
    let first = store.node(*junction.nodes.first()?)?;
    let origin = (first.lon, first.lat);
    let north = EARTH_RADIUS_M.to_radians();
    let east = north * origin.1.to_radians().cos();
    let to_m = |id: &Id| {
        store
            .node(*id)
            .map(|n| [(n.lon - origin.0) * east, (n.lat - origin.1) * north])
    };
    let to_ll = |p: P| (origin.0 + p[0] / east, origin.1 + p[1] / north);

    let shapes: Vec<Shape> = junction
        .arms
        .iter()
        .map(|arm| shape(store, arm, &to_m, lie))
        .collect::<Option<_>>()?;

    // each node of the junction on its own: every road leaving it (spokes: the arms, and the roads inside the
    // junction), where each stops and the surface between them, as `mouths` works them out for the roads
    let n = shapes.len();
    let mut mouths = vec![0.0; n];
    let mut ends: Vec<Mouth> = vec![([0.0; 2], [0.0; 2], [0.0; 2], [1.0, 0.0]); n];
    let mut surface: Vec<Vec<P>> = vec![];
    let mut pavements: Vec<(Vec<P>, bool)> = vec![];
    let mut minis = vec![];
    for &node in &junction.nodes {
        let (keys, spokes) = spokes_at(store, all_arms, node, &to_m, lie);
        let refs: Vec<&Shape> = spokes.iter().collect();
        minis.extend(mini(store, node, &refs));
        let (reach, polygon, corners) = piece(&refs, mini_radius(store, node).unwrap_or(0.0));
        // round each corner where both roads have a pavement on that side (a's left looking out, b's right)
        for (a, b, curve, outs) in corners {
            let (wa, wb) = (
                pavement_width(store, keys[a], true),
                pavement_width(store, keys[b], false),
            );
            if wa.0 > 0.0 && wb.0 > 0.0 {
                let ring = pavement_corner(curve, outs, wa.0, wb.0);
                pavements.push((ring, wa.1 || wb.1));
            }
        }
        for (a, arm) in junction.arms.iter().enumerate().filter(|(_, arm)| arm.node == node) {
            let key = (node, arm.way, arm.path.get(1).copied().unwrap_or(node));
            if let Some(k) = keys.iter().position(|x| *x == key) {
                mouths[a] = reach[k].0;
                ends[a] = reach[k].1;
            }
        }
        if polygon.len() > 2 {
            surface.push(polygon);
        }
    }

    // stop lines across each approach's own lanes, and connectors
    let mut stop_lines = vec![];
    let mut connectors = vec![];
    for approach in &junction.approaches {
        let mut routes: HashMap<usize, Vec<(P, bool)>> = HashMap::new();
        let a = approach.arm;
        let (p, l) = (ends[a].2, left(ends[a].3));
        let lanes = approach.lanes.len();
        let lane_w = shapes[a].lane_width();
        let offsets: Vec<f64> = (0..lanes).filter_map(|i| shapes[a].offset(Slot::Arriving(i))).collect();
        // (a road of one shared lane has no stop line of its own)
        if offsets.len() == lanes && lanes > 0 && !shapes[a].shared {
            // driving in, the left end is the first lane's left edge; lanes a per-lane tag frees of the line
            // (`stop:lanes=…|no`, `traffic_signals:lanes=…|continuous_green`, proposed) break it
            let lined = lane_controls(store, &junction.arms[a], lanes).unwrap_or_else(|| vec![true; lanes]);
            let edge = |o: f64, outward: f64| to_ll(add(p, mul(l, o + outward)));
            let toward = if offsets[lanes - 1] > offsets[0] { 1.0 } else { -1.0 };
            let mut k = 0;
            while k < lanes {
                if !lined[k] {
                    k += 1;
                    continue;
                }
                let start = k;
                while k + 1 < lanes && lined[k + 1] {
                    k += 1;
                }
                stop_lines.push((
                    a,
                    [
                        edge(offsets[start], -toward * lane_w / 2.0),
                        edge(offsets[k], toward * lane_w / 2.0),
                    ],
                ));
                k += 1;
            }
        }
        // each lane into its exit lane; lanes merging into one end side by side across it, in their order, so they
        // never cross
        let mut drawn: Vec<(Connector, Vec<P>)> = vec![];
        let mut held: Vec<(Vec<P>, bool)> = vec![];
        for p in &approach.pairs {
            let (i, e, j) = (p.lane, p.exit, p.to);
            let exit_w = shapes[e].lane_width();
            let (Some(oi), Some(oj)) = (shapes[a].offset(Slot::Arriving(i)), shapes[e].offset(Slot::Leaving(j))) else {
                continue;
            };
            let sharing: Vec<usize> = approach
                .pairs
                .iter()
                .filter(|q| q.exit == e && q.to == j)
                .map(|q| q.lane)
                .collect();
            let rank = sharing.iter().position(|&x| x == i).unwrap_or(0) as f64;
            let oj = oj - (rank - (sharing.len() - 1) as f64 / 2.0) * exit_w * 0.6 / sharing.len() as f64;
            let route = routes.entry(e).or_insert_with(|| route(junction, (a, e), &to_m));
            let ends_at = (
                Lane {
                    offset: -oi,
                    centre: -shapes[a].middle(true),
                },
                Lane {
                    offset: oj,
                    centre: shapes[e].middle(false),
                },
            );
            let draw = |held: bool| {
                let guide = guide(&shapes[a], mouths[a], route, &shapes[e], mouths[e], ends_at, held);
                let mut line = fillet(&simplify(&guide, SIMPLIFY_M));
                // a curve that would still fold is flagged and drawn straight across, never as a loop or a hook
                let flagged = folds(&line);
                if flagged && let (Some(&first), Some(&last)) = (line.first(), line.last()) {
                    line = straight(first, last);
                }
                (line, flagged)
            };
            let (line, flagged) = draw(false);
            held.push(draw(true));
            drawn.push((
                Connector {
                    from: (a, i),
                    to: (e, j),
                    guessed: p.guessed,
                    flagged,
                    line: vec![],
                },
                line,
            ));
        }
        hold_apart(&mut drawn, &held);
        untangle(&mut drawn, mul(ends[a].3, -1.0), &ends);
        connectors.extend(drawn.into_iter().map(|(mut c, line)| {
            c.line = line.into_iter().map(to_ll).collect();
            c
        }));
    }
    let mut lane_ends = vec![];
    for (a, arm) in junction.arms.iter().enumerate() {
        let (p, l) = (ends[a].2, left(ends[a].3));
        let slots = (0..arm.approach.len())
            .map(|i| (i, false, Slot::Arriving(i)))
            .chain((0..arm.exit_lanes).map(|j| (j, true, Slot::Leaving(j))));
        for (lane, leaving, slot) in slots {
            if let Some(o) = shapes[a].offset(slot) {
                lane_ends.push(LanePoint {
                    arm: a,
                    lane,
                    leaving,
                    point: to_ll(add(p, mul(l, o))),
                });
            }
        }
    }
    Some(Geometry {
        lane_ends,
        profile: junction.arms.first().and_then(|arm| store.profile(arm.way)),
        keep_left: junction
            .arms
            .first()
            .is_some_and(|arm| store.drive_side(arm.way) == DriveSide::Left),
        mouths,
        surface: surface
            .into_iter()
            .map(|ring| ring.into_iter().map(to_ll).collect())
            .collect(),
        pavements: pavements
            .into_iter()
            .map(|(ring, assumed)| (ring.into_iter().map(to_ll).collect(), assumed))
            .collect(),
        minis,
        stop_lines,
        controls: (0..junction.arms.len()).map(|a| control(store, junction, a)).collect(),
        connectors,
    })
}

/// A corner of a node's surface: the spoke on its right (looking out, its left kerb), the spoke on its left (its right
/// kerb), the curve's start, control point and end, and the two spokes' directions out at their mouths
type Corner = (usize, usize, [P; 3], [P; 2]);

/// One node of a junction: where each of its spokes stops (past every crossing of another spoke's kerbs, and a corner,
/// at least `least` out, never past [`MOUTH_SHARE`] of its length) with its mouth's kerb points (left and right, looking
/// out), its middle and its direction there; and the surface joining the mouths in turn round the node, each corner
/// rounded
fn piece(spokes: &[&Shape], least: f64) -> (Vec<(f64, Mouth)>, Vec<P>, Vec<Corner>) {
    let n = spokes.len();
    let kerbs = |s: &Shape| {
        [
            add(s.node, mul(left(s.out), s.kerbs[0])),
            add(s.node, mul(left(s.out), s.kerbs[1])),
        ]
    };
    let mut out = vec![];
    for a in 0..n {
        let sa = spokes[a];
        let mut reach: f64 = 0.0;
        for (b, sb) in spokes.iter().enumerate() {
            if b == a {
                continue;
            }
            for ka in kerbs(sa) {
                for kb in kerbs(sb) {
                    if let Some((t, s)) = meet(ka, sa.out, kb, sb.out)
                        && (0.0..=REACH_M).contains(&t)
                        && s >= 0.0
                    {
                        reach = reach.max(t);
                    }
                }
            }
        }
        let room = sa.room.unwrap_or(sa.length() * MOUTH_SHARE);
        let mouth = if n > 1 {
            (reach + KERB_RADIUS_M).max(sa.half + 1.0).max(least)
        } else {
            0.0
        }
        .min(room.max(1.0));
        let (p, u) = sa.along(mouth);
        let l = left(u);
        out.push((mouth, (add(p, mul(l, sa.kerbs[0])), add(p, mul(l, sa.kerbs[1])), p, u)));
    }
    if n < 2 {
        return (out, vec![], vec![]);
    }
    let mut corners = vec![];
    let mut order: Vec<usize> = (0..n).collect();
    order.sort_by(|&x, &y| {
        let (ax, ay) = (spokes[x].out, spokes[y].out);
        ax[1].atan2(ax[0]).total_cmp(&ay[1].atan2(ay[0]))
    });
    let mut surface: Vec<P> = vec![];
    for (i, &a) in order.iter().enumerate() {
        let b = order[(i + 1) % n];
        let (left_a, right_a, _, ua) = out[a].1;
        let (_, right_b, _, ub) = out[b].1;
        surface.push(right_a);
        surface.push(left_a);
        // from a's left kerb round to b's right kerb
        let corner = meet(left_a, mul(ua, -1.0), right_b, mul(ub, -1.0))
            .filter(|(t, s)| *t > 0.0 && *s > 0.0)
            .map(|(t, _)| {
                let c = sub(left_a, mul(ua, t));
                // (two roads side by side: their kerbs would only meet far on past the node, over the road they came
                // from)
                let past = |u: P| dot(sub(c, spokes[a].node), u) < -KERB_RADIUS_M;
                if past(ua) && past(ub) {
                    let d = sub(right_b, left_a);
                    let on = crate::hypot(d[0], d[1]) / 2.0;
                    mul(add(sub(left_a, mul(ua, on)), sub(right_b, mul(ub, on))), 0.5)
                } else {
                    c
                }
            });
        if let Some(c) = corner {
            corners.push((a, b, [left_a, c, right_b], [ua, ub]));
            for k in 1..8 {
                let t = k as f64 / 8.0;
                surface.push(add(
                    add(mul(left_a, (1.0 - t) * (1.0 - t)), mul(c, 2.0 * t * (1.0 - t))),
                    mul(right_b, t * t),
                ));
            }
        }
    }
    (out, surface, corners)
}

/// How many points a pavement corner's kerb has
pub const PAVEMENT_STEPS: usize = 9;

/// The pavement's width on one side of a spoke looking out from the node (`left` or right), from its way's roadside:
/// the pavements beyond its kerb (`sidewalk:<side>`, wiki: Key:sidewalk), 0 where it has none or is not known; and
/// whether that width is assumed
fn pavement_width(store: &Store, (node, way, next): (Id, Id, Id), left: bool) -> (f64, bool) {
    let Some(w) = store.way(way) else { return (0.0, false) };
    let forward = w.nodes.windows(2).any(|p| p[0] == node && p[1] == next);
    // looking out along the way, its left is the way's left
    let side = usize::from(left != forward);
    let roadside = crate::roadside::roadside(
        &w.tags,
        store.drive_side(way),
        crate::tags::lanes::lane_oneway(&w.tags),
        crate::roadside::LaneKinds::default(),
    );
    let pavement: Vec<_> = roadside.strips[side]
        .iter()
        .filter(|s| !crate::paint::before_kerb(s))
        .take_while(|s| s.kind == crate::roadside::StripKind::Sidewalk)
        .collect();
    (
        pavement.iter().map(|s| s.width).sum(),
        pavement.iter().any(|s| s.assumed),
    )
}

/// A pavement corner: the kerb's curve from `p0` by `c` to `p2`, then its outer edge back: the two roads' pavement
/// edges (`w0` and `w2` out from their kerbs, along `ua` and `ub` out) rounded into each other the same way, so the
/// band never folds over itself however tight the corner
fn pavement_corner([p0, c, p2]: [P; 3], [ua, ub]: [P; 2], w0: f64, w2: f64) -> Vec<P> {
    let (q0, q2) = (add(p0, mul(left(ua), w0)), sub(p2, mul(left(ub), w2)));
    let control = meet(q0, mul(ua, -1.0), q2, mul(ub, -1.0))
        .filter(|(t, s)| *t > 0.0 && *s > 0.0)
        .map_or(mul(add(q0, q2), 0.5), |(t, _)| sub(q0, mul(ua, t)));
    let curve = |a: P, k: P, b: P, t: f64| {
        add(
            add(mul(a, (1.0 - t) * (1.0 - t)), mul(k, 2.0 * t * (1.0 - t))),
            mul(b, t * t),
        )
    };
    let steps = |a: P, k: P, b: P| -> Vec<P> {
        (0..PAVEMENT_STEPS)
            .map(|i| curve(a, k, b, i as f64 / (PAVEMENT_STEPS - 1) as f64))
            .collect()
    };
    let mut ring = steps(p0, c, p2);
    ring.extend(steps(q2, control, q0));
    ring
}

/// A road inside a junction as a spoke of the node it leaves: along its nodes, as wide as its way
fn link_shape(store: &Store, way: Id, nodes: &[Id], to_m: &dyn Fn(&Id) -> Option<P>) -> Option<Shape> {
    let path: Vec<P> = nodes.iter().map(to_m).collect::<Option<_>>()?;
    let node = *path.first()?;
    let next = path.iter().find(|p| length(sub(**p, node)) > 1e-6)?;
    let half = way_width(&store.way(way)?.tags, store.profile(way)) / 2.0;
    Some(Shape {
        node,
        out: unit(sub(*next, node)),
        half,
        kerbs: [half, -half],
        edges: vec![],
        room: None,
        path,
        slots: vec![Slot::Both],
        shared: false,
    })
}

/// The way through a junction from arm `a` to arm `e`, along the roads inside it: as the router drives it
/// ([`Junction::driven`]), else the shortest way they may be driven; as points in metres, each with whether the road
/// from it on is one-way; just the node where they are the same node or no road leads there
fn route(junction: &Junction, (a, e): (usize, usize), to_m: &dyn Fn(&Id) -> Option<P>) -> Vec<(P, bool)> {
    let (from, to) = (junction.arms[a].node, junction.arms[e].node);
    if let Some(line) = junction.driven.get(&(a, e)).and_then(|nodes| {
        let last = nodes.last().and_then(to_m)?;
        let mut line: Vec<(P, bool)> = nodes
            .windows(2)
            .map(|w| {
                let along = |l: &&Link| l.nodes.windows(2).any(|p| p == w);
                Some((
                    to_m(&w[0])?,
                    junction.links.iter().find(along).is_some_and(|l| l.one_way),
                ))
            })
            .collect::<Option<_>>()?;
        let one_way = line.last().is_some_and(|p| p.1);
        line.push((last, one_way));
        Some(line)
    }) {
        return line;
    }
    let only = || to_m(&from).map(|p| vec![(p, false)]).unwrap_or_default();
    if from == to {
        return only();
    }
    let length_of = |l: &Link| {
        let points: Vec<P> = l.nodes.iter().filter_map(to_m).collect();
        points.windows(2).map(|w| length(sub(w[1], w[0]))).sum::<f64>()
    };
    // Dijkstra over the junction's few links
    let mut best: HashMap<Id, (f64, Option<usize>)> = HashMap::from([(from, (0.0, None))]);
    let mut open = vec![from];
    while let Some(i) = (0..open.len()).min_by(|&x, &y| best[&open[x]].0.total_cmp(&best[&open[y]].0)) {
        let u = open.swap_remove(i);
        if u == to {
            break;
        }
        let here = best[&u].0;
        for (k, link) in junction.links.iter().enumerate().filter(|(_, l)| l.from == u) {
            let d = here + length_of(link);
            if best.get(&link.to).is_none_or(|b| d < b.0) {
                best.insert(link.to, (d, Some(k)));
                open.push(link.to);
            }
        }
    }
    let mut chain = vec![];
    let mut at = to;
    while let Some(&(_, Some(k))) = best.get(&at) {
        chain.push(k);
        at = junction.links[k].from;
        if chain.len() > junction.links.len() {
            break;
        }
    }
    if at != from || chain.is_empty() {
        return only();
    }
    chain.reverse();
    let mut points: Vec<(P, bool)> = vec![];
    for k in chain {
        let link = &junction.links[k];
        let nodes = if points.is_empty() {
            &link.nodes[..]
        } else {
            &link.nodes[1..]
        };
        if let Some(last) = points.last_mut() {
            *last = (last.0, link.one_way);
        }
        points.extend(nodes.iter().filter_map(to_m).map(|p| (p, link.one_way)));
    }
    points
}

/// The points of an arm from its node out to `d` metres along it
fn out_to(shape: &Shape, d: f64) -> Vec<P> {
    let mut points = vec![shape.node];
    let mut walked = 0.0;
    for w in shape.path.windows(2) {
        let step = length(sub(w[1], w[0]));
        if walked + step >= d {
            break;
        }
        walked += step;
        points.push(w[1]);
    }
    points.push(shape.along(d).0);
    points
}

/// A lane at one end of a movement: its offset to the left of the way line, driving, and the middle of its direction's
/// lanes
#[derive(Clone, Copy)]
struct Lane {
    offset: f64,
    centre: f64,
}

/// A movement's guide: the approach from its mouth in to its node, the way through the junction and the exit from its
/// node out to its mouth, each piece moved sideways to the lane (`from` and `to` metres to the left, driving): the
/// shift going from the approach lane's to the exit lane's along the way, and on a one-way road inside the junction
/// by the lane's place among its direction's lanes, either side of its middle; at a corner along its bisector.
fn guide(
    approach: &Shape,
    mouth_a: f64,
    route: &[(P, bool)],
    exit: &Shape,
    mouth_e: f64,
    (from, to): (Lane, Lane),
    held: bool,
) -> Vec<P> {
    // the base line, and whether each point is inside the junction on a one-way road
    let mut base: Vec<P> = out_to(approach, mouth_a);
    base.reverse();
    let mut one_way: Vec<bool> = vec![false; base.len()];
    let mut within: Vec<bool> = vec![false; base.len()];
    let inner = route.len().saturating_sub(1);
    for (k, w) in route.windows(2).enumerate() {
        base.push(w[1].0);
        // (a point between two one-way pieces, or a one-way piece and the next node inside)
        one_way.push(k + 1 < inner && w[0].1 && route[k + 1].1);
        within.push(k < inner);
    }
    let along_exit = out_to(exit, mouth_e);
    for p in along_exit.into_iter().skip(1) {
        base.push(p);
        one_way.push(false);
        within.push(false);
    }
    // leave out pieces of no length
    let mut points: Vec<P> = vec![base[0]];
    let mut inside: Vec<bool> = vec![one_way[0]];
    let mut on_inner: Vec<bool> = vec![within[0]];
    for (k, p) in base.iter().enumerate().skip(1) {
        if length(sub(*p, *points.last().unwrap())) > 1e-6 {
            points.push(*p);
            inside.push(one_way[k]);
            on_inner.push(within[k]);
        }
    }
    if points.len() < 2 {
        return points;
    }
    let n = points.len();
    // each point's shift to the left: from the approach lane's to the exit lane's in proportion to the way along, so
    // the lane moves across gradually, and on a one-way road inside the junction by its place among its direction's
    // lanes, either side of the road's middle
    let mut walked = vec![0.0];
    for k in 1..n {
        walked.push(walked[k - 1] + length(sub(points[k], points[k - 1])));
    }
    let total = walked[n - 1].max(1e-9);
    // round a ring (or any one-way road inside the junction) each lane keeps its place, as lanes from one approach
    // must to never cross, and moves across to its exit lane only as it leaves
    let ring = (0..n)
        .rev()
        .find(|&k| inside[k])
        .map_or(0.0, |k| (walked[k] - LEAVE_M).max(0.0));
    let through = (0..n)
        .rev()
        .find(|&k| held && on_inner[k])
        .map_or(0.0, |k| (walked[k] - LEAVE_M).max(0.0));
    let hold = ring.max(through);
    let shift = |k: usize| {
        let t = ((walked[k] - hold) / (total - hold).max(1e-9)).clamp(0.0, 1.0);
        let offset = from.offset + (to.offset - from.offset) * t;
        if inside[k] {
            offset - (from.centre + (to.centre - from.centre) * t)
        } else {
            offset
        }
    };
    let dir = |k: usize| unit(sub(points[k + 1], points[k]));
    let mut out = vec![add(points[0], mul(left(dir(0)), shift(0)))];
    for (k, p) in points.iter().enumerate().take(n - 1).skip(1) {
        // along the corner's bisector, as far as keeps the shift from both pieces (a mitre, at most twice the shift)
        let (u, v) = (dir(k - 1), dir(k));
        let normal = unit(add(left(u), left(v)));
        let cos = dot(normal, left(u)).max(0.5);
        out.push(add(*p, mul(normal, shift(k) / cos)));
    }
    out.push(add(points[n - 1], mul(left(dir(n - 2)), shift(n - 1))));
    // a corner moved past the line's end (or before its start) by the shift would make it hook back: leave it out
    let (first, last) = (dir(0), dir(n - 2));
    while out.len() > 2 && dot(sub(out[1], out[0]), first) <= 0.1 * length(sub(out[1], out[0])) {
        out.remove(1);
    }
    while out.len() > 2 && {
        let k = out.len();
        dot(sub(out[k - 1], out[k - 2]), last) <= 0.1 * length(sub(out[k - 1], out[k - 2]))
    } {
        out.remove(out.len() - 2);
    }
    out
}

/// How far back along an approach a node's per-lane line tags are read, in metres
pub(crate) const CONTROL_REACH_M: f64 = 30.0;

/// What an approach's traffic stops for, and so which line is painted across it
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Control {
    /// nothing tagged: its line is drawn as a guide, not paint
    Unknown,
    Signals,
    Stop,
    GiveWay,
}

/// A road class's rank for `stop=minor`: motorway highest, a link as its road
pub(crate) fn highway_rank(highway: &str) -> usize {
    const ORDER: &[&str] = &[
        "service",
        "living_street",
        "residential",
        "unclassified",
        "tertiary",
        "secondary",
        "primary",
        "trunk",
        "motorway",
    ];
    let class = highway.trim_end_matches("_link");
    ORDER.iter().position(|h| *h == class).map_or(0, |i| i + 1)
}

/// What arm `a`'s traffic stops for, as tagged: a `highway=traffic_signals|stop|give_way` node up to
/// [`CONTROL_REACH_M`] back whose `direction` (`traffic_signals:direction` for signals) is the traffic's or untagged,
/// or the junction node (`stop=minor` there leaves out the arms of its biggest road); a mini-roundabout; or entering a
/// roundabout's ring, whose traffic has priority
pub fn control(store: &Store, junction: &Junction, a: usize) -> Control {
    control_at(store, junction, a).0
}

/// [`control`], and how far back along the arm the node that says so is, in metres (0 where none does)
pub(crate) fn control_at(store: &Store, junction: &Junction, a: usize) -> (Control, f64) {
    let arm = &junction.arms[a];
    let travel = if arm.forward { "backward" } else { "forward" };
    let way_tag = |way: Id, k: &str| -> Option<String> {
        let w = store.way(way)?;
        w.tags.iter().find(|(key, _)| key == k).map(|(_, v)| v.clone())
    };
    let ring = |way: Id| matches!(way_tag(way, "junction").as_deref(), Some("roundabout" | "circular"));
    if ring(arm.way) {
        return (Control::Unknown, 0.0);
    }
    let rank = |way: Id| highway_rank(way_tag(way, "highway").as_deref().unwrap_or(""));
    let mut walked = 0.0;
    let mut last: Option<(f64, f64)> = None;
    let mut mini = false;
    for (i, id) in arm.path.iter().enumerate() {
        let Some(node) = store.node(*id) else {
            break;
        };
        let at = (node.lon, node.lat);
        if let Some(prev) = last {
            walked += crate::geo::distance_m(prev, at);
        }
        if walked > CONTROL_REACH_M {
            break;
        }
        last = Some(at);
        let tag = |k: &str| node.tags.iter().find(|(key, _)| key == k).map(|(_, v)| v.as_str());
        let facing = |key: &str| !matches!(tag(key), Some(d) if (d == "forward" || d == "backward") && d != travel);
        let control = match tag("highway") {
            Some("traffic_signals") if facing("traffic_signals:direction") => Control::Signals,
            // (the stop's or give way's own direction key first, wiki: Key:direction's `<feature>:direction` forms)
            Some("stop")
                if facing(if tag("stop:direction").is_some() {
                    "stop:direction"
                } else {
                    "direction"
                }) =>
            {
                Control::Stop
            }
            Some("give_way")
                if facing(if tag("give_way:direction").is_some() {
                    "give_way:direction"
                } else {
                    "direction"
                }) =>
            {
                Control::GiveWay
            }
            // (at the line mapped before it, where there is one)
            Some("mini_roundabout") if i == 0 => {
                mini = true;
                continue;
            }
            _ => continue,
        };
        if mini && control != Control::GiveWay {
            break;
        }
        // a stop or give way on the junction node itself is for every arm, or with `stop=minor` the lesser roads'
        if i == 0 && control != Control::Signals && tag("stop") == Some("minor") {
            let best = junction.arms.iter().map(|arm| rank(arm.way)).max().unwrap_or(0);
            if rank(arm.way) >= best {
                return (Control::Unknown, 0.0);
            }
        }
        return (control, walked);
    }
    if mini {
        return (Control::GiveWay, 0.0);
    }
    let rings = junction
        .links
        .iter()
        .map(|l| l.way)
        .chain(junction.arms.iter().map(|arm| arm.way));
    if rings.into_iter().any(ring) {
        return (Control::GiveWay, 0.0);
    }
    (Control::Unknown, 0.0)
}

/// Which of an approach's lanes (left to right, driving in) stop at its line, from per-lane tags on its stop, give way
/// or signals node, or the junction node, up to [`CONTROL_REACH_M`] back (proposed: Proposal:Per-lane or
/// vehicle-based priority and signal control): `stop:lanes`, `give_way:lanes` (`no` frees a lane) and
/// `traffic_signals:lanes` (`continuous_green` frees it), each also with `:forward` or `:backward` for the traffic
/// it counts, and a node's `direction` saying which way it faces. `None` where none is tagged, or counts other lanes.
pub fn lane_controls(store: &Store, arm: &ArmEnd, lanes: usize) -> Option<Vec<bool>> {
    // (arriving, traffic runs against the arm's way out)
    let travel = if arm.forward { "backward" } else { "forward" };
    let mut walked = 0.0;
    let mut last: Option<(f64, f64)> = None;
    for id in &arm.path {
        let node = store.node(*id)?;
        let at = (node.lon, node.lat);
        if let Some(prev) = last {
            walked += crate::geo::distance_m(prev, at);
        }
        if walked > CONTROL_REACH_M {
            break;
        }
        last = Some(at);
        let tag = |k: &str| node.tags.iter().find(|(key, _)| key == k).map(|(_, v)| v.as_str());
        if matches!(tag("direction"), Some(d) if (d == "forward" || d == "backward") && d != travel) {
            continue;
        }
        for key in ["stop:lanes", "give_way:lanes", "traffic_signals:lanes"] {
            let Some(value) = tag(&format!("{key}:{travel}")).or_else(|| tag(key)) else {
                continue;
            };
            let values: Vec<&str> = value.split('|').map(str::trim).collect();
            if values.len() != lanes {
                continue;
            }
            return Some(
                values
                    .iter()
                    .map(|v| !matches!(*v, "no" | "continuous_green"))
                    .collect(),
            );
        }
    }
    None
}

/// Connectors of one approach that cross, redrawn (one, the other or both) holding their lanes' places along the roads
/// inside the junction until [`LEAVE_M`] before its exit, as lanes on a ring do
fn hold_apart(drawn: &mut [(Connector, Vec<P>)], held: &[(Vec<P>, bool)]) {
    for i in 0..drawn.len() {
        for j in i + 1..drawn.len() {
            if drawn[i].0.from.1 == drawn[j].0.from.1 || !lines_cross(&drawn[i].1, &drawn[j].1) {
                continue;
            }
            let (hi, hj) = (&held[i], &held[j]);
            let pick = if !lines_cross(&hi.0, &drawn[j].1) {
                (true, false)
            } else if !lines_cross(&drawn[i].1, &hj.0) {
                (false, true)
            } else if !lines_cross(&hi.0, &hj.0) {
                (true, true)
            } else {
                continue;
            };
            if pick.0 {
                drawn[i].1 = hi.0.clone();
                drawn[i].0.flagged = hi.1;
            }
            if pick.1 {
                drawn[j].1 = hj.0.clone();
                drawn[j].0.flagged = hj.1;
            }
        }
    }
}

/// Connectors from one approach whose curves still cross, between different lanes (as a tight corner can make a
/// curve swing out across its neighbour's), each redrawn as a plain curve: leaving along the approach and arriving
/// along the exit, its handles a third of the distance between its ends, or straight across where that would fold
fn untangle(drawn: &mut [(Connector, Vec<P>)], arriving: P, ends: &[Mouth]) {
    // the plain curve for a connector, or straight across where that would fold
    let plain = |connector: &Connector, line: &[P]| -> (Vec<P>, bool) {
        let (p0, p3) = (line[0], line[line.len() - 1]);
        let leaving = ends[connector.to.0].3;
        let h = length(sub(p3, p0)) / 3.0;
        let (p1, p2) = (add(p0, mul(arriving, h)), sub(p3, mul(leaving, h)));
        let steps = (3.0 * h).ceil().clamp(4.0, 200.0) as usize;
        let curve: Vec<P> = (0..=steps)
            .map(|s| {
                let t = s as f64 / steps as f64;
                let u = 1.0 - t;
                let w = [u * u * u, 3.0 * u * u * t, 3.0 * u * t * t, t * t * t];
                [
                    w[0] * p0[0] + w[1] * p1[0] + w[2] * p2[0] + w[3] * p3[0],
                    w[0] * p0[1] + w[1] * p1[1] + w[2] * p2[1] + w[3] * p3[1],
                ]
            })
            .collect();
        if folds(&curve) {
            (straight(p0, p3), true)
        } else {
            (curve, false)
        }
    };
    for i in 0..drawn.len() {
        for j in i + 1..drawn.len() {
            if drawn[i].0.from.1 == drawn[j].0.from.1 || drawn[i].1.len() < 2 || drawn[j].1.len() < 2 {
                continue;
            }
            if !lines_cross(&drawn[i].1, &drawn[j].1) {
                continue;
            }
            let (pi, pj) = (plain(&drawn[i].0, &drawn[i].1), plain(&drawn[j].0, &drawn[j].1));
            // the fewest redrawn that part them: one, the other, or both
            if !lines_cross(&pi.0, &drawn[j].1) {
                drawn[i].0.flagged |= pi.1;
                drawn[i].1 = pi.0;
            } else if !lines_cross(&drawn[i].1, &pj.0) {
                drawn[j].0.flagged |= pj.1;
                drawn[j].1 = pj.0;
            } else if !lines_cross(&pi.0, &pj.0) {
                drawn[i].0.flagged |= pi.1;
                drawn[i].1 = pi.0;
                drawn[j].0.flagged |= pj.1;
                drawn[j].1 = pj.0;
            }
        }
    }
}

/// Whether two lines cross, a metre from either end of each left out (as the yardstick measures)
fn lines_cross(a: &[P], b: &[P]) -> bool {
    let trim = |line: &[P]| -> Vec<P> {
        let total: f64 = line.windows(2).map(|w| length(sub(w[1], w[0]))).sum();
        if total <= 2.0 {
            return vec![];
        }
        let mut out = vec![];
        let mut walked = 0.0;
        for w in line.windows(2) {
            let step = length(sub(w[1], w[0]));
            for (d, p) in [(walked, w[0]), (walked + step, w[1])] {
                if d >= 1.0 && d <= total - 1.0 {
                    out.push(p);
                }
            }
            if walked < 1.0 && walked + step > 1.0 {
                out.insert(0, add(w[0], mul(sub(w[1], w[0]), (1.0 - walked) / step)));
            }
            if walked < total - 1.0 && walked + step > total - 1.0 {
                out.push(add(w[0], mul(sub(w[1], w[0]), (total - 1.0 - walked) / step)));
            }
            walked += step;
        }
        out.dedup();
        out
    };
    let (a, b) = (trim(a), trim(b));
    for i in 1..a.len() {
        for j in 1..b.len() {
            let (r, q) = (sub(a[i], a[i - 1]), sub(b[j], b[j - 1]));
            let den = cross(r, q);
            if den.abs() < 1e-12 {
                continue;
            }
            let w = sub(b[j - 1], a[i - 1]);
            let (t, u) = (cross(w, q) / den, cross(w, r) / den);
            if t > 0.0 && t < 1.0 && u > 0.0 && u < 1.0 {
                return true;
            }
        }
    }
    false
}

/// A line with every point left out that lies within `tolerance` of the line without it (Douglas–Peucker), its ends kept
fn simplify(points: &[P], tolerance: f64) -> Vec<P> {
    if points.len() < 3 {
        return points.to_vec();
    }
    let (a, b) = (points[0], points[points.len() - 1]);
    let ab = sub(b, a);
    let off = |p: P| {
        let l = length(ab);
        if l < 1e-9 {
            length(sub(p, a))
        } else {
            (cross(ab, sub(p, a)) / l).abs()
        }
    };
    let (k, far) = points[1..points.len() - 1]
        .iter()
        .enumerate()
        .map(|(k, p)| (k + 1, off(*p)))
        .fold((0, -1.0), |m, x| if x.1 > m.1 { x } else { m });
    if far <= tolerance {
        return vec![a, b];
    }
    let mut left_part = simplify(&points[..=k], tolerance);
    left_part.pop();
    left_part.extend(simplify(&points[k..], tolerance));
    left_part
}

/// A line with each corner rounded into the widest circular arc that fits it, as points about a metre apart: an arc
/// reaches back at most half of each piece shared with another corner and all of the first and the last, so the
/// heading turns at each corner one way only and the line never loops or hooks
fn fillet(points: &[P]) -> Vec<P> {
    let n = points.len();
    if n < 2 {
        return points.to_vec();
    }
    let piece = |k: usize| length(sub(points[k + 1], points[k]));
    let mut out = vec![points[0]];
    for k in 1..n - 1 {
        let (a, b, c) = (points[k - 1], points[k], points[k + 1]);
        let (u, v) = (unit(sub(b, a)), unit(sub(c, b)));
        let turn = cross(u, v).atan2(dot(u, v));
        let reach = (piece(k - 1) * if k == 1 { 1.0 } else { 0.5 }).min(piece(k) * if k + 2 == n { 1.0 } else { 0.5 });
        let last = *out.last().unwrap();
        if turn.abs() < 1e-3 || reach < 1e-6 {
            out.extend(straight(last, b).into_iter().skip(1));
            continue;
        }
        let radius = reach / (turn.abs() / 2.0).tan();
        let p1 = sub(b, mul(u, reach));
        let side = if turn > 0.0 { left(u) } else { mul(left(u), -1.0) };
        let centre = add(p1, mul(side, radius));
        let from = sub(p1, centre);
        out.extend(straight(last, p1).into_iter().skip(1));
        let steps = ((radius * turn.abs()).ceil() as usize).clamp(4, 200);
        for s in 1..=steps {
            let (sin, cos) = (turn * s as f64 / steps as f64).sin_cos();
            out.push(add(
                centre,
                [from[0] * cos - from[1] * sin, from[0] * sin + from[1] * cos],
            ));
        }
    }
    let last = *out.last().unwrap();
    out.extend(straight(last, points[n - 1]).into_iter().skip(1));
    out
}

/// How far along a line [`folds`] looks for a hook, in metres
const HOOK_M: f64 = 15.0;

/// Whether a line folds: crosses itself, or over any stretch up to [`HOOK_M`] long heads more than 100° away from both
/// the stretch's start and its end (a turn that bends one way, even a U-turn, never does; a hook does). The yardstick
/// measures the same (`test/yardstick/checks.ts`).
fn folds(line: &[P]) -> bool {
    let crosses = |a: P, b: P, c: P, d: P| {
        let (r, q) = (sub(b, a), sub(d, c));
        let den = cross(r, q);
        if den.abs() < 1e-12 {
            return false;
        }
        let w = sub(c, a);
        let (t, u) = (cross(w, q) / den, cross(w, r) / den);
        t > 0.0 && t < 1.0 && u > 0.0 && u < 1.0
    };
    for i in 1..line.len() {
        for j in i + 2..line.len() {
            if crosses(line[i - 1], line[i], line[j - 1], line[j]) {
                return true;
            }
        }
    }
    // (headings taken every half metre along the line, across its corners, as the yardstick takes them: a tight arc's own
    // pieces turn 20° at a time, and step over the heading that folds)
    let mut even: Vec<P> = line.first().copied().into_iter().collect();
    let mut next = 0.5;
    for w in line.windows(2) {
        let d = length(sub(w[1], w[0]));
        while next <= d {
            even.push(add(w[0], mul(sub(w[1], w[0]), next / d)));
            next += 0.5;
        }
        next -= d;
    }
    even.extend(line.last());
    let headings: Vec<(f64, P)> = {
        let mut walked = 0.0;
        even.windows(2)
            .filter(|w| length(sub(w[1], w[0])) > 1e-6)
            .map(|w| {
                walked += length(sub(w[1], w[0]));
                (walked, unit(sub(w[1], w[0])))
            })
            .collect()
    };
    // (cosines are compared, not the angles: this is asked of every stretch of every line over a junction)
    let limit = 100.0_f64.to_radians().cos();
    let mut last = 0;
    for i in 0..headings.len() {
        let reach = headings[i].0 + HOOK_M;
        last = last.max(i);
        while headings.get(last + 1).is_some_and(|h| h.0 <= reach) {
            last += 1;
        }
        let (start, end) = (headings[i].1, headings[last].1);
        if headings[i + 1..last.max(i + 1)]
            .iter()
            .any(|h| dot(h.1, start).max(dot(h.1, end)) < limit)
        {
            return true;
        }
    }
    false
}

/// Points about a metre apart from `a` to `b`, both included (just `a` where they are the same point)
fn straight(a: P, b: P) -> Vec<P> {
    let d = length(sub(b, a));
    if d < 1e-6 {
        return vec![a];
    }
    let steps = (d.ceil() as usize).max(1);
    (0..=steps)
        .map(|k| add(a, mul(sub(b, a), k as f64 / steps as f64)))
        .collect()
}

fn shape(store: &Store, arm: &ArmEnd, to_m: &dyn Fn(&Id) -> Option<P>, lie: Lie) -> Option<Shape> {
    let way = store.way(arm.way)?;
    let path: Vec<P> = arm.path.iter().map(to_m).collect::<Option<_>>()?;
    let node = *path.first()?;
    let out = [arm.out.to_radians().cos(), arm.out.to_radians().sin()];
    let (arriving, leaving, both) = if arm.shared {
        (0, 0, arm.exit_lanes)
    } else {
        (arm.approach.len(), arm.exit_lanes, arm.both_lanes)
    };
    // looking out, right-hand traffic arrives on the left: its rightmost lane (driving in) by the kerb
    let mut slots: Vec<Slot> = vec![];
    let right_hand = store.drive_side(arm.way) == DriveSide::Right;
    if right_hand {
        slots.extend((0..arriving).rev().map(Slot::Arriving));
        slots.extend((0..both).map(|_| Slot::Both));
        slots.extend((0..leaving).map(Slot::Leaving));
    } else {
        // left-hand traffic arrives on the right, its leftmost lane (driving in) by the kerb
        slots.extend((0..leaving).map(Slot::Leaving));
        slots.extend((0..both).map(|_| Slot::Both));
        slots.extend((0..arriving).rev().map(Slot::Arriving));
    }
    if slots.is_empty() {
        slots.push(Slot::Both);
    }
    let half = way_width(&way.tags, store.profile(arm.way)) / 2.0;
    let mut shape = Shape {
        node,
        out,
        half,
        kerbs: [half, -half],
        edges: vec![],
        room: None,
        path,
        slots,
        shared: arm.shared,
    };
    if let Some(&next) = arm.path.get(1) {
        shape.lies(lie(&(arm.node, arm.way, next)));
    }
    Some(shape)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::movements::{Weights, solve};
    use crate::regions::Regions;
    use crate::store::{Node, Way};

    const M: f64 = 1.0 / 111_195.0;

    fn crossroads() -> Store {
        let mut s = Store::new();
        let mut node = |id, x: f64, y: f64| {
            s.set_node(
                id,
                Node {
                    lon: x * M,
                    lat: y * M,
                    tags: vec![],
                },
            );
        };
        node(1, 0.0, 0.0);
        node(2, -100.0, 0.0);
        node(3, 0.0, 100.0);
        node(4, 100.0, 0.0);
        node(5, 0.0, -100.0);
        let tags = |l: &str| {
            vec![
                ("highway".to_owned(), "primary".to_owned()),
                ("lanes".to_owned(), l.to_owned()),
            ]
        };
        let mut road = |id, nodes: Vec<Id>| s.set_way(id, Way { nodes, tags: tags("2") });
        road(10, vec![2, 1]);
        road(11, vec![1, 3]);
        road(12, vec![1, 4]);
        road(13, vec![1, 5]);
        // in a country with no profile, so its lanes are the world default's 3 m
        for w in 10..=13 {
            s.set_country(w, "ZZ");
        }
        s
    }

    fn metres(p: (f64, f64)) -> P {
        [p.0 / M, p.1 / M]
    }

    #[test]
    fn per_lane_tags_take_the_line_off_the_lanes_they_free() {
        let line_of = |tags: Vec<(&str, &str)>| {
            let mut store = crossroads();
            store.set_node(
                6,
                Node {
                    lon: -20.0 * M,
                    lat: 0.0,
                    tags: tags.into_iter().map(|(k, v)| (k.to_owned(), v.to_owned())).collect(),
                },
            );
            store.set_way(
                10,
                Way {
                    nodes: vec![2, 6, 1],
                    tags: [
                        ("highway", "primary"),
                        ("lanes", "3"),
                        ("lanes:forward", "2"),
                        ("lanes:backward", "1"),
                    ]
                    .into_iter()
                    .map(|(k, v)| (k.to_owned(), v.to_owned()))
                    .collect(),
                },
            );
            let regions = Regions::solve(&store);
            let junction = solve(&store, &regions, &Weights::default()).remove(0);
            let arm = junction.arms.iter().position(|a| a.way == 10).unwrap();
            let g = geometry(&store, &junction).unwrap();
            g.stop_lines
                .iter()
                .filter(|(a, _)| *a == arm)
                .map(|(_, [a, b])| length(sub(metres(*b), metres(*a))))
                .collect::<Vec<f64>>()
        };
        let whole = line_of(vec![("highway", "traffic_signals")]);
        assert_eq!(whole.len(), 1);
        // (Proposal:Per-lane or vehicle-based priority and signal control)
        let tags = vec![
            ("highway", "traffic_signals"),
            ("direction", "forward"),
            ("traffic_signals:lanes:forward", "signal|continuous_green"),
        ];
        let part = line_of(tags);
        assert_eq!(part.len(), 1);
        assert!((part[0] - whole[0] / 2.0).abs() < 0.01, "{part:?} {whole:?}");
        // facing the other traffic, or counting other lanes, it changes nothing
        assert_eq!(
            line_of(vec![("direction", "backward"), ("stop:lanes", "yes|no")]),
            whole
        );
        assert_eq!(line_of(vec![("stop:lanes", "yes|no|no")]), whole);
        assert!(line_of(vec![("give_way:lanes", "no|no")]).is_empty());
    }

    #[test]
    fn an_approach_stops_for_what_its_nodes_and_ring_say() {
        let owned = |tags: &[(&str, &str)]| -> Vec<(String, String)> {
            tags.iter().map(|(k, v)| ((*k).to_owned(), (*v).to_owned())).collect()
        };
        // the control of the road from the west (way 10, 2 -> 1), with node 6 20 m back and the junction node tagged
        let control_of = |on_road: &[(&str, &str)], on_junction: &[(&str, &str)], west: &str| {
            let mut store = crossroads();
            store.set_node(
                6,
                Node {
                    lon: -20.0 * M,
                    lat: 0.0,
                    tags: owned(on_road),
                },
            );
            store.set_node(
                1,
                Node {
                    lon: 0.0,
                    lat: 0.0,
                    tags: owned(on_junction),
                },
            );
            store.set_way(
                10,
                Way {
                    nodes: vec![2, 6, 1],
                    tags: owned(&[("highway", west), ("lanes", "2")]),
                },
            );
            let regions = Regions::solve(&store);
            let junction = solve(&store, &regions, &Weights::default()).remove(0);
            let arm = junction.arms.iter().position(|a| a.way == 10).unwrap();
            control(&store, &junction, arm)
        };
        assert_eq!(control_of(&[], &[], "primary"), Control::Unknown);
        assert_eq!(control_of(&[("highway", "give_way")], &[], "primary"), Control::GiveWay);
        assert_eq!(
            control_of(&[("highway", "stop"), ("direction", "forward")], &[], "primary"),
            Control::Stop
        );
        // facing the traffic leaving, it is not this approach's
        assert_eq!(
            control_of(&[("highway", "stop"), ("direction", "backward")], &[], "primary"),
            Control::Unknown
        );
        // and its own direction key before the plain one
        assert_eq!(
            control_of(
                &[("highway", "give_way"), ("give_way:direction", "backward")],
                &[],
                "primary"
            ),
            Control::Unknown
        );
        assert_eq!(
            control_of(
                &[
                    ("highway", "stop"),
                    ("stop:direction", "forward"),
                    ("direction", "backward")
                ],
                &[],
                "primary"
            ),
            Control::Stop
        );
        assert_eq!(
            control_of(
                &[("highway", "traffic_signals"), ("traffic_signals:direction", "forward")],
                &[],
                "primary"
            ),
            Control::Signals
        );
        assert_eq!(
            control_of(&[], &[("highway", "traffic_signals")], "primary"),
            Control::Signals
        );
        // an all-way stop, or the minor roads' only
        assert_eq!(control_of(&[], &[("highway", "stop")], "primary"), Control::Stop);
        assert_eq!(
            control_of(&[], &[("highway", "stop"), ("stop", "minor")], "primary"),
            Control::Unknown
        );
        assert_eq!(
            control_of(&[], &[("highway", "stop"), ("stop", "minor")], "residential"),
            Control::Stop
        );
        assert_eq!(
            control_of(&[], &[("highway", "mini_roundabout")], "primary"),
            Control::GiveWay
        );
    }

    #[test]
    fn traffic_entering_a_roundabout_gives_way_to_its_ring() {
        let mut store = crossroads();
        let ring = [("highway", "primary"), ("junction", "roundabout")]
            .into_iter()
            .map(|(k, v)| (k.to_owned(), v.to_owned()))
            .collect();
        store.set_way(
            11,
            Way {
                nodes: vec![1, 3],
                tags: ring,
            },
        );
        let regions = Regions::solve(&store);
        let junction = solve(&store, &regions, &Weights::default()).remove(0);
        let of = |way| {
            control(
                &store,
                &junction,
                junction.arms.iter().position(|a| a.way == way).unwrap(),
            )
        };
        assert_eq!(of(10), Control::GiveWay);
        assert_eq!(of(11), Control::Unknown);
    }

    #[test]
    fn a_crossroads_stops_its_roads_past_the_corners() {
        let store = crossroads();
        let regions = Regions::solve(&store);
        let junction = solve(&store, &regions, &Weights::default()).remove(0);
        let g = geometry(&store, &junction).unwrap();
        // roads 6 m wide at right angles: their kerbs cross 3 m out, so the mouths are 3 + 4 m out
        for d in &g.mouths {
            assert!((d - 7.0).abs() < 0.01, "{:?}", g.mouths);
        }
        assert_eq!(g.surface.len(), 1);
        assert!(g.surface[0].len() > 8);
        assert_eq!(g.stop_lines.len(), 4);
        // every stop line is square across its road and as long as its one lane
        for (arm, [a, b]) in &g.stop_lines {
            let (a, b) = (metres(*a), metres(*b));
            let out = junction.arms[*arm].out.to_radians();
            let along = (b[0] - a[0]) * out.cos() + (b[1] - a[1]) * out.sin();
            assert!(
                along.abs() < 0.01 && (length(sub(b, a)) - 3.0).abs() < 0.01,
                "{a:?} {b:?}"
            );
        }
    }

    #[test]
    fn pavements_turn_the_corner_where_both_roads_have_one() {
        let mut store = crossroads();
        // pavements on both sides of every road but the one south
        for (id, nodes) in [(10, vec![2, 1]), (11, vec![1, 3]), (12, vec![1, 4])] {
            let tags = vec![
                ("highway".to_owned(), "primary".to_owned()),
                ("lanes".to_owned(), "2".to_owned()),
                ("sidewalk".to_owned(), "both".to_owned()),
                ("sidewalk:both:width".to_owned(), "2".to_owned()),
            ];
            store.set_way(id, Way { nodes, tags });
        }
        let regions = Regions::solve(&store);
        let junction = solve(&store, &regions, &Weights::default()).remove(0);
        let g = geometry(&store, &junction).unwrap();
        // the north-west and north-east corners only
        assert_eq!(g.pavements.len(), 2, "{:?}", g.pavements);
        for (ring, _) in &g.pavements {
            let points: Vec<P> = ring.iter().map(|p| metres(*p)).collect();
            let (kerb, outer) = points.split_at(PAVEMENT_STEPS);
            // north of the junction, its outer edge 2 m further from the middle than its kerb
            assert!(kerb.iter().all(|p| p[1] > 2.9), "{kerb:?}");
            let far = |p: &P| length(*p);
            assert!((far(&outer[PAVEMENT_STEPS / 2]) - far(&kerb[PAVEMENT_STEPS / 2]) - 2.0).abs() < 0.2);
        }
    }

    #[test]
    fn every_lane_has_an_end_at_its_mouth_where_its_connectors_start() {
        let store = crossroads();
        let regions = Regions::solve(&store);
        let junction = solve(&store, &regions, &Weights::default()).remove(0);
        let g = geometry(&store, &junction).unwrap();
        // four two-lane roads: a lane in and a lane out each, 7 m out and half a lane off the way line
        assert_eq!(g.lane_ends.len(), 8);
        for e in &g.lane_ends {
            let p = metres(e.point);
            assert!((length(p) - (49.0f64 + 2.25).sqrt()).abs() < 0.01, "{e:?}");
        }
        for c in &g.connectors {
            let end = |arm, lane, leaving| {
                g.lane_ends
                    .iter()
                    .find(|e| e.arm == arm && e.lane == lane && e.leaving == leaving)
                    .map(|e| metres(e.point))
                    .unwrap()
            };
            let (first, last) = (metres(c.line[0]), metres(*c.line.last().unwrap()));
            assert!(length(sub(first, end(c.from.0, c.from.1, false))) < 0.5, "{:?}", c.from);
            assert!(length(sub(last, end(c.to.0, c.to.1, true))) < 0.5, "{:?}", c.to);
        }
    }

    #[test]
    fn connectors_turn_smoothly_without_loops() {
        let store = crossroads();
        let regions = Regions::solve(&store);
        let junction = solve(&store, &regions, &Weights::default()).remove(0);
        let g = geometry(&store, &junction).unwrap();
        assert!(!g.connectors.is_empty());
        for c in &g.connectors {
            let points: Vec<P> = c.line.iter().map(|p| metres(*p)).collect();
            // never turns back on itself: each step goes the same way round
            let turns: Vec<f64> = points
                .windows(3)
                .map(|w| cross(sub(w[1], w[0]), sub(w[2], w[1])))
                .filter(|t| t.abs() > 1e-6)
                .collect();
            assert!(turns.iter().all(|t| t.signum() == turns[0].signum()), "{:?}", c.from);
        }
    }

    #[test]
    fn a_turn_is_the_widest_arc_that_fits_its_corner() {
        // leaving east from (0, 0), arriving north at (10, 6): the corner is (10, 0), 10 m and 6 m from the ends,
        // so the arc is 6 m in radius, after 4 m of straight
        let line = fillet(&[[0.0, 0.0], [10.0, 0.0], [10.0, 6.0]]);
        assert_eq!(line.first(), Some(&[0.0, 0.0]));
        let last = line.last().unwrap();
        assert!(length(sub(*last, [10.0, 6.0])) < 1e-9);
        for p in line.iter().filter(|p| p[0] > 4.0 + 1e-9) {
            assert!((length(sub(*p, [4.0, 6.0])) - 6.0).abs() < 1e-9, "{p:?}");
        }
    }

    #[test]
    fn connectors_that_cross_are_redrawn_apart() {
        let connector = |lane: usize, exit: usize| Connector {
            from: (0, lane),
            to: (exit, 0),
            guessed: true,
            flagged: false,
            line: vec![],
        };
        // arriving east; the left lane (y 2) goes ahead to the east, the right lane (y 0) turns right to the south,
        // but its line first swings up across the other
        let ahead = straight([0.0, 2.0], [20.0, 2.0]);
        let mut hooked = straight([0.0, 0.0], [8.0, 6.0]);
        hooked.extend(straight([8.0, 6.0], [10.0, -10.0]).into_iter().skip(1));
        assert!(lines_cross(&ahead, &hooked));
        let mouth = |out: P| -> Mouth { ([0.0; 2], [0.0; 2], [0.0; 2], out) };
        let ends = [mouth([-1.0, 0.0]), mouth([1.0, 0.0]), mouth([0.0, -1.0])];
        let mut drawn = vec![(connector(0, 1), ahead.clone()), (connector(1, 2), hooked)];
        untangle(&mut drawn, [1.0, 0.0], &ends);
        assert!(!lines_cross(&drawn[0].1, &drawn[1].1));
        // the fewest redrawn: the straight one stays as it was
        assert_eq!(drawn[0].1, ahead);
        assert!(!drawn[1].0.flagged);
    }

    #[test]
    fn a_hook_or_a_loop_folds_and_a_u_turn_does_not() {
        let u_turn: Vec<P> = (0..=18)
            .map(|k| {
                let a = std::f64::consts::PI * k as f64 / 18.0;
                [6.0 * a.sin(), 6.0 - 6.0 * a.cos()]
            })
            .collect();
        assert!(!folds(&u_turn));
        // on 2 m, then back across itself
        assert!(folds(&[[0.0, 0.0], [2.0, 0.0], [2.0, 1.0], [1.0, -1.0]]));
        // a hook: on, round past the way back, and on again
        assert!(folds(&[
            [0.0, 0.0],
            [5.0, 0.0],
            [5.0, 1.0],
            [4.0, 1.0],
            [4.0, 3.0],
            [9.0, 3.0]
        ]));
    }

    #[test]
    fn a_driveway_stops_at_the_kerb_of_the_road_it_leaves_and_aisles_meet_on_a_surface() {
        use crate::store::{Node, Tags, Way};
        let join = |road: &[(&str, &str)], bend: f64| {
            let mut store = Store::new();
            let tags = |t: &[(&str, &str)]| -> Tags { t.iter().map(|(k, v)| ((*k).into(), (*v).into())).collect() };
            let points = [(1, -5e-4, bend), (2, 0.0, 0.0), (3, 5e-4, 0.0), (4, 0.0, -4e-4)];
            for (id, lon, lat) in points {
                store.set_node(id, Node { lon, lat, tags: vec![] });
            }
            let aisle = [("highway", "service"), ("service", "parking_aisle"), ("width", "5")];
            let mut way = |id, nodes: &[Id], t: &[(&str, &str)]| {
                store.set_way(
                    id,
                    Way {
                        nodes: nodes.to_vec(),
                        tags: tags(t),
                    },
                );
            };
            way(1, &[1, 2], road);
            way(2, &[2, 3], road);
            way(3, &[2, 4], &aisle);
            let mut joins = joins(&store, &Regions::solve(&store), &|_| None);
            assert_eq!(joins.len(), 1);
            joins.remove(0)
        };
        let road = [("highway", "residential"), ("width", "6")];
        let stop = |j: &Join, way: Id| j.stops.iter().find(|((_, w, _), _)| *w == way).unwrap().1;
        let trim = |j: &Join, way: Id| stop(j, way).mouth;
        let straight = join(&road, 0.0);
        assert_eq!((trim(&straight, 1), trim(&straight, 2)), (0.0, 0.0));
        assert!((trim(&straight, 3) - 3.0).abs() < 0.01, "{}", trim(&straight, 3));
        assert!(straight.surface.is_empty());
        // where it bends a little the two halves share the bisector between them, and only there
        let slight = join(&road, 5e-5);
        let (a, b) = (stop(&slight, 1).mitre.unwrap(), stop(&slight, 2).mitre.unwrap());
        assert!((a[0] + b[0]).abs() + (a[1] + b[1]).abs() < 1e-9, "{a:?} {b:?}");
        assert!(b[0] < -0.01 && crate::hypot(b[0], b[1]) > 1.0, "{b:?}");
        assert_eq!(stop(&slight, 3).mitre, None);
        // a road that bends there, and three aisles, meet as a junction does
        let bent = join(&road, 5e-4);
        assert!(trim(&bent, 1) > 0.0 && bent.surface.len() > 6);
        let aisles = join(
            &[("highway", "service"), ("service", "parking_aisle"), ("width", "5")],
            0.0,
        );
        assert!(trim(&aisles, 1) > 0.0 && aisles.surface.len() > 6);
    }
}
