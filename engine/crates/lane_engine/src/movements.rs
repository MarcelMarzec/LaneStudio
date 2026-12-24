//! Movements (plan step 3b): where each lane arriving at a junction goes. A movement runs from an approach lane to an
//! exit of the whole junction region, so a lane's arrows carry across the short roads inside a junction.
//!
//! For each approach, its lanes (left to right, driving in) are shared out over the exits it can reach, in turn
//! order from the left, so no two lanes of one approach cross. `turn:lanes` fixes the answer where it is tagged. Elsewhere
//! the cheapest sharing is chosen, as costs weighted by [`Weights`], and marked as a guess. The weights were fitted on
//! the yardstick's tagged UK junctions with their arrows hidden; its EU and world junctions are held back to check
//! them (`test/yardstick/movements.ts`).
//!
//! An exit is reachable when the roads inside the junction lead to it the way their one-way tags allow, it is not
//! the approach itself, it turns less than [`MAX_TURN_DEG`], and no turn restriction forbids it.
//!
//! An arrow that fits no exit (it says where the lane goes at a junction further on) leads to the nearest exit on its
//! side ([`arrow_exit`]); one that points only to a banned turn, or to no road at all, is left without a successor
//! (`missing`), for the lane graph's checks. A `type=connectivity` relation from an approach through the junction to
//! an exit fixes which of its lanes reach that exit and into which lanes, as the wiki's Relation:connectivity reads
//! ([`parse_connectivity`]); one the junction can't follow is a [`RelationProblem`]. Each lane's exit lane is worked
//! out once here ([`Pair`]), for the drawing and the lane graph alike.

use std::collections::{HashMap, HashSet, VecDeque};

use crate::geo::EARTH_RADIUS_M;
use crate::regions::{Arm, Regions, Walk, junction_arms, tag, walk};
use crate::route::{self, Graph, Mode};
use crate::store::{Id, MemberKind, Store, Tags};
use crate::tags::lanes::{Direction, DriveSide, parse_lanes};

/// The sharpest turn a movement makes: a U-turn is never guessed
pub const MAX_TURN_DEG: f64 = 150.0;
/// How far along an arm its direction is taken, in metres
const HEADING_M: f64 = 15.0;
/// The most lanes or exits whose every sharing is weighed; beyond, the lanes go ahead and the outer lanes turn
const MAX_SHARED: usize = 8;

/// The costs that choose a guessed sharing (lower is likelier)
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Weights {
    /// for each direction a lane takes beyond its first
    pub multi: f64,
    /// for each exit's lanes squared away from its fair share (by its own lanes)
    pub share: f64,
    /// for an exit no lane leads to
    pub skip: f64,
    /// and for each of that exit's lanes
    pub skip_lane: f64,
    /// taken off for each lane leading to the exit nearest straight ahead
    pub straight: f64,
}

impl Default for Weights {
    /// Fitted on the yardstick's tagged UK junctions (see the module) by a coordinate search from (1, 1, 3, 1, 0.5):
    /// 440 of their 709 tagged lanes right, and 412 of 621 at the EU and world junctions held back. Since roads of one
    /// shared lane count as exits (step 3d): 444 of 716, and 410 of 621 held back
    fn default() -> Self {
        Weights {
            multi: 3.0,
            share: 3.0,
            skip: 1.0,
            skip_lane: 0.0,
            straight: 0.0,
        }
    }
}

/// A road leaving the junction
#[derive(Clone, Debug, PartialEq)]
pub struct ArmEnd {
    pub way: Id,
    /// the junction node it leaves from
    pub node: Id,
    /// whether it leaves along the way's order of nodes
    pub forward: bool,
    /// its direction leaving the junction, in degrees anticlockwise from east
    pub out: f64,
    /// its lanes arriving, left to right driving in: each lane's arrows as tagged (`turn:lanes`)
    pub approach: Vec<Vec<String>>,
    /// how many lanes leave the junction along it
    pub exit_lanes: usize,
    /// lanes used by both directions (a centre turn lane)
    pub both_lanes: usize,
    /// its nodes from the junction node out, to the next junction node or [`crate::regions`]' walk's end
    pub path: Vec<Id>,
    /// a road of lanes used both ways and no other (one shared lane): they are its approach and exit lanes alike
    pub shared: bool,
}

/// Where one approach lane goes: the arms it leads to, and whether that was guessed
#[derive(Clone, Debug, PartialEq)]
pub struct LaneMove {
    pub exits: Vec<usize>,
    pub guessed: bool,
}

#[derive(Clone, Debug, PartialEq)]
pub struct Approach {
    /// the arm it arrives along
    pub arm: usize,
    pub lanes: Vec<LaneMove>,
    /// which exit lane each lane leads into, for each of its exits
    pub pairs: Vec<Pair>,
    /// arrows that lead to no exit: (lane, arrow)
    pub missing: Vec<(usize, String)>,
    /// the exits it can take, left to right, and those a turn restriction bans, with the turn to each
    pub exits: Exits,
    pub banned: Exits,
}

