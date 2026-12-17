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
//!   connectors from one approach never cross.
//!
//! Lanes across a road are spread evenly over its width, the way line as its middle; the fit's offsets come later.

use crate::geo::EARTH_RADIUS_M;
use crate::movements::{ArmEnd, Junction};
use crate::roads::way_width;
use crate::store::{Id, Store};
use crate::tags::lanes::DriveSide;
use crate::tags::profile::Profile;

/// The radius of a junction's kerbs where they turn the corner, in metres
pub const KERB_RADIUS_M: f64 = 4.0;
/// The most of an arm's way to the next junction its mouth may take
pub const MOUTH_SHARE: f64 = 0.45;
/// How far along an arm another arm's kerbs are looked for, in metres
const REACH_M: f64 = 80.0;

type P = [f64; 2];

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
    a[0].hypot(a[1])
}
fn left(u: P) -> P {
    [-u[1], u[0]]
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
    pub line: Vec<(f64, f64)>,
}

/// A junction's geometry, in longitude and latitude
#[derive(Clone, Debug, PartialEq)]
pub struct Geometry {
    /// how far along each arm its mouth is from its node, in metres
    pub mouths: Vec<f64>,
    pub surface: Vec<(f64, f64)>,
    /// each approach's arm and its stop line, from its left end to its right, driving in
    pub stop_lines: Vec<(usize, [(f64, f64); 2])>,
    pub connectors: Vec<Connector>,
}

/// An arm in metres: its node, its direction out, its half width, its path, and its lanes across
struct Shape {
    node: P,
    out: P,
    half: f64,
    path: Vec<P>,
    /// the lanes across from its left kerb to its right, looking out: (arriving lane in driving order, or leaving)
    slots: Vec<Slot>,
}

#[derive(Clone, Copy, PartialEq)]
enum Slot {
    Arriving(usize),
    Both,
    Leaving(usize),
}

impl Shape {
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

    /// The offset of a lane's middle from the way line, left positive looking out
    fn offset(&self, slot: Slot) -> Option<f64> {
        let k = self.slots.iter().position(|s| *s == slot)?;
        let lane = 2.0 * self.half / self.slots.len() as f64;
        Some(self.half - (k as f64 + 0.5) * lane)
    }
}

