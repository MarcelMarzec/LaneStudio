//! The gap between the two carriageways of a dual carriageway. Few are mapped, so where the two one-way roads of one
//! street run side by side the ground between their kerbs is shaded as a faint verge: a guess, under everything mapped
//! there (islands, grass, kerbs, paths).
//!
//! The two are told by their name or number and their class. The older of the two roads draws the gap, along as much of
//! it as the other runs beside, so it is filled once.

use std::collections::{HashMap, HashSet};

use crate::geo::EARTH_RADIUS_M;
use crate::network::RoadId;
use crate::reference::{Point, add, dot, len, scale, sub, unit};
use crate::roads::RoadShape;
use crate::roadside::StripKind;
use crate::store::{Store, Tags};
use crate::tags::tag;

/// The widest gap between two carriageways that is a verge, and the least worth shading, in metres
const WIDEST_M: f64 = 15.0;
const LEAST_M: f64 = 0.3;
/// how far apart the gap is measured along the road
const STEP_M: f64 = 4.0;
/// how nearly opposite ways the two run
const AGAINST: f64 = -0.85;

/// A stretch of the gap beside a road: along the road's own side of it, and along the other road's, in the road's frame
#[derive(Clone, Debug, PartialEq)]
pub struct Reservation {
    pub near: Vec<Point>,
    pub far: Vec<Point>,
}

/// One section of a one-way road that could be half of a dual carriageway
#[derive(Debug, PartialEq)]
struct Half {
    section: usize,
    name: Option<String>,
    number: Option<String>,
    class: String,
    /// its side of the gap, the way its traffic drives, in longitude and latitude
    line: Vec<(f64, f64)>,
}

/// The halves of dual carriageways by road, with their bounds (west, south, east, north)
#[derive(Debug, Default)]
pub struct Halves {
    of: HashMap<RoadId, ([f64; 4], Vec<Half>)>,
}

/// Which side of a section, looking along the road, is towards the other carriageway: `None` where its traffic runs
/// both ways
pub fn inner_side(shape: &RoadShape, s: usize) -> Option<usize> {
    let section = shape.sections.get(s)?;
    let with = section.with_road(0)?;
    let one_way = (1..section.refs().len()).all(|k| section.with_road(k) == Some(with));
    let right = shape.keep_left.get(s) == Some(&with);
    one_way.then_some(usize::from(right))
}

fn half(store: &Store, shape: &RoadShape, s: usize) -> Option<Half> {
    let (section, lines) = (shape.sections.get(s)?, shape.lanes.get(s)?);
    let tags = &store.way(section.way)?.tags;
    let class = tag(tags, "highway")?;
    let on_ground = |t: &Tags| {
        ["bridge", "tunnel", "junction"]
            .iter()
            .all(|k| matches!(tag(t, k), None | Some("no")))
    };
    if lines.paint_cut.is_none() || class.ends_with("_link") || !on_ground(tags) || tag(tags, "oneway").is_none() {
        return None;
    }
    let (name, number) = (
        tag(tags, "name").map(str::to_owned),
        tag(tags, "ref").map(str::to_owned),
    );
    if name.is_none() && number.is_none() {
        return None;
    }
    let side = inner_side(shape, s)?;
    // beyond whatever is tagged on that side
    let strips = section.road_strips()[side];
    let tagged = strips.iter().filter(|s| s.kind != StripKind::SidewalkUnknown).count();
    let edge = if side == 0 {
        lines.edges.first()
    } else {
        lines.edges.last()
    };
    let line = if tagged == 0 {
        edge
    } else {
        lines.sides[side].get(tagged - 1)
    }?;
    let (east, north) = frame(shape.origin);
    let mut line: Vec<(f64, f64)> = line
        .iter()
        .map(|p| (shape.origin.0 + p[0] / east, shape.origin.1 + p[1] / north))
        .collect();
    if section.with_road(0) == Some(false) {
        line.reverse();
    }
    Some(Half {
        section: s,
        name,
        number,
        class: class.to_owned(),
        line,
    })
}

/// Metres to a degree east and north of a place
fn frame(origin: (f64, f64)) -> (f64, f64) {
    let north = EARTH_RADIUS_M.to_radians();
    (north * origin.1.to_radians().cos(), north)
}

fn near(a: &[f64; 4], b: &[f64; 4]) -> bool {
    a[0] <= b[2] && b[0] <= a[2] && a[1] <= b[3] && b[1] <= a[3]
}

/// Both halves of one street: of a class, and with the same number or name
fn same_street(a: &Half, b: &Half) -> bool {
    let same = |x: &Option<String>, y: &Option<String>| x.is_some() && x == y;
    a.class == b.class && (same(&a.number, &b.number) || same(&a.name, &b.name))
}

