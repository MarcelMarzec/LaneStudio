//! How a junction is drawn: its surface and kerbs, the lines carrying lanes across it, and the line each approach
//! stops at.
//!
//! [`crate::junctions`] works out where roads stop and how lanes lead across, for the lane graph, the Connect tool and
//! the yardstick. This takes the roads as they are laid ([`crate::fit`]) and joins them up, so what is drawn meets
//! edge to edge:
//!
//! - **The surface** round each node runs from kerb to kerb of the roads there, with the corner between two roads
//!   rounded by [`CORNER_M`], and an easy curve where their kerbs run straight on.
//! - **Kerbs** follow the corners, and end wherever another piece of the junction's road runs over them, as the roads'
//!   own kerbs do ([`outside`]): what is left is the outline of the whole junction.
//! - **Lane dividers** carry on across it between lanes running straight on, in the lane line's own dashes: as strong as
//!   on the road where nothing stops its traffic, fainter where something does or the lane's way is a guess. A turning
//!   lane has no line of its own: which lane leads where is the Connect tool's to show. Nodes joined by roads too short
//!   to show lanes of their own ([`crate::fit::SectionLines::paint_cut`]) are crossed in one go.
//! - **Stop lines** run across each approach's lanes at the node tagged with what stops them, or at the junction.

use std::collections::{HashMap, HashSet};

use crate::geo::EARTH_RADIUS_M;
use crate::junctions::{Control, Join, control_at, lane_controls};
use crate::movements::{self, Junction, Weights};
use crate::network::RoadId;
use crate::paint::{LANE_LINE, Stroke, before_kerb};
use crate::reference::{Point, add, dot, len, scale, sub, to_segment, unit};
use crate::regions::{Arm, walk};
use crate::roads::{RoadShape, Roads};
use crate::roadside::{Strip, StripKind};
use crate::store::{Id, Store};
use crate::tags::lanes::Direction;

type Loc = (f64, f64);

/// The radius of a kerb round a corner between two roads, in metres, where the roads leave room for it; and at the
/// mouth of a driveway or a parking aisle
const CORNER_M: f64 = 6.0;
/// a road onto a roundabout opens out into it: as far round as there is room for
const FLARE_M: f64 = 20.0;
/// a road's kerb is on a mapped area's outline this near it, and the outline is a corner's kerb where it goes no further
/// round than this many times straight across
const ON_KERB_M: f64 = 0.6;
const MAPPED_ROUND: f64 = 2.0;
const DRIVEWAY_CORNER_M: f64 = 2.0;
/// how far beyond a road's mouth its kerbs are followed to where another road's leave them, in metres
const NOSE_REACH_M: f64 = 40.0;
/// the radius of the nose between two roads there is always room for, in metres, where it takes no more of each kerb
/// than this; and the most of a kerb between two corners each of them may take
const NOSE_RADIUS_M: f64 = 0.75;
const NOSE_M: f64 = 4.0;
const NOSE_SHARE: f64 = 0.4;
/// a shorter kerb than this between two corners is none, in metres
const SHORTEST_KERB_M: f64 = 0.5;
/// two roads less than this many degrees apart part at a nose; others all but run on into each other
const NOSE_DEG: f64 = 120.0;
/// two roads less than this many degrees apart whose kerbs never part are one surface
const ALIKE_DEG: f64 = 45.0;
/// two roads' kerbs crossing back within this many metres haven't parted yet
const WIGGLE_M: f64 = 3.0;
/// a guide line shorter than this only adds clutter
const SHORTEST_GUIDE_M: f64 = 2.0;
/// how far before a give way line the middle of its triangle is, and how much further back that puts a turn arrow
const TRIANGLE_BACK_M: f64 = 4.0;
/// a line across a junction this near a road's own lane line is that line carrying on, in metres
const CARRIED_M: f64 = 1.2;
/// how much of a road beside a junction is kept to end other lines at, in metres from its mouth
const GROUND_M: f64 = 40.0;
/// a movement turning less than this runs straight on
const STRAIGHT_DEG: f64 = 25.0;
/// how strong a lane divider is across a junction that stops its traffic, by the tags or as a guess
const GUIDE_ALPHA: u8 = 150;
const GUESS_ALPHA: u8 = 110;

/// A piece of the road at a junction, for other roads' lines to end at: a road, or (with no road) a node's surface
#[derive(Clone, Debug, PartialEq)]
pub struct Ground {
    pub road: Option<RoadId>,
    pub ring: Vec<Loc>,
}

/// A line drawn across a junction
#[derive(Clone, Debug, PartialEq)]
pub struct Guide {
    pub line: Vec<Loc>,
    pub strokes: Vec<Stroke>,
}

/// A pavement or verge round a corner: along its inner edge (the kerb, unless a verge is between), and along its outer
/// edge the same way, as made as `strip`
#[derive(Clone, Debug, PartialEq)]
pub struct Corner {
    pub inner: Vec<Loc>,
    pub outer: Vec<Loc>,
    pub strip: Strip,
}

/// A junction (or a join of driveways) as it is drawn, in longitude and latitude
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Dressing {
    /// each node and the surface round it
    pub surfaces: Vec<(Loc, Vec<Loc>)>,
    pub kerbs: Vec<Vec<Loc>>,
    pub pavements: Vec<Corner>,
    pub guides: Vec<Guide>,
    /// each line an approach stops at, from its left end to its right driving in, and what stops it
    pub stops: Vec<(Control, [Loc; 2])>,
    pub ground: Vec<Ground>,
    /// how far back along a road from where it is drawn to that line is, by the road and which of its ends
    /// the triangles painted before a give way line, each a closed outline
    pub triangles: Vec<Vec<Loc>>,
    pub stops_back: Vec<((RoadId, bool), f64)>,
}

/// Which way a lane runs at a junction, seen from it
#[derive(Clone, Copy, PartialEq)]
enum Flow {
    Arriving,
    Leaving,
    Both,
}

/// A road's end at a node, as drawn there, looking out from the node (so its left is the left hand going away)
struct End<'a> {
    node: Id,
    way: Id,
    next: Id,
    road: Option<(RoadId, bool, &'a RoadShape)>,
    /// its lane edges across the mouth, left to right
    edges: Vec<Point>,
    /// its kerbs there, left and right
    kerbs: [Point; 2],
    out: Point,
    lanes: Vec<Flow>,
    /// each edge's paint, offsets to the right looking out
    paint: Vec<Vec<Stroke>>,
}

/// The junction's frame: metres east and north of its first node
#[derive(Clone, Copy)]
struct Frame {
    origin: Loc,
    east: f64,
    north: f64,
}

impl Frame {
    fn at(origin: Loc) -> Frame {
        let north = EARTH_RADIUS_M.to_radians();
        Frame {
            origin,
            east: north * origin.1.to_radians().cos(),
            north,
        }
    }

    fn metres(&self, p: Loc) -> Point {
        [(p.0 - self.origin.0) * self.east, (p.1 - self.origin.1) * self.north]
    }

    fn loc(&self, p: Point) -> Loc {
        (self.origin.0 + p[0] / self.east, self.origin.1 + p[1] / self.north)
    }

    fn locs(&self, line: &[Point]) -> Vec<Loc> {
        line.iter().map(|p| self.loc(*p)).collect()
    }
}

fn left(u: Point) -> Point {
    [-u[1], u[0]]
}

fn cross(a: Point, b: Point) -> f64 {
    a[0] * b[1] - a[1] * b[0]
}

/// How far along rays `a + t·u` and `b + s·v` they meet
fn meet(a: Point, u: Point, b: Point, v: Point) -> Option<(f64, f64)> {
    let d = cross(u, v);
    let w = sub(b, a);
    (d.abs() > 1e-6).then(|| (cross(w, v) / d, cross(w, u) / d))
}

fn quadratic(a: Point, c: Point, b: Point, t: f64) -> Point {
    let (p, q, r) = ((1.0 - t) * (1.0 - t), 2.0 * t * (1.0 - t), t * t);
    [p * a[0] + q * c[0] + r * b[0], p * a[1] + q * c[1] + r * b[1]]
}

/// A circle's arc from `a` to `b` whose ends run to `c` (an ellipse's, where `c` is nearer one of them)
fn arc(a: Point, c: Point, b: Point, t: f64) -> Point {
    let (u, v) = (unit(sub(a, c)), unit(sub(b, c)));
    let weight = ((1.0 - dot(u, v)) / 2.0).max(0.0).sqrt();
    let (p, q, r) = ((1.0 - t) * (1.0 - t), 2.0 * t * (1.0 - t) * weight, t * t);
    let all = p + q + r;
    [
        (p * a[0] + q * c[0] + r * b[0]) / all,
        (p * a[1] + q * c[1] + r * b[1]) / all,
    ]
}

fn cubic(a: Point, c: Point, d: Point, b: Point, t: f64) -> Point {
    let s = 1.0 - t;
    let (p, q, r, w) = (s * s * s, 3.0 * s * s * t, 3.0 * s * t * t, t * t * t);
    [
        p * a[0] + q * c[0] + r * d[0] + w * b[0],
        p * a[1] + q * c[1] + r * d[1] + w * b[1],
    ]
}

