//! Route lines (plan step 9f): the public transport and trail routes drawn as lines, side by side where they share a
//! street, ordered so that they cross as little as possible.
//!
//! The routes' ways are cut into stretches between the nodes where the lines on them change ([`Segment`]). Along each,
//! the lines have an order from left to right. Two lines cross where that order has to change: where both go on from
//! one stretch to the next with their sides swapped, or where they part and the one on the left goes right. This is
//! the line ordering problem of Bast, Brosi and Storandt (*Efficient generation of geographically accurate transit
//! maps*, 2018), solved here in its own way: lines are placed one at a time, each on the side of every line already
//! there, on all its stretches at once, that crosses the fewest of them (exactly, by dynamic programming along the
//! line), then each is taken out and placed again until nothing gets better.

use std::collections::{BTreeMap, BTreeSet, HashMap, HashSet};

use crate::geo::distance_m;
use crate::json::Json;
use crate::store::{Id, Member, MemberKind, Relation, Store, Tags};

/// How far along a stretch its direction at a node is measured, so a short kink at the junction doesn't decide it
const BEARING_M: f64 = 12.0;
/// How far from its line a platform can be and still be drawn on it
const PLATFORM_M: f64 = 60.0;
/// How near a route's own stop a platform has to be to be the same call
const SAME_CALL_M: f64 = 40.0;
/// Stops this near each other along a street are drawn as one
const SAME_STOP_M: f64 = 20.0;
/// The most times every line is taken out and placed again
const SWEEPS: usize = 6;

/// A line and the route relations of it that use a stretch
#[derive(Clone, Debug, PartialEq)]
pub struct Share {
    pub line: usize,
    pub routes: Vec<Id>,
}

/// A stretch of street with the same lines all along it
#[derive(Clone, Debug, PartialEq)]
pub struct Segment {
    pub nodes: Vec<Id>,
    /// the lines on it from left to right, looking along `nodes`
    pub lines: Vec<Share>,
}

/// One end of a segment: its first node's (`false`) or its last's (`true`)
pub type End = (usize, bool);

/// Where lines go on from one stretch to another
#[derive(Clone, Debug, PartialEq)]
pub struct Join {
    pub node: Id,
    pub from: End,
    pub to: End,
    pub lines: Vec<usize>,
}

/// A stop on a stretch, and the lines that call there
#[derive(Clone, Debug, PartialEq)]
pub struct Call {
    pub segment: usize,
    /// metres along the stretch
    pub along: f64,
    pub lines: Vec<usize>,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct RouteLines {
    /// the route relations of each line: both directions and every variant
    pub lines: Vec<Vec<Id>>,
    pub segments: Vec<Segment>,
    pub joins: Vec<Join>,
    pub calls: Vec<Call>,
    /// where each line starts and ends: the line and the stretch's end
    pub termini: Vec<(usize, End)>,
}

/// Which routes to draw
pub struct Wanted<'a> {
    /// `route=*` values whose routes are drawn as one line per number, both directions together (public transport)
    pub grouped: Vec<&'a str>,
    /// `route=*` values whose routes are drawn each on its own (trails)
    pub single: Vec<&'a str>,
    /// routes drawn whatever their kind
    pub also: Vec<Id>,
}

fn tag<'a>(tags: &'a Tags, key: &str) -> Option<&'a str> {
    tags.iter().find(|(k, _)| k == key).map(|(_, v)| v.as_str())
}

/// The route relations to draw, gathered into lines: the routes one `type=route_master` holds, and those with the same
/// `route`, `ref` and `network` (else `operator`), are one line. In the order of their numbers
fn gather(store: &Store, wanted: &Wanted) -> Vec<Vec<Id>> {
    let mut routes: Vec<(Id, &Relation, bool)> = store
        .relations()
        .filter(|(_, r)| tag(&r.tags, "type") == Some("route"))
        .filter_map(|(id, r)| {
            let kind = tag(&r.tags, "route")?;
            let grouped = wanted.grouped.contains(&kind);
            (grouped || wanted.single.contains(&kind) || wanted.also.contains(&id)).then_some((id, r, grouped))
        })
        .collect();
    routes.sort_by_cached_key(|(id, r, _)| {
        let name = tag(&r.tags, "ref").or(tag(&r.tags, "name")).unwrap_or("").to_owned();
        let digits: String = name
            .chars()
            .skip_while(|c| !c.is_ascii_digit())
            .take_while(char::is_ascii_digit)
            .collect();
        (digits.parse::<u32>().unwrap_or(u32::MAX), name, *id)
    });
    let index: HashMap<Id, usize> = routes.iter().enumerate().map(|(i, r)| (r.0, i)).collect();
    // each route's line, as the first route in it
    let mut of: Vec<usize> = (0..routes.len()).collect();
    let unite = |of: &mut Vec<usize>, a: usize, b: usize| {
        let (a, b) = (of[a].min(of[b]), of[a].max(of[b]));
        for o in of.iter_mut().filter(|o| **o == b) {
            *o = a;
        }
    };
    let mut same: HashMap<[&str; 3], usize> = HashMap::new();
    for (i, (_, r, grouped)) in routes.iter().enumerate() {
        let (true, Some(number)) = (*grouped, tag(&r.tags, "ref")) else {
            continue;
        };
        let run_by = tag(&r.tags, "network").or(tag(&r.tags, "operator")).unwrap_or("");
        let first = *same
            .entry([tag(&r.tags, "route").unwrap_or(""), number, run_by])
            .or_insert(i);
        unite(&mut of, first, i);
    }
    let mut masters: Vec<(Id, &Relation)> = store
        .relations()
        .filter(|(_, r)| tag(&r.tags, "type") == Some("route_master"))
        .collect();
    masters.sort_by_key(|m| m.0);
    for (_, master) in masters {
        let mut held = master
            .members
            .iter()
            .filter_map(|m| index.get(&m.id).copied().filter(|_| m.kind == MemberKind::Relation));
        if let Some(first) = held.next() {
            for other in held {
                unite(&mut of, first, other);
            }
        }
    }
    let mut lines: BTreeMap<usize, Vec<Id>> = BTreeMap::new();
    for (i, route) in routes.iter().enumerate() {
        lines.entry(of[i]).or_default().push(route.0);
    }
    lines.into_values().collect()
}