/// One lane's way into one exit: approach lane `lane` (from the left, driving in) to lane `to` of arm `exit` (from
/// the left, driving out)
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Pair {
    pub lane: usize,
    pub exit: usize,
    pub to: usize,
    /// reached only by changing lane (a connectivity relation's lane in brackets)
    pub change: bool,
    pub guessed: bool,
}

/// A connectivity relation the junction can't follow, and why
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum RelationProblem {
    /// its value isn't `from:to|…` as the wiki writes it
    Syntax,
    /// it names a lane its from way doesn't have
    FromLane,
    /// it names a lane its to way doesn't have
    ToLane,
    /// its turn can't be made: banned by a restriction, against a one-way road or a U-turn
    Banned,
}

impl RelationProblem {
    pub fn as_str(self) -> &'static str {
        match self {
            RelationProblem::Syntax => "connectivity_syntax",
            RelationProblem::FromLane => "connectivity_from_lane",
            RelationProblem::ToLane => "connectivity_to_lane",
            RelationProblem::Banned => "connectivity_banned",
        }
    }
}

/// A junction's arms and movements
#[derive(Clone, Debug, PartialEq)]
pub struct Junction {
    pub nodes: Vec<Id>,
    pub arms: Vec<ArmEnd>,
    pub approaches: Vec<Approach>,
    /// the roads inside the junction, each way they may be driven
    pub links: Vec<Link>,
    /// connectivity relations at the junction it can't follow
    pub problems: Vec<(Id, RelationProblem)>,
}

/// A road inside a junction, from one of its nodes to another, the way it may be driven
#[derive(Clone, Debug, PartialEq)]
pub struct Link {
    pub way: Id,
    pub from: Id,
    pub to: Id,
    /// its nodes from `from` to `to`
    pub nodes: Vec<Id>,
    /// a one-way road (its lanes lie either side of its line, not on one side of it)
    pub one_way: bool,
}

impl Junction {
    /// The turn from arriving along arm `from` to leaving along arm `to`, in degrees, left positive
    pub fn turn(&self, from: usize, to: usize) -> f64 {
        let arriving = self.arms[from].out + 180.0;
        let mut d = self.arms[to].out - arriving;
        while d > 180.0 {
            d -= 360.0;
        }
        while d <= -180.0 {
            d += 360.0;
        }
        d
    }
}

/// Whether an arrow could be a turn of `angle` degrees (left positive), as the yardstick reads arrows; `None` for a
/// value that is no arrow (`none`, `merge_to_left` …)
pub fn turn_matches(value: &str, angle: f64) -> Option<bool> {
    let a = angle.abs();
    let side = if value.contains("left") {
        angle > 0.0
    } else if value.contains("right") {
        angle < 0.0
    } else {
        true
    };
    match value {
        "through" => Some(a <= 45.0),
        "slight_left" | "slight_right" => Some(side && (5.0..=70.0).contains(&a)),
        "left" | "right" => Some(side && (20.0..=160.0).contains(&a)),
        "sharp_left" | "sharp_right" => Some(side && a >= 90.0),
        "reverse" => Some(a >= 120.0),
        _ => None,
    }
}

/// The exit an arrow leads to: the nearest its way among those it could be (`turn_matches`), else, where the arrow
/// says where the lane goes at a junction further on, the nearest on its side (no right turn for a left arrow, nor a
/// left turn for a right one; up to a right angle off for `through`). `None` for an arrow no exit fits, an arrow to a
/// turn a restriction bans (one of `banned`), or no arrow.
pub fn arrow_exit(value: &str, exits: &[(usize, f64)], banned: &[(usize, f64)]) -> Option<usize> {
    turn_matches(value, 0.0)?;
    let angle = arrow_angle(value);
    let nearest = |fits: &dyn Fn(f64) -> bool| {
        exits
            .iter()
            .filter(|(_, t)| fits(*t))
            .min_by(|x, y| (x.1 - angle).abs().total_cmp(&(y.1 - angle).abs()))
            .map(|e| e.0)
    };
    nearest(&|t| turn_matches(value, t) == Some(true)).or_else(|| {
        if value == "reverse" || banned.iter().any(|(_, t)| turn_matches(value, *t) == Some(true)) {
            None
        } else if value.contains("left") {
            nearest(&|t| t >= -SIDE_SLACK_DEG)
        } else if value.contains("right") {
            nearest(&|t| t <= SIDE_SLACK_DEG)
        } else {
            nearest(&|t| t.abs() <= 90.0)
        }
    })
}

/// How far to the other side an exit may turn and still be on an arrow's side, in degrees
const SIDE_SLACK_DEG: f64 = 20.0;

/// The angle an arrow points, for choosing between exits it could be
fn arrow_angle(value: &str) -> f64 {
    match value {
        "slight_left" => 35.0,
        "left" => 90.0,
        "sharp_left" => 135.0,
        "slight_right" => -35.0,
        "right" => -90.0,
        "sharp_right" => -135.0,
        "reverse" => 180.0,
        _ => 0.0,
    }
}