/// The kerb from `a` in along `u` to `b` out along `v`: straight to the corner where the two meet and round it by
/// `radius`, or an easy curve where they run on into each other
fn kerb_line(a: Point, u: Point, b: Point, v: Point, radius: f64) -> Vec<Point> {
    let mut line = vec![a];
    // (b's own way in is against `v`)
    match meet(a, u, b, scale(v, -1.0)) {
        Some((t, s)) if t > 0.05 && s > 0.05 && t < 80.0 && s < 80.0 => {
            let corner = add(a, scale(u, t));
            // from the corner to where a circle of this radius leaves each kerb
            let half_turn = (dot(u, v).clamp(-1.0, 1.0).acos() / 2.0).tan();
            let reach = (radius * half_turn).min(t).min(s);
            let (p, q) = (sub(corner, scale(u, reach)), add(corner, scale(v, reach)));
            if t - reach > 0.05 {
                line.push(p);
            }
            line.extend((1..8).map(|k| quadratic(p, corner, q, f64::from(k) / 8.0)));
            if s - reach > 0.05 {
                line.push(q);
            }
        }
        _ => return easy_line(a, u, b, v),
    }
    line.push(b);
    line
}

/// The same in one easy curve, wherever the two would meet
fn easy_line(a: Point, u: Point, b: Point, v: Point) -> Vec<Point> {
    let handle = len(sub(b, a)) * 0.35;
    let (c, d) = (add(a, scale(u, handle)), sub(b, scale(v, handle)));
    (0..=8).map(|k| cubic(a, c, d, b, f64::from(k) / 8.0)).collect()
}

/// A lane edge across a junction from `a` in along `u` to `b` out along `v`: one curve
fn guide_line(a: Point, u: Point, b: Point, v: Point) -> Vec<Point> {
    const STEPS: u32 = 16;
    let share = |k: u32| f64::from(k) / f64::from(STEPS);
    if let Some((t, s)) = meet(a, u, b, scale(v, -1.0))
        && t > 0.0
        && s > 0.0
        && t < 100.0
        && s < 100.0
    {
        let corner = add(a, scale(u, t));
        return (0..=STEPS).map(|k| quadratic(a, corner, b, share(k))).collect();
    }
    let handle = len(sub(b, a)) * 0.35;
    let (c, d) = (add(a, scale(u, handle)), sub(b, scale(v, handle)));
    (0..=STEPS).map(|k| cubic(a, c, d, b, share(k))).collect()
}

/// Whether a ring (its last point joined to its first) goes round a point, however often it crosses itself
fn within(p: Point, ring: &[Point]) -> bool {
    let mut winding = 0;
    for (i, a) in ring.iter().enumerate() {
        let b = ring[(i + 1) % ring.len()];
        let side = cross(sub(b, *a), sub(p, *a));
        if a[1] <= p[1] && b[1] > p[1] && side > 0.0 {
            winding += 1;
        } else if a[1] > p[1] && b[1] <= p[1] && side < 0.0 {
            winding -= 1;
        }
    }
    winding != 0
}

/// A ring with its bounds, for asking many points
pub struct Area {
    ring: Vec<Point>,
    bounds: [f64; 4],
}

impl Area {
    pub fn new(ring: Vec<Point>) -> Area {
        let bounds = ring.iter().fold([f64::MAX, f64::MAX, f64::MIN, f64::MIN], |b, p| {
            [b[0].min(p[0]), b[1].min(p[1]), b[2].max(p[0]), b[3].max(p[1])]
        });
        Area { ring, bounds }
    }

    fn holds(&self, p: Point) -> bool {
        let b = &self.bounds;
        b[0] <= p[0] && p[0] <= b[2] && b[1] <= p[1] && p[1] <= b[3] && within(p, &self.ring)
    }

    fn near(&self, a: Point, b: Point) -> bool {
        let r = &self.bounds;
        a[0].min(b[0]) <= r[2] && a[0].max(b[0]) >= r[0] && a[1].min(b[1]) <= r[3] && a[1].max(b[1]) >= r[1]
    }
}

/// The parts of a line outside every area
pub fn outside(line: &[Point], areas: &[&Area]) -> Vec<Vec<Point>> {
    let mut out: Vec<Vec<Point>> = vec![];
    let mut run: Vec<Point> = vec![];
    for w in line.windows(2) {
        let (a, b) = (w[0], w[1]);
        let d = sub(b, a);
        let near: Vec<&&Area> = areas.iter().filter(|r| r.near(a, b)).collect();
        // where it crosses their outlines, in order along it
        let mut cuts = vec![0.0, 1.0];
        for area in &near {
            for (i, p) in area.ring.iter().enumerate() {
                let q = area.ring[(i + 1) % area.ring.len()];
                if let Some((t, s)) = meet(a, d, *p, sub(q, *p))
                    && (0.0..=1.0).contains(&t)
                    && (0.0..=1.0).contains(&s)
                {
                    cuts.push(t);
                }
            }
        }
        cuts.sort_unstable_by(f64::total_cmp);
        for c in cuts.windows(2).filter(|c| c[1] - c[0] > 1e-9) {
            let at = |t: f64| add(a, scale(d, t));
            if near.iter().any(|r| r.holds(at((c[0] + c[1]) / 2.0))) {
                if run.len() > 1 {
                    out.push(std::mem::take(&mut run));
                }
                run.clear();
                continue;
            }
            if run.is_empty() {
                run.push(at(c[0]));
            }
            // (one piece on to the next along the same straight)
            if c[0] > 0.0 && run.len() > 1 {
                run.pop();
            }
            run.push(at(c[1]));
        }
    }
    if run.len() > 1 {
        out.push(run);
    }
    // specks where outlines all but touch (but not a short line nothing runs over)
    let whole = |part: &Vec<Point>| {
        let near = |p: Option<&Point>, q: Option<&Point>| p.zip(q).is_some_and(|(p, q)| len(sub(*p, *q)) < 0.05);
        near(part.first(), line.first()) && near(part.last(), line.last())
    };
    out.retain(|part| whole(part) || part.windows(2).map(|w| len(sub(w[1], w[0]))).sum::<f64>() > 0.3);
    out
}

/// A road's section at one of its ends
fn end_section(shape: &RoadShape, at_end: bool) -> usize {
    if at_end {
        shape.sections.len().saturating_sub(1)
    } else {
        0
    }
}

/// A road's kerb lines along a section, left and right looking along the road: the outermost of what is on the road
/// side of the kerb
pub fn section_kerbs(shape: &RoadShape, s: usize) -> Option<[&Vec<Point>; 2]> {
    let (section, lines) = (shape.sections.get(s)?, shape.lanes.get(s)?);
    let strips = section.road_strips();
    let line = |side: usize| {
        let on_road = strips[side].iter().take_while(|s| before_kerb(s)).count();
        let edge = if side == 0 {
            lines.edges.first()
        } else {
            lines.edges.last()
        };
        if on_road == 0 {
            edge
        } else {
            lines.sides[side].get(on_road - 1).or(edge)
        }
    };
    Some([line(0)?, line(1)?])
}

/// The road leaving a node along a way to its next node, and whether that is its last end
fn road_at(roads: &Roads, node: Id, way: Id, next: Id) -> Option<(RoadId, bool, &RoadShape)> {
    roads.network.roads_of(way).iter().find_map(|&id| {
        let road = roads.network.road(id)?;
        let n = road.nodes.len();
        let (first, last) = (road.pieces.first()?, road.pieces.last()?);
        let at_end = if n > 1 && road.nodes[0] == node && road.nodes[1] == next && first.way == way {
            false
        } else if n > 1 && road.nodes[n - 1] == node && road.nodes[n - 2] == next && last.way == way {
            true
        } else {
            return None;
        };
        Some((id, at_end, roads.shape(id)?))
    })
}

fn end<'a>(roads: &'a Roads, frame: &Frame, node: Id, way: Id, next: Id) -> Option<End<'a>> {
    let (id, at_end, shape) = road_at(roads, node, way, next)?;
    let s = end_section(shape, at_end);
    let (section, lines) = (shape.sections.get(s)?, shape.lanes.get(s)?);
    let own = Frame::at(shape.origin);
    let place = |line: &Vec<Point>| -> Option<Point> {
        let p = if at_end { line.last()? } else { line.first()? };
        Some(frame.metres(own.loc(*p)))
    };
    let mut edges: Vec<Point> = lines.edges.iter().map(place).collect::<Option<_>>()?;
    let kerbs = section_kerbs(shape, s)?;
    let mut kerbs = [place(kerbs[0])?, place(kerbs[1])?];
    let mut lanes: Vec<Flow> = section
        .refs()
        .iter()
        .enumerate()
        .map(|(k, r)| match section.with_road(k) {
            _ if r.direction == Direction::BothWays => Flow::Both,
            Some(with) if with == at_end => Flow::Arriving,
            _ => Flow::Leaving,
        })
        .collect();
    let mut paint = shape.paint.get(s)?.clone();
    if at_end {
        edges.reverse();
        kerbs.reverse();
        lanes.reverse();
        paint.reverse();
        for stroke in paint.iter_mut().flatten() {
            stroke.offset = -stroke.offset;
        }
    }
    let across = sub(kerbs[0], kerbs[1]);
    if edges.len() < 2 || edges.len() != lanes.len() + 1 || len(across) < 0.1 {
        return None;
    }
    // (its left is its way out turned to the left)
    let out = unit([across[1], -across[0]]);
    Some(End {
        node,
        way,
        next,
        road: Some((id, at_end, shape)),
        edges,
        kerbs,
        out,
        lanes,
        paint,
    })
}

/// Whether an end is of a roundabout's ring
fn on_ring(end: &End) -> bool {
    end.road
        .is_some_and(|(_, at_end, shape)| shape.rings.get(end_section(shape, at_end)) == Some(&true))
}

