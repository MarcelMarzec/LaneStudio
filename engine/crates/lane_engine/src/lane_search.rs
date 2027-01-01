//! The route between two points, found lane by lane over the lane graph ([`crate::graph`]): the Route tool's A to B.
//!
//! A road route given lanes afterwards may ask for what no lane does. Here each step is one a vehicle in its lane may
//! take: on along the lane, into the lane beside it where `change:lanes` lets it, or over a junction by one of the
//! lane's own connectors, which follow its arrows, its signs, connectivity relations and the lanes beside it. The turn
//! restrictions part way along are carried from step to step, and barriers hold inside a road as at its ends.
//!
//! A lane change costs more the less room there is for it, so changes come where the road is long enough and are never
//! made for nothing. Turning back, and a turn the lanes' arrows leave out ([`LaneGraph::unserved`]), are last resorts.

use std::cmp::Ordering;
use std::collections::{BinaryHeap, HashMap};

use crate::geo::distance_m;
use crate::graph::{Kind, LaneGraph, Link};
use crate::lane_route::{LAST_CHANGE_M, LaneLines, LaneRoute, MERGE_S, change_cost, lanes_along};
use crate::lane_routes::{Run, Ways};
use crate::regions::Regions;
use crate::route::{Active, Graph, Route};
use crate::store::Id;
use crate::tags::lanes::{Direction, DriveSide};

/// a lane this much further from a route's end than the nearest costs this much more to start or end in: the lane
/// pointed at, unless another saves more
const ASIDE_S_PER_M: f64 = 5.0;
/// lanes further than this from the nearest are no end of the route
const ASIDE_M: f64 = 15.0;
/// changes of lane on one piece of road at most, and the metres each takes to be easy
const CHANGES: usize = 5;
const EASY_M: f64 = 30.0;
/// a change of lane in less than that costs up to this much more
const TIGHT_S: f64 = 12.0;
/// a lane gained is entered for this much, so a route keeps to its own lane where both go on
const FORK_S: f64 = 0.2;
/// a turn no lane's arrows are for, and turning back, on top of the turn itself
const UNSERVED_S: f64 = 40.0;
const TURN_BACK_S: f64 = 40.0;
/// going all the way round a roundabout to turn back
const ROUND_S: f64 = 5.0;
/// how far ahead the next junction is looked for, in metres
const AHEAD_M: f64 = 200.0;
/// at most this many steps are looked at
const STEPS: usize = 400_000;

/// A route found: its arcs over the road graph and its lanes
#[derive(Clone, Debug, PartialEq)]
pub struct Found {
    pub route: Route,
    pub lanes: LaneRoute,
}

/// A place in the search: a lane driven one way from one of its arcs on
struct State {
    lane: usize,
    run: usize,
    /// the arc of its run it starts at
    first: usize,
    active: Active,
    changes: usize,
    /// the best cost here, before driving the piece
    cost: f64,
    before: Option<usize>,
    link: Option<Kind>,
    /// the arcs driven to it since the state before, that state's own among them (none by a change of lane)
    arcs: Vec<usize>,
}

struct Entry {
    f: f64,
    g: f64,
    state: usize,
    /// the end reached from the state
    end: Option<usize>,
}

impl PartialEq for Entry {
    fn eq(&self, other: &Self) -> bool {
        self.cmp(other).is_eq()
    }
}
impl Eq for Entry {}
impl PartialOrd for Entry {
    fn partial_cmp(&self, other: &Self) -> Option<Ordering> {
        Some(self.cmp(other))
    }
}
impl Ord for Entry {
    fn cmp(&self, other: &Self) -> Ordering {
        other.f.total_cmp(&self.f).then(other.state.cmp(&self.state))
    }
}

/// A lane a route may start or end in: its run, the arc along it, how far along that arc (0 to 1) and what it costs
struct End {
    lane: usize,
    run: usize,
    arc: usize,
    share: f64,
    cost: f64,
}