/// Solves a junction's geometry
pub fn geometry(store: &Store, junction: &Junction, profile: Option<&Profile>) -> Option<Geometry> {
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
        .map(|arm| shape(store, arm, profile, &to_m))
        .collect::<Option<_>>()?;

    // mouths: past every crossing of another arm's kerbs, and a corner
    let n = shapes.len();
    let mut mouths = vec![0.0; n];
    for a in 0..n {
        let sa = &shapes[a];
        let kerbs_a = [
            add(sa.node, mul(left(sa.out), sa.half)),
            sub(sa.node, mul(left(sa.out), sa.half)),
        ];
        let mut reach: f64 = 0.0;
        for (b, sb) in shapes.iter().enumerate() {
            if b == a {
                continue;
            }
            let kerbs_b = [
                add(sb.node, mul(left(sb.out), sb.half)),
                sub(sb.node, mul(left(sb.out), sb.half)),
            ];
            for ka in kerbs_a {
                for kb in kerbs_b {
                    if let Some((t, s)) = meet(ka, sa.out, kb, sb.out)
                        && (0.0..=REACH_M).contains(&t)
                        && s >= 0.0
                    {
                        reach = reach.max(t);
                    }
                }
            }
        }
        let room = sa.length() * MOUTH_SHARE;
        mouths[a] = (reach + KERB_RADIUS_M).max(sa.half + 1.0).min(room.max(1.0));
    }

    // the mouths' kerb points, looking out: left and right
    let ends: Vec<(P, P, P, P)> = (0..n)
        .map(|a| {
            let (p, u) = shapes[a].along(mouths[a]);
            let l = left(u);
            (add(p, mul(l, shapes[a].half)), sub(p, mul(l, shapes[a].half)), p, u)
        })
        .collect();

    // the surface: the arms in turn anticlockwise round the junction's middle, each corner rounded
    let middle = mul(shapes.iter().fold([0.0, 0.0], |s, sh| add(s, sh.node)), 1.0 / n as f64);
    let mut order: Vec<usize> = (0..n).collect();
    order.sort_by(|&x, &y| {
        let ax = sub(ends[x].2, middle);
        let ay = sub(ends[y].2, middle);
        ax[1].atan2(ax[0]).total_cmp(&ay[1].atan2(ay[0]))
    });
    let mut surface: Vec<P> = vec![];
    for (i, &a) in order.iter().enumerate() {
        let b = order[(i + 1) % n];
        let (_, right_a, _, _) = ends[a];
        let (left_a, ..) = ends[a];
        surface.push(right_a);
        surface.push(left_a);
        // from a's left kerb round to b's right kerb
        let (_, right_b, _, ub) = ends[b];
        let ua = ends[a].3;
        let corner = meet(left_a, mul(ua, -1.0), right_b, mul(ub, -1.0))
            .filter(|(t, s)| *t > 0.0 && *s > 0.0)
            .map(|(t, _)| sub(left_a, mul(ua, t)));
        if let Some(c) = corner {
            for k in 1..8 {
                let t = k as f64 / 8.0;
                surface.push(add(
                    add(mul(left_a, (1.0 - t) * (1.0 - t)), mul(c, 2.0 * t * (1.0 - t))),
                    mul(right_b, t * t),
                ));
            }
        }
    }

    // stop lines across each approach's own lanes, and connectors
    let mut stop_lines = vec![];
    let mut connectors = vec![];
    for approach in &junction.approaches {
        let a = approach.arm;
        let (p, u, l) = (ends[a].2, ends[a].3, left(ends[a].3));
        let lanes = approach.lanes.len();
        let lane_w = 2.0 * shapes[a].half / shapes[a].slots.len().max(1) as f64;
        let offsets: Vec<f64> = (0..lanes).filter_map(|i| shapes[a].offset(Slot::Arriving(i))).collect();
        if offsets.len() == lanes && lanes > 0 {
            // driving in, the left end is the first lane's left edge
            let first = offsets[0];
            let last = offsets[lanes - 1];
            let edge = |o: f64, outward: f64| to_ll(add(p, mul(l, o + outward)));
            let toward = if last > first { 1.0 } else { -1.0 };
            stop_lines.push((
                a,
                [edge(first, -toward * lane_w / 2.0), edge(last, toward * lane_w / 2.0)],
            ));
        }
        // each exit's approach lanes, in order, to its lanes in order
        let mut exits: Vec<usize> = approach.lanes.iter().flat_map(|l| l.exits.iter().copied()).collect();
        exits.sort_unstable();
        exits.dedup();
        for e in exits {
            let using: Vec<usize> = (0..lanes).filter(|&i| approach.lanes[i].exits.contains(&e)).collect();
            let m = junction.arms[e].exit_lanes;
            if m == 0 {
                continue;
            }
            for (k, &i) in using.iter().enumerate() {
                let j = (((k as f64 + 0.5) * m as f64 / using.len() as f64) - 0.5)
                    .round()
                    .clamp(0.0, (m - 1) as f64) as usize;
                let (Some(oi), Some(oj)) = (shapes[a].offset(Slot::Arriving(i)), shapes[e].offset(Slot::Leaving(j)))
                else {
                    continue;
                };
                let start = add(p, mul(l, oi));
                let (pe, ue) = (ends[e].2, ends[e].3);
                let end = add(pe, mul(left(ue), oj));
                let line = curve(start, mul(u, -1.0), end, ue);
                connectors.push(Connector {
                    from: (a, i),
                    to: (e, j),
                    guessed: approach.lanes[i].guessed,
                    line: line.into_iter().map(to_ll).collect(),
                });
            }
        }
    }
    Some(Geometry {
        mouths,
        surface: surface.into_iter().map(to_ll).collect(),
        stop_lines,
        connectors,
    })
}