fn beside(role: &str) -> bool {
    role.starts_with("stop") || role.starts_with("platform")
}

/// The part of a ring a one-direction route travels, from the way before it to the way after
fn arc_travelled(ring: &[Id], before: &[Id], after: &[Id]) -> Option<Vec<Id>> {
    let around = &ring[..ring.len() - 1];
    let touches = |way: &[Id]| {
        around
            .iter()
            .position(|n| Some(n) == way.first() || Some(n) == way.last())
    };
    let (entry, exit) = (touches(before)?, touches(after)?);
    if entry == exit {
        return None;
    }
    let steps = (exit + around.len() - entry) % around.len();
    Some((0..=steps).map(|i| around[(entry + i) % around.len()]).collect())
}

/// The node lists a route runs along, in member order, `None` where a member way isn't loaded
fn pieces(store: &Store, route: &Relation) -> Vec<Option<Vec<Id>>> {
    let ways: Vec<Option<&Vec<Id>>> = route
        .members
        .iter()
        .filter(|m| m.kind == MemberKind::Way && !beside(&m.role))
        .map(|m| store.way(m.id).map(|w| &w.nodes).filter(|n| n.len() > 1))
        .collect();
    let one_way = tag(&route.tags, "public_transport:version") == Some("2");
    ways.iter()
        .enumerate()
        .map(|(i, way)| {
            let nodes = (*way)?;
            if one_way
                && nodes.len() > 3
                && nodes.first() == nodes.last()
                && i > 0
                && let (Some(Some(before)), Some(Some(after))) = (ways.get(i - 1), ways.get(i + 1))
                && let Some(arc) = arc_travelled(nodes, before, after)
            {
                return Some(arc);
            }
            Some(nodes.clone())
        })
        .collect()
}

/// The stretch from one node to the next, and who uses it
struct Atom {
    ends: (Id, Id),
    lines: BTreeMap<usize, BTreeSet<Id>>,
}

impl Atom {
    fn other(&self, node: Id) -> Id {
        if self.ends.0 == node { self.ends.1 } else { self.ends.0 }
    }
}

/// The streets the lines use, node to node
#[derive(Default)]
struct Streets {
    atoms: Vec<Atom>,
    by_ends: HashMap<(Id, Id), usize>,
    at: HashMap<Id, Vec<usize>>,
    /// pairs of atoms a line goes on between, where it says
    turns: HashSet<(usize, usize, usize)>,
}

impl Streets {
    fn atom(&mut self, a: Id, b: Id) -> usize {
        let key = (a.min(b), a.max(b));
        if let Some(&i) = self.by_ends.get(&key) {
            return i;
        }
        let i = self.atoms.len();
        self.atoms.push(Atom {
            ends: (a, b),
            lines: BTreeMap::new(),
        });
        self.by_ends.insert(key, i);
        self.at.entry(a).or_default().push(i);
        self.at.entry(b).or_default().push(i);
        i
    }

    fn turn(&mut self, line: usize, a: usize, b: usize) {
        if a != b {
            self.turns.insert((line, a.min(b), a.max(b)));
        }
    }

    fn add(&mut self, store: &Store, line: usize, id: Id, route: &Relation) {
        let mut before: Option<Vec<(Id, usize)>> = None;
        for piece in pieces(store, route) {
            let Some(nodes) = piece else {
                before = None;
                continue;
            };
            // (node, atom) for both ends of every atom of the piece
            let mut here: Vec<(Id, usize)> = vec![];
            let mut last: Option<usize> = None;
            let mut first: Option<usize> = None;
            for pair in nodes.windows(2) {
                if pair[0] == pair[1] || store.node(pair[0]).is_none() || store.node(pair[1]).is_none() {
                    last = None;
                    continue;
                }
                let atom = self.atom(pair[0], pair[1]);
                self.atoms[atom].lines.entry(line).or_default().insert(id);
                if let Some(last) = last {
                    self.turn(line, last, atom);
                }
                here.extend([(pair[0], atom), (pair[1], atom)]);
                last = Some(atom);
                first = first.or(last);
            }
            if nodes.first() == nodes.last()
                && let (Some(first), Some(last)) = (first, last)
            {
                self.turn(line, first, last);
            }
            for (node, atom) in before.iter().flatten() {
                for (_, next) in here.iter().filter(|h| h.0 == *node) {
                    self.turn(line, *atom, *next);
                }
            }
            before = Some(here);
        }
    }