/// Which way a way's one-way tags let traffic go: `Some(true)` along its nodes only, `Some(false)` against only
fn one_way(tags: &Tags) -> Option<bool> {
    match tag(tags, "oneway") {
        Some("yes" | "1" | "true") => Some(true),
        Some("-1" | "reverse") => Some(false),
        Some("no") => None,
        _ if tag(tags, "highway") == Some("motorway")
            || matches!(tag(tags, "junction"), Some("roundabout" | "circular")) =>
        {
            Some(true)
        }
        _ => None,
    }
}

/// A turn restriction: from a way, through nodes, to a way; `only` for `only_*`
struct Restriction {
    from: Id,
    to: Id,
    via_nodes: Vec<Id>,
    via_ways: Vec<Id>,
    only: bool,
}

fn restrictions(store: &Store) -> Vec<Restriction> {
    let mut out = vec![];
    for (_, relation) in store.relations() {
        if tag(&relation.tags, "type") != Some("restriction") {
            continue;
        }
        let Some(kind) = tag(&relation.tags, "restriction") else {
            continue;
        };
        let only = kind.starts_with("only_");
        if !only && !kind.starts_with("no_") {
            continue;
        }
        let ways = |role: &str| {
            relation
                .members
                .iter()
                .filter(|m| m.kind == MemberKind::Way && m.role == role)
                .map(|m| m.id)
                .collect::<Vec<_>>()
        };
        let (from, to) = (ways("from"), ways("to"));
        let (Some(&from), Some(&to)) = (from.first(), to.first()) else {
            continue;
        };
        let via_nodes = relation
            .members
            .iter()
            .filter(|m| m.kind == MemberKind::Node && m.role == "via")
            .map(|m| m.id)
            .collect();
        out.push(Restriction {
            from,
            to,
            via_nodes,
            via_ways: ways("via"),
            only,
        });
    }
    out
}

/// One lane named in a connectivity relation: a number from 1 at the left, or `bw`, the both-ways lane
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum RelationLane {
    Number(usize),
    BothWays,
}

/// One statement of a connectivity value: a from lane and the to lanes it leads into, each with whether it is
/// reached only by changing lane (in brackets)
pub type Statement = (RelationLane, Vec<(RelationLane, bool)>);

/// Reads a `connectivity=*` value as the wiki's Relation:connectivity writes it: statements `from:to` separated by
/// `|`, several to lanes separated by `,`, a to lane in brackets reached only by changing lane. `None` when it isn't
/// written so (two from lanes in one statement, a lane 0, a missing side …)
pub fn parse_connectivity(value: &str) -> Option<Vec<Statement>> {
    let lane = |s: &str| -> Option<RelationLane> {
        let s = s.trim();
        if s == "bw" {
            return Some(RelationLane::BothWays);
        }
        let n: usize = s.parse().ok()?;
        (n > 0).then_some(RelationLane::Number(n))
    };
    value
        .split('|')
        .map(|statement| {
            let (from, to) = statement.split_once(':')?;
            let from = lane(from)?;
            let to = to
                .split(',')
                .map(|t| {
                    let t = t.trim();
                    match t.strip_prefix('(').and_then(|t| t.strip_suffix(')')) {
                        Some(inner) => Some((lane(inner)?, true)),
                        None => Some((lane(t)?, false)),
                    }
                })
                .collect::<Option<Vec<_>>>()?;
            Some((from, to))
        })
        .collect()
}

/// A connectivity relation: from a way, through nodes or ways, to a way
struct Connectivity {
    id: Id,
    from: Id,
    to: Id,
    via_nodes: Vec<Id>,
    via_ways: Vec<Id>,
    statements: Option<Vec<Statement>>,
}

fn connectivities(store: &Store) -> Vec<Connectivity> {
    let mut out = vec![];
    for (id, relation) in store.relations() {
        if tag(&relation.tags, "type") != Some("connectivity") {
            continue;
        }
        let members = |kind: MemberKind, role: &str| {
            relation
                .members
                .iter()
                .filter(|m| m.kind == kind && m.role == role)
                .map(|m| m.id)
                .collect::<Vec<_>>()
        };
        let (from, to) = (members(MemberKind::Way, "from"), members(MemberKind::Way, "to"));
        let (Some(&from), Some(&to)) = (from.first(), to.first()) else {
            continue;
        };
        out.push(Connectivity {
            id,
            from,
            to,
            via_nodes: members(MemberKind::Node, "via"),
            via_ways: members(MemberKind::Way, "via"),
            statements: tag(&relation.tags, "connectivity").and_then(parse_connectivity),
        });
    }
    out.sort_by_key(|c| c.id);
    out
}

