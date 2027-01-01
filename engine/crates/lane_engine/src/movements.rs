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

use std::collections::{BTreeMap, HashMap, HashSet, VecDeque};

use crate::geo::EARTH_RADIUS_M;
use crate::junctions::highway_rank;
use crate::labels::split_direction;
use crate::regions::{Arm, Regions, Walk, junction_arms, tag, walk};
use crate::route::{self, Graph, Mode, Side};
use crate::store::{Id, MemberKind, Relation, Store, Tags};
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
    /// round a roundabout, the exits back the way it came (the other side of a dual carriageway): no movement drawn
    pub back: Vec<usize>,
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
    /// the junction nodes driven through from one arm to another ((approach, exit)), where there are several: the
    /// quickest way no restriction refuses
    pub driven: HashMap<(usize, usize), Vec<Id>>,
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
    from: Vec<Id>,
    to: Vec<Id>,
    via_nodes: Vec<Id>,
    via_ways: Vec<Id>,
    only: bool,
    side: Side,
}

fn restrictions<'a>(relations: impl Iterator<Item = (Id, &'a Relation)>) -> Vec<Restriction> {
    let mut out = vec![];
    for (_, relation) in relations {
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
        if from.is_empty() || to.is_empty() {
            continue;
        }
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
            side: Side::of(kind),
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

fn connectivities<'a>(relations: impl Iterator<Item = (Id, &'a Relation)>) -> Vec<Connectivity> {
    let mut out = vec![];
    for (id, relation) in relations {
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
    solve_these(store, &junction_arms(store), regions.all(), weights)
}

/// Some junctions' arms and movements (by their nodes), with every node's arms read once for them all
pub(crate) fn solve_these<'a>(
    store: &Store,
    arms: &HashMap<Id, Vec<Arm>>,
    asked: impl Iterator<Item = &'a Vec<Id>>,
    weights: &Weights,
) -> Vec<Junction> {
    let asked: Vec<&Vec<Id>> = asked.collect();
    let relations = Relations::at(store, arms, asked.iter().copied().flatten());
    asked
        .into_iter()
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
    let wanted = regions.all().filter(|nodes| asked(nodes));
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
/// read them), connectivity relations and destination signs
struct Relations {
    restrictions: Vec<Restriction>,
    connectivities: Vec<Connectivity>,
    boards: Vec<Board>,
    rules: [Vec<route::Restriction>; 2],
}

impl Relations {
    fn read(store: &Store) -> Relations {
        Self::of(store, &store.relations().collect::<Vec<_>>())
    }

    /// Those with a road leaving one of these nodes as a member: a junction follows no others
    fn at<'a>(store: &Store, arms: &HashMap<Id, Vec<Arm>>, nodes: impl Iterator<Item = &'a Id>) -> Relations {
        let ways: HashSet<Id> = nodes
            .flat_map(|n| arms.get(n).into_iter().flatten())
            .map(|a| a.way)
            .collect();
        let mut found: BTreeMap<Id, &Relation> = BTreeMap::new();
        for way in ways {
            found.extend(store.relations_of(way));
        }
        Self::of(store, &found.into_iter().collect::<Vec<_>>())
    }

    fn of(store: &Store, these: &[(Id, &Relation)]) -> Relations {
        let each = || these.iter().copied();
        Relations {
            restrictions: restrictions(each()),
            connectivities: connectivities(each()),
            boards: boards(each()),
            rules: [
                route::restrictions_among(store, each(), &Mode::CAR, None),
                route::restrictions_among(store, each(), &Mode::BUS, None),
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
    let mini = |n: &Id| {
        store
            .node(*n)
            .is_some_and(|n| tag(&n.tags, "highway") == Some("mini_roundabout"))
    };
    // (every exit of a roundabout is taken from one lane or another)
    let round = ring_way || nodes.iter().any(mini);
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
        driven: HashMap::new(),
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
    let drive = |a: &ArmEnd, e: &ArmEnd| -> Result<Vec<Id>, bool> {
        if a.path.len() < 2 || e.path.len() < 2 {
            return Err(false);
        }
        route::through(
            &graphs,
            (a.way, a.path[1], a.path[0]),
            (e.way, e.path[0], e.path[1]),
            &within,
        )
    };
    for a in 0..junction.arms.len() {
        let arm = &junction.arms[a];
        if arm.approach.is_empty() {
            continue;
        }
        let reached = reach(arm.node);
        let here = |r: &Restriction| {
            r.from.contains(&arm.way)
                && (r.via_nodes.iter().any(|n| inside.contains(n))
                    || r.via_ways.iter().any(|w| inner_ways.contains(w))
                    || (r.via_nodes.is_empty() && r.via_ways.is_empty()))
        };
        // the exit a restriction is about: its `to` road, or of the two ways along one that carries on past the junction,
        // the one its value says (none where that road is inside the junction: the router sees to that)
        let carries_on = junction
            .arms
            .iter()
            .filter(|x| x.way == arm.way && x.node == arm.node)
            .count()
            > 1;
        let bans = |r: &Restriction, e: usize| {
            let of = |x: &usize| *x != a && r.to.contains(&junction.arms[*x].way);
            let meant = (0..junction.arms.len()).filter(of).min_by(|&x, &y| {
                let off = |e| r.side.off(junction.turn(a, e));
                off(x).total_cmp(&off(y))
            });
            // (arriving along a road that carries on, from the side it isn't about)
            let meant = meant.filter(|&m| !carries_on || r.side.fits(junction.turn(a, m)));
            meant.is_some_and(|m| (m == e) != r.only)
        };
        let mut driven = vec![];
        let (mut exits, banned): (Exits, Exits) = (0..junction.arms.len())
            .filter(|&e| e != a && junction.arms[e].exit_lanes > 0 && reached.contains(&junction.arms[e].node))
            .map(|e| (e, junction.turn(a, e)))
            .filter(|(_, t)| t.abs() <= MAX_TURN_DEG)
            .partition(|(e, _)| {
                !restrictions.iter().filter(|r| here(r)).any(|r| bans(r, *e))
                    && match drive(&junction.arms[a], &junction.arms[*e]) {
                        Ok(nodes) => {
                            if nodes.len() > 1 {
                                driven.push(((a, *e), nodes));
                            }
                            true
                        }
                        Err(refused) => !refused,
                    }
            });
        let back: Vec<usize> = (0..junction.arms.len())
            .filter(|&e| ring_way && e != a && junction.arms[e].exit_lanes > 0)
            .filter(|&e| reached.contains(&junction.arms[e].node) && junction.turn(a, e).abs() > MAX_TURN_DEG)
            .filter(|&e| !restrictions.iter().filter(|r| here(r)).any(|r| bans(r, e)))
            .filter(|&e| {
                let nodes = drive(&junction.arms[a], &junction.arms[e]).unwrap_or_default();
                let round = nodes.len() > 1;
                if round {
                    driven.push(((a, e), nodes));
                }
                round
            })
            .collect();
        junction.driven.extend(driven);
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
        // what each lane's arrows and signs say, on this road or, where they say nothing, on the one before it
        let mut says: Vec<Says> = lanes_say(store, arm.way, !arm.forward, arm.shared);
        says.resize(arrows.len(), Says::default());
        for (lane, arrows) in says.iter_mut().zip(arrows) {
            lane.arrows.clone_from(arrows);
        }
        if says.iter().all(Says::nothing) {
            says = carried(store, arms, arm).unwrap_or(says);
        }
        let signed = if says.iter().any(|l| !l.signs.is_empty()) {
            signed_exits(store, &relations.boards, &says, arm, &junction.arms, &exits)
        } else {
            vec![vec![]; says.len()]
        };
        for lane in says.iter_mut().filter(|l| !l.points()) {
            lane.merges = lane.arrows.iter().any(|v| v.starts_with("merge_to_"));
            if lane.merges {
                lane.arrows = vec!["through".to_owned()];
            }
        }
        let rank = |e: usize| {
            let highway = store.way(junction.arms[e].way).and_then(|w| tag(&w.tags, "highway"));
            highway.map_or(0, highway_rank)
        };
        let ahead = exits
            .iter()
            .filter(|&&(e, t)| t.abs() <= 45.0 && rank(e) == rank(a) && junction.arms[e].exit_lanes >= says.len())
            .min_by(|x, y| x.1.abs().total_cmp(&y.1.abs()))
            .map(|x| x.0)
            .filter(|&s| !round && exits.iter().all(|&(e, _)| e == s || rank(e) < rank(a)));
        let roads = Roads { round, ahead };
        let mut lanes = share(&says, &signed, &exits, &banned, &junction.arms, weights, roads);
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
            back,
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

/// What a lane's arrows and signs say about where it goes
#[derive(Clone, Debug, Default)]
struct Says {
    /// `turn:lanes`, else the arrow of the sign over it (`destination:arrow:lanes`)
    arrows: Vec<String>,
    /// the roads and places its signs name (`destination:ref:lanes`, `destination:lanes` …)
    signs: Vec<Place>,
    /// it goes ahead into the lane beside it (`merge_to_left`), so it goes on past a side road, or turns into it
    merges: bool,
}

/// What a junction's shape says of an approach's lanes
#[derive(Clone, Copy, Default)]
struct Roads {
    /// a roundabout: every exit is taken from one lane or another
    round: bool,
    /// the exit its road carries on along with as many lanes, past none but lesser roads
    ahead: Option<usize>,
}

impl Says {
    /// whether its arrows say where it goes
    fn points(&self) -> bool {
        self.arrows.iter().any(|v| turn_matches(v, 0.0).is_some())
    }

    fn nothing(&self) -> bool {
        !self.points() && self.signs.is_empty()
    }
}

/// A road or place on a sign, and the way its road goes from there where it says (`A46 South`, `A46(S)`), in degrees
/// anticlockwise from east
#[derive(Clone, Debug, PartialEq)]
struct Place {
    name: String,
    goes: Option<f64>,
}

impl Place {
    /// The places in a value (`A46 (S);Newark`)
    fn all(value: &str) -> impl Iterator<Item = Place> {
        value
            .split(';')
            .map(Place::read)
            .filter(|p| !p.name.is_empty() && p.name != "none")
    }

    fn read(value: &str) -> Place {
        let whole = value.trim().to_lowercase();
        // (a road's number all in brackets: the road leads to it)
        let whole = match whole.strip_prefix('(').and_then(|v| v.strip_suffix(')')) {
            Some(inner) if !inner.contains(['(', ')']) => inner.trim().to_owned(),
            _ => whole,
        };
        // the last word, or what is last in brackets (but `A1(M)` is a road's number)
        let ending = |s: &str| -> Option<(String, String)> {
            if let Some(open) = s.strip_suffix(')').and_then(|s| s.rfind('(')) {
                return Some((s[..open].trim().to_owned(), s[open + 1..s.len() - 1].trim().to_owned()));
            }
            let (name, last) = s.rsplit_once(' ')?;
            Some((name.trim().to_owned(), last.to_owned()))
        };
        // (only after a road's number: `Ormesby South` and `Lincoln E` are places)
        let road = |name: &str| name.chars().any(|c| c.is_ascii_digit());
        if let Some((name, last)) = ending(&whole).filter(|(name, _)| road(name)) {
            let last = match last.trim_end_matches("bound") {
                "ccw" | "anti-clockwise" => "acw",
                last => last,
            };
            if let (_, Some(way)) = split_direction(&format!("{name}({last})")) {
                let goes = match way {
                    "N" => Some(90.0),
                    "NE" => Some(45.0),
                    "E" => Some(0.0),
                    "SE" => Some(-45.0),
                    "S" => Some(-90.0),
                    "SW" => Some(-135.0),
                    "W" => Some(180.0),
                    "NW" => Some(135.0),
                    // (round a ring road: CW, ACW)
                    _ => None,
                };
                return Place { name, goes };
            }
        }
        Place {
            name: whole,
            goes: None,
        }
    }
}

/// A `type=destination_sign` relation: what it names, from which roads and onto which
struct Board {
    from: Vec<Id>,
    to: Vec<Id>,
    places: Vec<Place>,
}

fn boards<'a>(relations: impl Iterator<Item = (Id, &'a Relation)>) -> Vec<Board> {
    let signs = relations.map(|(_, r)| r);
    signs
        .filter(|r| tag(&r.tags, "type") == Some("destination_sign"))
        .map(|r| {
            let ways = |role: &str| {
                let of = r.members.iter().filter(|m| m.kind == MemberKind::Way && m.role == role);
                of.map(|m| m.id).collect()
            };
            Board {
                from: ways("from"),
                to: ways("to"),
                places: SIGNS
                    .iter()
                    .filter_map(|key| tag(&r.tags, key))
                    .flat_map(Place::all)
                    .collect(),
            }
        })
        .collect()
}

/// What the lanes of a way driven one way along it say, left to right
fn lanes_say(store: &Store, way: Id, forward: bool, shared: bool) -> Vec<Says> {
    let Some(w) = store.way(way) else { return vec![] };
    let model = parse_lanes(&w.tags, store.drive_side(way));
    let direction = if shared {
        Direction::BothWays
    } else if forward {
        Direction::Forward
    } else {
        Direction::Backward
    };
    let says = |lane: &crate::tags::lanes::Lane| {
        let arrows = |key: &str| -> Vec<String> {
            let value = lane.value(key).unwrap_or("");
            value
                .split(';')
                .map(|v| v.trim().to_owned())
                .filter(|v| !v.is_empty())
                .collect()
        };
        let mut out = Says {
            arrows: arrows("turn:lanes"),
            signs: SIGNS
                .iter()
                .filter_map(|key| lane.value(&format!("{key}:lanes")))
                .flat_map(Place::all)
                .collect(),
            merges: false,
        };
        if !out.points() {
            out.arrows = arrows("destination:arrow:lanes");
        }
        out
    };
    model.lanes[direction.index()].iter().map(says).collect()
}

/// The keys a sign's roads and places are tagged with (wiki: Key:destination)
const SIGNS: [&str; 5] = [
    "destination:ref",
    "destination:ref:to",
    "destination:int_ref",
    "destination",
    "destination:street",
];

/// The exits each lane's signs name: those whose road has that number or name, is signed for it (`destination`,
/// `destination:ref`), or a `type=destination_sign` relation from the approach says leads there; where a sign says
/// which way its road goes and several fit, those nearest that way
fn signed_exits(
    store: &Store,
    boards: &[Board],
    says: &[Says],
    from: &ArmEnd,
    arms: &[ArmEnd],
    exits: &[(usize, f64)],
) -> Vec<Vec<usize>> {
    let named: Vec<(usize, Vec<Place>)> = exits
        .iter()
        .filter_map(|&(e, _)| {
            let arm = &arms[e];
            let tags = &store.way(arm.way)?.tags;
            let own = if arm.forward { "forward" } else { "backward" };
            let keys = SIGNS
                .iter()
                .filter_map(|key| tag(tags, &format!("{key}:{own}")).or_else(|| tag(tags, key)));
            let road = ["ref", "int_ref", "name"].into_iter().filter_map(|key| tag(tags, key));
            let mut places: Vec<Place> = keys.chain(road).flat_map(Place::all).collect();
            let boards = boards
                .iter()
                .filter(|b| b.from.contains(&from.way) && b.to.contains(&arm.way));
            places.extend(boards.flat_map(|b| b.places.iter().cloned()));
            Some((e, places))
        })
        .collect();
    let of = |sign: &Place| -> Vec<usize> {
        let fits = named
            .iter()
            .filter(|(_, places)| places.iter().any(|p| p.name == sign.name));
        let fits: Vec<usize> = fits.map(|(e, _)| *e).collect();
        let Some(goes) = sign.goes.filter(|_| fits.len() > 1) else {
            return fits;
        };
        let off = |e: usize| {
            let d = (arms[e].out - goes).rem_euclid(360.0);
            d.min(360.0 - d)
        };
        fits.into_iter()
            .min_by(|&a, &b| off(a).total_cmp(&off(b)))
            .into_iter()
            .collect()
    };
    says.iter()
        .map(|lane| {
            let mut out: Vec<usize> = lane.signs.iter().flat_map(of).collect();
            out.sort_by_key(|e| exits.iter().position(|x| x.0 == *e));
            out.dedup();
            out
        })
        .collect()
}

/// What the lanes of the road before an approach say, for one that says nothing: the last few metres to a junction are
/// often a way of their own, its arrows only on the longer way they carry on from. `None` where the road before has
/// other lanes or says nothing either, or where another road joins between
fn carried(store: &Store, arms: &HashMap<Id, Vec<Arm>>, arm: &ArmEnd) -> Option<Vec<Says>> {
    let way = store.way(arm.way).filter(|_| !arm.shared)?;
    let end = if arm.forward {
        way.nodes.last()
    } else {
        way.nodes.first()
    }?;
    if arm.path.last() != Some(end) || way.nodes.first() == way.nodes.last() {
        return None;
    }
    let [a, b] = arms.get(end)?[..] else { return None };
    let before = if a.way == arm.way { b } else { a };
    let says = lanes_say(store, before.way, !before.forward, false);
    (before.way != arm.way && says.len() == arm.approach.len() && !says.iter().all(Says::nothing)).then_some(says)
}

/// Each approach lane's exits: as its arrows say where it has them (the exit its signs name, where they could be for
/// several), else as its signs say, else guessed. The lanes with none beside lanes with
/// some take the ways on those leave, on their own side of them (beside a lane for turning right only, the left lane
/// goes ahead and left, never right)
fn share(
    says: &[Says],
    signed: &[Vec<usize>],
    exits: &[(usize, f64)],
    banned: &[(usize, f64)],
    arms: &[ArmEnd],
    weights: &Weights,
    roads: Roads,
) -> Vec<LaneMove> {
    let n = says.len();
    if exits.is_empty() {
        return vec![
            LaneMove {
                exits: vec![],
                guessed: true
            };
            n
        ];
    }
    if says
        .iter()
        .zip(signed)
        .any(|(l, s)| l.points() && !l.merges || !s.is_empty())
    {
        let mut out: Vec<LaneMove> = says
            .iter()
            .zip(signed)
            .map(|(lane, signed)| {
                let of = |v: &String, signs: bool| {
                    let named: Vec<(usize, f64)> = exits
                        .iter()
                        .filter(|(e, t)| signs && signed.contains(e) && turn_matches(v, *t) == Some(true))
                        .copied()
                        .collect();
                    arrow_exit(v, if named.is_empty() { exits } else { &named }, banned)
                };
                let by = |signs: bool| -> Vec<usize> {
                    let mut to: Vec<usize> = lane.arrows.iter().filter_map(|v| of(v, signs)).collect();
                    to.dedup();
                    to
                };
                let mut to = if lane.points() { by(true) } else { signed.clone() };
                to.dedup();
                // (a sign may name one of the two roads its arrows are for: each arrow keeps its own)
                let plain = by(false);
                if plain.len() > to.len() {
                    to = plain;
                }
                LaneMove {
                    guessed: to.is_empty(),
                    exits: to,
                }
            })
            .collect();
        share_rest(&mut out, says, exits, arms, weights);
        turn_too(&mut out, says, exits, roads.round);
        return out;
    }
    // (past a side road every lane of a road goes on, the outer ones turning into it as well)
    let plan = match roads.ahead.and_then(|s| exits.iter().position(|e| e.0 == s)) {
        Some(ahead) => {
            let mut plan = vec![(ahead, ahead); n];
            plan[0].0 = 0;
            plan[n - 1].1 = exits.len() - 1;
            plan
        }
        None => guess(n, exits, arms, weights),
    };
    let straight = (0..exits.len())
        .min_by(|&x, &y| exits[x].1.abs().total_cmp(&exits[y].1.abs()))
        .unwrap_or(0);
    // (a lane that merges goes on first of all)
    let merged = plan.into_iter().zip(says).map(|((a, b), lane)| match lane.merges {
        true => (a.min(straight), b.max(straight)),
        false => (a, b),
    });
    merged
        .map(|(a, b)| LaneMove {
            exits: exits[a..=b].iter().map(|e| e.0).collect(),
            guessed: true,
        })
        .collect()
}

/// Gives each run of lanes with no exit by their arrows the exits no lane is for between those of the lanes either side;
/// with none left there, the straightest they may take without crossing them
fn share_rest(lanes: &mut [LaneMove], says: &[Says], exits: &[(usize, f64)], arms: &[ArmEnd], weights: &Weights) {
    let place = |e: usize| exits.iter().position(|x| x.0 == e);
    let served: Vec<Vec<usize>> = lanes
        .iter()
        .map(|l| l.exits.iter().filter_map(|&e| place(e)).collect())
        .collect();
    let mut k = 0;
    while k < lanes.len() {
        if !served[k].is_empty() {
            k += 1;
            continue;
        }
        let end = (k..lanes.len()).find(|&i| !served[i].is_empty()).unwrap_or(lanes.len());
        let low = served[..k].iter().flatten().max().copied();
        let high = served[end..].iter().flatten().min().copied();
        let (first, last) = (low.unwrap_or(0), high.unwrap_or(exits.len() - 1));
        // (its arrows point where it can't go, to a banned turn: it goes no other way on its own account)
        let own = says[k..end].iter().all(|l| !l.points());
        let free: Vec<(usize, f64)> = exits
            .iter()
            .enumerate()
            .filter(|(p, _)| own && (first..=last).contains(p) && !served.iter().any(|s| s.contains(p)))
            .map(|(_, e)| *e)
            .collect();
        if free.is_empty() {
            let mut within = exits.iter().take(last + 1).skip(first).collect::<Vec<_>>();
            if within.is_empty() {
                within = exits.iter().collect();
            }
            let ahead = within.iter().min_by(|x, y| x.1.abs().total_cmp(&y.1.abs()));
            for lane in &mut lanes[k..end] {
                lane.exits = ahead.iter().map(|e| e.0).collect();
            }
        } else {
            let mut plan = guess(end - k, &free, arms, weights);
            // (one the guess leaves out is the lane's beside it: no other lane leads there)
            for p in 0..free.len() {
                if !plan.iter().any(|&(a, b)| (a..=b).contains(&p)) {
                    match plan.iter_mut().rev().find(|(_, b)| *b < p) {
                        Some(lane) => lane.1 = p,
                        None => plan[0].0 = p,
                    }
                }
            }
            for (lane, (a, b)) in lanes[k..end].iter_mut().zip(plan) {
                lane.exits = free[a..=b].iter().map(|e| e.0).collect();
            }
        }
        k = end;
    }
}

/// Adds the exits no lane leads to that an arrow could be for as well (two roads to the right, one arrow to the right;
/// at a roundabout, any between or past those the arrows are for), from the lane beside them, so none cross
fn turn_too(lanes: &mut [LaneMove], says: &[Says], exits: &[(usize, f64)], ring: bool) {
    for (p, &(e, t)) in exits.iter().enumerate() {
        if lanes.iter().any(|l| l.exits.contains(&e)) {
            continue;
        }
        let leads = |i: usize, q: usize| lanes[i].exits.contains(&exits[q].0);
        let left = (0..p).rev().find_map(|q| (0..lanes.len()).rev().find(|&i| leads(i, q)));
        let right = (p + 1..exits.len()).find_map(|q| (0..lanes.len()).find(|&i| leads(i, q)));
        let beside = [left, right];
        let could = |i: &usize| {
            let lane = &says[*i];
            !lane.points() || lane.merges || lane.arrows.iter().any(|v| turn_matches(v, t) == Some(true))
        };
        let from = beside.iter().flatten().copied().find(could);
        if let Some(i) = from.or(if ring { left.or(right) } else { None }) {
            lanes[i].exits.push(e);
        }
    }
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
    fn a_lane_beside_a_right_turn_lane_never_turns_right() {
        let two = [("highway", "primary"), ("oneway", "yes"), ("lanes", "2")];
        // (the left lane has no arrow: it goes left and ahead, whatever the right one leaves)
        let mut store = crossroads(&[&two[..], &[("turn:lanes", "|right")]].concat());
        assert_eq!(moves(&store).1, vec![vec![90.0, 0.0], vec![-90.0]]);
        // no road ahead: the left lane's only way on is left
        store.delete_way(12);
        assert_eq!(moves(&store).1, vec![vec![90.0], vec![-90.0]]);
    }

    #[test]
    fn past_a_side_road_every_lane_goes_on() {
        // a primary road straight on over a residential one: both lanes ahead, the outer ones turning too
        let two = [("highway", "primary"), ("oneway", "yes"), ("lanes", "2")];
        let past = |approach: &[(&str, &str)]| {
            let mut store = crossroads(&[&two[..], approach].concat());
            let nodes = vec![1, 4];
            store.set_way(
                12,
                Way {
                    nodes,
                    tags: tags(&two),
                },
            );
            moves(&store).1
        };
        assert_eq!(past(&[]), vec![vec![90.0, 0.0], vec![0.0, -90.0]]);
        // (a lane that merges goes on as well)
        let merging = past(&[("turn:lanes", "|merge_to_left")]);
        assert_eq!(merging, vec![vec![90.0, 0.0], vec![0.0, -90.0]]);
    }

    #[test]
    fn the_last_metres_to_a_junction_have_the_arrows_before_them() {
        let two = [("highway", "primary"), ("oneway", "yes"), ("lanes", "2")];
        let mut store = crossroads(&two);
        let far = Node {
            lon: -300.0 * M,
            lat: 0.0,
            tags: vec![],
        };
        store.set_node(6, far);
        let before = tags(&[&two[..], &[("turn:lanes", "left;through|right")]].concat());
        store.set_way(
            9,
            Way {
                nodes: vec![6, 2],
                tags: before,
            },
        );
        assert_eq!(moves(&store).1, vec![vec![90.0, 0.0], vec![-90.0]]);
    }

    #[test]
    fn a_lanes_signs_say_which_road_it_leads_to() {
        let two = [("highway", "primary"), ("oneway", "yes"), ("lanes", "2")];
        let with = |signs: &[(&str, &str)], north: &[(&str, &str)], east: &[(&str, &str)]| {
            let mut store = crossroads(&[&two[..], signs].concat());
            for (id, end, t) in [(11, 3, north), (12, 4, east)] {
                let nodes = vec![1, end];
                store.set_way(
                    id,
                    Way {
                        nodes,
                        tags: tags(&[&[("highway", "primary")], t].concat()),
                    },
                );
            }
            moves(&store).1
        };
        // no arrows: the left lane is signed for the road to the left, the right one takes the rest
        let signs = [("destination:ref:lanes", "A46|")];
        assert_eq!(
            with(&signs, &[("ref", "A46")], &[("ref", "A15")]),
            vec![vec![90.0], vec![0.0, -90.0]]
        );
        // one road, both ways: the sign says which
        let signs = [("destination:ref:lanes", "A46(N)|A46 East")];
        let both = with(&signs, &[("ref", "A46")], &[("ref", "A46")]);
        assert_eq!((both[0][0], both[1][0]), (90.0, 0.0));
        // a place the exit is signed for
        let signs = [("destination:lanes", "Newark|")];
        let there = with(&signs, &[("destination", "Leeds;Newark")], &[]);
        assert_eq!(there[0], vec![90.0]);
        // the arrow over a lane on its sign
        let signs = [("destination:arrow:lanes", "left|through")];
        assert_eq!(with(&signs, &[], &[])[0], vec![90.0]);
    }

    #[test]
    fn a_road_on_a_sign_and_the_way_it_goes() {
        let read = |v: &str| (Place::read(v).name, Place::read(v).goes);
        assert_eq!(read("A46(S)"), ("a46".to_owned(), Some(-90.0)));
        assert_eq!(read("A167(M) North"), ("a167(m)".to_owned(), Some(90.0)));
        assert_eq!(read("M25 (ACW)"), ("m25".to_owned(), None));
        assert_eq!(read("A1(M)"), ("a1(m)".to_owned(), None));
        assert_eq!(read("(A346)"), ("a346".to_owned(), None));
        assert_eq!(read("South"), ("south".to_owned(), None));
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