/// The verge and the pavement beyond an end's kerb on one side, looking out: the pavement one strip as wide as all of it
fn beyond_kerb(end: &End, left: bool) -> [Option<Strip>; 2] {
    let strips = end.road.and_then(|(_, at_end, shape)| {
        let section = shape.sections.get(end_section(shape, at_end))?;
        Some(section.road_strips()[usize::from(left == at_end)])
    });
    let mut beyond = strips.into_iter().flatten().skip_while(|s| before_kerb(s)).peekable();
    let verge = beyond.next_if(|s| s.kind == StripKind::Verge).cloned();
    let mut walk = beyond.take_while(|s| matches!(s.kind, StripKind::Sidewalk | StripKind::SidewalkUnknown));
    let pavement = walk.next().cloned().map(|mut strip| {
        strip.width += walk.map(|s| s.width).sum::<f64>();
        strip
    });
    [verge, pavement]
}

/// A strip round a corner, along its kerb line from one road's to the other's: as wide as each road's where it meets
/// it, and as far beyond the kerb (`inner`, 0 beside it)
fn corner(kerb: &[Point], ends: [Point; 2], inner: [f64; 2], from: Strip, to: Strip, frame: &Frame) -> Corner {
    let total: f64 = kerb.windows(2).map(|w| len(sub(w[1], w[0]))).sum::<f64>().max(1e-9);
    let n = kerb.len();
    // the line as far out from the kerb as given at each end
    let out = |at: [f64; 2]| -> Vec<Point> {
        let mut walked = 0.0;
        let mut kept: Vec<Point> = Vec::with_capacity(n);
        for (i, p) in kerb.iter().enumerate() {
            let next = sub(kerb[(i + 1).min(n - 1)], kerb[i.saturating_sub(1)]);
            let along = if i == 0 {
                ends[0]
            } else if i + 1 == n {
                ends[1]
            } else {
                unit(next)
            };
            if i > 0 {
                walked += len(sub(*p, kerb[i - 1]));
            }
            // (the road is on the left of its kerb, going from one road round to the next on its left)
            let moved = sub(*p, scale(left(along), at[0] + (at[1] - at[0]) * walked / total));
            // a strip wider than its corner is round would fold back on itself: its edge waits at the fold
            match kept.last() {
                Some(last) if dot(sub(moved, *last), next) < 0.0 && i + 1 < n => kept.push(*last),
                _ => kept.push(moved),
            }
        }
        kept
    };
    Corner {
        inner: frame.locs(&out(inner)),
        outer: frame.locs(&out([inner[0] + from.width, inner[1] + to.width])),
        strip: if from.assumed || from.kind == StripKind::SidewalkUnknown {
            from
        } else {
            to
        },
    }
}

/// The outlines of the mapped carriageway areas round some roads' ends
fn area_rings(roads: &Roads, ends: &[End], frame: &Frame) -> Vec<Vec<Point>> {
    let kerbs = ends.iter().flat_map(|e| e.kerbs).map(|p| frame.loc(p));
    let round = kerbs.fold([f64::MAX, f64::MAX, f64::MIN, f64::MIN], |b, p| {
        [b[0].min(p.0), b[1].min(p.1), b[2].max(p.0), b[3].max(p.1)]
    });
    roads
        .area_rings(round)
        .map(|ring| ring.iter().map(|p| frame.metres(*p)).collect())
        .collect()
}

/// The kerb round a corner from `a` to `b` along a mapped carriageway area's outline, where both are on it and it runs
/// from one to the other without going far round
fn mapped_kerb(rings: &[Vec<Point>], a: Point, b: Point) -> Option<Vec<Point>> {
    // the nearest place on a ring: how far, which of its segments, and where
    let nearest = |ring: &[Point], p: Point| -> Option<(f64, usize, Point)> {
        ring.windows(2)
            .enumerate()
            .map(|(k, w)| {
                let d = sub(w[1], w[0]);
                let l2 = dot(d, d);
                let t = if l2 > 1e-12 {
                    (dot(sub(p, w[0]), d) / l2).clamp(0.0, 1.0)
                } else {
                    0.0
                };
                let q = add(w[0], scale(d, t));
                (len(sub(p, q)), k, q)
            })
            .min_by(|x, y| x.0.total_cmp(&y.0))
    };
    let most = MAPPED_ROUND * len(sub(b, a)) + 2.0 * CORNER_M;
    rings
        .iter()
        .filter(|ring| ring.len() > 3)
        .filter_map(|ring| {
            let ((da, ka, qa), (db, kb, qb)) = (nearest(ring, a)?, nearest(ring, b)?);
            if da > ON_KERB_M || db > ON_KERB_M {
                return None;
            }
            let n = ring.len() - 1;
            // both ways round
            let way = |from: usize, to: usize, qa: Point, qb: Point| -> Vec<Point> {
                let mut line = vec![qa];
                let ahead = dot(sub(qb, qa), sub(ring[from + 1], ring[from])) >= 0.0;
                let steps = if from == to && ahead {
                    0
                } else {
                    (to + n - from - 1) % n + 1
                };
                line.extend((1..=steps).map(|i| ring[(from + i) % n]));
                line.push(qb);
                line
            };
            let long = |line: &[Point]| line.windows(2).map(|w| len(sub(w[1], w[0]))).sum::<f64>();
            let mut back = way(kb, ka, qb, qa);
            back.reverse();
            let on = way(ka, kb, qa, qb);
            let mut line = if long(&on) < long(&back) { on } else { back };
            if long(&line) > most {
                return None;
            }
            *line.first_mut()? = a;
            *line.last_mut()? = b;
            Some((da + db, line))
        })
        .min_by(|x, y| x.0.total_cmp(&y.0))
        .map(|(_, line)| line)
}

/// One kerb of a road's end as it really runs: in from up to [`NOSE_REACH_M`] beyond the road's mouth, along the road
/// as it is laid, and from the mouth on beside its way to the node, as far from it as at the mouth
struct KerbRun {
    /// from the node outwards
    line: Vec<Point>,
    /// how far along it each point is, and where the mouth is
    at: Vec<f64>,
    mouth: f64,
    /// which kerb of which road it is (the road, its side along the road, and the end it is seen from)
    key: (RoadId, usize, usize),
    /// it goes on past the last point
    open: bool,
}

impl KerbRun {
    fn of(end: &End, on_left: bool, frame: &Frame) -> Option<KerbRun> {
        let (id, at_end, shape) = end.road?;
        let own = Frame::at(shape.origin);
        let here = |p: &Point| frame.metres(own.loc(*p));
        let mouth = end.kerbs[usize::from(!on_left)];
        let points: Vec<Point> = if at_end {
            shape.line.points.iter().rev().map(here).collect()
        } else {
            shape.line.points.iter().map(here).collect()
        };
        let long: f64 = points.windows(2).map(|w| len(sub(w[1], w[0]))).sum();
        // beside the way, as far from it as its kerb is at a mouth there (`at_last`: at the last point, else the first)
        let beside = |way: &[Point], kerb: Point, at_last: bool| -> Option<Vec<Point>> {
            let n = way.len();
            let along = |k: usize| unit(sub(way[(k + 1).min(n - 1)], way[k.saturating_sub(1)]));
            let k = if at_last { n.checked_sub(1)? } else { 0 };
            let off = dot(sub(kerb, *way.get(k)?), left(along(k)));
            let mut line: Vec<Point> = (0..n).map(|k| add(way[k], scale(left(along(k)), off))).collect();
            crate::fit::untangle(&mut line);
            // (the road is drawn to its mouth exactly)
            *(if at_last { line.last_mut() } else { line.first_mut() })? = kerb;
            Some(line)
        };
        let [near, far] = [at_end, !at_end].map(|e| shape.mouths[usize::from(e)]);
        let mut line = beside(&crate::fit::cut_ends(&points, 0.0, long - near), mouth, true)?;
        let inside = line.len();
        // along the road as it is laid
        let count = shape.sections.len();
        let mut beyond = 0.0;
        'road: for k in 0..count {
            let s = if at_end { count - 1 - k } else { k };
            let kerb = section_kerbs(shape, s)?[usize::from(on_left == at_end)];
            for i in 0..kerb.len() {
                let p = here(&kerb[if at_end { kerb.len() - 1 - i } else { i }]);
                let step = len(sub(p, line[line.len() - 1]));
                if step < 1e-6 {
                    continue;
                }
                beyond += step;
                line.push(p);
                if beyond > NOSE_REACH_M {
                    break 'road;
                }
            }
        }
        // and through the junction at its far end
        if beyond <= NOSE_REACH_M
            && far > 0.1
            && let Some(rest) = beside(
                &crate::fit::cut_ends(&points, long - far, 0.0),
                line[line.len() - 1],
                false,
            )
        {
            line.extend(&rest[1..]);
        }
        let mut at = vec![0.0];
        for w in line.windows(2) {
            at.push(at[at.len() - 1] + len(sub(w[1], w[0])));
        }
        let mouth = at[inside - 1];
        Some(KerbRun {
            line,
            at,
            mouth,
            key: (id, usize::from(on_left == at_end), usize::from(at_end)),
            open: beyond > NOSE_REACH_M,
        })
    }

    fn length(&self) -> f64 {
        self.at[self.at.len() - 1]
    }

    /// The point this far along it, and its segment
    fn point(&self, d: f64) -> (Point, usize) {
        let k = self.at.partition_point(|a| *a <= d).clamp(1, self.at.len() - 1) - 1;
        let long = (self.at[k + 1] - self.at[k]).max(1e-9);
        let t = ((d - self.at[k]) / long).clamp(0.0, 1.0);
        (add(self.line[k], scale(sub(self.line[k + 1], self.line[k]), t)), k)
    }

    /// It from one place along it out to another
    fn between(&self, from: f64, to: f64) -> Vec<Point> {
        let mut out = vec![self.point(from).0];
        out.extend(
            (0..self.line.len())
                .filter(|&k| self.at[k] > from + 0.05 && self.at[k] < to - 0.05)
                .map(|k| self.line[k]),
        );
        out.push(self.point(to).0);
        out
    }

    /// Where two roads' facing kerbs part for good, going out from the node (this one the left kerb of the road on the
    /// right): how far along each. `None` where they never cross, as round the outside of a bend
    fn parts(&self, other: &KerbRun) -> Option<(f64, f64)> {
        let mut crossings: Vec<(f64, f64, bool)> = vec![];
        for (i, a) in self.line.windows(2).enumerate() {
            let d = sub(a[1], a[0]);
            let (x0, x1) = (a[0][0].min(a[1][0]), a[0][0].max(a[1][0]));
            let (y0, y1) = (a[0][1].min(a[1][1]), a[0][1].max(a[1][1]));
            for (j, b) in other.line.windows(2).enumerate() {
                if b[0][0].max(b[1][0]) < x0
                    || b[0][0].min(b[1][0]) > x1
                    || b[0][1].max(b[1][1]) < y0
                    || b[0][1].min(b[1][1]) > y1
                {
                    continue;
                }
                let e = sub(b[1], b[0]);
                if let Some((t, s)) = meet(a[0], d, b[0], e)
                    && (0.0..=1.0).contains(&t)
                    && (0.0..=1.0).contains(&s)
                {
                    let along = |run: &KerbRun, k: usize, t: f64| run.at[k] + t * (run.at[k + 1] - run.at[k]);
                    crossings.push((along(self, i, t), along(other, j, s), cross(d, e) > 0.0));
                }
            }
        }
        crossings.sort_by(|a, b| a.0.total_cmp(&b.0));
        // (kerbs running side by side may cross back again at once: they part where they stay apart)
        let apart = |k: usize| {
            crossings[k].2
                && crossings[k + 1..]
                    .iter()
                    .find(|c| !c.2)
                    .is_none_or(|c| c.0 - crossings[k].0 > WIGGLE_M)
        };
        (0..crossings.len())
            .find(|&k| apart(k))
            .map(|k| (crossings[k].0, crossings[k].1))
    }
}