    /// Whether a node is only on the way: one stretch in and one out, with the same routes on both
    fn passes(&self, node: Id) -> bool {
        matches!(self.at[&node][..], [a, b] if self.atoms[a].lines == self.atoms[b].lines)
    }

    /// The stretches with the same routes all along, and the atoms at each one's two ends
    fn segments(&self) -> Vec<(Segment, [usize; 2])> {
        let mut seen = vec![false; self.atoms.len()];
        let mut out = vec![];
        for start in 0..self.atoms.len() {
            if seen[start] {
                continue;
            }
            seen[start] = true;
            let (a, b) = self.atoms[start].ends;
            let mut walk = |mut node: Id| {
                let (mut atom, mut nodes) = (start, vec![node]);
                while self.passes(node) {
                    let at = &self.at[&node];
                    let next = if at[0] == atom { at[1] } else { at[0] };
                    if seen[next] {
                        break;
                    }
                    seen[next] = true;
                    atom = next;
                    node = self.atoms[atom].other(node);
                    nodes.push(node);
                }
                (nodes, atom)
            };
            let (forward, last) = walk(b);
            let (mut nodes, first) = walk(a);
            // (a ring of its own, met from behind: both walks end where it closes)
            nodes.reverse();
            nodes.extend(forward);
            let lines = self.atoms[start]
                .lines
                .iter()
                .map(|(&line, routes)| Share {
                    line,
                    routes: routes.iter().copied().collect(),
                })
                .collect();
            out.push((Segment { nodes, lines }, [first, last]));
        }
        out
    }
}

/// Metres east and north of a point, near it
fn metres(store: &Store, origin: Id, node: Id) -> (f64, f64) {
    let (Some(o), Some(n)) = (store.node(origin), store.node(node)) else {
        return (0.0, 0.0);
    };
    let scale = 111_195.0;
    (
        (n.lon - o.lon) * scale * o.lat.to_radians().cos(),
        (n.lat - o.lat) * scale,
    )
}

/// The compass direction (radians, clockwise) a stretch leaves one of its ends in
fn bearing(store: &Store, segment: &Segment, last: bool) -> f64 {
    let count = segment.nodes.len();
    let nth = |i: usize| segment.nodes[if last { count - 1 - i } else { i }];
    let mut to = (0.0, 0.0);
    for i in 1..count {
        let (x, y) = metres(store, nth(0), nth(i));
        let length = crate::hypot(x, y);
        if length >= BEARING_M {
            let (dx, dy) = (x - to.0, y - to.1);
            // the point BEARING_M away on this piece, near enough
            let step = ((BEARING_M - crate::hypot(to.0, to.1)) / crate::hypot(dx, dy).max(1e-9)).clamp(0.0, 1.0);
            to = (to.0 + dx * step, to.1 + dy * step);
            break;
        }
        to = (x, y);
    }
    to.0.atan2(to.1)
}

/// The lines' orders along the segments, and what it takes to improve them
struct Ordering {
    /// per segment, its lines from left to right
    orders: Vec<Vec<usize>>,
    /// where each line goes on from each segment's end: (segment, end, line) to the other segment's end
    links: HashMap<(usize, bool, usize), Vec<End>>,
    bearings: Vec<[f64; 2]>,
}

/// A segment a line reaches, and how: the place of the one it is reached from, and the ends joined
type Reached = (usize, Option<(usize, End, End)>);

/// Whether a line is on the left of another as both are seen leaving a segment's end along it
fn left_leaving(before: bool, last: bool) -> bool {
    before != last
}

impl Ordering {
    fn onward(&self, (segment, last): End, line: usize) -> &[End] {
        self.links.get(&(segment, last, line)).map_or(&[], Vec::as_slice)
    }

    fn turn(&self, from: End, to: End) -> f64 {
        let at = |(s, last): End| self.bearings[s][usize::from(last)];
        (at(to) - at(from)).rem_euclid(std::f64::consts::TAU)
    }

    /// How many lines `line` crosses where they part, by its place among the others on a segment
    fn parting(&self, segment: usize, line: usize, others: &[usize]) -> Vec<u32> {
        // `wrong[i]`: lines crossed by being on other i's left, and on its right
        let mut wrong = vec![[0u32; 2]; others.len()];
        for last in [false, true] {
            let here = (segment, last);
            for &to in self.onward(here, line) {
                for (i, &other) in others.iter().enumerate() {
                    for &goes in self.onward(here, other) {
                        let (mine, its) = (self.turn(here, to), self.turn(here, goes));
                        if goes == to || (mine - its).abs() < 1e-6 {
                            continue;
                        }
                        // turning off sooner clockwise belongs on the right, seen leaving the node
                        let on_left = left_leaving(true, last);
                        let belongs_left = mine > its;
                        wrong[i][usize::from(on_left == belongs_left)] += 1;
                    }
                }
            }
        }
        // place p: others before p are on its left (it is on their right), the rest on its right
        (0..=others.len())
            .map(|p| {
                wrong
                    .iter()
                    .enumerate()
                    .map(|(i, w)| if i < p { w[1] } else { w[0] })
                    .sum()
            })
            .collect()
    }