impl Halves {
    /// Reads the roads changed again, and gives every road whose gaps are to be worked out again: those changed and
    /// those beside where they were or are
    pub fn update(
        &mut self,
        store: &Store,
        shapes: &HashMap<RoadId, RoadShape>,
        changed: impl Iterator<Item = RoadId>,
    ) -> HashSet<RoadId> {
        let mut touched: Vec<[f64; 4]> = vec![];
        for id in changed {
            touched.extend(self.of.remove(&id).map(|(b, _)| b));
            let Some(shape) = shapes.get(&id) else { continue };
            let halves: Vec<Half> = (0..shape.sections.len())
                .filter_map(|s| half(store, shape, s))
                .collect();
            if halves.is_empty() {
                continue;
            }
            let (east, north) = frame(shape.origin);
            let (dx, dy) = (WIDEST_M / east, WIDEST_M / north);
            let b = halves.iter().flat_map(|h| &h.line).fold(
                [f64::INFINITY, f64::INFINITY, f64::NEG_INFINITY, f64::NEG_INFINITY],
                |b, p| {
                    [
                        b[0].min(p.0 - dx),
                        b[1].min(p.1 - dy),
                        b[2].max(p.0 + dx),
                        b[3].max(p.1 + dy),
                    ]
                },
            );
            touched.push(b);
            self.of.insert(id, (b, halves));
        }
        let beside = |b: &[f64; 4]| touched.iter().any(|t| near(t, b));
        self.of
            .iter()
            .filter(|(_, (b, _))| beside(b))
            .map(|(id, _)| *id)
            .collect()
    }

    /// The gaps a road draws, between it and the other carriageway where that is the newer road of the two, and its
    /// sections with another carriageway beside most of them
    pub fn beside(&self, id: RoadId, shape: &RoadShape) -> (Vec<Reservation>, Vec<usize>) {
        let Some((bounds, halves)) = self.of.get(&id) else {
            return (vec![], vec![]);
        };
        let (east, north) = frame(shape.origin);
        let to_m = |p: &(f64, f64)| [(p.0 - shape.origin.0) * east, (p.1 - shape.origin.1) * north];
        let mut out = vec![];
        let mut between = vec![];
        for half in halves {
            // the other carriageway's side of the gap, each piece the way its traffic drives
            let others: Vec<(bool, Point, Point)> = self
                .of
                .iter()
                .filter(|(other, (b, _))| **other != id && near(b, bounds))
                .flat_map(|(other, (_, halves))| halves.iter().map(move |h| (*other > id, h)))
                .filter(|(_, h)| same_street(half, h))
                .flat_map(|(newer, h)| h.line.windows(2).map(move |w| (newer, to_m(&w[0]), to_m(&w[1]))))
                .collect();
            if others.is_empty() {
                continue;
            }
            // (its traffic keeps the other carriageway on the side away from its own kerb)
            let right = shape.keep_left.get(half.section) == Some(&true);
            let line: Vec<Point> = half.line.iter().map(to_m).collect();
            let mut run: (Vec<Point>, Vec<Point>) = (vec![], vec![]);
            let mut ended = |run: &mut (Vec<Point>, Vec<Point>)| {
                let (near, far) = std::mem::take(run);
                if near.len() > 1 {
                    out.push(Reservation { near, far });
                }
            };
            let stations = stations(&line);
            let mut beside = 0;
            for &(p, along) in &stations {
                let across = if right {
                    [along[1], -along[0]]
                } else {
                    [-along[1], along[0]]
                };
                // the nearest of the other carriageway straight across
                let hit = others
                    .iter()
                    .filter_map(|(newer, a, b)| {
                        let d = sub(*b, *a);
                        let gap = straight_across(p, across, *a, d)?;
                        (dot(unit(d), along) < AGAINST).then_some((gap, *newer))
                    })
                    .min_by(|a, b| a.0.total_cmp(&b.0));
                beside += usize::from(hit.is_some());
                match hit {
                    Some((gap, true)) if gap > LEAST_M => {
                        run.0.push(p);
                        run.1.push(add(p, scale(across, gap)));
                    }
                    _ => ended(&mut run),
                }
            }
            ended(&mut run);
            if beside * 2 > stations.len() {
                between.push(half.section);
            }
        }
        (out, between)
    }
}

/// How far across from `p` a segment from `a` along `d` is met, within the widest gap
fn straight_across(p: Point, across: Point, a: Point, d: Point) -> Option<f64> {
    let cross = across[0] * d[1] - across[1] * d[0];
    if cross.abs() < 1e-9 {
        return None;
    }
    let to = sub(a, p);
    let gap = (to[0] * d[1] - to[1] * d[0]) / cross;
    let t = (to[0] * across[1] - to[1] * across[0]) / cross;
    ((0.0..=WIDEST_M).contains(&gap) && (0.0..=1.0).contains(&t)).then_some(gap)
}

/// A line's own points and places every few metres between them, each with the way the line runs there
fn stations(line: &[Point]) -> Vec<(Point, Point)> {
    let mut out: Vec<(Point, Point)> = vec![];
    for (i, w) in line.windows(2).enumerate() {
        let (d, l) = (sub(w[1], w[0]), len(sub(w[1], w[0])));
        if l < 1e-6 {
            continue;
        }
        let along = scale(d, 1.0 / l);
        // (at a corner, the way between the two)
        let first = match out.last() {
            Some((_, before)) if i > 0 => unit(add(*before, along)),
            _ => along,
        };
        out.push((w[0], first));
        let steps = (l / STEP_M).ceil() as usize;
        out.extend((1..steps).map(|k| (add(w[0], scale(d, k as f64 / steps as f64)), along)));
    }
    if let (Some(&last), Some(&(_, along))) = (line.last(), out.last()) {
        out.push((last, along));
    }
    out
}
