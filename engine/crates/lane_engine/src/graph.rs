//! The lane graph (plan step 3d): every lane of every lane section is a node, and three kinds of link join them, as
//! in the Lanelet2 and OpenDRIVE maps self-driving cars use. Drawing, routing and the checks all read it, so a lane
//! that is drawn is a lane that can be driven.
//!
//! - **Successors** run along a road, across each way join: a lane carries on into the lane the fit lines it up with
//!   ([`crate::fit::matching`], or as a connectivity relation there says, [`leads`]); a lane gained forks from its neighbour and a lane lost merges into its neighbour, on the side the
//!   tags give.
//! - **Lane changes** link neighbouring lanes going the same way, where `change:lanes` (or `change`) allows: `no`,
//!   `not_left` and `not_right` as the wiki's Key:change documents (the deprecated `only_left` and `only_right` read as
//!   `not_right` and `not_left`); untagged, a change is allowed.
//! - **Connectors** cross each junction region from an approach lane to an exit lane, as the movement solver
//!   pairs them ([`crate::movements::Pair`]), connectivity relations included.
//!
//! The checks ([`Check`]) are what the graph shows is wrong: an arrow that points to no road, a lane that leads
//! nowhere at a junction or that nothing leads into, and a connectivity relation the junction can't follow. Lanes
//! used both ways, lanes on roads inside a junction, and lane ends at a dead end or the edge of the data are not
//! checked.

use std::collections::{HashMap, HashSet};

use crate::fit::Section;
use crate::leads;
use crate::movements::{Approach, ArmEnd, Junction, RelationProblem, Weights, solve_these, turn_matches};
use crate::network::is_lane_road;
use crate::regions::{Arm, Regions, arms_of, is_junction_road, junction_arms, tag};
use crate::roads::Roads;
use crate::store::{Id, Store};
use crate::tags::lanes::{Direction, DriveSide, LaneRef};