/// The direction leaving `node` along a walk's nodes, taken [`HEADING_M`] along, in degrees anticlockwise from east
fn heading(store: &Store, nodes: &[Id]) -> Option<f64> {
    let start = store.node(*nodes.first()?)?;
    let east = EARTH_RADIUS_M.to_radians() * start.lat.to_radians().cos();
    let north = EARTH_RADIUS_M.to_radians();
    let at = |id: &Id| {
        store
            .node(*id)
            .map(|n| ((n.lon - start.lon) * east, (n.lat - start.lat) * north))
    };
    let mut walked = 0.0;
    let mut last = (0.0, 0.0);
    for id in &nodes[1..] {
        let p = at(id)?;
        let step = ((p.0 - last.0).powi(2) + (p.1 - last.1).powi(2)).sqrt();
        if walked + step >= HEADING_M && step > 0.0 {
            let t = (HEADING_M - walked) / step;
            let q = (last.0 + (p.0 - last.0) * t, last.1 + (p.1 - last.1) * t);
            return Some(q.1.atan2(q.0).to_degrees());
        }
        walked += step;
        last = p;
    }
    (walked > 0.0).then(|| last.1.atan2(last.0).to_degrees())
}

/// Every junction's arms and movements
pub fn solve(store: &Store, regions: &Regions, weights: &Weights) -> Vec<Junction> {
    solve_these(store, &junction_arms(store), regions.all().iter(), weights)
}

/// Some junctions' arms and movements (by their nodes), with every node's arms read once for them all
pub(crate) fn solve_these<'a>(
    store: &Store,
    arms: &HashMap<Id, Vec<Arm>>,
    asked: impl Iterator<Item = &'a Vec<Id>>,
    weights: &Weights,
) -> Vec<Junction> {
    let relations = Relations::read(store);
    asked
        .filter_map(|nodes| junction(store, arms, nodes, &relations, weights, None))
        .collect()
}

/// The arms and movements of the junctions asked for (by their nodes), each with how its lanes would lead if no
/// connectivity relation said (where one does)
pub fn solve_with_default(
    store: &Store,
    regions: &Regions,
    weights: &Weights,
    asked: &dyn Fn(&[Id]) -> bool,
) -> Vec<(Junction, Option<Junction>)> {
    let arms = junction_arms(store);
    let relations = Relations::read(store);
    let mut without = Relations::read(store);
    without.connectivities.clear();
    let one = |nodes: &[Id], relations: &Relations| junction(store, &arms, nodes, relations, weights, None);
    let said = |j: &Junction| {
        relations.connectivities.iter().any(|c| {
            j.arms.iter().any(|a| a.way == c.from)
                && (c.via_nodes.iter().any(|n| j.nodes.contains(n))
                    || c.via_ways.iter().any(|w| j.links.iter().any(|l| l.way == *w)))
        })
    };
    let wanted = regions.all().iter().filter(|nodes| asked(nodes));
    wanted
        .filter_map(|nodes| {
            let j = one(nodes, &relations)?;
            let default = if said(&j) { one(nodes, &without) } else { None };
            Some((j, default))
        })
        .collect()
}

/// One junction's arms and movements, solved as [`solve`] does; with `arrows`, as if the approach along a way from
/// a node had those arrows on its lanes (to try an edit before making it)
pub fn solve_one(store: &Store, nodes: &[Id], weights: &Weights, arrows: Option<&Arrows>) -> Option<Junction> {
    junction(
        store,
        &junction_arms(store),
        nodes,
        &Relations::read(store),
        weights,
        arrows,
    )
}

/// The relations a junction's movements follow: turn restrictions (as the solver and, for a car and a bus, the router
/// read them) and connectivity relations
struct Relations {
    restrictions: Vec<Restriction>,
    connectivities: Vec<Connectivity>,
    rules: [Vec<route::Restriction>; 2],
}

impl Relations {
    fn read(store: &Store) -> Relations {
        Relations {
            restrictions: restrictions(store),
            connectivities: connectivities(store),
            rules: [
                route::restrictions(store, &Mode::CAR, None),
                route::restrictions(store, &Mode::BUS, None),
            ],
        }
    }
}

/// An approach's arrows to try: its way, its node and each lane's arrows
pub type Arrows = (Id, Id, Vec<Vec<String>>);