    /// The places, in two joined segments, of the lines that go on between them
    fn shared(&self, from: End, to: End, a: &[usize], b: &[usize]) -> Vec<(usize, usize)> {
        a.iter()
            .enumerate()
            .filter(|(_, other)| self.onward(from, **other).contains(&to))
            .filter_map(|(i, other)| Some((i, b.iter().position(|l| l == other)?)))
            .collect()
    }

    /// How many lines are crossed between two joined segments with a line at place `p` in one and `q` in the other
    fn swapped(from: End, to: End, shared: &[(usize, usize)], p: usize, q: usize) -> u32 {
        shared
            .iter()
            // the line that is on the left leaving one way is on the right leaving the other
            .filter(|(i, j)| left_leaving(p <= *i, from.1) == left_leaving(q <= *j, to.1))
            .count() as u32
    }

    /// The segments a line is on
    fn on(&self, line: usize) -> Vec<usize> {
        (0..self.orders.len())
            .filter(|s| self.orders[*s].contains(&line))
            .collect()
    }

    /// The crossings of one line with all the others, as they are ordered
    fn crossings_of(&self, line: usize, on: &[usize]) -> u32 {
        let mut total = 0;
        let split = |s: usize| {
            let place = self.orders[s].iter().position(|l| *l == line).unwrap_or(0);
            let others: Vec<usize> = self.orders[s].iter().copied().filter(|l| *l != line).collect();
            (place, others)
        };
        for &s in on {
            let (p, others) = split(s);
            total += self.parting(s, line, &others)[p];
            for last in [false, true] {
                for &to in self.onward((s, last), line) {
                    if (s, last) < to {
                        let (q, theirs) = split(to.0);
                        total += Self::swapped((s, last), to, &self.shared((s, last), to, &others, &theirs), p, q);
                    }
                }
            }
        }
        total
    }

    /// Takes a line out and puts it where it crosses the fewest others, on all its segments at once: exact where its
    /// segments make no loop. `root` picks the segment it is worked out from
    fn place(&mut self, line: usize, on: &[usize], root: usize) {
        let others: HashMap<usize, Vec<usize>> = on
            .iter()
            .map(|&s| (s, self.orders[s].iter().copied().filter(|l| *l != line).collect()))
            .collect();
        let mut placed: HashSet<usize> = HashSet::new();
        for turn in 0..on.len() {
            let start = on[(root + turn) % on.len()];
            if !placed.insert(start) {
                continue;
            }
            // the segments reached from here, each with the one it is reached from
            let mut reached: Vec<Reached> = vec![(start, None)];
            let mut next = 0;
            while next < reached.len() {
                let s = reached[next].0;
                for last in [false, true] {
                    for &to in self.onward((s, last), line) {
                        if placed.insert(to.0) {
                            reached.push((to.0, Some((next, (s, last), to))));
                        }
                    }
                }
                next += 1;
            }
            let mut costs: Vec<Vec<u32>> = reached
                .iter()
                .map(|(s, _)| self.parting(*s, line, &others[s]))
                .collect();
            // from the far ends back: for each place on the segment before, the best place on this one
            let mut choice: Vec<Vec<usize>> = vec![vec![]; reached.len()];
            for i in (1..reached.len()).rev() {
                let (s, Some((parent, from, to))) = reached[i] else {
                    continue;
                };
                let (theirs, mine) = (&others[&reached[parent].0], &others[&s]);
                let shared = self.shared(from, to, theirs, mine);
                for p in 0..=theirs.len() {
                    let (best, cost) = (0..=mine.len())
                        .map(|q| (q, costs[i][q] + Self::swapped(from, to, &shared, p, q)))
                        .min_by_key(|(q, cost)| (*cost, mine.len() - q))
                        .unwrap_or((0, 0));
                    choice[i].push(best);
                    costs[parent][p] += cost;
                }
            }
            let mut places = vec![0; reached.len()];
            let end = costs[0].len() - 1;
            places[0] = (0..=end).min_by_key(|p| (costs[0][*p], end - p)).unwrap_or(0);
            for i in 1..reached.len() {
                if let Some((parent, ..)) = reached[i].1 {
                    places[i] = choice[i][places[parent]];
                }
            }
            for (i, (s, _)) in reached.iter().enumerate() {
                let mut order = others[s].clone();
                order.insert(places[i], line);
                self.orders[*s] = order;
            }
        }
    }

    /// Orders the lines (`lines` on `segments`), and says how many crossings are left
    fn solve(&mut self, wanted: &[Vec<usize>], lines: usize) -> u32 {
        self.orders = vec![vec![]; wanted.len()];
        let on: Vec<Vec<usize>> = (0..lines)
            .map(|line| (0..wanted.len()).filter(|s| wanted[*s].contains(&line)).collect())
            .collect();
        for (line, on) in on.iter().enumerate() {
            for &s in on {
                self.orders[s].push(line);
            }
            self.place(line, on, 0);
        }
        for sweep in 0..SWEEPS {
            let mut better = false;
            for (line, on) in on.iter().enumerate().filter(|(_, on)| !on.is_empty()) {
                let now = self.crossings_of(line, on);
                if now == 0 {
                    continue;
                }
                let before: Vec<Vec<usize>> = on.iter().map(|s| self.orders[*s].clone()).collect();
                self.place(line, on, sweep * on.len() / SWEEPS);
                if self.crossings_of(line, on) < now {
                    better = true;
                } else {
                    for (s, order) in on.iter().zip(before) {
                        self.orders[*s] = order;
                    }
                }
            }
            if !better {
                break;
            }
        }
        (0..lines)
            .map(|line| self.crossings_of(line, &self.on(line)))
            .sum::<u32>()
            / 2
    }
}