/// A lane of one piece of a way: the way, the index of the piece's first node in the way's order, and the lane
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub struct LaneId {
    pub way: Id,
    pub start: usize,
    pub lane: LaneRef,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Kind {
    /// a lane carrying on across a way join
    Along,
    /// into a lane gained beside it
    Fork,
    /// a lane lost, into its neighbour
    Merge,
    /// a lane change into a neighbouring lane
    Change,
    /// across a junction
    Connector,
}

impl Kind {
    pub fn as_str(self) -> &'static str {
        match self {
            Kind::Along => "along",
            Kind::Fork => "fork",
            Kind::Merge => "merge",
            Kind::Change => "change",
            Kind::Connector => "connector",
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Link {
    pub from: usize,
    pub to: usize,
    pub kind: Kind,
    pub guessed: bool,
}

/// Something the graph shows is wrong
#[derive(Clone, Debug, PartialEq)]
pub enum Check {
    /// an arrow pointing to no road the lane can take at the junction (`node`, where its road arrives)
    ArrowNowhere { lane: LaneId, node: Id, arrow: String },
    /// a lane with no way on where it ends at a junction
    LaneNowhere { lane: LaneId, node: Id },
    /// a lane that nothing leads into where it starts at a junction
    LaneFromNowhere { lane: LaneId, node: Id },
    /// a connectivity relation the junction can't follow
    Relation { relation: Id, problem: RelationProblem },
}

impl Check {
    pub fn code(&self) -> &'static str {
        match self {
            Check::ArrowNowhere { .. } => "arrow_nowhere",
            Check::LaneNowhere { .. } => "lane_nowhere",
            Check::LaneFromNowhere { .. } => "lane_from_nowhere",
            Check::Relation { problem, .. } => problem.as_str(),
        }
    }
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct LaneGraph {
    pub lanes: Vec<LaneId>,
    /// each lane's piece of its way: the first and last node's places in the way's nodes, in the way's order
    pub spans: Vec<(usize, usize)>,
    pub index: HashMap<LaneId, usize>,
    pub links: Vec<Link>,
    pub checks: Vec<Check>,
    /// the lanes the checks look at
    pub checked: usize,
    /// arrows on approach lanes
    pub arrows: usize,
    /// by node: the arrows on lanes arriving there and the checked lanes ending there, for measuring near a place
    pub units: HashMap<Id, (usize, usize)>,
    /// each connector by the lanes it joins: its junction's first node, and the arm and lane it leaves and enters
    /// (as [`crate::junctions::Connector`] names them)
    pub crossings: HashMap<(usize, usize), Crossing>,
    /// turns a restriction bans, from the lanes that would make them: no link of the graph, but a mode it excepts
    /// (`except=bus`) may take them ([`crate::lane_routes`])
    pub excepted: Vec<Link>,
    /// turns the roads allow but no lane's arrows are for (a side road the arrows leave out), from the lane on their
    /// side: no link of the graph, but a route with no other way takes them ([`crate::lane_search`])
    pub unserved: Vec<Link>,
    /// round a roundabout and back the way it came, onto the other side of a dual carriageway: no link of the graph,
    /// having no connector, but a route may turn back there
    pub back: Vec<Link>,
    /// the junction nodes driven through by those of the two above that have several, by the lanes they join
    pub driven: HashMap<(usize, usize), Vec<Id>>,
    /// the lanes of roads inside a junction, which its connectors cross
    pub inside: HashSet<usize>,
    /// how those lanes are driven, node by node ([`LaneGraph::lead_on`]): into them, from one to the next and out
    pub inner: Vec<Link>,
}

/// A connector as its junction draws it: the junction's first node, and (arm, lane) at each end
pub type Crossing = (Id, (usize, usize), (usize, usize));

/// A link into an exit of its junction, by the exit's arm
type Exit = (usize, Link);

/// The piece of a way leaving one of its nodes (by index) one way: (way, node index, forward) → piece's start
type Pieces = HashMap<(Id, usize, bool), usize>;

impl LaneGraph {
    fn add(&mut self, id: LaneId, end: usize) -> usize {
        if let Some(&i) = self.index.get(&id) {
            return i;
        }
        self.lanes.push(id);
        self.spans.push((id.start, end));
        self.index.insert(id, self.lanes.len() - 1);
        self.lanes.len() - 1
    }

    fn link(&mut self, from: usize, to: usize, kind: Kind, guessed: bool) {
        if from != to {
            self.links.push(Link {
                from,
                to,
                kind,
                guessed,
            });
        }
    }

    /// The lane of an arm of a junction: its `index`th arriving, or leaving; `pieces` its way's pieces
    fn lane_of(&self, store: &Store, pieces: &Pieces, arm: &ArmEnd, arriving: bool, index: usize) -> Option<usize> {
        let way = store.way(arm.way)?;
        let start = way
            .nodes
            .iter()
            .enumerate()
            .filter(|(_, n)| **n == arm.node)
            .find_map(|(i, _)| pieces.get(&(arm.way, i, arm.forward)).copied())?;
        let direction = if arm.shared {
            Direction::BothWays
        } else if arm.forward == arriving {
            Direction::Backward
        } else {
            Direction::Forward
        };
        let lane = LaneRef { direction, index };
        self.index
            .get(&LaneId {
                way: arm.way,
                start,
                lane,
            })
            .copied()
    }

    /// The turns restrictions ban at an approach, from the lanes that would make them
    fn banned(&self, store: &Store, pieces: &Pieces, junction: &Junction, approach: &Approach) -> Vec<Link> {
        let mut out = vec![];
        let arm = &junction.arms[approach.arm];
        let arrows = &arm.approach;
        for &(exit, angle) in &approach.banned {
            let points = |lane: usize| arrows[lane].iter().any(|a| turn_matches(a, angle) == Some(true));
            let left = angle > 0.0;
            // (no lane pointing there: the one on its side)
            let mut from: Vec<usize> = (0..arrows.len()).filter(|&k| points(k)).collect();
            if from.is_empty() {
                from.push(if left { 0 } else { arrows.len().saturating_sub(1) });
            }
            let onto = &junction.arms[exit];
            let to = if left { 0 } else { onto.exit_lanes.saturating_sub(1) };
            for lane in from {
                if let (Some(from), Some(to)) = (
                    self.lane_of(store, pieces, arm, true, lane),
                    self.lane_of(store, pieces, onto, false, to),
                ) {
                    out.push(Link {
                        from,
                        to,
                        kind: Kind::Connector,
                        guessed: true,
                    });
                }
            }
        }
        out
    }

    /// The turns no lane's arrows are for at an approach, from the lane on their side
    fn unserved(&self, store: &Store, pieces: &Pieces, junction: &Junction, approach: &Approach) -> Vec<Exit> {
        let arm = &junction.arms[approach.arm];
        let place = |e: usize| approach.exits.iter().position(|x| x.0 == e);
        let left_out = approach.exits.iter().enumerate();
        left_out
            .filter(|(_, (e, _))| !approach.pairs.iter().any(|p| p.exit == *e))
            .filter_map(|(at, &(exit, _))| {
                // (the last lane for a road to its left, else the first)
                let lane = approach
                    .pairs
                    .iter()
                    .filter(|p| place(p.exit).is_some_and(|q| q < at))
                    .map(|p| p.lane)
                    .max()
                    .unwrap_or(0);
                let onto = &junction.arms[exit];
                let to = if lane == 0 { 0 } else { onto.exit_lanes.checked_sub(1)? };
                let link = Link {
                    from: self.lane_of(store, pieces, arm, true, lane)?,
                    to: self.lane_of(store, pieces, onto, false, to)?,
                    kind: Kind::Connector,
                    guessed: true,
                };
                Some((exit, link))
            })
            .collect()
    }

    /// The ways back round a roundabout from an approach, from its lane nearest the middle
    fn back(&self, store: &Store, pieces: &Pieces, junction: &Junction, approach: &Approach) -> Vec<Exit> {
        let arm = &junction.arms[approach.arm];
        let left = store.drive_side(arm.way) == DriveSide::Left;
        let inner = |lanes: usize| if left { lanes.checked_sub(1) } else { Some(0) };
        let link = |&exit: &usize| {
            let onto = &junction.arms[exit];
            // (the lane its arrow sends back, where one does)
            let arrow = |k: &usize| arm.approach[*k].iter().any(|v| v == "reverse");
            let lane = (0..arm.approach.len()).find(arrow).or(inner(arm.approach.len()))?;
            let link = Link {
                from: self.lane_of(store, pieces, arm, true, lane)?,
                to: self.lane_of(store, pieces, onto, false, inner(onto.exit_lanes)?)?,
                kind: Kind::Connector,
                guessed: true,
            };
            Some((exit, link))
        };
        approach.back.iter().filter_map(link).collect()
    }

    /// Finds how lanes lead on where the junctions' connectors don't say, for the router. Where a driveway, a parking
    /// aisle or a track meets a road there is no junction, but the road's lanes end there all the same: they lead on
    /// past it, and into and out of it. Inside a junction (round a roundabout, along the link between two carriageways)
    /// the connectors run across the roads from its approaches to its exits, so a lane there leads on to nothing: they
    /// are led from node to node ([`LaneGraph::inner`]). Each such node is solved as a junction of its own.
    pub fn lead_on(&mut self, store: &Store, regions: &Regions, weights: &Weights) {
        let mut pieces = Pieces::new();
        let mut inside: Vec<Vec<Id>> = vec![];
        for (k, (id, &(low, high))) in self.lanes.iter().zip(&self.spans).enumerate() {
            pieces.insert((id.way, low, true), low);
            pieces.insert((id.way, high, false), low);
            if self.inside.contains(&k)
                && let Some(way) = store.way(id.way)
            {
                inside.extend([low, high].iter().filter_map(|&i| Some(vec![*way.nodes.get(i)?])));
            }
        }
        inside.sort_unstable();
        inside.dedup();
        inside.retain(|n| regions.of(n[0]).is_some());
        self.inner = self.solved(store, &pieces, &junction_arms(store), &inside, weights);
        self.inner
            .retain(|l| self.inside.contains(&l.from) || self.inside.contains(&l.to));

        let arms = arms_of(store, is_lane_road);
        let mut joins: Vec<Vec<Id>> = arms
            .iter()
            .filter(|(n, a)| a.len() >= 3 && regions.of(**n).is_none())
            .map(|(&n, _)| vec![n])
            .collect();
        joins.sort_unstable();
        let mut joined = self.solved(store, &pieces, &arms, &joins, weights);
        // (every lane of a road carries on past a driveway: solved as a junction, one would be for turning into it)
        let road = |arm: &&Arm| store.way(arm.way).is_some_and(is_junction_road);
        for node in &joins {
            let through: Vec<&Arm> = arms[&node[0]].iter().filter(road).collect();
            let [a, b] = through[..] else { continue };
            for (from, to) in [(a, b), (b, a)] {
                let (from, to) = (self.lanes_at(&pieces, from, true), self.lanes_at(&pieces, to, false));
                let Some(last) = to.len().checked_sub(1) else { continue };
                let same = from.len() == to.len();
                if same {
                    joined.retain(|l| !(from.contains(&l.from) && to.contains(&l.to)));
                }
                for (k, &lane) in from.iter().enumerate() {
                    if lane != to[k.min(last)] && !joined.iter().any(|l| l.from == lane && to.contains(&l.to)) {
                        joined.push(Link {
                            from: lane,
                            to: to[k.min(last)],
                            kind: Kind::Connector,
                            guessed: !same,
                        });
                    }
                }
            }
        }
        self.links.extend(joined);
    }

    /// The lanes of a road's side of a node arriving there, or leaving it, from the driver's left (a road of lanes used
    /// both ways and no other: those)
    fn lanes_at(&self, pieces: &Pieces, arm: &Arm, arriving: bool) -> Vec<usize> {
        let Some(&start) = pieces.get(&(arm.way, arm.at, arm.forward)) else {
            return vec![];
        };
        let of = |direction| -> Vec<usize> {
            let lane = |index| LaneRef { direction, index };
            let way = arm.way;
            (0..)
                .map_while(|k| {
                    self.index
                        .get(&LaneId {
                            way,
                            start,
                            lane: lane(k),
                        })
                        .copied()
                })
                .collect()
        };
        let own = if arm.forward == arriving {
            Direction::Backward
        } else {
            Direction::Forward
        };
        let (lanes, other) = (
            of(own),
            if own == Direction::Forward {
                Direction::Backward
            } else {
                Direction::Forward
            },
        );
        if lanes.is_empty() && of(other).is_empty() {
            of(Direction::BothWays)
        } else {
            lanes
        }
    }

    /// The links across single nodes, each solved as a junction, those a restriction bans among them (the router
    /// follows restrictions itself, by mode)
    fn solved(
        &self,
        store: &Store,
        pieces: &Pieces,
        arms: &HashMap<Id, Vec<Arm>>,
        nodes: &[Vec<Id>],
        weights: &Weights,
    ) -> Vec<Link> {
        let mut out = vec![];
        for junction in solve_these(store, arms, nodes.iter(), weights) {
            for approach in &junction.approaches {
                let arm = &junction.arms[approach.arm];
                for p in &approach.pairs {
                    if let (Some(from), Some(to)) = (
                        self.lane_of(store, pieces, arm, true, p.lane),
                        self.lane_of(store, pieces, &junction.arms[p.exit], false, p.to),
                    ) && from != to
                    {
                        out.push(Link {
                            from,
                            to,
                            kind: Kind::Connector,
                            guessed: p.guessed,
                        });
                    }
                }
                out.extend(self.banned(store, pieces, &junction, approach));
            }
        }
        out
    }

    /// The links out of a lane
    pub fn out_of(&self, lane: usize) -> impl Iterator<Item = &Link> {
        self.links.iter().filter(move |l| l.from == lane)
    }
}

/// Which neighbours a lane may change into: (to its driver's left, to its driver's right)
fn changes(store: &Store, section: &Section, lane: LaneRef) -> (bool, bool) {
    let per_lane = section.layout.model.lanes[lane.direction.index()]
        .get(lane.index)
        .and_then(|l| l.value("change:lanes"))
        .filter(|v| !v.is_empty());
    let tags = store.way(section.way).map(|w| &w.tags);
    let directional = tags.and_then(|t| match lane.direction {
        Direction::Forward => tag(t, "change:forward"),
        Direction::Backward => tag(t, "change:backward"),
        Direction::BothWays => tag(t, "change:both_ways"),
    });
    let value = per_lane.or(directional).or_else(|| tags.and_then(|t| tag(t, "change")));
    match value.map(str::trim) {
        Some("no") => (false, false),
        Some("not_left") | Some("only_right") => (false, true),
        Some("not_right") | Some("only_left") => (true, false),
        _ => (true, true),
    }
}

/// Links lane sections `a` and `b` (in order along the road) across their join ([`leads::across`])
fn join(graph: &mut LaneGraph, a: &Section, b: &Section, ids_a: &[usize], ids_b: &[usize]) {
    for l in leads::across(a, b) {
        let (from, to) = if l.with_road {
            (ids_a[l.a], ids_b[l.b])
        } else {
            (ids_b[l.b], ids_a[l.a])
        };
        graph.link(from, to, l.kind, l.guessed);
    }
}

/// Builds the lane graph from the roads' lane sections and the junctions' movements
pub fn build(store: &Store, roads: &Roads, regions: &Regions, junctions: &[Junction]) -> LaneGraph {
    let mut graph = LaneGraph::default();
    let region = |n: Id| regions.of(n).and_then(|r| r.first().copied());
    let mut pieces = Pieces::new();
    // each checked lane's first and last node, driving along it, and whether each is a junction
    let mut ends: HashMap<usize, (Id, Id)> = HashMap::new();
    let mut exempt: HashSet<usize> = HashSet::new();
    let mut road_ends: HashSet<Id> = HashSet::new();
    for road in roads.network.roads() {
        let Some(shape) = roads.shape(road.id) else { continue };
        let (Some(&first), Some(&last)) = (road.nodes.first(), road.nodes.last()) else {
            continue;
        };
        road_ends.insert(first);
        road_ends.insert(last);
        // a road from a junction back to it is inside it, as the movements see it: connectors cross its lanes
        let inside = region(first).is_some() && region(first) == region(last);
        let mut at = 0;
        let mut starts: Vec<(usize, usize)> = vec![];
        for piece in &road.pieces {
            let (low, high) = (piece.from.min(piece.to), piece.from.max(piece.to));
            pieces.insert((piece.way, low, true), low);
            pieces.insert((piece.way, high, false), low);
            if shape.sections.iter().any(|s| s.from == at && s.way == piece.way) {
                starts.push((low, high));
            }
            at += high - low;
        }
        let mut ids: Vec<Vec<usize>> = vec![];
        for (section, &(start, end)) in shape.sections.iter().zip(&starts) {
            let refs = section.refs();
            let lane_ids: Vec<usize> = refs
                .iter()
                .map(|&lane| {
                    graph.add(
                        LaneId {
                            way: section.way,
                            start,
                            lane,
                        },
                        end,
                    )
                })
                .collect();
            let (from, to) = (
                road.nodes[section.from],
                road.nodes[section.to.min(road.nodes.len() - 1)],
            );
            if inside {
                graph.inside.extend(&lane_ids);
            }
            for (k, &id) in lane_ids.iter().enumerate() {
                match section.with_road(k) {
                    Some(w) if !inside => {
                        ends.insert(id, if w { (from, to) } else { (to, from) });
                    }
                    _ => {
                        exempt.insert(id);
                    }
                }
            }
            for k in 0..refs.len().saturating_sub(1) {
                let (Some(x), Some(y)) = (section.with_road(k), section.with_road(k + 1)) else {
                    continue;
                };
                if x != y {
                    continue;
                }
                // looking along the road lane k is left of lane k + 1: on its driver's right when it goes the road's
                // way, else on its left
                let (left_k, right_k) = changes(store, section, refs[k]);
                let (left_n, right_n) = changes(store, section, refs[k + 1]);
                if if x { right_k } else { left_k } {
                    graph.link(lane_ids[k], lane_ids[k + 1], Kind::Change, false);
                }
                if if x { left_n } else { right_n } {
                    graph.link(lane_ids[k + 1], lane_ids[k], Kind::Change, false);
                }
            }
            ids.push(lane_ids);
        }
        let n = shape.sections.len().min(ids.len());
        for s in 1..n {
            join(
                &mut graph,
                &shape.sections[s - 1],
                &shape.sections[s],
                &ids[s - 1],
                &ids[s],
            );
        }
        if road.is_loop() && n > 1 {
            join(
                &mut graph,
                &shape.sections[n - 1],
                &shape.sections[0],
                &ids[n - 1],
                &ids[0],
            );
        }
    }

    // connectors, and the junctions' own checks
    let mut relation_checks: Vec<(Id, RelationProblem)> = vec![];
    for junction in junctions {
        let lane_of = |g: &LaneGraph, arm: usize, arriving, index| {
            g.lane_of(store, &pieces, &junction.arms[arm], arriving, index)
        };
        let mut found = vec![];
        let mut excepted = vec![];
        let mut unserved = vec![];
        let mut back = vec![];
        for approach in &junction.approaches {
            for p in &approach.pairs {
                if let (Some(from), Some(to)) = (
                    lane_of(&graph, approach.arm, true, p.lane),
                    lane_of(&graph, p.exit, false, p.to),
                ) {
                    found.push((from, to, p.guessed));
                    if let Some(&first) = junction.nodes.first() {
                        let ends = ((approach.arm, p.lane), (p.exit, p.to));
                        graph.crossings.insert((from, to), (first, ends.0, ends.1));
                    }
                }
            }
            excepted.extend(graph.banned(store, &pieces, junction, approach));
            for (left_out, to) in [(true, &mut unserved), (false, &mut back)] {
                let found = if left_out {
                    graph.unserved(store, &pieces, junction, approach)
                } else {
                    graph.back(store, &pieces, junction, approach)
                };
                for (exit, link) in found {
                    if let Some(nodes) = junction.driven.get(&(approach.arm, exit)) {
                        graph.driven.insert((link.from, link.to), nodes.clone());
                    }
                    to.push(link);
                }
            }
            for (lane, arrow) in &approach.missing {
                if let Some(id) = lane_of(&graph, approach.arm, true, *lane) {
                    found.push((id, usize::MAX, false));
                    graph.checks.push(Check::ArrowNowhere {
                        lane: graph.lanes[id],
                        node: junction.arms[approach.arm].node,
                        arrow: arrow.clone(),
                    });
                }
            }
            let arrows = junction.arms[approach.arm]
                .approach
                .iter()
                .flatten()
                .filter(|v| v.as_str() != "reverse" && turn_matches(v, 0.0).is_some())
                .count();
            graph.arrows += arrows;
            graph.units.entry(junction.arms[approach.arm].node).or_default().0 += arrows;
        }
        for (from, to, guessed) in found.into_iter().filter(|f| f.1 != usize::MAX) {
            graph.link(from, to, Kind::Connector, guessed);
        }
        graph.excepted.extend(excepted);
        graph.unserved.extend(unserved);
        graph.back.extend(back);
        relation_checks.extend(junction.problems.iter().copied());
    }

    // lanes that can't be driven: nothing out of them where they end at a junction, or nothing into them where they
    // start at one
    let mut has_out = vec![false; graph.lanes.len()];
    let mut has_in = vec![false; graph.lanes.len()];
    for l in &graph.links {
        has_out[l.from] = true;
        has_in[l.to] = true;
    }
    // (a road the junction leaves out, such as one being built, isn't checked there)
    let arms: HashSet<(Id, Id)> = junctions
        .iter()
        .flat_map(|j| j.arms.iter().map(|a| (a.way, a.node)))
        .collect();
    let at_junction = |n: Id| region(n).is_some() || !road_ends.contains(&n);
    for id in 0..graph.lanes.len() {
        let Some(&(from, to)) = ends.get(&id) else { continue };
        let way = graph.lanes[id].way;
        let left_out = |n: Id| region(n).is_some() && !arms.contains(&(way, n));
        if exempt.contains(&id) || left_out(from) || left_out(to) {
            continue;
        }
        graph.checked += 1;
        graph.units.entry(to).or_default().1 += 1;
        if !has_out[id] && at_junction(to) {
            graph.checks.push(Check::LaneNowhere {
                lane: graph.lanes[id],
                node: to,
            });
        }
        if !has_in[id] && at_junction(from) {
            graph.checks.push(Check::LaneFromNowhere {
                lane: graph.lanes[id],
                node: from,
            });
        }
    }
    relation_checks.sort_by_key(|(id, p)| (*id, p.as_str()));
    relation_checks.dedup();
    graph.checks.extend(
        relation_checks
            .into_iter()
            .map(|(relation, problem)| Check::Relation { relation, problem }),
    );
    graph
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::movements::{Weights, parse_connectivity, solve};
    use crate::store::{Member, MemberKind, Node, Relation, Tags, Way};

    const M: f64 = 1.0 / 111_195.0;

    fn tags(pairs: &[(&str, &str)]) -> Tags {
        pairs.iter().map(|(k, v)| ((*k).to_owned(), (*v).to_owned())).collect()
    }

    /// A crossroads at node 1, its west arm in two ways: one lane from node 6 to node 2, then way 10 to the
    /// junction, both one-way in; arms north (11), east (12, one-way out, two lanes) and south (13)
    fn crossroads(approach: &[(&str, &str)]) -> Store {
        let mut s = Store::new();
        for (id, x, y) in [
            (1, 0.0, 0.0),
            (2, -100.0, 0.0),
            (6, -200.0, 0.0),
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
        road(
            9,
            vec![6, 2],
            tags(&[("highway", "primary"), ("oneway", "yes"), ("lanes", "1")]),
        );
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

    fn relation(store: &mut Store, id: Id, kind: &[(&str, &str)], to: Id) {
        let member = |kind, id, role: &str| Member {
            kind,
            id,
            role: role.to_owned(),
        };
        store.set_relation(
            id,
            Relation {
                members: vec![
                    member(MemberKind::Way, 10, "from"),
                    member(MemberKind::Node, 1, "via"),
                    member(MemberKind::Way, to, "to"),
                ],
                tags: tags(kind),
            },
        );
    }

    fn graph(mut store: Store) -> LaneGraph {
        let mut roads = Roads::new();
        let dirty = store.take_dirty();
        roads.update(&store, &dirty);
        let regions = Regions::solve(&store);
        let junctions = solve(&store, &regions, &Weights::default());
        build(&store, &roads, &regions, &junctions)
    }

    fn links(g: &LaneGraph, way: Id, kind: Kind) -> Vec<(LaneId, LaneId)> {
        g.links
            .iter()
            .filter(|l| l.kind == kind && (g.lanes[l.from].way == way || g.lanes[l.to].way == way))
            .map(|l| (g.lanes[l.from], g.lanes[l.to]))
            .collect()
    }

    const APPROACH: &[(&str, &str)] = &[
        ("highway", "primary"),
        ("oneway", "yes"),
        ("lanes", "2"),
        ("turn:lanes", "left|through;right"),
    ];

    #[test]
    fn every_arrow_has_a_successor_and_every_lane_can_be_driven() {
        let g = graph(crossroads(APPROACH));
        assert!(g.checks.is_empty(), "{:?}", g.checks);
        assert_eq!(g.arrows, 3);
        assert!(g.checked > 0);
        // the left-turn lane gained at node 2 forks from the lane before; the other carries on
        let fork = links(&g, 10, Kind::Fork);
        assert_eq!(fork.len(), 1, "{fork:?}");
        assert_eq!((fork[0].0.way, fork[0].1.way, fork[0].1.lane.index), (9, 10, 0));
        assert_eq!(links(&g, 10, Kind::Along).len(), 1);
        // the left lane turns left only, into the north arm; the right lane goes ahead and right
        let out = |index| {
            let mut ways: Vec<Id> = links(&g, 10, Kind::Connector)
                .into_iter()
                .filter(|(a, _)| a.way == 10 && a.lane.index == index)
                .map(|(_, b)| b.way)
                .collect();
            ways.sort_unstable();
            ways
        };
        assert_eq!(out(0), vec![11]);
        assert_eq!(out(1), vec![12, 13]);
    }

    #[test]
    fn lane_changes_follow_change_lanes() {
        let g = graph(crossroads(APPROACH));
        assert_eq!(links(&g, 10, Kind::Change).len(), 2);
        let mut tagged = APPROACH.to_vec();
        tagged.push(("change:lanes", "not_right|not_left"));
        assert!(links(&graph(crossroads(&tagged)), 10, Kind::Change).is_empty());
        let mut one_way = APPROACH.to_vec();
        one_way.push(("change:lanes", "yes|no"));
        let changes = links(&graph(crossroads(&one_way)), 10, Kind::Change);
        assert_eq!(changes.len(), 1);
        assert_eq!(changes[0].0.lane.index, 0);
    }

    #[test]
    fn an_arrow_to_a_banned_turn_has_no_successor() {
        let mut store = crossroads(APPROACH);
        relation(
            &mut store,
            1,
            &[("type", "restriction"), ("restriction", "no_left_turn")],
            11,
        );
        let g = graph(store);
        assert!(
            g.checks
                .iter()
                .any(|c| matches!(c, Check::ArrowNowhere { arrow, .. } if arrow == "left")),
            "{:?}",
            g.checks
        );
    }

    #[test]
    fn a_connectivity_relation_fixes_the_lanes() {
        let mut store = crossroads(&[("highway", "primary"), ("oneway", "yes"), ("lanes", "2")]);
        relation(
            &mut store,
            1,
            &[("type", "connectivity"), ("connectivity", "2:1,(2)")],
            12,
        );
        let g = graph(store);
        let mut into: Vec<(usize, usize)> = links(&g, 12, Kind::Connector)
            .into_iter()
            .filter(|(a, _)| a.way == 10)
            .map(|(a, b)| (a.lane.index, b.lane.index))
            .collect();
        into.sort_unstable();
        assert_eq!(into, vec![(1, 0), (1, 1)]);
        assert!(g.checks.is_empty(), "{:?}", g.checks);
    }

    #[test]
    fn a_broken_connectivity_relation_is_a_check() {
        for (value, problem) in [
            ("1,2:1", RelationProblem::Syntax),
            ("3:1", RelationProblem::FromLane),
            ("1:3", RelationProblem::ToLane),
        ] {
            let mut store = crossroads(&[("highway", "primary"), ("oneway", "yes"), ("lanes", "2")]);
            relation(&mut store, 7, &[("type", "connectivity"), ("connectivity", value)], 12);
            let g = graph(store);
            assert!(
                g.checks.contains(&Check::Relation { relation: 7, problem }),
                "{value}: {:?}",
                g.checks
            );
        }
    }

    #[test]
    fn connectivity_values_read_as_the_wiki_writes_them() {
        use crate::movements::RelationLane::{BothWays, Number};
        assert_eq!(
            parse_connectivity("1:1|2:2,(3)|bw:1"),
            Some(vec![
                (Number(1), vec![(Number(1), false)]),
                (Number(2), vec![(Number(2), false), (Number(3), true)]),
                (BothWays, vec![(Number(1), false)]),
            ])
        );
        assert_eq!(parse_connectivity("1,2:1"), None);
        assert_eq!(parse_connectivity("0:1"), None);
        assert_eq!(parse_connectivity("1"), None);
    }
}
