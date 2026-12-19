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
use crate::graph::{Kind, LaneGraph};
use crate::regions::{Regions, tag};
use crate::route::{Graph, Route};
use crate::store::Store;
use crate::tags::lanes::Direction;

/// A lane change's cost in seconds: a base, and more where the room before the next junction is short
const CHANGE_S: f64 = 2.0;
const SHORT_BLOCK_S: f64 = 60.0;
const SHORT_BLOCK_M: f64 = 50.0;
/// no lane change with less room than this before a junction (never at the line)
const LAST_CHANGE_M: f64 = 10.0;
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
        let allowed = store.way(lane.way).is_none_or(|w| {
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
        });
        if allowed {
            on_route.insert(id, i);
            reach.insert(id, (i, last));
        }
    }
    // links between them, reversed, with their costs
    let mut into: HashMap<usize, Vec<(usize, f64, Kind)>> = HashMap::new();
    for link in &lanes.links {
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
    fn short_room_costs_more() {
        assert!(change_cost(200.0).unwrap() < change_cost(30.0).unwrap());
        assert_eq!(change_cost(5.0), None);
    }
}