/// The lines, stretches and order of the routes loaded
pub fn build(store: &Store, wanted: &Wanted) -> RouteLines {
    solve(store, wanted).0
}

fn solve(store: &Store, wanted: &Wanted) -> (RouteLines, Ordering, u32) {
    let lines = gather(store, wanted);
    let mut streets = Streets::default();
    for (line, routes) in lines.iter().enumerate() {
        for &id in routes {
            if let Some(route) = store.relation(id) {
                streets.add(store, line, id, route);
            }
        }
    }
    let (mut segments, ends): (Vec<Segment>, Vec<[usize; 2]>) = streets.segments().into_iter().unzip();

    // where each line goes on at the nodes between segments
    let mut at: BTreeMap<Id, Vec<End>> = BTreeMap::new();
    for (i, segment) in segments.iter().enumerate() {
        at.entry(segment.nodes[0]).or_default().push((i, false));
        at.entry(segment.nodes[segment.nodes.len() - 1])
            .or_default()
            .push((i, true));
    }
    let mut links: HashMap<(usize, bool, usize), Vec<End>> = HashMap::new();
    let mut joins: Vec<Join> = vec![];
    let mut termini = vec![];
    let starts = first_and_last(store, &lines);
    for (&node, here) in &at {
        let mut of_line: BTreeMap<usize, Vec<End>> = BTreeMap::new();
        for &end in here {
            for share in &segments[end.0].lines {
                of_line.entry(share.line).or_default().push(end);
            }
        }
        for (line, on) in of_line {
            if let [end] = on[..] {
                if starts.contains(&(line, node)) {
                    termini.push((line, end));
                }
                continue;
            }
            for (i, &from) in on.iter().enumerate() {
                for &to in &on[i + 1..] {
                    let atoms = |(s, last): End| ends[s][usize::from(last)];
                    let (a, b) = (atoms(from), atoms(to));
                    if on.len() > 2 && !streets.turns.contains(&(line, a.min(b), a.max(b))) {
                        continue;
                    }
                    links.entry((from.0, from.1, line)).or_default().push(to);
                    links.entry((to.0, to.1, line)).or_default().push(from);
                    match joins
                        .iter_mut()
                        .rev()
                        .take_while(|j| j.node == node)
                        .find(|j| j.from == from && j.to == to)
                    {
                        Some(join) => join.lines.push(line),
                        None => joins.push(Join {
                            node,
                            from,
                            to,
                            lines: vec![line],
                        }),
                    }
                }
            }
        }
    }

    let on: Vec<Vec<usize>> = segments
        .iter()
        .map(|s| s.lines.iter().map(|share| share.line).collect())
        .collect();
    let bearings = segments
        .iter()
        .map(|s| [bearing(store, s, false), bearing(store, s, true)])
        .collect();
    let mut ordering = Ordering {
        orders: vec![],
        links,
        bearings,
    };
    let crossings = ordering.solve(&on, lines.len());
    for (segment, order) in segments.iter_mut().zip(&ordering.orders) {
        segment
            .lines
            .sort_by_key(|share| order.iter().position(|l| *l == share.line));
    }
    let calls = calls(store, &lines, &segments);
    (
        RouteLines {
            lines,
            segments,
            joins,
            calls,
            termini,
        },
        ordering,
        crossings,
    )
}

/// The end nodes of each line's first and last ways, where they are loaded
fn first_and_last(store: &Store, lines: &[Vec<Id>]) -> HashSet<(usize, Id)> {
    let mut out = HashSet::new();
    for (line, routes) in lines.iter().enumerate() {
        for route in routes.iter().filter_map(|id| store.relation(*id)) {
            let mut ways = route
                .members
                .iter()
                .filter(|m| m.kind == MemberKind::Way && !beside(&m.role));
            let first = ways.next();
            for way in [first, ways.next_back().or(first)]
                .into_iter()
                .flatten()
                .filter_map(|m| store.way(m.id))
            {
                out.extend(
                    [way.nodes.first(), way.nodes.last()]
                        .into_iter()
                        .flatten()
                        .map(|n| (line, *n)),
                );
            }
        }
    }
    out
}

/// Where a stop member is: a node's place, or the middle of a platform's nodes
fn place_of(store: &Store, member: &Member) -> Option<(f64, f64)> {
    let nodes: Vec<Id> = match member.kind {
        MemberKind::Node => vec![member.id],
        MemberKind::Way => store.way(member.id)?.nodes.clone(),
        MemberKind::Relation => return None,
    };
    let at: Vec<(f64, f64)> = nodes
        .iter()
        .filter_map(|n| store.node(*n))
        .map(|n| (n.lon, n.lat))
        .collect();
    let count = at.len() as f64;
    (!at.is_empty()).then(|| {
        (
            at.iter().map(|p| p.0).sum::<f64>() / count,
            at.iter().map(|p| p.1).sum::<f64>() / count,
        )
    })
}