fn junction(
    store: &Store,
    arms: &HashMap<Id, Vec<Arm>>,
    nodes: &[Id],
    relations: &Relations,
    weights: &Weights,
    trial: Option<&Arrows>,
) -> Option<Junction> {
    let (restrictions, connectivities, rules) = (&relations.restrictions, &relations.connectivities, &relations.rules);
    let inside: HashSet<Id> = nodes.iter().copied().collect();
    // the roads inside the junction, the ways they may be driven; and the arms leaving it
    let mut links: HashMap<Id, Vec<Id>> = HashMap::new();
    let mut inner_ways: HashSet<Id> = HashSet::new();
    let mut inner: Vec<Link> = vec![];
    let mut ends: Vec<ArmEnd> = vec![];
    for &node in nodes {
        for arm in arms.get(&node)? {
            let way = store.way(arm.way)?;
            let Walk { to, nodes: path, .. } = walk(store, arms, arm);
            let path_nodes = path.clone();
            if let Some(v) = to.filter(|v| inside.contains(v)) {
                inner_ways.insert(arm.way);
                let along = one_way(&way.tags);
                if v != node && along.is_none_or(|along| along == arm.forward) {
                    links.entry(node).or_default().push(v);
                    inner.push(Link {
                        way: arm.way,
                        from: node,
                        to: v,
                        nodes: path_nodes,
                        one_way: along.is_some(),
                    });
                }
                continue;
            }
            let Some(out) = heading(store, &path) else { continue };
            let model = parse_lanes(&way.tags, store.drive_side(arm.way));
            let (leaving, arriving) = if arm.forward {
                (Direction::Forward, Direction::Backward)
            } else {
                (Direction::Backward, Direction::Forward)
            };
            // a road of one shared lane (or several, used both ways) arrives and leaves on them
            let shared = model.lanes[arriving.index()].is_empty()
                && model.lanes[leaving.index()].is_empty()
                && !model.lanes[Direction::BothWays.index()].is_empty();
            let arriving = if shared { Direction::BothWays } else { arriving };
            let leaving = if shared { Direction::BothWays } else { leaving };
            let mut approach: Vec<Vec<String>> = model.lanes[arriving.index()]
                .iter()
                .map(|lane| {
                    lane.value("turn:lanes")
                        .map(|v| {
                            v.split(';')
                                .map(|a| a.trim().to_owned())
                                .filter(|a| !a.is_empty())
                                .collect()
                        })
                        .unwrap_or_default()
                })
                .collect();
            if let Some((way, at, arrows)) = trial
                && *way == arm.way
                && *at == node
                && arrows.len() == approach.len()
            {
                approach = arrows.clone();
            }
            ends.push(ArmEnd {
                way: arm.way,
                node,
                forward: arm.forward,
                out,
                approach,
                exit_lanes: model.lanes[leaving.index()].len(),
                both_lanes: if shared {
                    0
                } else {
                    model.lanes[Direction::BothWays.index()].len()
                },
                path: path_nodes,
                shared,
            });
        }
    }
    if ends.is_empty() {
        return None;
    }
    let reach = |from: Id| -> HashSet<Id> {
        let mut seen = HashSet::from([from]);
        let mut queue = VecDeque::from([from]);
        while let Some(u) = queue.pop_front() {
            for v in links.get(&u).into_iter().flatten() {
                if seen.insert(*v) {
                    queue.push_back(*v);
                }
            }
        }
        seen
    };
    // a ring: a junction whose roads inside are all a roundabout's or a circular junction's
    let ring_way = !inner.is_empty()
        && inner.iter().all(|l| {
            store
                .way(l.way)
                .is_some_and(|w| matches!(tag(&w.tags, "junction"), Some("roundabout" | "circular")))
        });
    // how many nodes along the roads inside the junction each node is from another (round a ring, the order it
    // reaches them)
    let hops = |from: Id| -> HashMap<Id, usize> {
        let mut seen = HashMap::from([(from, 0)]);
        let mut queue = VecDeque::from([from]);
        while let Some(u) = queue.pop_front() {
            let d = seen[&u];
            for v in links.get(&u).into_iter().flatten() {
                if !seen.contains_key(v) {
                    seen.insert(*v, d + 1);
                    queue.push_back(*v);
                }
            }
        }
        seen
    };
    let mut junction = Junction {
        nodes: nodes.to_vec(),
        arms: ends,
        approaches: vec![],
        links: inner,
        problems: vec![],
    };
    // the router over the junction's own roads, so an exit no car or bus can drive to (a restriction along a road
    // inside, a closed exit) is banned as the router would refuse it (plan step 6a: drawing and routing agree)
    let mut ways: Vec<Id> = junction
        .arms
        .iter()
        .map(|a| a.way)
        .chain(inner_ways.iter().copied())
        .collect();
    ways.sort_unstable();
    ways.dedup();
    let mut within: HashSet<Id> = inside.clone();
    for link in &junction.links {
        within.extend(link.nodes.iter().copied());
    }
    for arm in &junction.arms {
        within.extend(arm.path.iter().take(2).copied());
    }
    let graphs = [Mode::CAR, Mode::BUS].map(|mode| {
        let i = usize::from(mode == Mode::BUS);
        let these = rules[i].iter().filter(|r| r.from_any(&ways)).cloned().collect();
        Graph::build_from(store, mode, &ways, these, None)
    });
    let drivable = |a: &ArmEnd, e: &ArmEnd| -> bool {
        if a.path.len() < 2 || e.path.len() < 2 {
            return true;
        }
        route::through(
            &graphs,
            (a.way, a.path[1], a.path[0]),
            (e.way, e.path[0], e.path[1]),
            &within,
        ) != Some(false)
    };
    for a in 0..junction.arms.len() {
        let arm = &junction.arms[a];
        if arm.approach.is_empty() {
            continue;
        }
        let reached = reach(arm.node);
        let here = |r: &Restriction| {
            r.from == arm.way
                && (r.via_nodes.iter().any(|n| inside.contains(n))
                    || r.via_ways.iter().any(|w| inner_ways.contains(w))
                    || (r.via_nodes.is_empty() && r.via_ways.is_empty()))
        };
        let (mut exits, banned): (Exits, Exits) = (0..junction.arms.len())
            .filter(|&e| e != a && junction.arms[e].exit_lanes > 0 && reached.contains(&junction.arms[e].node))
            .map(|e| (e, junction.turn(a, e)))
            .filter(|(_, t)| t.abs() <= MAX_TURN_DEG)
            .partition(|(e, _)| {
                let to = junction.arms[*e].way;
                !restrictions
                    .iter()
                    .filter(|r| here(r))
                    .any(|r| if r.only { r.to != to } else { r.to == to })
                    && drivable(&junction.arms[a], &junction.arms[*e])
            });
        // left to right: by the turn, or round a ring in the order it reaches them (the first exit the outermost
        // lane's: the left where traffic keeps left, else the right)
        exits.sort_by(|x, y| y.1.total_cmp(&x.1));
        if ring_way {
            let along = hops(arm.node);
            let at = |e: usize| along.get(&junction.arms[e].node).copied().unwrap_or(usize::MAX);
            let left = store.drive_side(arm.way) == DriveSide::Left;
            exits.sort_by(|x, y| {
                let order = at(x.0).cmp(&at(y.0));
                (if left { order } else { order.reverse() }).then(y.1.total_cmp(&x.1))
            });
        }
        let arrows = &junction.arms[a].approach;
        let mut lanes = share(arrows, &exits, &banned, &junction.arms, weights);
        // arrows that point to no exit it can take (a U-turn arrow excepted: a lane may turn back on its road)
        let missing = arrows
            .iter()
            .enumerate()
            .flat_map(|(i, lane)| lane.iter().map(move |v| (i, v)))
            .filter(|(_, v)| v.as_str() != "reverse" && arrow_exit(v, &exits, &banned).is_none())
            .filter(|(_, v)| turn_matches(v, 0.0).is_some())
            .map(|(i, v)| (i, v.clone()))
            .collect();
        // connectivity relations from this arm through the junction fix which lanes reach their exit, and into
        // which of its lanes
        let mut fixed: Vec<Pair> = vec![];
        let mut fixed_exits: Vec<usize> = vec![];
        let arm_way = junction.arms[a].way;
        for c in connectivities.iter().filter(|c| {
            c.from == arm_way
                && (c.via_nodes.iter().any(|n| inside.contains(n)) || c.via_ways.iter().any(|w| inner_ways.contains(w)))
        }) {
            let Some(e) = (0..junction.arms.len()).find(|&e| e != a && junction.arms[e].way == c.to) else {
                continue;
            };
            let Some(statements) = &c.statements else {
                junction.problems.push((c.id, RelationProblem::Syntax));
                continue;
            };
            if !exits.iter().any(|x| x.0 == e) {
                junction.problems.push((c.id, RelationProblem::Banned));
                continue;
            }
            let (n, m) = (lanes.len(), junction.arms[e].exit_lanes);
            let mut problem = None;
            let mut pairs = vec![];
            for (from, to) in statements {
                // (the both-ways lane isn't an approach lane of its own yet: its statements are left to the guess)
                let RelationLane::Number(i) = *from else { continue };
                if i > n {
                    problem = Some(RelationProblem::FromLane);
                    continue;
                }
                for &(lane, change) in to {
                    let RelationLane::Number(j) = lane else { continue };
                    if j > m {
                        problem = Some(RelationProblem::ToLane);
                        continue;
                    }
                    pairs.push(Pair {
                        lane: i - 1,
                        exit: e,
                        to: j - 1,
                        change,
                        guessed: false,
                    });
                }
            }
            if let Some(p) = problem {
                junction.problems.push((c.id, p));
            }
            if pairs.is_empty() || fixed_exits.contains(&e) {
                continue;
            }
            fixed_exits.push(e);
            for lane in lanes.iter_mut() {
                lane.exits.retain(|&x| x != e);
            }
            for p in &pairs {
                if !lanes[p.lane].exits.contains(&e) {
                    lanes[p.lane].exits.push(e);
                }
            }
            fixed.extend(pairs);
        }
        let order = |x: &usize| exits.iter().position(|e| e.0 == *x).unwrap_or(usize::MAX);
        for (i, lane) in lanes.iter_mut().enumerate() {
            lane.exits.sort_by_key(order);
            // a lane every exit of which a relation fixes is no guess
            if !lane.exits.is_empty()
                && lane
                    .exits
                    .iter()
                    .all(|e| fixed.iter().any(|p| p.lane == i && p.exit == *e))
            {
                lane.guessed = false;
            }
        }
        let mut pairs = default_pairs(&lanes, &exits, &junction.arms, &fixed_exits);
        pairs.extend(fixed);
        pairs.sort_by_key(|p| (p.exit, p.lane, p.to));
        junction.approaches.push(Approach {
            arm: a,
            lanes,
            pairs,
            missing,
            exits,
            banned,
        });
    }
    Some(junction)
}