/// Where the kerbs of the roads round one node part: its roads' ends in turn round it, each one's kerbs left and right,
/// and how far along them each one's left kerb leaves the next one's right
struct Corners<'a, 'b> {
    order: Vec<&'b End<'a>>,
    runs: Vec<[Option<KerbRun>; 2]>,
    parts: Vec<Option<(f64, f64)>>,
}

/// How far along each kerb another road's leaves it, by [`KerbRun::key`]
type Parted = HashMap<(RoadId, usize, usize), f64>;

impl<'a, 'b> Corners<'a, 'b> {
    fn round(ends: &[&'b End<'a>], node: Point, frame: &Frame) -> Corners<'a, 'b> {
        let angle = |e: &End| {
            let middle = scale(add(e.kerbs[0], e.kerbs[1]), 0.5);
            let d = sub(middle, node);
            let d = if len(d) < 0.5 { e.out } else { d };
            d[1].atan2(d[0])
        };
        let mut order = ends.to_vec();
        order.sort_by(|a, b| angle(a).total_cmp(&angle(b)));
        let runs: Vec<[Option<KerbRun>; 2]> = order
            .iter()
            .map(|e| [true, false].map(|on_left| KerbRun::of(e, on_left, frame)))
            .collect();
        let parts = (0..runs.len())
            .map(|i| {
                let b = runs[(i + 1) % runs.len()][1].as_ref()?;
                runs[i][0].as_ref()?.parts(b)
            })
            .collect();
        Corners { order, runs, parts }
    }

    /// Adds where its roads' kerbs part to `all`
    fn parted(&self, all: &mut Parted) {
        for (i, parts) in self.parts.iter().enumerate() {
            let pair = (&self.runs[i][0], &self.runs[(i + 1) % self.runs.len()][1]);
            if let (Some((at_a, at_b)), (Some(a), Some(b))) = (*parts, pair) {
                all.insert(a.key, at_a);
                all.insert(b.key, at_b);
            }
        }
    }
}

/// Whether a road, between its kerbs, runs over a point
fn covers([left, right]: &[Option<KerbRun>; 2], p: Point) -> bool {
    let (Some(left), Some(right)) = (left, right) else {
        return false;
    };
    let ring: Vec<Point> = left.line.iter().chain(right.line.iter().rev()).copied().collect();
    within(p, &ring)
}

/// The corner between two roads where their kerbs part: how far along each its curve starts, and the curve, from the
/// first road's left kerb round to the second's right
///
/// The sharper the corner, the smaller its curve, or the nose between two roads parting slowly would be far out from
/// where they part. It takes no more of either kerb than there is up to the road's mouth, but as much as a nose of
/// [`NOSE_RADIUS_M`] needs, so that no corner is a spike; and it leaves room for the corner at the kerb's other end.
/// `None` where one road all but runs on into the other.
fn nose(
    a: &KerbRun,
    b: &KerbRun,
    (at_a, at_b): (f64, f64),
    radius: f64,
    parted: &Parted,
) -> Option<(f64, f64, Vec<Point>)> {
    let corner = a.point(at_a).0;
    // how much of a kerb there is from here to the corner at its other end
    let free = |run: &KerbRun, at: f64| {
        if run.open {
            return f64::INFINITY;
        }
        let (road, side, end) = run.key;
        run.length() - at - parted.get(&(road, side, 1 - end)).copied().unwrap_or(0.0)
    };
    let free = free(a, at_a).min(free(b, at_b));
    let on = |run: &KerbRun, at: f64| {
        let d = (at + NOSE_M.min((free * NOSE_SHARE).max(0.5))).min(run.length());
        unit(sub(run.point(d).0, corner))
    };
    // half the angle between them
    let half = (dot(on(a, at_a), on(b, at_b)).clamp(-1.0, 1.0).acos() / 2.0).max(0.01);
    if half > NOSE_DEG.to_radians() / 2.0 {
        return None;
    }
    if free < SHORTEST_KERB_M {
        // (the roads cover all there is between them)
        return Some((at_a, at_b, vec![corner]));
    }
    let radius = radius / (1.0 / half.sin() - 1.0).max(1.0);
    let least = (NOSE_RADIUS_M / half.tan()).min(NOSE_M);
    let room = |run: &KerbRun, at: f64| (run.mouth - at).max(least);
    let reach = (radius / half.tan())
        .min(room(a, at_a))
        .min(room(b, at_b))
        .min(free * NOSE_SHARE);
    let (from, to) = (at_a + reach, at_b + reach);
    let ((p, i), (q, j)) = (a.point(from), b.point(to));
    // (the curve leaves each kerb the way it runs there)
    let (u, v) = (unit(sub(a.line[i], a.line[i + 1])), unit(sub(b.line[j], b.line[j + 1])));
    let control = meet(p, u, q, v)
        .filter(|(t, s)| *t > reach * 0.2 && *s > reach * 0.2 && *t < reach * 3.0 && *s < reach * 3.0)
        .map_or(corner, |(t, _)| add(p, scale(u, t)));
    let steps = 12;
    let curve = (0..=steps).map(|k| arc(p, control, q, f64::from(k) / f64::from(steps)));
    Some((from, to, curve.collect()))
}

