//! Where a lane leads (the Route tool, pointing at a lane): every way on from it through the lane graph
//! ([`crate::graph`]) for a mode, as it is driven, and where its traffic comes from.
//!
//! A route starts in the lane and stays in it to its first junction, so it shows what the lane itself is for; past that
//! junction it may change lane where `change:lanes` lets it, the fewest changes first. Each stretch and each turn is one
//! the mode may take: the lanes open to it ([`crate::lane_route::may_use`]) and, through each junction, a path over its
//! roads that no restriction, barrier or closed road refuses. A route ends after [`REACH_M`] metres or [`JUNCTIONS`]
//! junctions, or where the road does (a lane inside a junction, such as one round a roundabout, goes on from node to
//! node to its way out, which counts as one junction, and passing a driveway or a parking aisle counts as none, though
//! only the first few are routes of their own); two over the same roads count once. What can't be taken says why, as guidance
//! does ([`crate::guidance`]).

use std::collections::{BinaryHeap, HashMap, HashSet};

use crate::graph::{Kind, LaneGraph, Link};
use crate::guidance::{Refused, refused_at, turn_word, wrap};
use crate::json::Json;
use crate::lane_route::{LAST_CHANGE_M, LaneLines, may_use, runs};
use crate::regions::{Regions, is_junction_road, is_ring};
use crate::route::{Active, Graph, ROUND_DEG, Search};
use crate::store::{Id, Store};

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
    /// the road graph's arcs it drives, those inside the junctions it crosses among them
    pub arcs: Vec<usize>,
    pub turns: Vec<Turn>,
    pub metres: f64,
    /// how many of its metres are left undriven at the end of its last lane (a gate part way along)
    pub short: f64,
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

/// A piece of a road and the way along it: its way, where the piece starts, and whether it is driven the way's own way
pub(crate) type PieceId = (Id, usize, bool);