/// Each lane's exit lane where nothing fixes it: an exit's lanes from the approach, in order, spread over its lanes
/// in order, so no two cross. Where no lane's arrows are tagged, an exit the guess left out (`reachable`, left to
/// right) is still reached, from the lane nearest it: a lane with no markings may turn any way the roads allow.
fn default_pairs(lanes: &[LaneMove], reachable: &[(usize, f64)], arms: &[ArmEnd], skip: &[usize]) -> Vec<Pair> {
    let mut using: HashMap<usize, Vec<usize>> = HashMap::new();
    for (i, lane) in lanes.iter().enumerate() {
        for &e in &lane.exits {
            using.entry(e).or_default().push(i);
        }
    }
    if !lanes.is_empty() && lanes.iter().all(|l| l.guessed) {
        let place = |e: usize| reachable.iter().position(|x| x.0 == e);
        for (p, &(e, _)) in reachable.iter().enumerate() {
            if using.contains_key(&e) {
                continue;
            }
            // the last lane serving an exit to its left, else the first lane
            let lane = (0..lanes.len())
                .rev()
                .find(|&i| lanes[i].exits.iter().any(|&x| place(x).is_some_and(|q| q < p)))
                .unwrap_or(0);
            using.insert(e, vec![lane]);
        }
    }
    let mut exits: Vec<usize> = using.keys().copied().collect();
    exits.sort_unstable();
    let mut out = vec![];
    for e in exits.into_iter().filter(|e| !skip.contains(e)) {
        let using = &using[&e];
        let m = arms[e].exit_lanes;
        if m == 0 {
            continue;
        }
        for (k, &i) in using.iter().enumerate() {
            let to = (((k as f64 + 0.5) * m as f64 / using.len() as f64) - 0.5)
                .round()
                .clamp(0.0, (m - 1) as f64) as usize;
            out.push(Pair {
                lane: i,
                exit: e,
                to,
                change: false,
                guessed: lanes[i].guessed,
            });
        }
    }
    out
}