/// A curve leaving `start` along `u` and arriving at `end` along `v`, as points about a metre apart. Where the two
/// directions meet ahead of both ends it is a straight, the widest circular arc that fits the corner, and a straight,
/// so its heading turns one way only and never tighter than it must; otherwise (an approach and exit side by side or
/// offset across) a cubic with handles a third of the way.
fn curve(start: P, u: P, end: P, v: P) -> Vec<P> {
    let chord = length(sub(end, start));
    let turn = cross(u, v).atan2(u[0] * v[0] + u[1] * v[1]);
    if let Some((t, s)) = meet(start, u, end, mul(v, -1.0))
        && t > 0.0
        && s > 0.0
        && t < 2.0 * chord
        && s < 2.0 * chord
        && turn.abs() > 5f64.to_radians()
    {
        let corner = add(start, mul(u, t));
        let reach = t.min(s);
        let radius = reach / (turn.abs() / 2.0).tan();
        let (p1, p2) = (sub(corner, mul(u, reach)), add(corner, mul(v, reach)));
        let side = if turn > 0.0 { left(u) } else { mul(left(u), -1.0) };
        let centre = add(p1, mul(side, radius));
        let from = sub(p1, centre);
        let arc = radius * turn.abs();
        let mut points = straight(start, p1);
        let steps = (arc.ceil() as usize).clamp(4, 200);
        for k in 1..=steps {
            let a = turn * k as f64 / steps as f64;
            let (sin, cos) = a.sin_cos();
            points.push(add(
                centre,
                [from[0] * cos - from[1] * sin, from[0] * sin + from[1] * cos],
            ));
        }
        points.extend(straight(p2, end).into_iter().skip(1));
        return points;
    }
    let (c1, c2) = (add(start, mul(u, chord / 3.0)), sub(end, mul(v, chord / 3.0)));
    let steps = (chord.ceil() as usize).clamp(4, 200);
    (0..=steps)
        .map(|k| {
            let t = k as f64 / steps as f64;
            let s = 1.0 - t;
            add(
                add(mul(start, s * s * s), mul(c1, 3.0 * s * s * t)),
                add(mul(c2, 3.0 * s * t * t), mul(end, t * t * t)),
            )
        })
        .collect()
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

fn shape(store: &Store, arm: &ArmEnd, profile: Option<&Profile>, to_m: &dyn Fn(&Id) -> Option<P>) -> Option<Shape> {
    let way = store.way(arm.way)?;
    let path: Vec<P> = arm.path.iter().map(to_m).collect::<Option<_>>()?;
    let node = *path.first()?;
    let out = [arm.out.to_radians().cos(), arm.out.to_radians().sin()];
    let arriving = arm.approach.len();
    let leaving = arm.exit_lanes;
    // looking out, right-hand traffic arrives on the left: its rightmost lane (driving in) by the kerb
    let mut slots: Vec<Slot> = vec![];
    let right_hand = store.drive_side(arm.way) == DriveSide::Right;
    if right_hand {
        slots.extend((0..arriving).rev().map(Slot::Arriving));
        slots.extend((0..arm.both_lanes).map(|_| Slot::Both));
        slots.extend((0..leaving).map(Slot::Leaving));
    } else {
        // left-hand traffic arrives on the right, its leftmost lane (driving in) by the kerb
        slots.extend((0..leaving).map(Slot::Leaving));
        slots.extend((0..arm.both_lanes).map(|_| Slot::Both));
        slots.extend((0..arriving).rev().map(Slot::Arriving));
    }
    if slots.is_empty() {
        slots.push(Slot::Both);
    }
    Some(Shape {
        node,
        out,
        half: way_width(&way.tags, profile) / 2.0,
        path,
        slots,
    })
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
        s
    }

    fn metres(p: (f64, f64)) -> P {
        [p.0 / M, p.1 / M]
    }

    #[test]
    fn a_crossroads_stops_its_roads_past_the_corners() {
        let store = crossroads();
        let regions = Regions::solve(&store);
        let junction = solve(&store, &regions, &Weights::default()).remove(0);
        let g = geometry(&store, &junction, None).unwrap();
        // roads 6 m wide at right angles: their kerbs cross 3 m out, so the mouths are 3 + 4 m out
        for d in &g.mouths {
            assert!((d - 7.0).abs() < 0.01, "{:?}", g.mouths);
        }
        assert!(g.surface.len() > 8);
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
    fn connectors_turn_smoothly_without_loops() {
        let store = crossroads();
        let regions = Regions::solve(&store);
        let junction = solve(&store, &regions, &Weights::default()).remove(0);
        let g = geometry(&store, &junction, None).unwrap();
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
        let line = curve([0.0, 0.0], [1.0, 0.0], [10.0, 6.0], [0.0, 1.0]);
        assert_eq!(line.first(), Some(&[0.0, 0.0]));
        let last = line.last().unwrap();
        assert!(length(sub(*last, [10.0, 6.0])) < 1e-9);
        for p in line.iter().filter(|p| p[0] > 4.0 + 1e-9) {
            assert!((length(sub(*p, [4.0, 6.0])) - 6.0).abs() < 1e-9, "{p:?}");
        }
    }
}
