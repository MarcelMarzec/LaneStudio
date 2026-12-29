//! Lanes to use along a route (plan step 6b): the road route of [`crate::route`] taken lane by lane through the lane
//! graph ([`crate::graph`]).
//!
//! Working back from the destination, each lane on the route gets the cost of carrying on from it: staying in lane,
//! changing to a neighbour where the lane graph links them (`change:lanes`, so never across a solid line), or taking a
//! connector at a junction. A lane change costs more the less room is left before the next junction, so changes come
//! early, and none is made in the last few metres. Lanes the mode may not use (`bus:lanes`, `access:lanes`… for the
//! mode, by [`crate::access`]) are left out. Every lane with a finite cost leads on; the cheapest are the ones to use.

use std::cmp::Ordering;
use std::collections::{BinaryHeap, HashMap};

use crate::access::{self, Question};
use crate::geo::distance_m;
use crate::graph::{Kind, LaneGraph, LaneId};
use crate::regions::{Regions, tag};
use crate::route::{Graph, Route};
use crate::store::Store;
use crate::tags::lanes::Direction;

/// A lane change's cost in seconds: a base, and more where the room before the next junction is short
const CHANGE_S: f64 = 2.0;
const SHORT_BLOCK_S: f64 = 60.0;
const SHORT_BLOCK_M: f64 = 50.0;
/// no lane change with less room than this before a junction (never at the line)
pub(crate) const LAST_CHANGE_M: f64 = 10.0;
/// a lane that ends, merging into its neighbour
const MERGE_S: f64 = 1.0;
/// lanes within this many seconds of the cheapest are lanes to use
const TO_USE_S: f64 = 0.5;

/// The route lane by lane: the lane graph's lanes in order and the link taken into each after the first, and every
/// lane on the route with its cost of carrying on to the destination
#[derive(Clone, Debug, PartialEq)]
pub struct LaneRoute {
    pub lanes: Vec<usize>,
    pub links: Vec<Kind>,
    /// lanes on the route, each with the first arc of the road route it lies along and its cost to go (seconds)
    pub costs: HashMap<usize, (usize, f64)>,
    /// every lane along the route the mode may use, with the first and last arcs (by place in the route) it lies along
    pub reach: HashMap<usize, (usize, usize)>,
}

impl LaneRoute {
    /// The lanes to use on the route's piece of road that lies along arc `arc`: those within a moment of the cheapest
    pub fn to_use(&self, arc: usize) -> Vec<usize> {
        let here: Vec<(usize, f64)> = self
            .costs
            .iter()
            .filter(|(_, (a, _))| *a == arc)
            .map(|(&l, &(_, c))| (l, c))
            .collect();
        let best = here.iter().map(|(_, c)| *c).fold(f64::INFINITY, f64::min);
        let mut out: Vec<usize> = here
            .into_iter()
            .filter(|(_, c)| *c <= best + TO_USE_S)
            .map(|(l, _)| l)
            .collect();
        out.sort_unstable();
        out
    }

    /// The lanes along the route's `i`th arc, each with its cost to go where it leads on (`None`: it doesn't), and
    /// whether it is a lane to use there
    pub fn lanes_at(&self, i: usize) -> Vec<(usize, Option<f64>, bool)> {
        let here: Vec<(usize, Option<f64>)> = self
            .reach
            .iter()
            .filter(|(_, (a, b))| *a <= i && i <= *b)
            .map(|(&l, _)| (l, self.costs.get(&l).map(|&(_, c)| c)))
            .collect();
        let best = here.iter().filter_map(|(_, c)| *c).fold(f64::INFINITY, f64::min);
        let mut out: Vec<_> = here
            .into_iter()
            .map(|(l, c)| (l, c, c.is_some_and(|c| c <= best + TO_USE_S)))
            .collect();
        out.sort_unstable_by_key(|(l, _, _)| *l);
        out
    }
}

/// The cost of a lane change with `room` metres left before the next junction; `None` where too close to change
fn change_cost(room: f64) -> Option<f64> {
    (room >= LAST_CHANGE_M).then(|| CHANGE_S + SHORT_BLOCK_S * (-room / SHORT_BLOCK_M).exp())
}