/// Each approach lane's exits: as its arrows say where it has them, else guessed
fn share(
    arrows: &[Vec<String>],
    exits: &[(usize, f64)],
    banned: &[(usize, f64)],
    arms: &[ArmEnd],
    weights: &Weights,
) -> Vec<LaneMove> {
    let n = arrows.len();
    if exits.is_empty() {
        return vec![
            LaneMove {
                exits: vec![],
                guessed: true
            };
            n
        ];
    }
    let tagged = arrows.iter().any(|a| a.iter().any(|v| turn_matches(v, 0.0).is_some()));
    if tagged {
        let straightest = exits.iter().min_by(|x, y| x.1.abs().total_cmp(&y.1.abs())).map(|e| e.0);
        return arrows
            .iter()
            .map(|lane| {
                let mut out: Vec<usize> = lane.iter().filter_map(|v| arrow_exit(v, exits, banned)).collect();
                out.dedup();
                if out.is_empty() {
                    return LaneMove {
                        exits: straightest.into_iter().collect(),
                        guessed: true,
                    };
                }
                LaneMove {
                    exits: out,
                    guessed: false,
                }
            })
            .collect();
    }
    guess(n, exits, arms, weights)
        .into_iter()
        .map(|(a, b)| LaneMove {
            exits: exits[a..=b].iter().map(|e| e.0).collect(),
            guessed: true,
        })
        .collect()
}

/// Exits by arm, with the turn to each
type Exits = Vec<(usize, f64)>;

/// Each lane's first and last exit, left to right
type Plan = Vec<(usize, usize)>;