/// The surface round a node between its roads' ends, its corners' kerbs, and the pavement round them
/// (along the outline of a mapped carriageway area in `rings`, where one runs from one road's kerb to the next's)
fn node_surface(
    round: &Corners,
    node: Point,
    frame: &Frame,
    rings: &[Vec<Point>],
    parted: &Parted,
    out: &mut Dressing,
    kerbs: &mut Vec<(usize, Vec<Point>)>,
) {
    let (order, runs) = (&round.order, &round.runs);
    if order.len() < 2 {
        return;
    }
    // each corner, from one road's left kerb round to the next one's right: where its curve is beyond a road's mouth,
    // the surface takes in the road as far as the curve
    let mut corners: Vec<(Vec<Point>, bool, bool)> = vec![];
    let mut bare = vec![false; order.len()];
    for (i, a) in order.iter().enumerate() {
        let next = (i + 1) % order.len();
        let b = order[next];
        let radius = match (on_ring(a), on_ring(b)) {
            (false, false) => CORNER_M,
            // (the ring itself goes round as one curve)
            (true, true) => f64::INFINITY,
            _ => FLARE_M,
        };
        if let Some(line) = mapped_kerb(rings, a.kerbs[0], b.kerbs[1]) {
            corners.push((line, false, false));
            continue;
        }
        if let (Some(ra), Some(rb)) = (&runs[i][0], &runs[next][1])
            && let Some((from, to, curve)) = round.parts[i].and_then(|parts| nose(ra, rb, parts, radius, parted))
        {
            let (past_a, past_b) = (from > ra.mouth, to > rb.mouth);
            let mut line = vec![];
            if !past_a {
                line.extend(ra.between(from, ra.mouth).into_iter().rev());
                line.pop();
            }
            line.extend(curve);
            if !past_b {
                line.pop();
                line.extend(rb.between(to, rb.mouth));
            }
            line.dedup_by(|a, b| len(sub(*a, *b)) < 1e-6);
            corners.push((line, past_a, past_b));
            continue;
        }
        // (two roads leaving much the same way, one still over the other's kerb as far as they go: there is no kerb
        // between them)
        bare[i] = dot(a.out, b.out) > ALIKE_DEG.to_radians().cos()
            && (covers(&runs[next], a.kerbs[0]) || covers(&runs[i], b.kerbs[1]));
        let (from, u, to, v) = (a.kerbs[0], scale(a.out, -1.0), b.kerbs[1], b.out);
        // (two roads side by side: their kerbs would only meet far on past the node, over the road they came from)
        let past = |t: f64| {
            let corner = sub(add(from, scale(u, t)), node);
            t > 0.0 && dot(corner, a.out) < -CORNER_M && dot(corner, b.out) < -CORNER_M
        };
        let line = if meet(from, u, to, scale(v, -1.0)).is_some_and(|(t, _)| past(t)) {
            easy_line(from, u, to, v)
        } else {
            kerb_line(from, u, to, v, radius)
        };
        corners.push((line, false, false));
    }
    let mut ring = vec![];
    let owner = out.ground.len();
    for (i, a) in order.iter().enumerate() {
        let b = order[(i + 1) % order.len()];
        // (a kerb the corner before took the road past its mouth on)
        if !corners[(i + order.len() - 1) % order.len()].2 {
            ring.push(a.kerbs[1]);
        }
        let (line, past_a, past_b) = corners[i].clone();
        ring.extend(&line);
        if bare[i] {
            continue;
        }
        if past_a || past_b {
            kerbs.push((owner, line));
            continue;
        }
        let mut inner = [0.0; 2];
        for (from, to) in beyond_kerb(a, true).into_iter().zip(beyond_kerb(b, false)) {
            let past = [&from, &to].map(|s| s.as_ref().map_or(0.0, |s| s.width));
            if let (Some(from), Some(to)) = (from, to)
                && from.kind == to.kind
            {
                let along = [scale(a.out, -1.0), b.out];
                out.pavements.push(corner(&line, along, inner, from, to, frame));
            }
            inner = [inner[0] + past[0], inner[1] + past[1]];
        }
        kerbs.push((owner, line));
    }
    ring.dedup_by(|a, b| len(sub(*a, *b)) < 1e-6);
    let ring = frame.locs(&ring);
    out.surfaces.push((frame.loc(node), ring.clone()));
    out.ground.push(Ground { road: None, ring });
}

/// The roads at a junction as ground: the carriageway of each as far as [`GROUND_M`] from it, all of a road inside it
fn road_ground(ends: &[End], frame: &Frame, out: &mut Dressing) {
    let mut seen: HashSet<(RoadId, usize)> = HashSet::new();
    for (id, at_end, shape) in ends.iter().filter_map(|e| e.road) {
        let own = Frame::at(shape.origin);
        let mut far = 0.0;
        let count = shape.sections.len();
        for k in 0..count {
            let s = if at_end { count - 1 - k } else { k };
            let Some([l, r]) = section_kerbs(shape, s) else { break };
            if seen.insert((id, s)) {
                let ring = l.iter().chain(r.iter().rev());
                out.ground.push(Ground {
                    road: Some(id),
                    ring: ring.map(|p| frame.loc(frame.metres(own.loc(*p)))).collect(),
                });
            }
            far += l.windows(2).map(|w| len(sub(w[1], w[0]))).sum::<f64>();
            if far > GROUND_M {
                break;
            }
        }
    }
}

/// Ends kerbs where any other piece of ground runs over them
fn clip_kerbs(kerbs: Vec<(usize, Vec<Point>)>, frame: &Frame, out: &mut Dressing) {
    let areas: Vec<Area> = out
        .ground
        .iter()
        .map(|g| Area::new(g.ring.iter().map(|p| frame.metres(*p)).collect()))
        .collect();
    for (owner, line) in kerbs {
        let others: Vec<&Area> = areas
            .iter()
            .enumerate()
            .filter(|(i, _)| *i != owner)
            .map(|(_, a)| a)
            .collect();
        for part in outside(&line, &others) {
            out.kerbs.push(frame.locs(&part));
        }
    }
    // and there is no pavement where the road runs over it
    let clear = |line: &[Loc]| {
        let over = |p: &&Loc| areas.iter().any(|a| a.holds(frame.metres(**p)));
        line.iter().filter(over).count() * 4 <= line.len()
    };
    out.pavements.retain(|c| clear(&c.outer));
}

/// Every node of a junction with others it is joined to by a road too short to show lanes of its own: each group
fn clusters(nodes: &[Id], ends: &[End]) -> Vec<Vec<Id>> {
    let mut groups: Vec<Vec<Id>> = nodes.iter().map(|&n| vec![n]).collect();
    for e in ends {
        let Some((id, _, shape)) = e.road else { continue };
        if !shape.lanes.iter().all(|l| l.paint_cut.is_none()) {
            continue;
        }
        let Some(other) = ends
            .iter()
            .find(|o| o.node != e.node && o.road.is_some_and(|(r, ..)| r == id))
        else {
            continue;
        };
        let find = |n: Id, groups: &[Vec<Id>]| groups.iter().position(|g| g.contains(&n));
        if let (Some(a), Some(b)) = (find(e.node, &groups), find(other.node, &groups))
            && a != b
        {
            let moved = groups.swap_remove(a.max(b));
            groups[a.min(b)].extend(moved);
        }
    }
    for g in &mut groups {
        g.sort_unstable();
    }
    groups
}

/// Every node of a region as it is drawn. `arms` are every node's (`regions::junction_arms`), `region` the region's
/// own movements
pub(crate) fn junction(
    store: &Store,
    roads: &Roads,
    arms: &HashMap<Id, Vec<Arm>>,
    region: &Junction,
    weights: &Weights,
) -> Dressing {
    let mut out = Dressing::default();
    let Some(first) = region.nodes.first().and_then(|n| store.node(*n)) else {
        return out;
    };
    let frame = Frame::at((first.lon, first.lat));
    let mut ends: Vec<End> = vec![];
    for &node in &region.nodes {
        for arm in arms.get(&node).into_iter().flatten() {
            let path = walk(store, arms, arm).nodes;
            if let Some(&next) = path.get(1) {
                ends.extend(end(roads, &frame, node, arm.way, next));
            }
        }
    }
    let mut kerbs = vec![];
    let rings = area_rings(roads, &ends, &frame);
    let at = |id: &Id| store.node(*id).map(|node| frame.metres((node.lon, node.lat)));
    let corners: Vec<(Point, Corners)> = region
        .nodes
        .iter()
        .filter_map(|id| {
            let here: Vec<&End> = ends.iter().filter(|e| e.node == *id).collect();
            let node = at(id)?;
            Some((node, Corners::round(&here, node, &frame)))
        })
        .collect();
    let mut parted = Parted::new();
    for (_, round) in &corners {
        round.parted(&mut parted);
    }
    for (node, round) in &corners {
        node_surface(round, *node, &frame, &rings, &parted, &mut out, &mut kerbs);
    }
    road_ground(&ends, &frame, &mut out);
    clip_kerbs(kerbs, &frame, &mut out);
    // (the lines on the roads inside it stand at the nodes tagged with them)
    let mut inside: HashSet<RoadId> = HashSet::new();
    for e in &ends {
        if let Some((id, _, shape)) = e.road
            && let Some(road) = roads.network.road(id)
            && [road.nodes.first(), road.nodes.last()]
                .iter()
                .all(|n| n.is_some_and(|n| region.nodes.contains(n)))
            && inside.insert(id)
        {
            inner_lines(store, road, shape, &frame, &mut out);
        }
    }
    for &id in &region.nodes {
        ring_lines(store, id, &ends, &frame, &mut out);
    }
    let groups = clusters(&region.nodes, &ends);
    if groups.len() == 1 {
        cross_junction(store, region, &ends, &frame, &mut out);
    } else {
        for j in movements::solve_these(store, arms, groups.iter(), weights) {
            cross_junction(store, &j, &ends, &frame, &mut out);
        }
    }
    out
}

/// Whether a way is a roundabout's ring
pub fn is_ring(tags: &crate::store::Tags) -> bool {
    matches!(crate::regions::tag(tags, "junction"), Some("roundabout" | "circular"))
}

/// The lines between a roundabout's lanes, past a node where a road joins it: from its road before to its road after,
/// counted from the island outwards
fn ring_lines(store: &Store, node: Id, ends: &[End], frame: &Frame, out: &mut Dressing) {
    let here = |flow: Flow| {
        let mut on = ends
            .iter()
            .filter(|e| e.node == node && store.way(e.way).is_some_and(|w| is_ring(&w.tags)));
        on.find(|e| e.lanes.iter().all(|l| *l == flow))
    };
    let (Some(a), Some(e)) = (here(Flow::Arriving), here(Flow::Leaving)) else {
        return;
    };
    let island_right = store.drive_side(a.way) == crate::tags::lanes::DriveSide::Left;
    let (na, ne) = (a.lanes.len(), e.lanes.len());
    for i in 1..na.min(ne) {
        // (both looking out from the node: the island is on the arriving road's left where it is on the leaving one's
        // right)
        let (ka, ke) = if island_right { (i, ne - i) } else { (na - i, i) };
        if a.paint[ka].is_empty() || e.paint[ke].is_empty() {
            continue;
        }
        let line = guide_line(a.edges[ka], scale(a.out, -1.0), e.edges[ke], e.out);
        out.guides.push(Guide {
            line: frame.locs(&line),
            strokes: e.paint[ke].clone(),
        });
    }
}