#[derive(Clone, Copy, PartialEq)]
struct Entry(f64, usize);

impl Eq for Entry {}

impl Ord for Entry {
    fn cmp(&self, other: &Self) -> Ordering {
        other.0.total_cmp(&self.0)
    }
}

impl PartialOrd for Entry {
    fn partial_cmp(&self, other: &Self) -> Option<Ordering> {
        Some(self.cmp(other))
    }
}

/// Whether a road graph's mode may drive in a lane: open to it, or to one it is part of
pub(crate) fn may_use(store: &Store, road: &Graph, lane: &LaneId) -> bool {
    store.way(lane.way).is_none_or(|w| {
        let forward = match lane.lane.direction {
            Direction::Forward => Some(true),
            Direction::Backward => Some(false),
            Direction::BothWays => None,
        };
        let q = Question {
            mode: road.mode.key,
            forward,
            lane: Some(lane.lane.index),
            at: road.at,
            ..Default::default()
        };
        tag(&w.tags, "highway").is_some()
            && !access::access(&w.tags, &q).is_some_and(|a| matches!(a.value.as_str(), "no" | "use_sidepath"))
    })
}

/// A road graph's arcs along a lane, the way it is driven, and whether that is its way's own; none where the mode can't
/// drive it, one for most lanes, two for a lane used
/// both ways (a road of one shared lane, a centre turn lane)
pub(crate) fn runs(store: &Store, lanes: &LaneGraph, road: &Graph, lane: usize) -> Vec<(bool, Vec<usize>)> {
    let id = lanes.lanes[lane];
    let (low, high) = lanes.spans[lane];
    let Some(nodes) = store.way(id.way).and_then(|w| w.nodes.get(low..=high)) else {
        return vec![];
    };
    let run = |forward: bool| -> Vec<usize> {
        let pairs = nodes.windows(2);
        let mut arcs: Vec<usize> = pairs
            .filter_map(|n| match forward {
                true => road.arc(id.way, n[0], n[1]),
                false => road.arc(id.way, n[1], n[0]),
            })
            .collect();
        if !forward {
            arcs.reverse();
        }
        if arcs.len() + 1 == nodes.len() { arcs } else { vec![] }
    };
    let ways: &[bool] = match id.lane.direction {
        Direction::Forward => &[true],
        Direction::Backward => &[false],
        Direction::BothWays => &[true, false],
    };
    ways.iter()
        .map(|&forward| (forward, run(forward)))
        .filter(|(_, arcs)| !arcs.is_empty())
        .collect()
}