struct Lanes<'a> {
    ways: Ways<'a>,
    runs: Vec<Vec<Run>>,
    out: HashMap<usize, Vec<(&'a Link, f64)>>,
    of_way: HashMap<Id, Vec<usize>>,
}

impl<'a> Lanes<'a> {
    fn new(ways: Ways<'a>) -> Lanes<'a> {
        let lg = ways.lg;
        let runs = (0..lg.lanes.len())
            .map(|l| if ways.usable(l) { ways.runs(l) } else { vec![] })
            .collect();
        let mut out: HashMap<usize, Vec<(&Link, f64)>> = HashMap::new();
        for link in lg.links.iter().chain(&lg.excepted).chain(&lg.inner) {
            out.entry(link.from).or_default().push((link, 0.0));
        }
        for link in &lg.unserved {
            out.entry(link.from).or_default().push((link, UNSERVED_S));
        }
        for link in &lg.back {
            out.entry(link.from).or_default().push((link, ROUND_S));
        }
        let mut of_way: HashMap<Id, Vec<usize>> = HashMap::new();
        for (l, id) in lg.lanes.iter().enumerate() {
            of_way.entry(id.way).or_default().push(l);
        }
        Lanes {
            ways,
            runs,
            out,
            of_way,
        }
    }

    fn out_of(&self, lane: usize) -> &[(&'a Link, f64)] {
        self.out.get(&lane).map_or(&[], Vec::as_slice)
    }

    /// The lanes a point is on or beside
    fn ends(&self, lines: &LaneLines, at: (f64, f64)) -> Vec<End> {
        let g = self.ways.g;
        let k = at.1.to_radians().cos();
        let mut found: Vec<(End, f64)> = vec![];
        for (arc, share, off) in g.nearest_all(at) {
            for &lane in self.of_way.get(&g.arcs[arc].way).into_iter().flatten() {
                for (run, r) in self.runs[lane].iter().enumerate() {
                    let Some(i) = r.arcs.iter().position(|&a| a == arc) else {
                        continue;
                    };
                    let line = lines.drawn(&[lane], &[]);
                    let near = line.windows(2).map(|w| {
                        let flat = |p: (f64, f64)| ((p.0 - at.0) * k, p.1 - at.1);
                        let (p, q) = (flat(w[0]), flat(w[1]));
                        let d = (q.0 - p.0, q.1 - p.1);
                        let t = -(p.0 * d.0 + p.1 * d.1) / (d.0 * d.0 + d.1 * d.1).max(1e-18);
                        let t = t.clamp(0.0, 1.0);
                        crate::hypot(p.0 + d.0 * t, p.1 + d.1 * t) * 111_195.0
                    });
                    let near = near.fold(f64::INFINITY, f64::min);
                    let near = if near.is_finite() { near } else { off };
                    let end = End {
                        lane,
                        run,
                        arc: i,
                        share,
                        cost: 0.0,
                    };
                    found.push((end, near));
                }
            }
        }
        let nearest = found.iter().map(|f| f.1).fold(f64::INFINITY, f64::min);
        found
            .into_iter()
            .filter(|(_, near)| near - nearest <= ASIDE_M)
            .map(|(end, near)| End {
                cost: (near - nearest) * ASIDE_S_PER_M,
                ..end
            })
            .collect()
    }

    /// The metres from a run's end to the next junction along its road, up to [`AHEAD_M`]
    fn after(&self, lane: usize, run: usize) -> f64 {
        let (mut lane, mut run, mut metres) = (lane, run, 0.0);
        while metres < AHEAD_M {
            let last = self.runs[lane][run].last();
            if self.ways.regions.of(self.ways.g.arcs[last].to).is_some() {
                return metres;
            }
            let next = self.out_of(lane).iter().find_map(|(l, _)| {
                (matches!(l.kind, Kind::Along | Kind::Fork | Kind::Merge) || self.ways.past(last, l))
                    .then(|| {
                        let meets = |r: &Run| self.ways.meets(last, r.first(), l.kind);
                        Some((l.to, self.runs[l.to].iter().position(meets)?))
                    })
                    .flatten()
            });
            let Some((to, r)) = next else { return metres };
            (lane, run) = (to, r);
            metres += self.runs[lane][run].metres.max(0.1);
        }
        metres
    }

    /// The lane beside the middle of the road going back the other way from a lane's end: its lane and run
    fn back(&self, lane: usize, run: usize) -> Option<(usize, usize)> {
        let (lg, g) = (self.ways.lg, self.ways.g);
        let last = self.runs[lane][run].last();
        let id = lg.lanes[lane];
        let left = self.ways.store.drive_side(id.way) == DriveSide::Left;
        let beside = self.of_way[&id.way].iter().filter_map(|&l| {
            let other = lg.lanes[l];
            if other.start != id.start
                || id.lane.direction != Direction::BothWays && other.lane.direction == id.lane.direction
            {
                return None;
            }
            let r = self.runs[l].iter().position(|r| g.reverses(last, r.first()))?;
            Some((l, r, other.lane.index))
        });
        if left {
            beside.max_by_key(|b| b.2)
        } else {
            beside.min_by_key(|b| b.2)
        }
        .map(|b| (b.0, b.1))
    }
}

/// a route by lanes this many times as long as the roads' own, and this much more, goes by the roads instead: the lanes
/// mapped there lead nowhere near
const FAR_ROUND: f64 = 2.0;
const FAR_ROUND_S: f64 = 120.0;

/// The quickest route between two points and its lanes: found lane by lane for traffic on the road, else (on foot or by
/// bicycle, whose ways have no lanes, or where lanes don't lead there) along the roads, with lanes where they carry on
/// all the way
pub fn route(
    lines: &LaneLines,
    regions: &Regions,
    g: &Graph,
    from: (f64, f64),
    to: (f64, f64),
) -> Option<(Route, Option<LaneRoute>)> {
    let road = g.between(from, to)?;
    if !matches!(g.mode.key, "bicycle" | "foot")
        && let Some(found) = between(lines, regions, g, from, to)
        && found.route.seconds <= road.seconds * FAR_ROUND + FAR_ROUND_S
    {
        return Some((found.route, Some(found.lanes)));
    }
    let lanes = lanes_along(lines.store, lines.lanes, regions, g, &road, None);
    Some((road, lanes))
}

/// The quickest route from one point to another that lanes lead along, `lines` the lanes as drawn; `None` where none do
pub fn between(lines: &LaneLines, regions: &Regions, g: &Graph, from: (f64, f64), to: (f64, f64)) -> Option<Found> {
    let (store, lg): (_, &LaneGraph) = (lines.store, lines.lanes);
    let lanes = Lanes::new(Ways { store, lg, regions, g });
    let (starts, ends) = (lanes.ends(lines, from), lanes.ends(lines, to));
    // (inside a junction lanes go on node by node: only one the route starts or ends in is driven so)
    let around = |lane: usize| {
        let nodes = &store.way(lg.lanes[lane].way)?.nodes;
        regions.of(*nodes.get(lg.spans[lane].0)?)
    };
    let within: Vec<&[Id]> = starts
        .iter()
        .chain(&ends)
        .filter(|e| lg.inside.contains(&e.lane))
        .filter_map(|e| around(e.lane))
        .collect();
    let ahead = |arc: usize| {
        let at = store.node(g.arcs[arc].from).map_or(to, |n| (n.lon, n.lat));
        g.least_seconds(distance_m(at, to))
    };

    let mut states: Vec<State> = vec![];
    let mut known: HashMap<(usize, usize, usize, Active, usize), usize> = HashMap::new();
    let mut heap: BinaryHeap<Entry> = BinaryHeap::new();
    let mut add = |states: &mut Vec<State>, heap: &mut BinaryHeap<Entry>, s: State| {
        let key = (s.lane, s.run, s.first, s.active, s.changes);
        let (g, f) = (s.cost, s.cost + ahead(lanes.runs[s.lane][s.run].arcs[s.first]));
        let state = match known.get(&key) {
            Some(&i) if states[i].cost <= s.cost => return,
            Some(&i) => {
                states[i] = s;
                i
            }
            None => {
                states.push(s);
                known.insert(key, states.len() - 1);
                states.len() - 1
            }
        };
        heap.push(Entry { f, g, state, end: None });
    };
    for start in &starts {
        let arc = lanes.runs[start.lane][start.run].arcs[start.arc];
        for active in g.came(arc) {
            let s = State {
                lane: start.lane,
                run: start.run,
                first: start.arc,
                active,
                changes: 0,
                // (the part of the first arc before the start costs nothing)
                cost: start.cost - start.share * g.arcs[arc].seconds,
                before: None,
                link: None,
                arcs: vec![],
            };
            add(&mut states, &mut heap, s);
        }
    }
    let share_of = |s: &State| {
        let from = starts
            .iter()
            .find(|e| (e.lane, e.run, e.arc) == (s.lane, s.run, s.first));
        from.map_or(0.0, |e| e.share)
    };
    let mut steps = 0;
    while let Some(Entry {
        g: cost, state, end, ..
    }) = heap.pop()
    {
        if let Some(e) = end {
            return Some(found(&states, state, &ends[e], &lanes, &starts));
        }
        steps += 1;
        if steps > STEPS {
            return None;
        }
        let s = &states[state];
        if cost > s.cost {
            continue;
        }
        let (lane, run, first, active, changes) = (s.lane, s.run, s.first, s.active, s.changes);
        let started = states[state].before.is_none() || first > 0;
        let arcs = &lanes.runs[lane][run].arcs[first..];
        // along the lane, to an end in it or its last arc
        let (mut now, mut time) = (Some(active), 0.0);
        for (k, &arc) in arcs.iter().enumerate() {
            if k > 0 {
                now = now.and_then(|a| g.on(arcs[k - 1], arc, a).ok());
                if now.is_none() {
                    break;
                }
                time += g.turn_cost(arcs[k - 1], arc);
            }
            for (e, end) in ends.iter().enumerate() {
                let here = (end.lane, end.run, end.arc) == (lane, run, first + k);
                if here && !(k == 0 && started && end.share < share_of(&states[state])) {
                    let g_end = cost + time + end.share * g.arcs[arc].seconds + end.cost;
                    heap.push(Entry {
                        f: g_end,
                        g: g_end,
                        state,
                        end: Some(e),
                    });
                }
            }
            time += g.arcs[arc].seconds;
        }
        // into the lanes beside it
        let metres: f64 = arcs.iter().map(|&a| g.arcs[a].metres).sum();
        let room = metres
            - if started {
                share_of(&states[state]) * g.arcs[arcs[0]].metres
            } else {
                0.0
            };
        let each = room / (changes + 1) as f64;
        if changes < CHANGES && each >= LAST_CHANGE_M {
            let clear = (room + lanes.after(lane, run)) / (changes + 1) as f64;
            let tight = TIGHT_S * (1.0 - each / EASY_M).max(0.0);
            for (link, _) in lanes.out_of(lane).iter().filter(|(l, _)| l.kind == Kind::Change) {
                let forward = lanes.runs[lane][run].piece.2;
                let Some(r) = lanes.runs[link.to].iter().position(|r| r.piece.2 == forward) else {
                    continue;
                };
                let Some(change) = change_cost(clear) else { continue };
                let s = State {
                    lane: link.to,
                    run: r,
                    first,
                    active,
                    changes: changes + 1,
                    cost: cost + change + tight,
                    before: Some(state),
                    link: Some(Kind::Change),
                    arcs: vec![],
                };
                add(&mut states, &mut heap, s);
            }
        }
        // and on from its end
        let Some(now) = now else { continue };
        let last = arcs[arcs.len() - 1];
        for &(link, extra) in lanes.out_of(lane) {
            if link.kind == Kind::Change {
                continue;
            }
            let inside = [link.from, link.to].into_iter().find(|l| lg.inside.contains(l));
            if link.kind == Kind::Connector && inside.is_some_and(|l| !around(l).is_some_and(|r| within.contains(&r))) {
                continue;
            }
            for (r, next) in lanes.runs[link.to].iter().enumerate() {
                if !lanes.ways.meets(last, next.first(), link.kind) {
                    continue;
                }
                let Some(over) = lanes.ways.turn(last, next.first(), &[now]) else {
                    continue;
                };
                let between: f64 = over.arcs[1..over.arcs.len() - 1]
                    .iter()
                    .map(|&a| g.arcs[a].seconds)
                    .sum();
                let turns: f64 = over.arcs.windows(2).map(|w| g.turn_cost(w[0], w[1])).sum();
                let own = match link.kind {
                    Kind::Merge => MERGE_S,
                    Kind::Fork => FORK_S,
                    _ => 0.0,
                };
                let mut driven = arcs.to_vec();
                driven.extend(&over.arcs[1..over.arcs.len() - 1]);
                let s = State {
                    lane: link.to,
                    run: r,
                    first: 0,
                    active: over.came[0],
                    changes: 0,
                    cost: cost + time + between + turns + own + extra,
                    before: Some(state),
                    link: Some(link.kind),
                    arcs: driven,
                };
                add(&mut states, &mut heap, s);
            }
        }
        if let Some((l, r)) = lanes.back(lane, run) {
            let next = lanes.runs[l][r].first();
            if let Ok(active) = g.on(last, next, now) {
                let s = State {
                    lane: l,
                    run: r,
                    first: 0,
                    active,
                    changes: 0,
                    cost: cost + time + g.turn_cost(last, next) + TURN_BACK_S,
                    before: Some(state),
                    link: Some(Kind::Connector),
                    arcs: arcs.to_vec(),
                };
                add(&mut states, &mut heap, s);
            }
        }
    }
    None
}

/// The route to an end reached from a state: its arcs, lanes, length and time
fn found(states: &[State], state: usize, end: &End, lanes: &Lanes, starts: &[End]) -> Found {
    let g = lanes.ways.g;
    let mut chain = vec![state];
    while let Some(before) = states[chain[chain.len() - 1]].before {
        chain.push(before);
    }
    chain.reverse();
    let last = &states[state];
    let mut arcs: Vec<usize> = chain.iter().flat_map(|&s| states[s].arcs.iter().copied()).collect();
    arcs.extend(&lanes.runs[last.lane][last.run].arcs[last.first..=end.arc]);
    let first = &states[chain[0]];
    let start = starts
        .iter()
        .find(|e| (e.lane, e.run, e.arc) == (first.lane, first.run, first.first))
        .expect("a route starts at one of its starts");
    let (a, b) = (&g.arcs[arcs[0]], &g.arcs[arcs[arcs.len() - 1]]);
    let spare = |whole: f64, a: f64, b: f64| whole - start.share * a - (1.0 - end.share) * b;
    let turns: f64 = arcs.windows(2).map(|w| g.turn_cost(w[0], w[1])).sum();
    let route = Route {
        metres: spare(arcs.iter().map(|&a| g.arcs[a].metres).sum(), a.metres, b.metres),
        seconds: spare(arcs.iter().map(|&a| g.arcs[a].seconds).sum(), a.seconds, b.seconds) + turns,
        arcs,
    };
    let path: Vec<usize> = chain.iter().map(|&s| states[s].lane).collect();
    let links: Vec<Kind> = chain.iter().filter_map(|&s| states[s].link).collect();
    // every other lane along it, for the guidance
    let w = &lanes.ways;
    let along = lanes_along(w.store, w.lg, w.regions, g, &route, Some(path[0]))
        .or_else(|| lanes_along(w.store, w.lg, w.regions, g, &route, None));
    let (costs, reach) = along.map(|r| (r.costs, r.reach)).unwrap_or_default();
    Found {
        route,
        lanes: LaneRoute {
            lanes: path,
            links,
            costs,
            reach,
        },
    }
}