/// Adds the lines across one group of nodes, and those its approaches stop at
fn cross_junction(store: &Store, j: &Junction, ends: &[End], frame: &Frame, out: &mut Dressing) {
    let end_of = |a: usize| -> Option<&End> {
        let arm = &j.arms[a];
        ends.iter()
            .find(|e| e.node == arm.node && e.way == arm.way && arm.path.get(1) == Some(&e.next))
    };
    let controls: Vec<(Control, f64)> = (0..j.arms.len()).map(|a| control_at(store, j, a)).collect();
    let slots = |e: &End, flow: Flow| -> Vec<usize> {
        (0..e.lanes.len())
            .filter(|&k| e.lanes[k] == flow || (e.lanes[k] == Flow::Both && e.lanes.iter().all(|l| *l == Flow::Both)))
            .collect()
    };
    let areas: Vec<Area> = out
        .ground
        .iter()
        .map(|g| Area::new(g.ring.iter().map(|p| frame.metres(*p)).collect()))
        .collect();
    let ring = |way: Id| store.way(way).is_some_and(|w| is_ring(&w.tags));
    // (a roundabout's own lines run round it: [`ring_lines`])
    let round = ends.iter().any(|e| j.nodes.contains(&e.node) && ring(e.way));
    let mut drawn: Vec<[Point; 2]> = vec![];
    for approach in &j.approaches {
        let Some(a) = end_of(approach.arm) else { continue };
        // driving in, the leftmost lane is the rightmost looking out
        let mut arriving = slots(a, Flow::Arriving);
        arriving.reverse();
        let (control, node_at) = controls[approach.arm];
        let on_road = a
            .road
            .is_some_and(|(id, at_end, _)| out.stops_back.iter().any(|(e, _)| *e == (id, at_end)));
        if arriving.len() == approach.lanes.len() && !on_road {
            stop_line(store, j, approach.arm, a, &arriving, (control, node_at), frame, out);
        }
        for p in approach.pairs.iter().filter(|_| !round) {
            let Some(e) = end_of(p.exit) else { continue };
            let leaving = slots(e, Flow::Leaving);
            let (Some(&from), Some(&to)) = (arriving.get(p.lane), leaving.get(p.to)) else {
                continue;
            };
            // (a line along a turn would read as a connection from lane to lane)
            if j.turn(approach.arm, p.exit).abs() >= STRAIGHT_DEG {
                continue;
            }
            let open = control == Control::Unknown && controls[p.exit].0 == Control::Unknown;
            for (ka, ke) in [(from + 1, to), (from, to + 1)] {
                let (pa, pe) = (a.edges[ka], e.edges[ke]);
                if len(sub(pe, pa)) < SHORTEST_GUIDE_M {
                    continue;
                }
                let kerb = [ka == 0 || ka + 1 == a.edges.len(), ke == 0 || ke + 1 == e.edges.len()];
                // (kerb to kerb is a side road's mouth, not a divider; and lines nobody painted don't carry on)
                if kerb == [true, true] {
                    continue;
                }
                let painted = [!a.paint[ka].is_empty(), !e.paint[ke].is_empty()];
                if (!painted[0] && !kerb[0]) || (!painted[1] && !kerb[1]) {
                    continue;
                }
                // (a line between two directions is each one's)
                let near = |a: Point, b: Point| len(sub(a, b)) < 0.4;
                if drawn
                    .iter()
                    .any(|&[a, b]| (near(a, pa) && near(b, pe)) || (near(a, pe) && near(b, pa)))
                {
                    continue;
                }
                let line = guide_line(pa, scale(a.out, -1.0), pe, e.out);
                // only over the road, not over an island between its roads
                let off = line.iter().filter(|p| !areas.iter().any(|r| r.holds(**p))).count();
                if off > line.len() / 8 + 1 {
                    continue;
                }
                drawn.push([pa, pe]);
                // (seen going in, the approach's paint is turned about)
                let own: Vec<Stroke> = a.paint[ka]
                    .iter()
                    .rev()
                    .map(|s| Stroke {
                        offset: -s.offset,
                        ..*s
                    })
                    .collect();
                let same = own.len() == e.paint[ke].len()
                    && own
                        .iter()
                        .all(|s| e.paint[ke].iter().any(|o| o.dash == s.dash && o.colour == s.colour));
                let strokes = if open && same && !own.is_empty() {
                    own
                } else {
                    // (the middle of a double line where its two differ, or it ends at a kerb)
                    let of = own.first().or(e.paint[ke].first());
                    let colour = of.map_or([255; 3], |s| [s.colour[0], s.colour[1], s.colour[2]]);
                    let alpha = if p.guessed { GUESS_ALPHA } else { GUIDE_ALPHA };
                    vec![Stroke {
                        offset: 0.0,
                        dash: LANE_LINE,
                        colour: [colour[0], colour[1], colour[2], alpha],
                    }]
                };
                out.guides.push(Guide {
                    line: frame.locs(&line),
                    strokes,
                });
            }
        }
    }
}

/// The point `d` metres out along a road's edge from one of its ends, over every section with as many lanes
fn out_along(shape: &RoadShape, at_end: bool, edge: usize, d: f64) -> Option<Point> {
    let count = shape.lanes.len();
    let lanes = shape.lanes.get(end_section(shape, at_end))?.edges.len();
    let mut left = d;
    let mut previous: Option<Point> = None;
    for k in 0..count {
        let lines = &shape.lanes[if at_end { count - 1 - k } else { k }];
        if lines.edges.len() != lanes {
            return None;
        }
        // (`edge` counts from the left looking out)
        let line = &lines.edges[if at_end { lanes - 1 - edge } else { edge }];
        let step = |p: &Point, previous: &mut Option<Point>, left: &mut f64| -> Option<Point> {
            if let Some(from) = *previous {
                let l = len(sub(*p, from));
                if l >= *left && l > 0.0 {
                    return Some(add(from, scale(sub(*p, from), *left / l)));
                }
                *left -= l;
            }
            *previous = Some(*p);
            None
        };
        let found = if at_end {
            line.iter().rev().find_map(|p| step(p, &mut previous, &mut left))
        } else {
            line.iter().find_map(|p| step(p, &mut previous, &mut left))
        };
        if found.is_some() {
            return found;
        }
    }
    None
}

/// The give way triangle in a lane, between its left and right edges as its traffic sees them: its base to the line
/// ahead, its point to the driver
fn triangle(l: Point, r: Point) -> Vec<Point> {
    let across = sub(r, l);
    let size = (len(across) * 0.8).min(2.5);
    let (right, middle) = (unit(across), scale(add(l, r), 0.5));
    let ahead = left(right);
    let at = |x: f64, y: f64| add(middle, add(scale(right, x * size), scale(ahead, y * size)));
    vec![at(-0.35, 0.5), at(0.35, 0.5), at(0.0, -0.5), at(-0.35, 0.5)]
}

/// The line an approach stops at, across the lanes it holds (`lane_controls`): at the node that says so, or at the
/// junction where that is nearer
#[allow(clippy::too_many_arguments)]
fn stop_line(
    store: &Store,
    j: &Junction,
    arm: usize,
    end: &End,
    arriving: &[usize],
    (control, node_at): (Control, f64),
    frame: &Frame,
    out: &mut Dressing,
) {
    let Some((road, at_end, shape)) = end.road else { return };
    // (a road of lanes used both ways has no line of its own)
    if control == Control::Unknown || end.lanes.iter().all(|l| *l == Flow::Both) {
        return;
    }
    let mouth = shape.mouths[usize::from(at_end)];
    let own = Frame::at(shape.origin);
    let place = |edge: usize, back: f64| -> Option<Point> {
        if back <= 0.0 {
            return Some(end.edges[edge]);
        }
        Some(frame.metres(own.loc(out_along(shape, at_end, edge, back)?)))
    };
    let back = Some((node_at - mouth).max(0.0))
        .filter(|&d| d > 0.5 && (0..end.edges.len()).all(|k| place(k, d).is_some()))
        .unwrap_or(0.0);
    let lanes = arriving.len();
    let lined = lane_controls(store, &j.arms[arm], lanes).unwrap_or_else(|| vec![true; lanes]);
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
        // driving in, a lane's left edge is its right looking out
        if let (Some(a), Some(b)) = (place(arriving[start] + 1, back), place(arriving[k], back)) {
            out.stops.push((control, [frame.loc(a), frame.loc(b)]));
        }
        k += 1;
    }
    // (where a node says so, not at every roundabout)
    let yields = control == Control::GiveWay && node_at > 0.0;
    if yields {
        let lanes: Vec<[Option<Point>; 2]> = (0..lanes)
            .filter(|&l| lined[l])
            .map(|l| {
                [
                    place(arriving[l] + 1, back + TRIANGLE_BACK_M),
                    place(arriving[l], back + TRIANGLE_BACK_M),
                ]
            })
            .collect();
        for lane in lanes {
            if let [Some(l), Some(r)] = lane {
                out.triangles.push(frame.locs(&triangle(l, r)));
            }
        }
    }
    let behind = if yields { TRIANGLE_BACK_M } else { 0.0 };
    out.stops_back.push(((road, at_end), back + behind));
}