/// The road route `route` (over `road`'s arcs) lane by lane, starting in `start` (a lane of the route's first piece)
/// or else its best lane; `None` where no lane on the route leads to the destination
pub fn lanes_along(
    store: &Store,
    lanes: &LaneGraph,
    regions: &Regions,
    road: &Graph,
    route: &Route,
    start: Option<usize>,
) -> Option<LaneRoute> {
    let arcs: Vec<_> = route.arcs.iter().map(|&a| &road.arcs[a]).collect();
    if arcs.is_empty() {
        return None;
    }
    // room before the next junction from each arc's start, along the route
    let mut room = vec![0.0; arcs.len()];
    for i in (0..arcs.len()).rev() {
        let on = if i + 1 < arcs.len() && regions.of(arcs[i].to).is_none() {
            room[i + 1]
        } else {
            0.0
        };
        room[i] = arcs[i].metres + on;
    }
    // the route's lanes: those along each arc, going its way, that the mode may use; each with its first arc
    let mut on_route: HashMap<usize, usize> = HashMap::new();
    let mut reach: HashMap<usize, (usize, usize)> = HashMap::new();
    for (id, lane) in lanes.lanes.iter().enumerate() {
        let (low, high) = lanes.spans[id];
        let covers = |arc: &&crate::route::Arc| {
            let (a, b) = if arc.forward {
                (arc.at, arc.at + 1)
            } else {
                (arc.at - 1, arc.at)
            };
            arc.way == lane.way
                && low <= a
                && b <= high
                && match lane.lane.direction {
                    Direction::Forward => arc.forward,
                    Direction::Backward => !arc.forward,
                    Direction::BothWays => true,
                }
        };
        let Some(i) = arcs.iter().position(covers) else {
            continue;
        };
        let last = arcs.iter().rposition(covers).unwrap_or(i);
        let allowed = may_use(store, road, lane);
        if allowed {
            on_route.insert(id, i);
            reach.insert(id, (i, last));
        }
    }
    // links between them, reversed, with their costs
    let mut into: HashMap<usize, Vec<(usize, f64, Kind)>> = HashMap::new();
    // (a route starting or ending inside a junction, on a roundabout or between two carriageways: its lanes there lead
    // on node by node, as no connector starts or ends on them)
    let around = |lane: usize| {
        let nodes = &store.way(lanes.lanes[lane].way)?.nodes;
        regions.of(*nodes.get(lanes.spans[lane].0)?)
    };
    let within: Vec<_> = reach
        .iter()
        .filter(|(l, (a, b))| (*a == 0 || *b + 1 == arcs.len()) && lanes.inside.contains(l))
        .filter_map(|(&l, _)| around(l))
        .collect();
    let inner = lanes.inner.iter().filter(|l| {
        let inside = if lanes.inside.contains(&l.from) { l.from } else { l.to };
        !within.is_empty() && around(inside).is_some_and(|r| within.contains(&r))
    });
    for link in lanes.links.iter().chain(inner) {
        let (Some(&i), Some(&j)) = (on_route.get(&link.from), on_route.get(&link.to)) else {
            continue;
        };
        if j < i {
            continue;
        }
        let cost = match link.kind {
            Kind::Change => match change_cost(room[i]) {
                Some(c) => c,
                None => continue,
            },
            Kind::Merge => MERGE_S,
            Kind::Along | Kind::Fork | Kind::Connector => 0.0,
        };
        into.entry(link.to).or_default().push((link.from, cost, link.kind));
    }
    // costs to go, from the destination back
    let last = arcs.len() - 1;
    let mut cost: HashMap<usize, f64> = HashMap::new();
    let mut next: HashMap<usize, (usize, Kind)> = HashMap::new();
    let mut heap = BinaryHeap::new();
    for (&lane, &i) in &on_route {
        if i == last {
            cost.insert(lane, 0.0);
            heap.push(Entry(0.0, lane));
        }
    }
    while let Some(Entry(c, lane)) = heap.pop() {
        if cost.get(&lane).is_some_and(|&best| c > best) {
            continue;
        }
        for &(from, step, kind) in into.get(&lane).map_or(&[][..], |v| v.as_slice()) {
            let total = c + step;
            if cost.get(&from).is_none_or(|&best| total < best) {
                cost.insert(from, total);
                next.insert(from, (lane, kind));
                heap.push(Entry(total, from));
            }
        }
    }
    let costs: HashMap<usize, (usize, f64)> = on_route
        .iter()
        .filter_map(|(&l, &i)| Some((l, (i, *cost.get(&l)?))))
        .collect();
    let first = match start {
        Some(lane) if costs.contains_key(&lane) => lane,
        Some(_) => return None,
        None => costs
            .iter()
            .filter(|(_, (i, _))| *i == 0)
            .min_by(|a, b| a.1.1.total_cmp(&b.1.1).then(a.0.cmp(b.0)))
            .map(|(&l, _)| l)?,
    };
    let mut path = vec![first];
    let mut kinds = vec![];
    let mut at = first;
    while let Some(&(lane, kind)) = next.get(&at) {
        path.push(lane);
        kinds.push(kind);
        at = lane;
        if path.len() > lanes.lanes.len() {
            break;
        }
    }
    Some(LaneRoute {
        lanes: path,
        links: kinds,
        costs,
        reach,
    })
}

