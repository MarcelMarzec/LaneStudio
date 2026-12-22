//! Where a lane leads (the Route tool, pointing at a lane): every way on from it through the lane graph
//! ([`crate::graph`]) for a mode, as it is driven, and where its traffic comes from.
//!
//! A route starts in the lane and stays in it to its first junction, so it shows what the lane itself is for; past that
//! junction it may change lane where `change:lanes` lets it, the fewest changes first. Each stretch and each turn is one
//! the mode may take: the lanes open to it ([`crate::lane_route::may_use`]) and, through each junction, a path over its
//! roads that no restriction, barrier or closed road refuses. A route ends after [`REACH_M`] metres or [`JUNCTIONS`]
//! junctions, or where the road does; two over the same roads count once. What can't be taken says why, as guidance
//! does ([`crate::guidance`]).

use std::collections::{BinaryHeap, HashSet};

use crate::graph::{Kind, LaneGraph};
use crate::guidance::{Refused, refused_at, turn_word, wrap};
use crate::json::Json;
use crate::lane_route::{LAST_CHANGE_M, LaneLines, along, may_use};
use crate::regions::{Regions, is_ring};
use crate::route::{Graph, Search};
use crate::store::{Id, Store};
use crate::tags::lanes::Direction;

/// how far a route goes, how many junctions it passes, and how many routes there are at most
const REACH_M: f64 = 450.0;
const JUNCTIONS: usize = 4;
const ROUTES: usize = 40;
/// at most this many stretches are tried
const TRIED: usize = 20_000;

/// A turn a route makes at a junction
#[derive(Clone, Debug, PartialEq)]
pub struct Turn {
    pub node: Id,
    /// the road it leads onto
    pub way: Id,
    /// a word of [`turn_word`]
    pub turn: &'static str,
    /// off a roundabout: which exit it is, counted from where the route joined
    pub exit: Option<usize>,
}

/// Why a route ends
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum End {
    /// it went far enough
    Limit,
    DeadEnd,
    /// every way on is closed to the mode
    Blocked,
}

impl End {
    pub fn as_str(self) -> &'static str {
        match self {
            End::Limit => "limit",
            End::DeadEnd => "dead_end",
            End::Blocked => "blocked",
        }
    }
}

/// A route on from a lane
#[derive(Clone, Debug, PartialEq)]
pub struct Onward {
    /// its lanes in the lane graph, and the link taken into each after the first
    pub lanes: Vec<usize>,
    pub links: Vec<Kind>,
    pub turns: Vec<Turn>,
    pub metres: f64,
    pub end: End,
}