/// The lines on a road inside a junction, across the lanes each node tagged with one faces: at the node, wherever on the
/// road the junction's own surface runs over
fn inner_lines(store: &Store, road: &crate::network::Road, shape: &RoadShape, frame: &Frame, out: &mut Dressing) {
    let own = Frame::at(shape.origin);
    let mut along = vec![0.0];
    for w in shape.points.windows(2) {
        along.push(along[along.len() - 1] + len(sub(w[1], w[0])));
    }
    let total = along[along.len() - 1];
    for i in 1..road.nodes.len().saturating_sub(1) {
        let Some(node) = store.node(road.nodes[i]) else {
            continue;
        };
        let tag = |k: &str| crate::regions::tag(&node.tags, k);
        let (control, key) = match tag("highway") {
            Some("traffic_signals") => (Control::Signals, "traffic_signals:direction"),
            Some("stop") => (Control::Stop, "stop:direction"),
            Some("give_way") => (Control::GiveWay, "give_way:direction"),
            _ => continue,
        };
        let Some(section) = shape.sections.iter().find(|s| s.from <= i && i <= s.to) else {
            continue;
        };
        let Some(&f) = section.along.get(i - section.from) else {
            continue;
        };
        // the traffic it faces, seen along the road: as tagged along its way, else that coming to the nearer end
        let with = match tag(key).or_else(|| tag("direction")) {
            Some("forward") => !section.reversed,
            Some("backward") => section.reversed,
            _ => along[i] * 2.0 >= total,
        };
        let edges = section.edges_at(f);
        let faced: Vec<usize> = (0..edges.len().saturating_sub(1))
            .filter(|&k| section.with_road(k) == Some(with) || section.layout.model.oneway.is_some())
            .collect();
        let (Some(&first), Some(&last)) = (faced.first(), faced.last()) else {
            continue;
        };
        let u = unit(sub(shape.points[i + 1], shape.points[i - 1]));
        let at = |k: usize| frame.metres(own.loc(sub(shape.points[i], scale(left(u), edges[k]))));
        let (l, r) = (at(first), at(last + 1));
        // (its left end is on the left of the traffic that stops at it)
        let runs_with = section.with_road(first).unwrap_or(with);
        let ends = if runs_with { [l, r] } else { [r, l] };
        out.stops.push((control, ends.map(|p| frame.loc(p))));
        if control == Control::GiveWay {
            let ahead = if runs_with { u } else { scale(u, -1.0) };
            for &k in &faced {
                let edges = [at(k), at(k + 1)].map(|p| sub(p, scale(ahead, TRIANGLE_BACK_M)));
                let [l, r] = if runs_with { edges } else { [edges[1], edges[0]] };
                out.triangles.push(frame.locs(&triangle(l, r)));
            }
        }
        let from_end = if runs_with { total - along[i] } else { along[i] };
        let back = from_end - shape.mouths[usize::from(runs_with)];
        let behind = if control == Control::GiveWay {
            TRIANGLE_BACK_M
        } else {
            0.0
        };
        out.stops_back.push(((road.id, runs_with), back.max(0.0) + behind));
    }
}

/// A driveway or parking aisle meeting a road that runs straight past it, or others at a node of their own
pub fn join(store: &Store, roads: &Roads, join: &Join) -> Dressing {
    let mut out = Dressing::default();
    let Some(node) = store.node(join.node) else { return out };
    let frame = Frame::at((node.lon, node.lat));
    let ends: Vec<End> = join
        .stops
        .iter()
        .filter_map(|((node, way, next), _)| end(roads, &frame, *node, *way, *next))
        .collect();
    let through: Vec<usize> = (0..join.stops.len())
        .filter(|&k| join.stops[k].1.mitre.is_some())
        .collect();
    if ends.len() != join.stops.len() {
        return out;
    }
    let mut kerbs = vec![];
    let [a, b] = through[..] else {
        let all: Vec<&End> = ends.iter().collect();
        node_surface(
            &Corners::round(&all, [0.0; 2], &frame),
            [0.0; 2],
            &frame,
            &area_rings(roads, &ends, &frame),
            &Parted::new(),
            &mut out,
            &mut kerbs,
        );
        road_ground(&ends, &frame, &mut out);
        clip_kerbs(kerbs, &frame, &mut out);
        return out;
    };
    let sides = ends.iter().enumerate().filter(|(k, _)| *k != a && *k != b);
    for (_, side) in sides {
        let [l, r] = side.kerbs;
        let Some((_, _, shape)) = side.road else { continue };
        let length: f64 = shape.points.windows(2).map(|w| len(sub(w[1], w[0]))).sum();
        // the road past it, along its near kerb: which of its ends is to the left looking out along the driveway
        let (on_left, on_right) = if cross(side.out, ends[a].out) > 0.0 {
            (&ends[a], &ends[b])
        } else {
            (&ends[b], &ends[a])
        };
        let radius = DRIVEWAY_CORNER_M.min(length * 0.3).max(0.2);
        // round from the road's kerb into the driveway's, on each side: the driveway's kerb runs back to the road's
        let corner = |p: Point, past: &End, near: Point| -> Option<(Point, Vec<Point>)> {
            let (t, _) = meet(p, scale(side.out, -1.0), near, past.out)?;
            let c = sub(p, scale(side.out, t.clamp(-4.0, 4.0)));
            let (from, to) = (add(c, scale(past.out, radius)), add(c, scale(side.out, radius)));
            Some((c, (0..=6).map(|i| quadratic(from, c, to, f64::from(i) / 6.0)).collect()))
        };
        // (the near kerb of the road past it: its right looking out to the left, its left to the right)
        let (Some((cl, left_curve)), Some((cr, right_curve))) = (
            corner(l, on_left, on_left.kerbs[1]),
            corner(r, on_right, on_right.kerbs[0]),
        ) else {
            continue;
        };
        let inward = scale(side.out, -0.4);
        let mut ring = vec![add(left_curve[0], inward)];
        ring.extend(&left_curve);
        ring.extend(right_curve.iter().rev());
        ring.push(add(right_curve[0], inward));
        let middle = scale(add(cl, cr), 0.5);
        let ring = frame.locs(&ring);
        out.surfaces.push((frame.loc(middle), ring.clone()));
        out.ground.push(Ground { road: None, ring });
        out.kerbs.push(frame.locs(&left_curve));
        out.kerbs.push(frame.locs(&right_curve));
    }
    out
}

/// A ring in a road's own frame (metres east and north of `origin`)
pub fn area_in(ring: &[Loc], origin: Loc) -> Area {
    let frame = Frame::at(origin);
    Area::new(ring.iter().map(|p| frame.metres(*p)).collect())
}