/// How much of a piece of road a lane change takes, as shares of its length: the route keeps to its lane before, eases
/// across over the middle and keeps to the new lane after
const CHANGE_FROM: f64 = 0.35;
const CHANGE_TO: f64 = 0.65;
/// lanes whose ends are this near meet; those that don't are joined by a curve over this much of each
const MEET_M: f64 = 0.5;
const CURVE_M: f64 = 8.0;

/// The point a share `f` of the way along a line (longitude and latitude, short enough to measure flat)
fn point_at(line: &[(f64, f64)], f: f64) -> (f64, f64) {
    let lengths: Vec<f64> = line
        .windows(2)
        .map(|w| (w[1].0 - w[0].0).hypot(w[1].1 - w[0].1))
        .collect();
    let total: f64 = lengths.iter().sum();
    let mut d = f.clamp(0.0, 1.0) * total;
    for (i, l) in lengths.iter().enumerate() {
        if d <= *l || i + 1 == lengths.len() {
            let t = if *l > 0.0 { (d / l).clamp(0.0, 1.0) } else { 0.0 };
            return (
                line[i].0 + (line[i + 1].0 - line[i].0) * t,
                line[i].1 + (line[i + 1].1 - line[i].1) * t,
            );
        }
        d -= l;
    }
    line[line.len() - 1]
}

/// The part of a line between two shares of its length
fn part(line: &[(f64, f64)], from: f64, to: f64) -> Vec<(f64, f64)> {
    let lengths: Vec<f64> = line
        .windows(2)
        .map(|w| (w[1].0 - w[0].0).hypot(w[1].1 - w[0].1))
        .collect();
    let total: f64 = lengths.iter().sum::<f64>().max(1e-12);
    let mut out = vec![point_at(line, from)];
    let mut walked = 0.0;
    for (i, l) in lengths.iter().enumerate() {
        walked += l;
        let f = walked / total;
        if f > from && f < to {
            out.push(line[i + 1]);
        }
    }
    out.push(point_at(line, to));
    out
}

/// Joins the end of a line to another with a curve, over the last and first few metres of the two, where the lanes they
/// follow don't meet end to end (across a node inside a junction, which has no connector drawn, or where a road gains
/// lanes); gives what is left of the other
fn curve_on(before: &mut Vec<(f64, f64)>, line: Vec<(f64, f64)>) -> Vec<(f64, f64)> {
    let metres = |l: &[(f64, f64)]| l.windows(2).map(|w| distance_m(w[0], w[1])).sum::<f64>();
    let (Some(&end), Some(&start)) = (before.last(), line.first()) else {
        return line;
    };
    if before.len() < 2 || line.len() < 2 || distance_m(end, start) < MEET_M {
        return line;
    }
    let share = |l: &[(f64, f64)]| (CURVE_M / metres(l).max(1e-6)).min(0.45);
    let (cut, skip) = (share(before), share(&line));
    let from = part(before, 1.0 - cut, 1.0);
    let onto = part(&line, 0.0, skip);
    let (a, c) = (from[0], onto[onto.len() - 1]);
    // (each end keeps its lane's direction, for a third of the way across)
    let third = distance_m(a, c) / 3.0;
    let towards = |p: (f64, f64), q: (f64, f64)| {
        let k = third / distance_m(p, q).max(1e-6);
        (p.0 + (q.0 - p.0) * k, p.1 + (q.1 - p.1) * k)
    };
    let (p, q) = (towards(a, from[1]), towards(c, onto[onto.len() - 2]));
    *before = part(before, 0.0, 1.0 - cut);
    for s in 1..10 {
        let t = f64::from(s) / 10.0;
        let u = 1.0 - t;
        let (k0, k1, k2, k3) = (u * u * u, 3.0 * u * u * t, 3.0 * u * t * t, t * t * t);
        before.push((
            k0 * a.0 + k1 * p.0 + k2 * q.0 + k3 * c.0,
            k0 * a.1 + k1 * p.1 + k2 * q.1 + k3 * c.1,
        ));
    }
    part(&line, skip, 1.0)
}