/// The cheapest sharing of `n` lanes over the exits (left to right): each lane's first and last exit
pub fn guess(n: usize, exits: &[(usize, f64)], arms: &[ArmEnd], weights: &Weights) -> Vec<(usize, usize)> {
    let m = exits.len();
    if n == 0 || m == 0 {
        return vec![];
    }
    let straight = (0..m)
        .min_by(|&x, &y| exits[x].1.abs().total_cmp(&exits[y].1.abs()))
        .unwrap_or(0);
    if n > MAX_SHARED || m > MAX_SHARED {
        // the lanes go ahead, the outer ones turning too
        let mut out = vec![(straight, straight); n];
        out[0].0 = 0;
        out[n - 1].1 = m - 1;
        return out;
    }
    let lanes: Vec<f64> = exits.iter().map(|e| arms[e.0].exit_lanes.max(1) as f64).collect();
    let total: f64 = lanes.iter().sum();
    let cost = |plan: &Plan| -> f64 {
        let mut c = 0.0;
        let mut served = vec![0usize; m];
        for &(a, b) in plan {
            c += weights.multi * (b - a) as f64;
            for s in &mut served[a..=b] {
                *s += 1;
            }
        }
        for e in 0..m {
            if served[e] == 0 {
                c += weights.skip + weights.skip_lane * lanes[e];
            }
            let fair = n as f64 * lanes[e] / total;
            c += weights.share * (served[e] as f64 - fair).powi(2);
        }
        c - weights.straight * served[straight] as f64
    };
    let mut best: (f64, Plan) = (f64::INFINITY, vec![]);
    let mut plan = Vec::with_capacity(n);
    fn search(plan: &mut Plan, n: usize, m: usize, from: usize, cost: &dyn Fn(&Plan) -> f64, best: &mut (f64, Plan)) {
        if plan.len() == n {
            let c = cost(plan);
            if c < best.0 - 1e-12 {
                *best = (c, plan.clone());
            }
            return;
        }
        for a in from..m {
            for b in a..m {
                plan.push((a, b));
                search(plan, n, m, b, cost, best);
                plan.pop();
            }
        }
    }
    search(&mut plan, n, m, 0, &cost, &mut best);
    best.1
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::store::{Node, Way};

    const M: f64 = 1.0 / 111_195.0;

    fn tags(pairs: &[(&str, &str)]) -> Tags {
        pairs.iter().map(|(k, v)| ((*k).to_owned(), (*v).to_owned())).collect()
    }

    /// A crossroads at node 1: arms to the west (approach, way 10), north, east and south
    fn crossroads(approach: &[(&str, &str)]) -> Store {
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
        let mut road = |id, nodes: Vec<Id>, t: Tags| s.set_way(id, Way { nodes, tags: t });
        road(10, vec![2, 1], tags(approach));
        road(11, vec![1, 3], tags(&[("highway", "residential")]));
        road(12, vec![1, 4], tags(&[("highway", "primary"), ("lanes", "2")]));
        road(13, vec![1, 5], tags(&[("highway", "residential")]));
        s
    }

    fn moves(store: &Store) -> (Junction, Vec<Vec<f64>>) {
        let regions = Regions::solve(store);
        let junction = solve(store, &regions, &Weights::default()).remove(0);
        let approach = junction
            .approaches
            .iter()
            .find(|a| junction.arms[a.arm].way == 10)
            .unwrap();
        let turns = approach
            .lanes
            .iter()
            .map(|l| {
                l.exits
                    .iter()
                    .map(|&e| junction.turn(approach.arm, e).round())
                    .collect()
            })
            .collect();
        (junction.clone(), turns)
    }

    #[test]
    fn arrows_fix_where_each_lane_goes() {
        let store = crossroads(&[
            ("highway", "primary"),
            ("oneway", "yes"),
            ("lanes", "2"),
            ("turn:lanes", "left|through;right"),
        ]);
        let (_, turns) = moves(&store);
        assert_eq!(turns, vec![vec![90.0], vec![0.0, -90.0]]);
    }

    #[test]
    fn lanes_never_cross_when_guessed() {
        let store = crossroads(&[("highway", "primary"), ("oneway", "yes"), ("lanes", "3")]);
        let (junction, turns) = moves(&store);
        assert!(junction.approaches.iter().flat_map(|a| &a.lanes).all(|l| l.guessed));
        // every exit served, the leftmost lane turning left and the rightmost right
        assert_eq!(turns[0][0], 90.0);
        assert_eq!(*turns[2].last().unwrap(), -90.0);
        let order: Vec<f64> = turns.iter().flatten().copied().collect();
        assert!(order.windows(2).all(|w| w[0] >= w[1]), "{order:?}");
    }

    #[test]
    fn a_restriction_takes_away_its_turn() {
        let mut store = crossroads(&[("highway", "primary"), ("oneway", "yes"), ("lanes", "2")]);
        let member = |kind, id, role: &str| crate::store::Member {
            kind,
            id,
            role: role.to_owned(),
        };
        store.set_relation(
            1,
            crate::store::Relation {
                members: vec![
                    member(MemberKind::Way, 10, "from"),
                    member(MemberKind::Node, 1, "via"),
                    member(MemberKind::Way, 11, "to"),
                ],
                tags: tags(&[("type", "restriction"), ("restriction", "no_left_turn")]),
            },
        );
        let (_, turns) = moves(&store);
        assert!(turns.iter().flatten().all(|t| *t != 90.0), "{turns:?}");
    }

    #[test]
    fn arrows_read_as_the_yardstick_reads_them() {
        assert_eq!(turn_matches("left", 90.0), Some(true));
        assert_eq!(turn_matches("left", -90.0), Some(false));
        assert_eq!(turn_matches("through", 30.0), Some(true));
        assert_eq!(turn_matches("none", 0.0), None);
    }
}