/// The nearest point of a stretch: metres from it, and metres along to it
fn nearest(points: &[(f64, f64)], at: (f64, f64)) -> (f64, f64) {
    let scale = (111_195.0 * at.1.to_radians().cos(), 111_195.0);
    let local = |p: (f64, f64)| ((p.0 - at.0) * scale.0, (p.1 - at.1) * scale.1);
    let (mut best, mut along) = ((f64::INFINITY, 0.0), 0.0);
    for pair in points.windows(2) {
        let (a, b) = (local(pair[0]), local(pair[1]));
        let (dx, dy) = (b.0 - a.0, b.1 - a.1);
        let length = crate::hypot(dx, dy);
        let t = if length > 0.0 {
            (-(a.0 * dx + a.1 * dy) / (length * length)).clamp(0.0, 1.0)
        } else {
            0.0
        };
        let away = crate::hypot(a.0 + dx * t, a.1 + dy * t);
        if away < best.0 {
            best = (away, along + length * t);
        }
        along += length;
    }
    best
}

/// The stops along each stretch, with the lines that call there. A platform stands for its stop where the route has
/// no stop position by it
fn calls(store: &Store, lines: &[Vec<Id>], segments: &[Segment]) -> Vec<Call> {
    let points: Vec<Vec<(f64, f64)>> = segments
        .iter()
        .map(|s| {
            s.nodes
                .iter()
                .filter_map(|n| store.node(*n))
                .map(|n| (n.lon, n.lat))
                .collect()
        })
        .collect();
    let mut found: Vec<Call> = vec![];
    for (line, routes) in lines.iter().enumerate() {
        for &id in routes {
            let Some(route) = store.relation(id) else { continue };
            let on: Vec<usize> = (0..segments.len())
                .filter(|s| {
                    segments[*s]
                        .lines
                        .iter()
                        .any(|share| share.line == line && share.routes.contains(&id))
                })
                .collect();
            let mut stops: Vec<(f64, f64)> = vec![];
            for kind in ["stop", "platform"] {
                for at in route
                    .members
                    .iter()
                    .filter(|m| m.role.starts_with(kind))
                    .filter_map(|m| place_of(store, m))
                {
                    if kind == "platform" && stops.iter().any(|s| distance_m(*s, at) < SAME_CALL_M) {
                        continue;
                    }
                    let place = on
                        .iter()
                        .map(|&s| (nearest(&points[s], at), s))
                        .min_by(|a, b| a.0.0.total_cmp(&b.0.0));
                    if let Some(((away, along), segment)) = place.filter(|p| p.0.0 < PLATFORM_M) {
                        found.push(Call {
                            segment,
                            along,
                            lines: vec![line],
                        });
                        if away < SAME_CALL_M && kind == "stop" {
                            stops.push(at);
                        }
                    }
                }
            }
        }
    }
    found.sort_by(|a, b| a.segment.cmp(&b.segment).then(a.along.total_cmp(&b.along)));
    let mut out: Vec<Call> = vec![];
    for call in found {
        match out
            .last_mut()
            .filter(|c| c.segment == call.segment && call.along - c.along < SAME_STOP_M)
        {
            Some(last) => {
                if !last.lines.contains(&call.lines[0]) {
                    last.lines.extend(call.lines);
                }
            }
            None => out.push(call),
        }
    }
    out
}

impl RouteLines {
    /// As TypeScript reads it (`RouteLines` in `engine/protocol.ts`)
    pub fn json(&self, store: &Store) -> Json {
        let num = |n: usize| Json::Num(n as f64);
        let ids = |ids: &[Id]| Json::Arr(ids.iter().map(|i| Json::Num(*i as f64)).collect());
        let nums = |ns: &[usize]| Json::Arr(ns.iter().map(|n| num(*n)).collect());
        let end = |(s, last): End| Json::Arr(vec![num(s), Json::Bool(last)]);
        let round = |v: f64, by: f64| Json::Num((v * by).round() / by);
        let segments = self.segments.iter().map(|s| {
            let points = s.nodes.iter().filter_map(|n| store.node(*n));
            let points = points.map(|n| Json::Arr(vec![round(n.lon, 1e7), round(n.lat, 1e7)]));
            let lines = s.lines.iter().map(|l| Json::Arr(vec![num(l.line), ids(&l.routes)]));
            Json::obj([
                ("points", Some(Json::Arr(points.collect()))),
                ("lines", Some(Json::Arr(lines.collect()))),
            ])
        });
        let joins = self
            .joins
            .iter()
            .map(|j| Json::Arr(vec![end(j.from), end(j.to), nums(&j.lines)]));
        let calls = self
            .calls
            .iter()
            .map(|c| Json::Arr(vec![num(c.segment), round(c.along, 10.0), nums(&c.lines)]));
        let termini = self
            .termini
            .iter()
            .map(|(line, at)| Json::Arr(vec![num(*line), end(*at)]));
        Json::obj([
            ("lines", Some(Json::Arr(self.lines.iter().map(|l| ids(l)).collect()))),
            ("segments", Some(Json::Arr(segments.collect()))),
            ("joins", Some(Json::Arr(joins.collect()))),
            ("calls", Some(Json::Arr(calls.collect()))),
            ("termini", Some(Json::Arr(termini.collect()))),
        ])
    }
}