/// Whether a line drawn across the junction runs over the middle of a road's lane line (in metres from `origin`), so that
/// the road's own would double it
pub fn carried(drawn: &Dressing, line: &[Point], origin: Loc) -> bool {
    let frame = Frame::at(origin);
    let run: f64 = line.windows(2).map(|w| len(sub(w[1], w[0]))).sum();
    let mut left = run / 2.0;
    let Some(middle) = line.windows(2).find_map(|w| {
        let l = len(sub(w[1], w[0]));
        if l >= left && l > 0.0 {
            return Some(add(w[0], scale(sub(w[1], w[0]), left / l)));
        }
        left -= l;
        None
    }) else {
        return false;
    };
    drawn.guides.iter().any(|g| {
        let mut before: Option<Point> = None;
        g.line.iter().any(|p| {
            let p = frame.metres(*p);
            let near = before.is_some_and(|a| to_segment(middle, a, p) < CARRIED_M);
            before = Some(p);
            near
        })
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::mesh::JunctionTiles;
    use crate::paint::LANE_LINE;
    use crate::store::{Node, Way};

    const M: f64 = 1.0 / 111_195.0;
    type Tags<'a> = &'a [(&'a str, &'a str)];

    fn tags(t: Tags) -> crate::store::Tags {
        t.iter().map(|(k, v)| ((*k).to_owned(), (*v).to_owned())).collect()
    }

    /// The junction of `node` as drawn, on a map of nodes (metres east and north) and ways near the equator
    fn drawn(node: Id, nodes: &[(Id, f64, f64, Tags)], ways: &[(Id, &[Id], Tags)]) -> Dressing {
        let mut store = Store::new();
        for (id, x, y, t) in nodes {
            store.set_node(
                *id,
                Node {
                    lon: x * M,
                    lat: y * M,
                    tags: tags(t),
                },
            );
        }
        for (id, nodes, t) in ways {
            store.set_way(
                *id,
                Way {
                    nodes: nodes.to_vec(),
                    tags: tags(t),
                },
            );
            store.set_country(*id, "GB");
        }
        let mut roads = Roads::new();
        let dirty = store.take_dirty();
        roads.update(&store, &dirty);
        let mut junctions = JunctionTiles::new();
        junctions.update(&store, &roads, &Weights::default(), None);
        junctions.dressing(node).cloned().unwrap()
    }

    const PRIMARY: Tags = &[("highway", "primary"), ("lanes", "2")];
    const SIDE: Tags = &[("highway", "residential")];

    /// A crossroads in one mapped area, its north-west corner cut off well back
    #[test]
    fn a_junctions_kerbs_follow_the_area_round_it() {
        let ring = [
            (-60.0, -4.0),
            (-4.0, -4.0),
            (-4.0, -40.0),
            (4.0, -40.0),
            (4.0, -4.0),
            (60.0, -4.0),
            (60.0, 4.0),
            (4.0, 4.0),
            (4.0, 45.0),
            (-4.0, 45.0),
            (-4.0, 22.0),
            (-22.0, 4.0),
            (-60.0, 4.0),
        ];
        let mut nodes: Vec<(Id, f64, f64, Tags)> = vec![
            (1, 0.0, 0.0, &[]),
            (2, -90.0, 0.0, &[]),
            (3, 90.0, 0.0, &[]),
            (4, 0.0, -70.0, &[]),
            (5, 0.0, 70.0, &[]),
        ];
        let mut round: Vec<Id> = vec![];
        for (k, &(x, y)) in ring.iter().enumerate() {
            let id = 100 + k as Id;
            nodes.push((id, x, y, &[]));
            round.push(id);
        }
        round.push(100);
        let area: Tags = &[("area:highway", "primary")];
        let ways: &[(Id, &[Id], Tags)] = &[(10, &[2, 1, 3], PRIMARY), (11, &[4, 1, 5], PRIMARY), (20, &round, area)];
        let d = drawn(1, &nodes, ways);
        // the kerb round that corner runs along the area's outline, from one road to the other
        let on = |p: &&Loc| {
            let (x, y) = (p.0 / M, p.1 / M);
            (y - x - 26.0).abs() < 1.0 && (-23.0..-3.0).contains(&x)
        };
        let corner = d.kerbs.iter().find(|k| k.iter().filter(on).count() >= 2);
        let corner = corner.unwrap_or_else(|| panic!("{:?}", d.kerbs));
        let long: f64 = corner
            .windows(2)
            .map(|w| (w[1].0 - w[0].0).hypot(w[1].1 - w[0].1))
            .sum();
        assert!(long / M > 20.0, "{}", long / M);
    }

    /// The sharpest turn any kerb takes, in degrees
    fn sharpest(d: &Dressing) -> f64 {
        let turn = |w: &[Loc]| {
            let way = |a: Loc, b: Loc| unit([b.0 - a.0, b.1 - a.1]);
            dot(way(w[0], w[1]), way(w[1], w[2])).clamp(-1.0, 1.0).acos()
        };
        let turns = d.kerbs.iter().flat_map(|k| k.windows(3).map(turn));
        turns.fold(0.0, f64::max).to_degrees()
    }

    /// Whether a place, in metres, is on the junction's road
    fn on_road(d: &Dressing, p: Point) -> bool {
        d.ground.iter().any(|g| {
            let ring: Vec<Point> = g.ring.iter().map(|p| [p.0 / M, p.1 / M]).collect();
            within(p, &ring)
        })
    }

    const ONE_WAY: Tags = &[("highway", "trunk"), ("oneway", "yes"), ("lanes", "1")];
    const RING: Tags = &[
        ("highway", "trunk"),
        ("oneway", "yes"),
        ("lanes", "1"),
        ("junction", "roundabout"),
    ];

    /// Ulceby Cross, where the A16 from Rookery Road runs onto the roundabout beside its ring, which is cut a few
    /// metres before they meet
    #[test]
    fn two_roads_running_together_slowly_meet_at_a_round_nose() {
        let nodes: &[(Id, f64, f64, Tags)] = &[
            (1, 0.0, 0.0, &[]),
            (2, -1.0, -7.0, &[]),
            (3, -0.3, -13.6, &[]),
            (4, 3.0, -23.0, &[]),
            (5, 10.0, -31.0, &[]),
            (6, -13.0, -34.0, &[]),
            (7, -15.0, -60.0, &[]),
            (8, 6.0, 14.0, &[]),
            (9, 16.0, 25.0, &[]),
        ];
        let ways: &[(Id, &[Id], Tags)] = &[
            (10, &[7, 6, 1], ONE_WAY),
            (11, &[5, 4, 3, 2], RING),
            (12, &[2, 1], RING),
            (13, &[1, 8, 9], RING),
        ];
        let d = drawn(1, nodes, ways);
        // one kerb round the nose between them, and no end of one sticking out over the road
        assert!(sharpest(&d) < 45.0, "{}: {:?}", sharpest(&d), d.kerbs);
        let nose = d.kerbs.iter().filter(|k| {
            let (first, last) = (k[0], k[k.len() - 1]);
            let furthest = k.iter().map(|p| p.1).fold(f64::MIN, f64::max);
            furthest > first.1.max(last.1) + 0.1 * M && furthest < -5.0 * M
        });
        assert_eq!(nose.count(), 1, "{:?}", d.kerbs);
        // and the road is whole up to it
        assert!(on_road(&d, [-2.5, -8.0]) && !on_road(&d, [-4.5, -20.0]));
    }

    #[test]
    fn a_small_island_between_three_roads_keeps_its_shape() {
        let nodes: &[(Id, f64, f64, Tags)] = &[
            (1, 0.0, 0.0, &[]),
            (2, 16.0, 0.0, &[]),
            (3, 8.0, -15.0, &[]),
            (4, -60.0, 8.0, &[]),
            (5, 76.0, 8.0, &[]),
            (6, 8.0, -85.0, &[]),
        ];
        let ways: &[(Id, &[Id], Tags)] = &[
            (10, &[4, 1], ONE_WAY),
            (11, &[1, 2], ONE_WAY),
            (12, &[2, 5], ONE_WAY),
            (13, &[1, 3], ONE_WAY),
            (14, &[3, 2], ONE_WAY),
            (15, &[3, 6], PRIMARY),
        ];
        let all = [1, 2, 3].map(|n| drawn(n, nodes, ways));
        for d in &all {
            assert!(sharpest(d) < 45.0, "{}: {:?}", sharpest(d), d.kerbs);
        }
        let road = |p: Point| all.iter().any(|d| on_road(d, p));
        assert!(!road([8.0, -4.8]));
        for p in [[8.0, -0.5], [4.0, -7.5], [12.0, -7.5], [2.5, -2.0], [13.5, -2.0]] {
            assert!(road(p), "{p:?}");
        }
    }

    #[test]
    fn a_side_road_joins_with_round_corners_and_the_centre_line_runs_past_it() {
        let nodes: &[(Id, f64, f64, Tags)] = &[
            (1, 0.0, 0.0, &[]),
            (2, -100.0, 0.0, &[]),
            (3, 100.0, 0.0, &[]),
            (4, 0.0, -100.0, &[]),
        ];
        let d = drawn(1, nodes, &[(10, &[2, 1, 3], PRIMARY), (11, &[4, 1], SIDE)]);
        // two corners that curve, and the main road's far kerb
        assert_eq!(d.kerbs.len(), 3);
        let bends = |k: &&Vec<Loc>| (k[0].1 - k[k.len() - 1].1).abs() > 1.0 * M;
        assert_eq!(d.kerbs.iter().filter(bends).count(), 2, "{:?}", d.kerbs);
        // the centre line carries on as it is, and no line follows a turn into the side road
        assert_eq!(d.guides.len(), 1);
        assert!(
            d.guides[0]
                .strokes
                .iter()
                .all(|s| s.dash == LANE_LINE && s.colour[3] > GUIDE_ALPHA)
        );
        assert!(
            d.guides[0].line.iter().all(|p| p.1.abs() < 0.5 * M),
            "{:?}",
            d.guides[0].line
        );
    }

    #[test]
    fn a_give_way_node_has_its_line_and_a_triangle_in_each_lane_that_stops() {
        let nodes: &[(Id, f64, f64, Tags)] = &[
            (1, 0.0, 0.0, &[]),
            (2, -100.0, 0.0, &[]),
            (3, 100.0, 0.0, &[]),
            (4, 0.0, -100.0, &[]),
            (5, 0.0, -12.0, &[("highway", "give_way")]),
        ];
        let d = drawn(1, nodes, &[(10, &[2, 1, 3], PRIMARY), (11, &[4, 5, 1], SIDE)]);
        assert_eq!(d.stops.len(), 1);
        assert_eq!(d.triangles.len(), 1);
        // its point is towards the driver, south of its base
        let t = &d.triangles[0];
        assert!(t[2].1 < t[0].1 && t[2].1 < d.stops[0].1[0].1, "{t:?}");
        // in the one lane
        assert!(t.iter().all(|p| p.0 < 0.0) || t.iter().all(|p| p.0 > 0.0), "{t:?}");
    }

    #[test]
    fn a_roundabouts_lanes_run_past_the_roads_that_join_it() {
        // a ring 40 m across, clockwise, with a road joining it from each side
        let ring: Tags = &[("highway", "primary"), ("junction", "roundabout"), ("lanes", "2")];
        let at = |k: usize| {
            let (s, c) = (-(k as f64) * std::f64::consts::PI / 6.0).sin_cos();
            (20.0 * c, 20.0 * s)
        };
        let mut nodes: Vec<(Id, f64, f64, Tags)> = (0..12).map(|k| (k as Id + 1, at(k).0, at(k).1, &[][..])).collect();
        nodes.extend([(21, 120.0, 0.0, &[][..]), (22, -120.0, 0.0, &[][..])]);
        let round: Vec<Id> = (1..=12).chain([1]).collect();
        let ways: &[(Id, &[Id], Tags)] = &[(10, &round, ring), (11, &[21, 1], PRIMARY), (12, &[22, 7], PRIMARY)];
        let d = drawn(1, &nodes, ways);
        let past = d
            .guides
            .iter()
            .filter(|g| g.strokes.iter().any(|s| s.dash == LANE_LINE));
        assert!(past.count() >= 1, "{:?}", d.guides);
        // and no line leads off it: its lanes are its own
        assert!(
            d.guides
                .iter()
                .all(|g| g.strokes.iter().all(|s| s.colour[3] > GUIDE_ALPHA))
        );
    }

    #[test]
    fn a_guide_over_the_middle_of_a_lane_line_carries_it() {
        let origin = (0.0, 0.0);
        let frame = Frame::at(origin);
        let drawn = |y: f64| Dressing {
            guides: vec![Guide {
                line: frame.locs(&[[-5.0, y], [25.0, y]]),
                strokes: vec![],
            }],
            ..Dressing::default()
        };
        let line = [[0.0, 0.0], [4.0, 0.0], [20.0, 0.0]];
        assert!(carried(&drawn(0.5), &line, origin));
        assert!(!carried(&drawn(3.0), &line, origin));
        assert!(!carried(&Dressing::default(), &line, origin));
    }
}