/// Lanes as the lane layer draws them, and a junction's connectors as it lays them: `across` gives the line of the one
/// between two lanes of the lane graph
pub struct LaneLines<'a> {
    pub store: &'a Store,
    pub roads: &'a crate::roads::Roads,
    pub lanes: &'a LaneGraph,
    pub across: &'a dyn Fn(usize, usize) -> Option<Vec<(f64, f64)>>,
}

impl LaneLines<'_> {
    /// A lane's middle, the way it is driven; empty where it isn't drawn
    fn line(&self, lane: usize) -> Vec<(f64, f64)> {
        let id = self.lanes.lanes[lane];
        let nodes = self.store.way(id.way).map(|w| &w.nodes[..]).unwrap_or_default();
        self.roads.lane_line(id.way, nodes, self.lanes.spans[lane], id.lane)
    }

    /// A route drawn lane by lane (the Route tool's line): each lane's middle in turn, easing across in an S-bend over
    /// the middle of a piece where the route changes lane, and across each junction on the connector it takes; in
    /// longitude and latitude
    pub fn drawn(&self, lanes: &[usize], links: &[Kind]) -> Vec<(f64, f64)> {
        let mut pieces: Vec<Vec<(f64, f64)>> = vec![];
        let far = |a: &(f64, f64), b: &(f64, f64)| (a.0 - b.0).hypot(a.1 - b.1);
        for (i, &l) in lanes.iter().enumerate() {
            let link = i.checked_sub(1).and_then(|k| links.get(k));
            if link == Some(&Kind::Connector)
                && let Some(line) = (self.across)(lanes[i - 1], l)
            {
                pieces.push(line);
            }
            let mut line = self.line(l);
            if line.len() < 2 {
                continue;
            }
            // (a lane used both ways, drawn the way its way goes: turned the way the route goes along it)
            if self.lanes.lanes[l].lane.direction == Direction::BothWays {
                let (first, last) = (line[0], line[line.len() - 1]);
                let turned = match pieces.last().filter(|p| p.len() >= 2 && link != Some(&Kind::Change)) {
                    Some(before) => far(&before[before.len() - 1], &last) < far(&before[before.len() - 1], &first),
                    None => lanes.get(i + 1).is_some_and(|&next| {
                        let next = self.line(next);
                        next.first()
                            .zip(next.last())
                            .is_some_and(|(a, b)| far(&first, a).min(far(&first, b)) < far(&last, a).min(far(&last, b)))
                    }),
                };
                if turned {
                    line.reverse();
                }
            }
            match pieces.last_mut() {
                Some(before) if link == Some(&Kind::Change) && before.len() >= 2 => {
                    // (smoothstep across, the two lanes taken at the same share of the piece)
                    let mut bend = part(before, 0.0, CHANGE_FROM);
                    let steps = 12;
                    for s in 1..steps {
                        let f = CHANGE_FROM + (CHANGE_TO - CHANGE_FROM) * s as f64 / steps as f64;
                        let u = (s as f64 / steps as f64).clamp(0.0, 1.0);
                        let w = u * u * (3.0 - 2.0 * u);
                        let (p, q) = (point_at(before, f), point_at(&line, f));
                        bend.push((p.0 + (q.0 - p.0) * w, p.1 + (q.1 - p.1) * w));
                    }
                    bend.extend(part(&line, CHANGE_TO, 1.0));
                    *before = bend;
                }
                Some(before) => {
                    let rest = curve_on(before, line);
                    pieces.push(rest);
                }
                None => pieces.push(line),
            }
        }
        let mut out: Vec<(f64, f64)> = pieces.into_iter().flatten().collect();
        out.dedup();
        out
    }

    /// The same up to the start of the last lane: what leads into it
    pub fn drawn_to(&self, lanes: &[usize], links: &[Kind]) -> Vec<(f64, f64)> {
        let Some((&last, before)) = lanes.split_last() else {
            return vec![];
        };
        let mut line = self.drawn(before, links);
        if links.last() == Some(&Kind::Connector)
            && let Some(&from) = before.last()
        {
            line.extend((self.across)(from, last).unwrap_or_default());
        }
        line.extend(self.line(last).first());
        line.dedup();
        line
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::graph::build;
    use crate::movements::{Weights, solve};
    use crate::roads::Roads;
    use crate::route::{Mode, Search};
    use crate::store::{Id, Node, Tags, Way};

    const M: f64 = 1.0 / 111_195.0;

    fn tags(pairs: &[(&str, &str)]) -> Tags {
        pairs.iter().map(|(k, v)| ((*k).to_owned(), (*v).to_owned())).collect()
    }

    /// A crossroads at node 1: from the west, way 9 (node 6 to node 2, 200 m) then way 10 (node 2 to the junction,
    /// 100 m), both one-way in; arms north (11), east (12, one-way out) and south (13)
    fn crossroads(before: &[(&str, &str)], approach: &[(&str, &str)]) -> Store {
        let mut s = Store::new();
        for (id, x, y) in [
            (1, 0.0, 0.0),
            (2, -100.0, 0.0),
            (6, -300.0, 0.0),
            (3, 0.0, 100.0),
            (4, 100.0, 0.0),
            (5, 0.0, -100.0),
        ] {
            s.set_node(
                id,
                Node {
                    lon: x * M,
                    lat: y * M,
                    tags: vec![],
                },
            );
        }
        let mut road = |id, nodes: Vec<Id>, t: Tags| s.set_way(id, Way { nodes, tags: t });
        road(9, vec![6, 2], tags(before));
        road(10, vec![2, 1], tags(approach));
        road(11, vec![1, 3], tags(&[("highway", "residential")]));
        road(
            12,
            vec![1, 4],
            tags(&[("highway", "primary"), ("oneway", "yes"), ("lanes", "2")]),
        );
        road(13, vec![1, 5], tags(&[("highway", "residential")]));
        s
    }

    const TWO: &[(&str, &str)] = &[("highway", "primary"), ("oneway", "yes"), ("lanes", "2")];
    const TURNS: &[(&str, &str)] = &[
        ("highway", "primary"),
        ("oneway", "yes"),
        ("lanes", "2"),
        ("turn:lanes", "left|through;right"),
    ];

    type Driven = (Vec<(Id, usize)>, Vec<Kind>);

    /// The lanes driven from way 9 to `to`'s arc from node 1, starting in way 9's lane `start` (from the left): each
    /// as way and lane, with the links taken
    fn drive(mut s: Store, start: Option<usize>, to: Id, far: Id) -> Option<Driven> {
        let mut roads = Roads::new();
        let dirty = s.take_dirty();
        roads.update(&s, &dirty);
        let regions = Regions::solve(&s);
        let junctions = solve(&s, &regions, &Weights::default());
        let lanes = build(&s, &roads, &regions, &junctions);
        let road = Graph::build(&s, Mode::CAR);
        let at = s.node(far).map(|n| (n.lon, n.lat))?;
        let route = road.search(&Search {
            starts: vec![(road.arc(9, 6, 2)?, 0.0)],
            goals: vec![(road.arc(to, 1, far)?, 0.0)],
            goal_at: at,
            within: None,
            restrictions: true,
        })?;
        let first = start.and_then(|k| {
            lanes
                .lanes
                .iter()
                .position(|l| l.way == 9 && l.lane.direction == Direction::Forward && l.lane.index == k)
        });
        let r = lanes_along(&s, &lanes, &regions, &road, &route, first)?;
        let path = r
            .lanes
            .iter()
            .map(|&l| (lanes.lanes[l].way, lanes.lanes[l].lane.index))
            .collect();
        Some((path, r.links))
    }

    #[test]
    fn a_route_takes_the_lane_its_turn_is_made_from() {
        let s = crossroads(TWO, TURNS);
        let (left, _) = drive(s, None, 11, 3).unwrap();
        assert_eq!(left.last(), Some(&(11, 0)));
        assert!(left.contains(&(10, 0)), "{left:?}");
        let (ahead, _) = drive(crossroads(TWO, TURNS), None, 12, 4).unwrap();
        assert!(ahead.contains(&(10, 1)), "{ahead:?}");
    }

    #[test]
    fn a_lane_change_comes_early() {
        // from the right lane of way 9, left at the junction: the change is made on way 9, with room to spare
        let (path, links) = drive(crossroads(TWO, TURNS), Some(1), 11, 3).unwrap();
        assert_eq!(links.iter().filter(|k| **k == Kind::Change).count(), 1);
        assert_eq!(&path[..2], &[(9, 1), (9, 0)], "{path:?}");
    }

    #[test]
    fn no_change_across_a_solid_line() {
        // way 9 marked no change: the change waits for way 10
        let mut before = TWO.to_vec();
        before.push(("change:lanes", "no|no"));
        let (path, _) = drive(crossroads(&before, TURNS), Some(1), 11, 3).unwrap();
        assert_eq!(&path[..3], &[(9, 1), (10, 1), (10, 0)], "{path:?}");
        // no change on either: the right lane of way 9 can't turn left, and the route starts in the left lane
        let mut approach = TURNS.to_vec();
        approach.push(("change:lanes", "no|no"));
        assert_eq!(drive(crossroads(&before, &approach), Some(1), 11, 3), None);
        let (path, links) = drive(crossroads(&before, &approach), None, 11, 3).unwrap();
        assert_eq!(path[0], (9, 0));
        assert!(!links.contains(&Kind::Change));
    }

    #[test]
    fn lanes_the_mode_may_not_use_are_left_out() {
        // the left lane of way 10 is a bus lane: a car turning left has no lane to turn from
        let mut approach = TURNS.to_vec();
        approach.push(("bus:lanes", "designated|"));
        approach.push(("motor_vehicle:lanes", "no|"));
        assert_eq!(drive(crossroads(TWO, &approach), None, 11, 3), None);
    }

    #[test]
    fn a_route_is_drawn_lane_by_lane_with_an_s_bend_at_a_change() {
        // from the right lane of way 9 into its left lane, then left at the junction
        let mut s = crossroads(TWO, TURNS);
        let mut roads = Roads::new();
        let dirty = s.take_dirty();
        roads.update(&s, &dirty);
        let regions = Regions::solve(&s);
        let junctions = solve(&s, &regions, &Weights::default());
        let lanes = build(&s, &roads, &regions, &junctions);
        let road = Graph::build(&s, Mode::CAR);
        let at = s.node(3).map(|n| (n.lon, n.lat)).unwrap();
        let route = road
            .search(&Search {
                starts: vec![(road.arc(9, 6, 2).unwrap(), 0.0)],
                goals: vec![(road.arc(11, 1, 3).unwrap(), 0.0)],
                goal_at: at,
                within: None,
                restrictions: true,
            })
            .unwrap();
        let first = lanes
            .lanes
            .iter()
            .position(|l| l.way == 9 && l.lane.direction == Direction::Forward && l.lane.index == 1);
        let r = lanes_along(&s, &lanes, &regions, &road, &route, first).unwrap();
        let lines = LaneLines {
            store: &s,
            roads: &roads,
            lanes: &lanes,
            across: &|_, _| None,
        };
        let line = lines.drawn(&r.lanes, &r.links);
        assert!(line.len() > 10);
        // way 9's two lanes: the line starts on the right one and leaves way 9 on the left one
        let way = s.way(9).unwrap().nodes.clone();
        let span = lanes.spans[first.unwrap()];
        let lane = |k| {
            roads.lane_line(
                9,
                &way,
                span,
                crate::tags::lanes::LaneRef {
                    direction: Direction::Forward,
                    index: k,
                },
            )
        };
        let (left, right) = (lane(0), lane(1));
        let near = |p: (f64, f64), q: (f64, f64)| (p.0 - q.0).hypot(p.1 - q.1) < 1e-7;
        assert!(near(line[0], right[0]), "{:?} {:?}", line[0], right[0]);
        assert!(line.iter().any(|p| near(*p, *left.last().unwrap())));
    }

    #[test]
    fn short_room_costs_more() {
        assert!(change_cost(200.0).unwrap() < change_cost(30.0).unwrap());
        assert_eq!(change_cost(5.0), None);
    }
}