/// A way on that is refused: the way traffic comes by, and the way it can't take from a node, towards the next
#[derive(Clone, Debug, PartialEq)]
pub struct Closed {
    pub from: Id,
    pub node: Id,
    pub refused: Refused,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct Routes {
    pub onward: Vec<Onward>,
    /// the lanes leading into the lane from the junction before it: each one's lanes up to it
    pub incoming: Vec<(Vec<usize>, Vec<Kind>)>,
    pub closed: Vec<Closed>,
}

/// A piece of a road and the way along it: its way, where the piece starts, and the direction
type PieceId = (Id, usize, Direction);

/// A route so far: the fewest lane changes first, then the shortest
struct Going {
    changes: usize,
    route: Onward,
    junctions: usize,
    /// the pieces of road driven, whichever lane of each
    roads: Vec<PieceId>,
}

impl Going {
    fn order(&self) -> (usize, f64, usize) {
        (self.changes, self.route.metres, *self.route.lanes.last().unwrap_or(&0))
    }
}

impl PartialEq for Going {
    fn eq(&self, other: &Self) -> bool {
        self.cmp(other).is_eq()
    }
}

impl Eq for Going {}

impl PartialOrd for Going {
    fn partial_cmp(&self, other: &Self) -> Option<std::cmp::Ordering> {
        Some(self.cmp(other))
    }
}

impl Ord for Going {
    fn cmp(&self, other: &Self) -> std::cmp::Ordering {
        let (a, b) = (self.order(), other.order());
        b.0.cmp(&a.0).then(b.1.total_cmp(&a.1)).then(b.2.cmp(&a.2))
    }
}

/// The roads a turn takes through a junction, its word, and off a roundabout its exit's number
fn turn(store: &Store, g: &Graph, regions: &Regions, from: usize, to: usize) -> Option<(Turn, Vec<usize>)> {
    let (a, b) = (&g.arcs[from], &g.arcs[to]);
    let within: HashSet<Id> = regions
        .of(a.to)
        .map(|r| r.iter().copied().collect())
        .unwrap_or_default();
    let arcs = if a.to == b.from {
        g.refusal(from, to).is_none().then(|| vec![from, to])
    } else {
        None
    };
    // (through the junction's own roads; its ends are outside it, so they are let in by name)
    let arcs = arcs.or_else(|| {
        let mut within = within;
        within.extend([a.from, a.to, b.from, b.to]);
        let search = Search {
            starts: vec![(from, 0.0)],
            goals: vec![(to, 0.0)],
            goal_at: store.node(b.to).map_or((0.0, 0.0), |n| (n.lon, n.lat)),
            within: Some(&within),
            restrictions: true,
        };
        g.search(&search).map(|r| r.arcs)
    })?;
    let ring = |arc: usize| store.way(g.arcs[arc].way).is_some_and(|w| is_ring(&w.tags));
    let round: Vec<usize> = arcs.iter().copied().filter(|&a| ring(a)).collect();
    // each node of the ring the route passes that a road leaves by, the one it takes included
    let exit = (!round.is_empty() && !ring(from) && !ring(to)).then(|| {
        let leaves = |arc: &&usize| g.arcs_from(g.arcs[**arc].to).iter().any(|&o| !ring(o));
        round.iter().filter(leaves).count()
    });
    let turn = Turn {
        node: a.to,
        way: b.way,
        turn: turn_word(wrap(b.heading - a.heading)),
        exit,
    };
    Some((turn, arcs))
}

/// Every route on from a lane of the lane graph, and into it
pub fn from_lane(store: &Store, lg: &LaneGraph, regions: &Regions, g: &Graph, start: usize) -> Routes {
    let mut out = Routes::default();
    let ends = |lane: usize| {
        let arcs = along(store, lg, g, lane);
        Some((
            *arcs.first()?,
            *arcs.last()?,
            arcs.iter().map(|&a| g.arcs[a].metres).sum(),
        ))
    };
    let usable = |lane: usize| may_use(store, g, &lg.lanes[lane]);
    let piece = |lane: usize| {
        let id = lg.lanes[lane];
        (id.way, id.start, id.lane.direction)
    };
    let Some((_, _, metres)) = ends(start).filter(|_| usable(start)) else {
        return out;
    };
    let mut heap = BinaryHeap::from([Going {
        changes: 0,
        route: Onward {
            lanes: vec![start],
            links: vec![],
            turns: vec![],
            metres,
            end: End::Limit,
        },
        junctions: 0,
        roads: vec![piece(start)],
    }]);
    let mut seen = HashSet::new();
    let mut finished: HashSet<Vec<PieceId>> = HashSet::new();
    let close = |out: &mut Routes, arc: usize, onto: Option<usize>| {
        for refused in refused_at(store, g, arc, onto) {
            let closed = Closed {
                from: g.arcs[arc].way,
                node: g.arcs[arc].to,
                refused,
            };
            if !out.closed.contains(&closed) {
                out.closed.push(closed);
            }
        }
    };
    let mut tried = 0;
    while let Some(going) = heap.pop() {
        tried += 1;
        if tried > TRIED || out.onward.len() >= ROUTES {
            break;
        }
        let lane = going.route.lanes[going.route.lanes.len() - 1];
        if !seen.insert((going.roads.clone(), lane)) {
            continue;
        }
        let Some((_, last, length)) = ends(lane) else { continue };
        let mut finish = |out: &mut Routes, end: End| {
            if finished.insert(going.roads.clone()) {
                out.onward.push(Onward {
                    end,
                    ..going.route.clone()
                });
            }
        };
        if going.route.metres >= REACH_M {
            finish(&mut out, End::Limit);
            continue;
        }
        let (mut on, mut refused, mut beyond) = (0, 0, false);
        let excepted = lg.excepted.iter().filter(|l| l.from == lane);
        for link in lg.out_of(lane).chain(excepted) {
            if link.kind == Kind::Change {
                // (not in the lane asked about, nor in the last metres)
                if going.junctions > 0 && length >= LAST_CHANGE_M && usable(link.to) {
                    let mut route = going.route.clone();
                    route.lanes.push(link.to);
                    route.links.push(Kind::Change);
                    heap.push(Going {
                        changes: going.changes + 1,
                        route,
                        junctions: going.junctions,
                        roads: going.roads.clone(),
                    });
                }
                continue;
            }
            let crossing = link.kind == Kind::Connector;
            if crossing && going.junctions >= JUNCTIONS {
                beyond = true;
                continue;
            }
            let next = ends(link.to).filter(|_| usable(link.to));
            let made = next.and_then(|(first, _, metres)| Some((turn(store, g, regions, last, first)?, metres)));
            let Some(((turn, arcs), metres)) = made else {
                refused += 1;
                close(&mut out, last, None);
                continue;
            };
            on += 1;
            if crossing {
                for pair in arcs.windows(2) {
                    close(&mut out, pair[0], Some(pair[1]));
                }
            }
            let mut roads = going.roads.clone();
            roads.push(piece(link.to));
            // (never round and round)
            if going.roads.contains(&piece(link.to)) {
                continue;
            }
            let mut route = going.route.clone();
            route.lanes.push(link.to);
            route.links.push(link.kind);
            route.metres += metres;
            if crossing {
                route.turns.push(turn);
            }
            heap.push(Going {
                changes: going.changes,
                route,
                junctions: going.junctions + usize::from(crossing),
                roads,
            });
        }
        if beyond {
            finish(&mut out, End::Limit);
        } else if on == 0 {
            // (a lane whose neighbour leads on is no end of the road, past the first junction)
            let leads_on = |lane: usize| lg.out_of(lane).any(|l| l.kind != Kind::Change);
            let beside = going.junctions > 0
                && lg
                    .out_of(lane)
                    .any(|l| l.kind == Kind::Change && usable(l.to) && leads_on(l.to));
            let node = g.arcs[last].to;
            let stopped = refused > 0 || regions.of(node).is_some();
            if !beside {
                finish(&mut out, if stopped { End::Blocked } else { End::DeadEnd });
            }
        }
    }
    // a road some route does take from there is not closed to the lane
    let taken: HashSet<(Id, Id)> = out
        .onward
        .iter()
        .flat_map(|r| r.turns.iter().map(|t| (t.node, t.way)))
        .collect();
    out.closed.retain(|c| !taken.contains(&(c.node, c.refused.way)));
    out.incoming = into(store, lg, regions, g, start);
    out
}

/// The lanes that lead into a lane from the junction before it: back along its road, then one connector back
fn into(store: &Store, lg: &LaneGraph, regions: &Regions, g: &Graph, start: usize) -> Vec<(Vec<usize>, Vec<Kind>)> {
    let mut out = vec![];
    let mut back = vec![(vec![start], vec![])];
    let mut seen = HashSet::from([start]);
    while let Some((lanes, kinds)) = back.pop() {
        for link in lg
            .links
            .iter()
            .chain(&lg.excepted)
            .filter(|l| l.to == lanes[0] && l.kind != Kind::Change)
        {
            let (Some(&last), Some(&first)) = (
                along(store, lg, g, link.from).last(),
                along(store, lg, g, link.to).first(),
            ) else {
                continue;
            };
            if !may_use(store, g, &lg.lanes[link.from])
                || turn(store, g, regions, last, first).is_none()
                || !seen.insert(link.from)
            {
                continue;
            }
            let path = [&[link.from], &lanes[..]].concat();
            let links = [&[link.kind], &kinds[..]].concat();
            if link.kind == Kind::Connector {
                out.push((path, links));
            } else {
                back.push((path, links));
            }
        }
    }
    out
}

impl Routes {
    /// As the page reads them (`LaneRoutes` in `engine/protocol.ts`)
    pub fn to_json(&self, store: &Store, lg: &LaneGraph, lines: &LaneLines) -> Json {
        let num = |v: Id| Some(Json::Num(v as f64));
        let points = |line: Vec<(f64, f64)>| {
            let pairs = line.into_iter().map(|(x, y)| vec![Json::Num(x), Json::Num(y)]);
            Some(Json::Arr(pairs.map(Json::Arr).collect()))
        };
        let onward = self.onward.iter().map(|r| {
            let turns = r.turns.iter().map(|t| {
                Json::obj([
                    ("node", num(t.node)),
                    ("way", num(t.way)),
                    ("turn", Some(Json::Str(t.turn.to_owned()))),
                    ("exit", t.exit.map(|e| Json::Num(e as f64))),
                ])
            });
            Json::obj([
                ("turns", Some(Json::Arr(turns.collect()))),
                ("metres", Some(Json::Num(r.metres))),
                ("end", Some(Json::Str(r.end.as_str().to_owned()))),
                ("line", points(lines.drawn(&r.lanes, &r.links))),
            ])
        });
        let incoming = self.incoming.iter().map(|(lanes, links)| {
            Json::obj([
                ("way", num(lg.lanes[lanes[0]].way)),
                ("line", points(lines.drawn_to(lanes, links))),
            ])
        });
        let closed = self.closed.iter().map(|c| {
            let at = |id: Id| store.node(id).map(|n| (n.lon, n.lat));
            Json::obj([
                ("node", num(c.node)),
                ("from", num(c.from)),
                ("way", num(c.refused.way)),
                ("why", Some(Json::Str(c.refused.why.clone()))),
                (
                    "line",
                    points([c.node, c.refused.to].into_iter().filter_map(at).collect()),
                ),
            ])
        });
        Json::obj([
            ("routes", Some(Json::Arr(onward.collect()))),
            ("incoming", Some(Json::Arr(incoming.collect()))),
            ("blocked", Some(Json::Arr(closed.collect()))),
        ])
    }
}