/// The crossings the routes loaded are drawn with, and the fewest any order could have: the sum, over every two lines
/// they share a street with, of the fewest crossings those two need alone. Where the two are equal, no crossing is
/// needless
pub fn crossings(store: &Store, wanted: &Wanted) -> (u32, u32) {
    let (built, ordering, drawn) = solve(store, wanted);
    let mut pairs: BTreeSet<(usize, usize)> = BTreeSet::new();
    for order in &ordering.orders {
        for (i, a) in order.iter().enumerate() {
            pairs.extend(order[i + 1..].iter().map(|b| (*a.min(b), *a.max(b))));
        }
    }
    let needed = pairs
        .iter()
        .map(|(a, b)| {
            let two = |line: usize| if line == *a { Some(0) } else { (line == *b).then_some(1) };
            let on: Vec<Vec<usize>> = built
                .segments
                .iter()
                .map(|s| s.lines.iter().filter_map(|share| two(share.line)).collect())
                .collect();
            let links = ordering
                .links
                .iter()
                .filter_map(|((s, last, line), to)| Some(((*s, *last, two(*line)?), to.clone())))
                .collect();
            Ordering {
                orders: vec![],
                links,
                bearings: ordering.bearings.clone(),
            }
            .solve(&on, 2)
        })
        .sum();
    (drawn, needed)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::store::{Node, Way};

    /// Nodes at `(id, metres east, metres north)`, ways `(id, nodes)` and routes `(id, tags, ways)`
    fn town(nodes: &[(Id, f64, f64)], ways: &[(Id, &[Id])], routes: &[(Id, &str, &[Id])]) -> Store {
        let mut store = Store::new();
        for (id, x, y) in nodes {
            store.set_node(
                *id,
                Node {
                    lon: x / 111_195.0,
                    lat: y / 111_195.0,
                    tags: vec![],
                },
            );
        }
        for (id, nodes) in ways {
            store.set_way(
                *id,
                Way {
                    nodes: nodes.to_vec(),
                    tags: vec![],
                },
            );
        }
        for (id, tags, ways) in routes {
            let mut tags: Tags = tags
                .split(' ')
                .filter_map(|t| t.split_once('='))
                .map(|(k, v)| (k.into(), v.into()))
                .collect();
            tags.extend([("type".into(), "route".into()), ("route".into(), "bus".into())]);
            let member = |id: &Id| Member {
                kind: MemberKind::Way,
                id: *id,
                role: String::new(),
            };
            store.set_relation(
                *id,
                Relation {
                    members: ways.iter().map(member).collect(),
                    tags,
                },
            );
        }
        store
    }

    fn buses<'a>() -> Wanted<'a> {
        Wanted {
            grouped: vec!["bus"],
            single: vec![],
            also: vec![],
        }
    }

    /// The numbers on a segment from left to right, looking from `from` to `to`
    fn left_to_right(store: &Store, from: Id, to: Id) -> Vec<String> {
        let built = build(store, &buses());
        let segment = built
            .segments
            .iter()
            .find(|s| s.nodes.contains(&from) && s.nodes.contains(&to))
            .expect("a segment between the two");
        let at = |id: Id| segment.nodes.iter().position(|n| *n == id).unwrap();
        let number = |s: &Share| {
            tag(&store.relation(built.lines[s.line][0]).unwrap().tags, "ref")
                .unwrap()
                .to_owned()
        };
        let mut out: Vec<String> = segment.lines.iter().map(number).collect();
        if at(from) > at(to) {
            out.reverse();
        }
        out
    }

    /// High Street east from 1 to 2; at 2 a road north (3), one on (4) and one south (5)
    const FORK: [(Id, f64, f64); 6] = [
        (1, 0.0, 0.0),
        (6, 100.0, 5.0),
        (2, 200.0, 0.0),
        (3, 200.0, 100.0),
        (4, 300.0, 0.0),
        (5, 200.0, -100.0),
    ];

    #[test]
    fn lines_that_part_run_in_the_order_they_turn_off() {
        let ways: [(Id, &[Id]); 4] = [(1, &[1, 6, 2]), (2, &[2, 3]), (3, &[4, 2]), (4, &[2, 5])];
        // 38 turns left (north), 12 goes on, N5 turns right (south), whichever way the ways point and the routes run
        let store = town(
            &FORK,
            &ways,
            &[(1, "ref=12", &[1, 3]), (2, "ref=38", &[2, 1]), (3, "ref=N5", &[1, 4])],
        );
        assert_eq!(left_to_right(&store, 1, 2), ["38", "12", "N5"]);
        assert_eq!(left_to_right(&store, 2, 1), ["N5", "12", "38"]);
        assert_eq!(crossings(&store, &buses()), (0, 0));
    }

    #[test]
    fn a_crossing_no_order_avoids_is_the_only_one() {
        // 1 comes from the north and leaves south, 2 the other way about: they have to cross once
        let nodes = [
            (1, 0.0, 100.0),
            (2, 0.0, -100.0),
            (3, 0.0, 0.0),
            (4, 200.0, 0.0),
            (5, 200.0, 100.0),
            (6, 200.0, -100.0),
        ];
        let ways: [(Id, &[Id]); 5] = [(1, &[1, 3]), (2, &[2, 3]), (3, &[3, 4]), (4, &[4, 5]), (5, &[4, 6])];
        let store = town(&nodes, &ways, &[(1, "ref=1", &[1, 3, 5]), (2, "ref=2", &[2, 3, 4])]);
        assert_eq!(crossings(&store, &buses()), (1, 1));
    }

    #[test]
    fn both_directions_and_variants_are_one_line() {
        let ways: [(Id, &[Id]); 4] = [(1, &[1, 6, 2]), (2, &[2, 3]), (3, &[4, 2]), (4, &[2, 5])];
        let mut store = town(
            &FORK,
            &ways,
            &[
                (1, "ref=12 network=A", &[1, 3]),
                (2, "ref=12 network=A", &[3, 1]),
                (3, "ref=12 network=B", &[1, 4]),
                (4, "ref=X", &[1]),
            ],
        );
        assert_eq!(build(&store, &buses()).lines, [vec![1, 2], vec![3], vec![4]]);
        // a route master holds its routes together whatever their tags
        let member = |id: Id| Member {
            kind: MemberKind::Relation,
            id,
            role: String::new(),
        };
        let tags = vec![("type".into(), "route_master".into())];
        store.set_relation(
            9,
            Relation {
                members: vec![member(2), member(4)],
                tags,
            },
        );
        assert_eq!(build(&store, &buses()).lines, [vec![1, 2, 4], vec![3]]);
    }

    #[test]
    fn a_street_is_one_stretch_until_its_lines_change() {
        let ways: [(Id, &[Id]); 3] = [(1, &[1, 6]), (2, &[6, 2]), (3, &[2, 4])];
        let store = town(&FORK, &ways, &[(1, "ref=1", &[1, 2, 3]), (2, "ref=2", &[1, 2])]);
        let built = build(&store, &buses());
        let nodes: Vec<&[Id]> = built.segments.iter().map(|s| &s.nodes[..]).collect();
        assert_eq!(nodes, [&[1, 6, 2][..], &[2, 4][..]]);
        assert_eq!(built.joins.len(), 1);
        assert_eq!(built.joins[0].lines, [0]);
        let ends: Vec<(usize, Id)> = built
            .termini
            .iter()
            .map(|(l, (s, last))| {
                (
                    *l,
                    built.segments[*s].nodes[if *last { built.segments[*s].nodes.len() - 1 } else { 0 }],
                )
            })
            .collect();
        assert_eq!(ends, [(0, 1), (1, 1), (1, 2), (0, 4)]);
    }

    #[test]
    fn a_route_goes_round_the_part_of_a_roundabout_it_travels() {
        let nodes = [
            (1, -50.0, 0.0),
            (2, -10.0, 0.0),
            (3, 0.0, -10.0),
            (4, 10.0, 0.0),
            (5, 0.0, 10.0),
            (6, 50.0, 0.0),
        ];
        let ways: [(Id, &[Id]); 3] = [(1, &[1, 2]), (2, &[2, 3, 4, 5, 2]), (3, &[4, 6])];
        let store = town(&nodes, &ways, &[(1, "ref=1 public_transport:version=2", &[1, 2, 3])]);
        let built = build(&store, &buses());
        assert_eq!(built.segments.len(), 1);
        assert_eq!(built.segments[0].nodes, [1, 2, 3, 4, 6]);
        // the other way round the ring for the way back, both on one line
        let both = town(
            &nodes,
            &ways,
            &[
                (1, "ref=1 public_transport:version=2", &[1, 2, 3]),
                (2, "ref=1 public_transport:version=2", &[3, 2, 1]),
            ],
        );
        assert_eq!(build(&both, &buses()).segments.len(), 4);
    }

    #[test]
    fn stops_are_drawn_on_the_lines_that_call_there() {
        let ways: [(Id, &[Id]); 2] = [(1, &[1, 6, 2]), (2, &[2, 4])];
        let mut store = town(
            &FORK,
            &ways,
            &[(1, "ref=1", &[1, 2]), (2, "ref=2", &[1]), (3, "ref=3", &[1, 2])],
        );
        // a platform 8 m from the road, and the stop position on it
        store.set_node(
            7,
            Node {
                lon: 104.0 / 111_195.0,
                lat: 13.0 / 111_195.0,
                tags: vec![],
            },
        );
        for (route, node, role) in [(1, 6, "stop"), (1, 7, "platform"), (2, 7, "platform_entry_only")] {
            let mut relation = store.relation(route).unwrap().clone();
            relation.members.insert(
                0,
                Member {
                    kind: MemberKind::Node,
                    id: node,
                    role: role.into(),
                },
            );
            store.set_relation(route, relation);
        }
        let calls = build(&store, &buses()).calls;
        assert_eq!(calls.len(), 1);
        assert_eq!(calls[0].lines, [0, 1]);
        assert!((calls[0].along - 100.0).abs() < 2.0, "{calls:?}");
    }
}