/// A route so far: the fewest lane changes first, then the shortest
struct Going {
    changes: usize,
    route: Onward,
    junctions: usize,
    /// the driveways and aisles passed
    passed: usize,
    /// whether it is past its first junction, or its first node inside one
    crossed: bool,
    /// the road graph's last arc along the lane it is in, and that piece's metres
    last: usize,
    length: f64,
    /// the restrictions its traffic may be part way along, by where it came from ([`Graph::came`])
    came: Vec<Active>,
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

/// Drives on along arcs in a row, `came` the restrictions its traffic may be part way along: those it may be then, or
/// how many arcs it gets along before all of it is refused
fn follow(g: &Graph, arcs: &[usize], came: &[Active]) -> Result<Vec<Active>, usize> {
    let mut now = came.to_vec();
    for (k, w) in arcs.windows(2).enumerate() {
        now = now.iter().filter_map(|&active| g.on(w[0], w[1], active).ok()).collect();
        now.sort_unstable();
        now.dedup();
        if now.is_empty() {
            return Err(k + 1);
        }
    }
    Ok(now)
}

/// A way through a junction: the turn, the arcs it takes from the one before the junction to the one after, and the
/// restrictions its traffic may be part way along then
pub(crate) struct Crossed {
    pub turn: Turn,
    pub arcs: Vec<usize>,
    pub came: Vec<Active>,
}

/// The way from arc `from` through the junction at its end into arc `to`, for traffic that may be part way along the
/// restrictions `came`: straight over, else by the junction's own roads, but never by turning back or going round the
/// block inside it (which would get round a banned turn)
fn turn(store: &Store, g: &Graph, regions: &Regions, from: usize, to: usize, came: &[Active]) -> Option<Crossed> {
    let (a, b) = (&g.arcs[from], &g.arcs[to]);
    let straight = (a.to == b.from).then(|| vec![from, to]).and_then(|arcs| {
        let came = follow(g, &arcs, came).ok()?;
        Some((arcs, came))
    });
    // (through the junction's own roads; its ends are outside it, so they are let in by name)
    let (arcs, came) = straight.or_else(|| {
        let mut within: HashSet<Id> = regions.inside(store, a.to).into_iter().collect();
        within.extend([a.from, a.to, b.from, b.to]);
        let search = Search {
            starts: vec![(from, 0.0)],
            goals: vec![(to, 0.0)],
            goal_at: store.node(b.to).map_or((0.0, 0.0), |n| (n.lon, n.lat)),
            within: Some(&within),
            restrictions: true,
            u_turns: false,
        };
        let arcs = came
            .iter()
            .filter_map(|&active| g.search_on(&search, active))
            .map(|(route, _)| route.arcs)
            .find(|arcs| g.winding(arcs).abs() < ROUND_DEG)?;
        let came = follow(g, &arcs, came).ok()?;
        Some((arcs, came))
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
    Some(Crossed { turn, arcs, came })
}

/// The lane graph's links as a lane leads on or is led into: across a junction from outside it by its connectors, inside
/// it node by node; and which ways a lane may be driven
pub(crate) struct Ways<'a> {
    pub store: &'a Store,
    pub lg: &'a LaneGraph,
    pub regions: &'a Regions,
    pub g: &'a Graph<'a>,
}

/// One way a lane may be driven: its piece, the road graph's arcs along it and its metres
#[derive(Clone, Debug)]
pub(crate) struct Run {
    pub piece: PieceId,
    pub arcs: Vec<usize>,
    pub metres: f64,
}

impl Run {
    pub fn first(&self) -> usize {
        self.arcs[0]
    }

    pub fn last(&self) -> usize {
        self.arcs[self.arcs.len() - 1]
    }
}

impl Ways<'_> {
    fn links(&self) -> impl Iterator<Item = &Link> {
        self.lg.links.iter().chain(&self.lg.excepted).chain(&self.lg.inner)
    }

    /// Whether a link starts where an arc ends and leads to where the next begins (a lane used both ways has links at
    /// each of its ends)
    pub fn meets(&self, from: usize, to: usize, kind: Kind) -> bool {
        let (a, b) = (self.g.arcs[from].to, self.g.arcs[to].from);
        a == b
            || kind == Kind::Connector
                && self
                    .regions
                    .of(a)
                    .is_some_and(|r| self.regions.of(b).is_some_and(|s| r == s))
    }

    pub fn usable(&self, lane: usize) -> bool {
        may_use(self.store, self.g, &self.lg.lanes[lane])
    }

    /// Each way a lane may be driven
    pub fn runs(&self, lane: usize) -> Vec<Run> {
        let id = self.lg.lanes[lane];
        runs(self.store, self.lg, self.g, lane)
            .into_iter()
            .map(|(forward, arcs)| Run {
                piece: (id.way, id.start, forward),
                metres: arcs.iter().map(|&a| self.g.arcs[a].metres).sum(),
                arcs,
            })
            .collect()
    }

    /// Whether a link goes on along a road past a driveway or a parking aisle, from the lane whose last arc is `last`
    pub fn past(&self, last: usize, link: &Link) -> bool {
        let road = |lane: usize| self.store.way(self.lg.lanes[lane].way).is_some_and(is_junction_road);
        link.kind == Kind::Connector
            && self.regions.of(self.g.arcs[last].to).is_none()
            && road(link.from)
            && road(link.to)
    }

    pub fn turn(&self, from: usize, to: usize, came: &[Active]) -> Option<Crossed> {
        turn(self.store, self.g, self.regions, from, to, came)
    }
}

/// Drives along a run: the restrictions its traffic may be part way along at its end, the last of its arcs it gets along
/// and the metres it falls short of the end (none of its traffic past a gate)
fn along(g: &Graph, run: &Run, came: &[Active]) -> (Vec<Active>, usize, f64) {
    match follow(g, &run.arcs, came) {
        Ok(came) => (came, run.arcs.len() - 1, 0.0),
        Err(k) => {
            let left = run.arcs[k..].iter().map(|&a| g.arcs[a].metres).sum();
            (vec![], k - 1, left)
        }
    }
}

/// Every route on from a lane of the lane graph, and into it
pub fn from_lane(store: &Store, lg: &LaneGraph, regions: &Regions, g: &Graph, start: usize) -> Routes {
    let (routes, pinched) = search(store, lg, regions, g, start, false);
    if pinched {
        search(store, lg, regions, g, start, true).0
    } else {
        routes
    }
}

/// The same, with lane changes from the start (`change`) or only past the first junction; and whether the lane led only
/// to one the mode may not use along the road (a bus lane beginning), which its traffic leaves for the lane beside it
fn search(store: &Store, lg: &LaneGraph, regions: &Regions, g: &Graph, start: usize, change: bool) -> (Routes, bool) {
    let mut out = Routes::default();
    let mut pinched = false;
    let ways = Ways { store, lg, regions, g };
    if !ways.usable(start) {
        return (out, false);
    }
    let mut out_of: HashMap<usize, Vec<&Link>> = HashMap::new();
    for link in ways.links() {
        out_of.entry(link.from).or_default().push(link);
    }
    let out_of = |lane: usize| out_of.get(&lane).map_or(&[][..], Vec::as_slice);
    let ring = |arc: usize| store.way(g.arcs[arc].way).is_some_and(|w| is_ring(&w.tags));
    let mut heap: BinaryHeap<Going> = ways
        .runs(start)
        .into_iter()
        .map(|run| {
            let came = g.came(run.first());
            let (came, last, short) = along(g, &run, &came);
            Going {
                changes: 0,
                route: Onward {
                    lanes: vec![start],
                    links: vec![],
                    arcs: run.arcs[..=last].to_vec(),
                    turns: vec![],
                    metres: run.metres - short,
                    short,
                    end: End::Limit,
                },
                junctions: 0,
                passed: 0,
                crossed: change,
                last: run.arcs[last],
                length: run.metres,
                came,
                roads: vec![run.piece],
            }
        })
        .collect();
    let mut seen = HashSet::new();
    let mut finished: HashSet<Vec<PieceId>> = HashSet::new();
    let close = |out: &mut Routes, arc: usize, onto: Option<usize>, came: &[Active]| {
        for refused in refused_at(store, g, arc, onto, came) {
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
        let last = going.last;
        let mut finish = |out: &mut Routes, end: End| {
            if finished.insert(going.roads.clone()) {
                out.onward.push(Onward {
                    end,
                    ..going.route.clone()
                });
            }
        };
        // (a gate part way along its lane: no way on, nor out of the lane past it)
        if going.came.is_empty() {
            close(&mut out, last, None, &[0]);
            finish(&mut out, End::Blocked);
            continue;
        }
        if going.route.metres >= REACH_M {
            finish(&mut out, End::Limit);
            continue;
        }
        let (mut on, mut refused, mut beyond) = (0, 0, false);
        for link in out_of(lane) {
            if link.kind == Kind::Change {
                // (not in the lane asked about, nor in the last metres)
                if going.crossed && going.length >= LAST_CHANGE_M && ways.usable(link.to) {
                    let forward = going.roads.last().is_some_and(|p| p.2);
                    if !ways.runs(link.to).iter().any(|r| r.piece.2 == forward) {
                        continue;
                    }
                    let mut route = going.route.clone();
                    route.lanes.push(link.to);
                    route.links.push(Kind::Change);
                    heap.push(Going {
                        changes: going.changes + 1,
                        route,
                        junctions: going.junctions,
                        passed: going.passed,
                        crossed: true,
                        last,
                        length: going.length,
                        came: going.came.clone(),
                        roads: going.roads.clone(),
                    });
                }
                continue;
            }
            let runs = ways.runs(link.to);
            let next = runs.iter().find(|r| ways.meets(last, r.first(), link.kind));
            if next.is_none() && !runs.is_empty() {
                continue;
            }
            let connector = link.kind == Kind::Connector;
            // (a junction is passed on the way out of it, a roundabout on the way into it; a driveway or an aisle off the
            // road is none, going on past it)
            let joined = connector && regions.of(g.arcs[last].to).is_none();
            let past = ways.past(last, link);
            let round = ring(last) && going.route.lanes.len() > 1;
            let crossing = connector && !past && !round && !lg.inside.contains(&link.to);
            if crossing && going.junctions >= JUNCTIONS {
                beyond = true;
                continue;
            }
            if joined && !past && going.passed >= JUNCTIONS {
                on += 1;
                continue;
            }
            let next = next.filter(|_| ways.usable(link.to));
            let made = next.and_then(|next| Some((ways.turn(last, next.first(), &going.came)?, next)));
            let Some((Crossed { turn, arcs, came }, run)) = made else {
                refused += 1;
                close(&mut out, last, None, &going.came);
                continue;
            };
            let (piece, first) = (run.piece, run.first());
            on += 1;
            if connector {
                let mut now = going.came.clone();
                for pair in arcs.windows(2) {
                    close(&mut out, pair[0], Some(pair[1]), &now);
                    now = follow(g, pair, &now).unwrap_or_default();
                }
            }
            // (never round and round)
            if going.roads.contains(&piece) {
                continue;
            }
            let mut roads = going.roads.clone();
            roads.push(piece);
            let mut route = going.route.clone();
            route.lanes.push(link.to);
            route.links.push(link.kind);
            let (came, end, short) = along(g, run, &came);
            route.arcs.extend(&arcs[1..arcs.len() - 1]);
            route.arcs.extend(&run.arcs[..=end]);
            route.metres += run.metres - short;
            route.short = short;
            // (going on round a roundabout is no turn)
            if connector && !past && !(ring(last) && ring(first)) {
                route.turns.push(turn);
            }
            heap.push(Going {
                changes: going.changes,
                route,
                junctions: going.junctions + usize::from(crossing),
                passed: going.passed + usize::from(joined),
                crossed: going.crossed || connector && !past,
                last: run.arcs[end],
                length: run.metres,
                came,
                roads,
            });
        }
        if beyond {
            finish(&mut out, End::Limit);
        } else if on == 0 {
            // (a lane whose neighbour leads on is no end of the road, past the first junction)
            let leads_on = |lane: usize| out_of(lane).iter().any(|l| l.kind != Kind::Change);
            let beside = going.crossed
                && out_of(lane)
                    .iter()
                    .any(|l| l.kind == Kind::Change && ways.usable(l.to) && leads_on(l.to));
            let node = g.arcs[last].to;
            let stopped = refused > 0 || regions.of(node).is_some();
            if !beside {
                pinched |= refused > 0 && !going.crossed && regions.of(node).is_none();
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
    out.incoming = into(&ways, start);
    pinched &= out.onward.iter().all(|r| r.turns.is_empty());
    (out, pinched)
}

/// The lanes that lead into a lane from the junction before it (and the driveways between): back along its road, then
/// one connector back
fn into(ways: &Ways, start: usize) -> Vec<(Vec<usize>, Vec<Kind>)> {
    let g = ways.g;
    let mut out = vec![];
    let mut back: Vec<_> = ways
        .runs(start)
        .into_iter()
        .map(|run| (vec![start], vec![], run.first()))
        .collect();
    let mut seen = HashSet::from([start]);
    while let Some((lanes, kinds, first)) = back.pop() {
        for link in ways.links().filter(|l| l.to == lanes[0] && l.kind != Kind::Change) {
            let runs = ways.runs(link.from);
            let Some(run) = runs.iter().find(|r| ways.meets(r.last(), first, link.kind)) else {
                continue;
            };
            if !ways.usable(link.from)
                || ways.turn(run.last(), first, &g.came(run.last())).is_none()
                || !seen.insert(link.from)
            {
                continue;
            }
            let path = [&[link.from], &lanes[..]].concat();
            let links = [&[link.kind], &kinds[..]].concat();
            if link.kind == Kind::Connector && !ways.past(run.last(), link) {
                out.push((path, links));
            } else {
                back.push((path, links, run.first()));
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
