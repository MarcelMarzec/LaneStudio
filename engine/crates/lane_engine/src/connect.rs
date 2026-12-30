//! Connecting lanes (plan step 3e): what dropping one lane onto another at a junction writes, worked out on the
//! model before anything is written, so the tooltip, the junction's panel and the edit agree.
//!
//! As the plan and the wiki's Relation:connectivity say: `turn:lanes` when the arrows say it all (the lane given the
//! arrow for the turn, every lane given arrows where none had any, leads where it was dropped), otherwise a
//! `type=connectivity` relation from the approach's way, through the junction's node (or the ways inside it), to the
//! exit's way, listing every lane that leads into that exit, numbered from 1 at the left. A turn that can't be made is
//! refused, with why: a U-turn, a banned turn, or roads that don't lead there.

use std::collections::{BTreeMap, HashMap, VecDeque};

use crate::movements::{
    self, Junction, MAX_TURN_DEG, Pair, RelationLane, Statement, Weights, parse_connectivity, turn_matches,
};
use crate::regions::{Regions, tag};
use crate::store::{Id, MemberKind, Store};
use crate::tags::lanes::Direction;

/// A lane at a junction: the way it is on, the junction node the way reaches, and its place from the left (driving
/// in for an approach lane, driving out for an exit lane)
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct LaneEnd {
    pub way: Id,
    pub node: Id,
    /// the way's next node out of the junction, which tells apart the two roads of a way running on through its node
    /// (0: whichever comes first)
    pub next: Id,
    pub lane: usize,
}

/// The arm of a junction a road is: its way, the junction node it reaches and (unless 0) its next node out
fn arm_of(junction: &Junction, way: Id, node: Id, next: Id) -> Option<usize> {
    junction
        .arms
        .iter()
        .position(|a| a.way == way && a.node == node && (next == 0 || a.path.get(1).copied().unwrap_or(a.node) == next))
}

#[derive(Clone, Debug, PartialEq)]
pub enum Plan {
    /// the lane already leads there
    Already,
    /// the approach's arrows, one list per lane from the left, on its lanes going `direction` along the way
    Arrows {
        way: Id,
        direction: Direction,
        arrows: Vec<Vec<String>>,
    },
    /// a connectivity relation, new or (`relation`) one there is, with its value
    Connectivity {
        relation: Option<Id>,
        from: Id,
        via_node: Option<Id>,
        via_ways: Vec<Id>,
        to: Id,
        value: String,
        /// where the from and to ways reach the junction, and their next node out: a way running on through its
        /// node is split there, keeping the half with that next node
        ends: [(Id, Id); 2],
    },
    /// a turn restriction (plan step 3e, Connect › Turn restrictions), shaped as a connectivity relation is: a new
    /// one banning the turn (`value` its `restriction=*`), or the one there is, deleted (`value` empty)
    Restriction {
        relation: Option<Id>,
        from: Id,
        via_node: Option<Id>,
        via_ways: Vec<Id>,
        to: Id,
        value: String,
        ends: [(Id, Id); 2],
    },
    /// the drop can't be made: `u_turn`, `banned`, `unreachable` or `no_lane`
    Refused(&'static str),
}

/// The arrow for a turn of `angle` degrees (left positive), as the wiki's `turn=*` values name them
pub fn arrow_for(angle: f64) -> &'static str {
    const ARROWS: [(&str, f64); 7] = [
        ("sharp_left", 135.0),
        ("left", 90.0),
        ("slight_left", 35.0),
        ("through", 0.0),
        ("slight_right", -35.0),
        ("right", -90.0),
        ("sharp_right", -135.0),
    ];
    ARROWS
        .iter()
        .filter(|(v, _)| turn_matches(v, angle) == Some(true))
        .min_by(|a, b| (a.1 - angle).abs().total_cmp(&(b.1 - angle).abs()))
        .map_or("through", |(v, _)| v)
}

/// A connectivity value from its pairs: statements by from lane, to lanes in order, a lane change in brackets
pub fn connectivity_value(pairs: &[Pair]) -> String {
    relation_value(&Store::new(), None, pairs)
}

/// The ways inside a junction from one of its nodes to another, the way they may be driven (the fewest)
fn via_ways(junction: &Junction, from: Id, to: Id) -> Option<Vec<Id>> {
    let mut back: HashMap<Id, (Id, Id)> = HashMap::new();
    let mut queue = VecDeque::from([from]);
    while let Some(u) = queue.pop_front() {
        if u == to {
            let mut ways = vec![];
            let mut at = to;
            while at != from {
                let (prev, way) = back[&at];
                if ways.last() != Some(&way) {
                    ways.push(way);
                }
                at = prev;
            }
            ways.reverse();
            return Some(ways);
        }
        for link in junction.links.iter().filter(|l| l.from == u) {
            if link.to != from && !back.contains_key(&link.to) {
                back.insert(link.to, (u, link.way));
                queue.push_back(link.to);
            }
        }
    }
    None
}

/// What to write of one lane and another
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Want {
    /// the lane leads into the other
    Lead,
    /// it does by changing lane: in brackets, which only a relation can say
    Change,
    /// how the lanes lead now, as a relation to edit from there
    Declare,
}

impl Want {
    pub fn named(name: &str) -> Option<Want> {
        match name {
            "lead" => Some(Want::Lead),
            "change" => Some(Want::Change),
            "declare" => Some(Want::Declare),
            _ => None,
        }
    }
}

/// A connectivity relation's statements of the lane used both ways, which the pairs don't have: a value written over
/// it keeps them
fn both_ways_of(store: &Store, relation: Option<Id>) -> Vec<Statement> {
    let value = relation
        .and_then(|id| store.relation(id))
        .and_then(|r| tag(&r.tags, "connectivity"));
    let statements = value.and_then(parse_connectivity).unwrap_or_default();
    let has = |lane: &RelationLane| *lane == RelationLane::BothWays;
    statements
        .into_iter()
        .filter_map(|(from, mut to)| {
            to.retain(|(t, _)| has(&from) || has(t));
            (!to.is_empty()).then_some((from, to))
        })
        .collect()
}

/// A connectivity value from its statements, one for each from lane, in the order the page writes them
/// (modules/lanes/model/connectivity.ts): the lane used both ways first
pub fn value_of(statements: Vec<Statement>) -> String {
    let place = |lane: RelationLane| match lane {
        RelationLane::BothWays => 0,
        RelationLane::Number(n) => n,
    };
    let name = |lane: usize| if lane == 0 { "bw".to_owned() } else { lane.to_string() };
    let mut by: BTreeMap<usize, BTreeMap<usize, bool>> = BTreeMap::new();
    for (from, to) in statements {
        for (lane, change) in to {
            by.entry(place(from)).or_default().insert(place(lane), change);
        }
    }
    let written = by.iter().map(|(from, to)| {
        let to: Vec<String> = to
            .iter()
            .map(|(&lane, &change)| {
                if change {
                    format!("({})", name(lane))
                } else {
                    name(lane)
                }
            })
            .collect();
        format!("{}:{}", name(*from), to.join(","))
    });
    written.collect::<Vec<_>>().join("|")
}

/// The value of a relation listing `pairs`, keeping what `relation` says of the lane used both ways
fn relation_value(store: &Store, relation: Option<Id>, pairs: &[Pair]) -> String {
    let mut statements = both_ways_of(store, relation);
    statements.extend(pairs.iter().map(|p| {
        let to = RelationLane::Number(p.to + 1);
        (RelationLane::Number(p.lane + 1), vec![(to, p.change)])
    }));
    value_of(statements)
}

/// What dropping lane `from` onto lane `to` would write, or saying so by a lane change or as a relation ([`Want`])
pub fn plan(store: &Store, regions: &Regions, weights: &Weights, from: LaneEnd, to: LaneEnd, want: Want) -> Plan {
    let Some(nodes) = regions.of(from.node) else {
        return Plan::Refused("no_lane");
    };
    let Some(junction) = movements::solve_one(store, nodes, weights, None) else {
        return Plan::Refused("no_lane");
    };
    let arm = |end: LaneEnd| arm_of(&junction, end.way, end.node, end.next);
    let (Some(a), Some(e)) = (arm(from), arm(to)) else {
        return Plan::Refused("no_lane");
    };
    let Some(approach) = junction.approaches.iter().find(|x| x.arm == a) else {
        return Plan::Refused("no_lane");
    };
    if from.lane >= approach.lanes.len() || to.lane >= junction.arms[e].exit_lanes {
        return Plan::Refused("no_lane");
    }
    let fixed = connectivity_relation(store, &junction, a, e);
    let is_it = |p: &Pair| p.lane == from.lane && p.exit == e && p.to == to.lane;
    let done = match want {
        Want::Declare => fixed.is_some() || !approach.pairs.iter().any(|p| p.exit == e),
        _ => approach
            .pairs
            .iter()
            .any(|p| is_it(p) && p.change == (want == Want::Change)),
    };
    if done {
        return Plan::Already;
    }
    let turn = junction.turn(a, e);
    if let Some(reason) = refusal(&junction, a, e) {
        return Plan::Refused(reason);
    }

    // the arrows, where they can say it: the lane gains the turn's arrow; with no arrows on any lane, every lane gets
    // the arrows of the turns it makes now
    let arm_end = &junction.arms[a];
    let tagged = arm_end
        .approach
        .iter()
        .any(|l| l.iter().any(|v| turn_matches(v, 0.0).is_some()));
    let mut arrows: Vec<Vec<String>> = if tagged {
        arm_end.approach.clone()
    } else {
        approach
            .lanes
            .iter()
            .map(|l| {
                let mut out: Vec<String> = vec![];
                for &x in &l.exits {
                    let v = arrow_for(junction.turn(a, x)).to_owned();
                    if !out.contains(&v) {
                        out.push(v);
                    }
                }
                out
            })
            .collect()
    };
    let arrow = arrow_for(turn).to_owned();
    let lane = &mut arrows[from.lane];
    lane.retain(|v| v != "none" && !v.is_empty());
    if !lane.contains(&arrow) {
        lane.push(arrow);
    }
    for lane in arrows.iter_mut().filter(|l| l.is_empty()) {
        lane.push("none".to_owned());
    }
    let trial = (from.way, from.node, arrows.clone());
    // (a connectivity relation into that exit decides its lanes whatever the arrows say)
    if want == Want::Lead
        && fixed.is_none()
        && let Some(tried) = movements::solve_one(store, nodes, weights, Some(&trial))
        && let Some(t) = tried.approaches.iter().find(|x| x.arm == a)
        && t.pairs
            .iter()
            .any(|p| p.lane == from.lane && p.exit == e && p.to == to.lane)
    {
        let direction = if arm_end.shared {
            Direction::BothWays
        } else if arm_end.forward {
            Direction::Backward
        } else {
            Direction::Forward
        };
        return Plan::Arrows {
            way: from.way,
            direction,
            arrows,
        };
    }

    // else a connectivity relation: every lane into that exit now, and the one dropped
    let mut pairs: Vec<Pair> = approach.pairs.iter().filter(|p| p.exit == e).copied().collect();
    if want != Want::Declare {
        pairs.retain(|p| !is_it(p));
        pairs.push(Pair {
            lane: from.lane,
            exit: e,
            to: to.lane,
            change: want == Want::Change,
            guessed: false,
        });
    }
    let (via_node, via) = if junction.arms[a].node == junction.arms[e].node {
        (Some(junction.arms[a].node), vec![])
    } else {
        (
            None,
            via_ways(&junction, junction.arms[a].node, junction.arms[e].node).unwrap_or_default(),
        )
    };
    let end = |arm: usize| {
        let arm = &junction.arms[arm];
        (arm.node, arm.path.get(1).copied().unwrap_or(arm.node))
    };
    Plan::Connectivity {
        relation: fixed,
        from: from.way,
        via_node,
        via_ways: via,
        to: to.way,
        value: relation_value(store, fixed, &pairs),
        ends: [end(a), end(e)],
    }
}

/// Why no lane of approach arm `a` can be connected into exit arm `e`, if it can't: `u_turn`, `banned` (a turn
/// restriction) or `unreachable` (no road from it leads there), as [`plan`] refuses a drop
pub fn refusal(junction: &Junction, a: usize, e: usize) -> Option<&'static str> {
    let approach = junction.approaches.iter().find(|x| x.arm == a)?;
    if e == a || junction.turn(a, e).abs() > MAX_TURN_DEG {
        Some("u_turn")
    } else if approach.banned.iter().any(|x| x.0 == e) {
        Some("banned")
    } else if !approach.exits.iter().any(|x| x.0 == e) {
        Some("unreachable")
    } else {
        None
    }
}

/// What taking a connection away writes: the turn's arrow off the lane, when the lane keeps another turn and the
/// junction then leads it elsewhere; else the connectivity relation into that exit, without this lane (an existing
/// relation, or a new one listing the lanes that still lead there). Refused when the lane doesn't lead there
/// (`not_connected`), when the turn is its only one (`only_turn`), or when it is the only lane into that exit
/// (`last_lane`: a turn restriction says that, not lanes)
pub fn unplan(store: &Store, regions: &Regions, weights: &Weights, from: LaneEnd, to: LaneEnd) -> Plan {
    let Some(nodes) = regions.of(from.node) else {
        return Plan::Refused("no_lane");
    };
    let Some(junction) = movements::solve_one(store, nodes, weights, None) else {
        return Plan::Refused("no_lane");
    };
    let arm = |end: LaneEnd| arm_of(&junction, end.way, end.node, end.next);
    let (Some(a), Some(e)) = (arm(from), arm(to)) else {
        return Plan::Refused("no_lane");
    };
    let Some(approach) = junction.approaches.iter().find(|x| x.arm == a) else {
        return Plan::Refused("no_lane");
    };
    let is_it = |p: &Pair| p.lane == from.lane && p.exit == e && p.to == to.lane;
    if !approach.pairs.iter().any(is_it) {
        return Plan::Refused("not_connected");
    }
    let lane_exits: Vec<usize> = approach
        .pairs
        .iter()
        .filter(|p| p.lane == from.lane)
        .map(|p| p.exit)
        .collect();
    let others: Vec<Pair> = approach
        .pairs
        .iter()
        .filter(|p| p.exit == e && !is_it(p))
        .copied()
        .collect();
    if lane_exits.iter().all(|&x| x == e) && !others.iter().any(|p| p.lane == from.lane) {
        return Plan::Refused("only_turn");
    }
    if others.is_empty() {
        return Plan::Refused("last_lane");
    }
    let fixed = connectivity_relation(store, &junction, a, e);
    let arm_end = &junction.arms[a];
    let turn = junction.turn(a, e);
    // the arrows, when the lane leads into that exit by this one connection alone
    if fixed.is_none() && !others.iter().any(|p| p.lane == from.lane) {
        let tagged = arm_end
            .approach
            .iter()
            .any(|l| l.iter().any(|v| turn_matches(v, 0.0).is_some()));
        let mut arrows: Vec<Vec<String>> = if tagged {
            arm_end.approach.clone()
        } else {
            approach
                .lanes
                .iter()
                .map(|l| {
                    let mut out: Vec<String> = vec![];
                    for &x in &l.exits {
                        let v = arrow_for(junction.turn(a, x)).to_owned();
                        if !out.contains(&v) {
                            out.push(v);
                        }
                    }
                    out
                })
                .collect()
        };
        if let Some(lane) = arrows.get_mut(from.lane) {
            lane.retain(|v| turn_matches(v, turn) != Some(true));
            if !lane.is_empty() {
                for lane in arrows.iter_mut().filter(|l| l.is_empty()) {
                    lane.push("none".to_owned());
                }
                let trial = (from.way, from.node, arrows.clone());
                if let Some(tried) = movements::solve_one(store, nodes, weights, Some(&trial))
                    && let Some(t) = tried.approaches.iter().find(|x| x.arm == a)
                    && !t.pairs.iter().any(is_it)
                {
                    let direction = if arm_end.shared {
                        Direction::BothWays
                    } else if arm_end.forward {
                        Direction::Backward
                    } else {
                        Direction::Forward
                    };
                    return Plan::Arrows {
                        way: from.way,
                        direction,
                        arrows,
                    };
                }
            }
        }
    }
    let (via_node, via) = if junction.arms[a].node == junction.arms[e].node {
        (Some(junction.arms[a].node), vec![])
    } else {
        (
            None,
            via_ways(&junction, junction.arms[a].node, junction.arms[e].node).unwrap_or_default(),
        )
    };
    let end = |arm: usize| {
        let arm = &junction.arms[arm];
        (arm.node, arm.path.get(1).copied().unwrap_or(arm.node))
    };
    Plan::Connectivity {
        relation: fixed,
        from: from.way,
        via_node,
        via_ways: via,
        to: to.way,
        value: relation_value(store, fixed, &others),
        ends: [end(a), end(e)],
    }
}

/// The `restriction=*` value banning a turn of `angle` degrees (left positive), as the wiki's Relation:restriction
/// lists them: `no_u_turn` past [`MAX_TURN_DEG`], else by the turn's arrow
pub fn ban_for(angle: f64) -> &'static str {
    if angle.abs() > MAX_TURN_DEG {
        return "no_u_turn";
    }
    match arrow_for(angle) {
        "through" => "no_straight_on",
        a if a.ends_with("left") => "no_left_turn",
        _ => "no_right_turn",
    }
}

/// The `restriction=*` value allowing only a turn of `angle` degrees from its road (`only_left_turn`), beside
/// [`ban_for`]'s
pub fn only_for(angle: f64) -> String {
    ban_for(angle).replacen("no_", "only_", 1)
}

/// What a turn from one road into another is to be, by a turn restriction
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum TurnRule {
    /// allowed if it is banned, else banned
    Toggle,
    Allow,
    Ban,
    /// the only turn allowed from its road
    Only,
}

impl TurnRule {
    pub fn named(name: &str) -> Option<TurnRule> {
        match name {
            "toggle" => Some(TurnRule::Toggle),
            "allow" => Some(TurnRule::Allow),
            "ban" => Some(TurnRule::Ban),
            "only" => Some(TurnRule::Only),
            _ => None,
        }
    }
}

/// The turn restrictions from arm `a`'s way to arm `e`'s way through the junction (a via node of it, via ways inside
/// it), with their `restriction=*` value
pub fn restrictions_between(store: &Store, junction: &Junction, a: usize, e: usize) -> Vec<(Id, String)> {
    let (from, to) = (junction.arms[a].way, junction.arms[e].way);
    let inner: Vec<Id> = junction.links.iter().map(|l| l.way).collect();
    store
        .relations()
        .filter_map(|(id, r)| {
            let has = |kind: MemberKind, role: &str, f: &dyn Fn(Id) -> bool| {
                r.members.iter().any(|m| m.kind == kind && m.role == role && f(m.id))
            };
            let value = tag(&r.tags, "restriction")?;
            let ok = tag(&r.tags, "type") == Some("restriction")
                && has(MemberKind::Way, "from", &|id| id == from)
                && has(MemberKind::Way, "to", &|id| id == to)
                && (has(MemberKind::Node, "via", &|id| junction.nodes.contains(&id))
                    || has(MemberKind::Way, "via", &|id| inner.contains(&id)));
            ok.then(|| (id, value.to_owned()))
        })
        .collect()
}

/// What banning the turn from one road into another at a junction writes, or allowing it again (plan step 3e,
/// Connect › Turn restrictions and Via ways): a `no_*` restriction there is is deleted; an `only_*` one from that road
/// is deleted (every turn it banned is allowed again); else a new `type=restriction` from the approach's way, through
/// the junction's node or the ways inside it (via ways, in the order driven), to the exit's way, with the `no_*` value
/// for the turn. Each road is given by its way and the junction node it reaches; a road into itself is a U-turn.
/// That is [`TurnRule::Toggle`]; asked to be banned, or the only turn allowed, a restriction there is on the turn itself
/// has its value changed, and another turn's `only_*` is deleted first (asked again, the new one is then written).
/// [`Plan::Already`] where the turn is as asked. Refused (`no_lane`) when the first road leads nowhere in or the second
/// nowhere out, or `unreachable` when no road inside the junction leads from one to the other.
pub fn restrict(
    store: &Store,
    regions: &Regions,
    weights: &Weights,
    from: (Id, Id, Id),
    to: (Id, Id, Id),
    rule: TurnRule,
) -> Plan {
    let Some(nodes) = regions.of(from.1) else {
        return Plan::Refused("no_lane");
    };
    let Some(junction) = movements::solve_one(store, nodes, weights, None) else {
        return Plan::Refused("no_lane");
    };
    let arm = |(way, node, next): (Id, Id, Id)| arm_of(&junction, way, node, next);
    let (Some(a), Some(e)) = (arm(from), arm(to)) else {
        return Plan::Refused("no_lane");
    };
    if junction.arms[a].approach.is_empty() || junction.arms[e].exit_lanes == 0 {
        return Plan::Refused("no_lane");
    }
    let end = |arm: usize| {
        let arm = &junction.arms[arm];
        (arm.node, arm.path.get(1).copied().unwrap_or(arm.node))
    };
    let shape = |relation: Option<Id>, value: String, via_node: Option<Id>, via_ways: Vec<Id>| Plan::Restriction {
        relation,
        from: junction.arms[a].way,
        via_node,
        via_ways,
        to: junction.arms[e].way,
        value,
        ends: [end(a), end(e)],
    };
    let turn = if a == e { 180.0 } else { junction.turn(a, e) };
    let here = restrictions_between(store, &junction, a, e);
    let on_turn = |start: &str| here.iter().find(|(_, v)| v.starts_with(start)).map(|r| r.0);
    let (banned, only) = (on_turn("no_"), on_turn("only_"));
    // (another turn's `only_*` bans this one)
    let others = (0..junction.arms.len()).filter(|&x| x != e).find_map(|x| {
        let there = restrictions_between(store, &junction, a, x);
        there.into_iter().find(|(_, v)| v.starts_with("only_")).map(|r| r.0)
    });
    let delete = |id: Id| shape(Some(id), String::new(), None, vec![]);
    let value = match (rule, banned, only, others) {
        (TurnRule::Toggle | TurnRule::Allow, Some(id), _, _) | (TurnRule::Toggle | TurnRule::Allow, _, Some(id), _) => {
            return delete(id);
        }
        // (one that is banned by another's `only_*` is as asked)
        (TurnRule::Ban, Some(_), _, _) | (TurnRule::Ban, _, _, Some(_)) | (TurnRule::Only, _, Some(_), _) => {
            return Plan::Already;
        }
        (_, _, _, Some(id)) => return delete(id),
        (TurnRule::Allow, ..) => return Plan::Already,
        (TurnRule::Ban, _, Some(id), _) => return shape(Some(id), ban_for(turn).to_owned(), None, vec![]),
        (TurnRule::Only, Some(id), ..) => return shape(Some(id), only_for(turn), None, vec![]),
        (TurnRule::Only, ..) => only_for(turn),
        (TurnRule::Toggle | TurnRule::Ban, ..) => ban_for(turn).to_owned(),
    };
    let (via_node, via) = if junction.arms[a].node == junction.arms[e].node {
        (Some(junction.arms[a].node), vec![])
    } else {
        match via_ways(&junction, junction.arms[a].node, junction.arms[e].node) {
            Some(ways) if !ways.is_empty() => (None, ways),
            _ => return Plan::Refused("unreachable"),
        }
    };
    shape(None, value, via_node, via)
}

/// The connectivity relation from an approach through the junction into an exit, if there is one
pub fn connectivity_relation(store: &Store, junction: &Junction, a: usize, e: usize) -> Option<Id> {
    let (from, to) = (junction.arms[a].way, junction.arms[e].way);
    let inner: Vec<Id> = junction.links.iter().map(|l| l.way).collect();
    store.relations().find_map(|(id, r)| {
        let has = |kind: MemberKind, role: &str, f: &dyn Fn(Id) -> bool| {
            r.members.iter().any(|m| m.kind == kind && m.role == role && f(m.id))
        };
        let ok = tag(&r.tags, "type") == Some("connectivity")
            && has(MemberKind::Way, "from", &|id| id == from)
            && has(MemberKind::Way, "to", &|id| id == to)
            && (has(MemberKind::Node, "via", &|id| junction.nodes.contains(&id))
                || has(MemberKind::Way, "via", &|id| inner.contains(&id)));
        ok.then_some(id)
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::store::{Member, Node, Relation, Tags, Way};

    const M: f64 = 1.0 / 111_195.0;

    fn tags(pairs: &[(&str, &str)]) -> Tags {
        pairs.iter().map(|(k, v)| ((*k).to_owned(), (*v).to_owned())).collect()
    }

    /// A crossroads at node 1: one-way in from the west (way 10), north (11), east (12, one-way out, two lanes),
    /// south (13)
    fn crossroads(approach: &[(&str, &str)]) -> Store {
        let mut s = Store::new();
        for (id, x, y) in [
            (1, 0.0, 0.0),
            (2, -100.0, 0.0),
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

    fn drop(store: &Store, lane: usize, way: Id, to: usize) -> Plan {
        wanted(store, lane, way, to, Want::Lead)
    }

    fn wanted(store: &Store, lane: usize, way: Id, to: usize, want: Want) -> Plan {
        let regions = Regions::solve(store);
        plan(
            store,
            &regions,
            &Weights::default(),
            LaneEnd {
                way: 10,
                node: 1,
                next: 0,
                lane,
            },
            LaneEnd {
                way,
                node: 1,
                next: 0,
                lane: to,
            },
            want,
        )
    }

    fn pairs_into(store: &Store, way: Id) -> Vec<(usize, usize)> {
        let regions = Regions::solve(store);
        let j = movements::solve(store, &regions, &Weights::default()).remove(0);
        let a = j.approaches.iter().find(|x| j.arms[x.arm].way == 10).unwrap();
        a.pairs
            .iter()
            .filter(|p| j.arms[p.exit].way == way)
            .map(|p| (p.lane, p.to))
            .collect()
    }

    const TAGGED: &[(&str, &str)] = &[
        ("highway", "primary"),
        ("oneway", "yes"),
        ("lanes", "2"),
        ("turn:lanes", "left|through;right"),
    ];

    #[test]
    fn an_arrow_says_it_when_it_can_and_round_trips() {
        let store = crossroads(TAGGED);
        let plan = drop(&store, 0, 12, 0);
        assert_eq!(
            plan,
            Plan::Arrows {
                way: 10,
                direction: Direction::Forward,
                arrows: vec![
                    vec!["left".into(), "through".into()],
                    vec!["through".into(), "right".into()]
                ],
            }
        );
        let mut after = crossroads(&[
            ("highway", "primary"),
            ("oneway", "yes"),
            ("lanes", "2"),
            ("turn:lanes", "left;through|through;right"),
        ]);
        after.take_dirty();
        assert!(pairs_into(&after, 12).contains(&(0, 0)));
        assert_eq!(drop(&after, 0, 12, 0), Plan::Already);
    }

    #[test]
    fn a_lane_arrows_cannot_pick_takes_a_connectivity_relation_and_round_trips() {
        let mut store = crossroads(TAGGED);
        assert_eq!(pairs_into(&store, 12), vec![(1, 1)]);
        let Plan::Connectivity {
            relation: None,
            from: 10,
            via_node: Some(1),
            to: 12,
            value,
            ..
        } = drop(&store, 1, 12, 0)
        else {
            panic!("{:?}", drop(&store, 1, 12, 0));
        };
        assert_eq!(value, "2:1,2");
        let member = |kind, id, role: &str| Member {
            kind,
            id,
            role: role.to_owned(),
        };
        store.set_relation(
            5,
            Relation {
                members: vec![
                    member(MemberKind::Way, 10, "from"),
                    member(MemberKind::Node, 1, "via"),
                    member(MemberKind::Way, 12, "to"),
                ],
                tags: tags(&[("type", "connectivity"), ("connectivity", &value)]),
            },
        );
        assert_eq!(pairs_into(&store, 12), vec![(1, 0), (1, 1)]);
        assert_eq!(drop(&store, 1, 12, 0), Plan::Already);
        // the next drop into that exit updates the relation there is
        assert!(matches!(
            drop(&store, 0, 12, 1),
            Plan::Connectivity { relation: Some(5), .. }
        ));
    }

    #[test]
    fn untagged_lanes_all_get_arrows() {
        let store = crossroads(&[("highway", "primary"), ("oneway", "yes"), ("lanes", "2")]);
        let Plan::Arrows { arrows, .. } = drop(&store, 0, 13, 0) else {
            panic!("{:?}", drop(&store, 0, 13, 0));
        };
        assert!(arrows.iter().all(|l| !l.is_empty()), "{arrows:?}");
        assert!(arrows[0].contains(&"right".to_owned()), "{arrows:?}");
    }

    #[test]
    fn a_banned_turn_and_a_u_turn_are_refused() {
        let mut store = crossroads(TAGGED);
        store.set_relation(
            6,
            Relation {
                members: vec![
                    Member {
                        kind: MemberKind::Way,
                        id: 10,
                        role: "from".into(),
                    },
                    Member {
                        kind: MemberKind::Node,
                        id: 1,
                        role: "via".into(),
                    },
                    Member {
                        kind: MemberKind::Way,
                        id: 11,
                        role: "to".into(),
                    },
                ],
                tags: tags(&[("type", "restriction"), ("restriction", "no_left_turn")]),
            },
        );
        assert_eq!(drop(&store, 0, 11, 0), Plan::Refused("banned"));
        assert_eq!(drop(&store, 0, 10, 0), Plan::Refused("no_lane"));
    }

    fn undrop(store: &Store, lane: usize, way: Id, to: usize) -> Plan {
        let regions = Regions::solve(store);
        unplan(
            store,
            &regions,
            &Weights::default(),
            LaneEnd {
                way: 10,
                node: 1,
                next: 0,
                lane,
            },
            LaneEnd {
                way,
                node: 1,
                next: 0,
                lane: to,
            },
        )
    }

    #[test]
    fn taking_a_connection_away_takes_its_arrow_off_or_edits_the_relation() {
        let both = crossroads(&[
            ("highway", "primary"),
            ("oneway", "yes"),
            ("lanes", "2"),
            ("turn:lanes", "left;through|through;right"),
        ]);
        assert_eq!(
            undrop(&both, 0, 12, 0),
            Plan::Arrows {
                way: 10,
                direction: Direction::Forward,
                arrows: vec![vec!["left".into()], vec!["through".into(), "right".into()]],
            }
        );
        let store = crossroads(TAGGED);
        // the only lane into the exit, a lane's only turn, and a lane that doesn't lead there
        assert_eq!(undrop(&store, 1, 12, 1), Plan::Refused("last_lane"));
        let left = pairs_into(&store, 11);
        assert_eq!(undrop(&store, 0, 11, left[0].1), Plan::Refused("only_turn"));
        assert_eq!(undrop(&store, 0, 12, 0), Plan::Refused("not_connected"));
        // a relation there is loses the lane
        let mut store = store;
        let member = |kind, id, role: &str| Member {
            kind,
            id,
            role: role.to_owned(),
        };
        store.set_relation(
            5,
            Relation {
                members: vec![
                    member(MemberKind::Way, 10, "from"),
                    member(MemberKind::Node, 1, "via"),
                    member(MemberKind::Way, 12, "to"),
                ],
                tags: tags(&[("type", "connectivity"), ("connectivity", "2:1,2")]),
            },
        );
        let Plan::Connectivity {
            relation: Some(5),
            value,
            ..
        } = undrop(&store, 1, 12, 0)
        else {
            panic!("{:?}", undrop(&store, 1, 12, 0));
        };
        assert_eq!(value, "2:2");
    }

    #[test]
    fn a_lane_change_and_a_relation_to_edit_from_are_written_as_relations() {
        let store = crossroads(TAGGED);
        let value = |plan| match plan {
            Plan::Connectivity { relation, value, .. } => (relation, value),
            other => panic!("{other:?}"),
        };
        // (the right lane leads into the exit's right lane now)
        assert_eq!(value(wanted(&store, 1, 12, 0, Want::Change)), (None, "2:(1),2".into()));
        assert_eq!(value(wanted(&store, 1, 12, 1, Want::Change)), (None, "2:(2)".into()));
        assert_eq!(value(wanted(&store, 1, 12, 0, Want::Declare)), (None, "2:2".into()));
        // over a relation, what it says of the lane used both ways stays
        let mut store = store;
        let member = |kind, id, role: &str| Member {
            kind,
            id,
            role: role.to_owned(),
        };
        store.set_relation(
            5,
            Relation {
                members: vec![
                    member(MemberKind::Way, 10, "from"),
                    member(MemberKind::Node, 1, "via"),
                    member(MemberKind::Way, 12, "to"),
                ],
                tags: tags(&[("type", "connectivity"), ("connectivity", "bw:1|2:(1),2")]),
            },
        );
        assert_eq!(wanted(&store, 1, 12, 0, Want::Change), Plan::Already);
        assert_eq!(wanted(&store, 1, 12, 0, Want::Declare), Plan::Already);
        assert_eq!(
            value(wanted(&store, 1, 12, 0, Want::Lead)),
            (Some(5), "bw:1|2:1,2".into())
        );
    }

    #[test]
    fn arrows_are_named_as_the_wiki_names_them() {
        assert_eq!(arrow_for(0.0), "through");
        assert_eq!(arrow_for(90.0), "left");
        assert_eq!(arrow_for(-30.0), "slight_right");
        assert_eq!(arrow_for(-150.0), "sharp_right");
        let p = |lane, to, change| Pair {
            lane,
            exit: 0,
            to,
            change,
            guessed: false,
        };
        assert_eq!(
            connectivity_value(&[p(1, 1, false), p(0, 0, false), p(1, 2, true)]),
            "1:1|2:2,(3)"
        );
    }
    fn ban(store: &Store, from: Id, to: Id) -> Plan {
        let regions = Regions::solve(store);
        restrict(
            store,
            &regions,
            &Weights::default(),
            (from, 1, 0),
            (to, 1, 0),
            TurnRule::Toggle,
        )
    }
    fn turn_to(store: &Store, from: Id, to: Id, rule: TurnRule) -> Plan {
        let regions = Regions::solve(store);
        restrict(store, &regions, &Weights::default(), (from, 1, 0), (to, 1, 0), rule)
    }

    #[test]
    fn a_turn_goes_from_allowed_to_banned_to_the_only_one_and_back() {
        assert_eq!(only_for(90.0), "only_left_turn");
        assert_eq!(only_for(5.0), "only_straight_on");
        let mut store = crossroads(TAGGED);
        assert_eq!(turn_to(&store, 10, 13, TurnRule::Allow), Plan::Already);
        let set = |store: &mut Store, value: &str| {
            let member = |kind, id, role: &str| Member {
                kind,
                id,
                role: role.to_owned(),
            };
            store.set_relation(
                7,
                Relation {
                    members: vec![
                        member(MemberKind::Way, 10, "from"),
                        member(MemberKind::Node, 1, "via"),
                        member(MemberKind::Way, 13, "to"),
                    ],
                    tags: tags(&[("type", "restriction"), ("restriction", value)]),
                },
            );
        };
        // banned: the same relation says it is the only turn
        set(&mut store, "no_right_turn");
        assert_eq!(turn_to(&store, 10, 13, TurnRule::Ban), Plan::Already);
        assert!(
            matches!(turn_to(&store, 10, 13, TurnRule::Only), Plan::Restriction { relation: Some(7), ref value, .. } if value == "only_right_turn")
        );
        // the only one: allowed with the rest again, or banned; another turn it bans is allowed by deleting it
        set(&mut store, "only_right_turn");
        assert_eq!(turn_to(&store, 10, 13, TurnRule::Only), Plan::Already);
        assert!(
            matches!(turn_to(&store, 10, 13, TurnRule::Allow), Plan::Restriction { relation: Some(7), ref value, .. } if value.is_empty())
        );
        assert!(
            matches!(turn_to(&store, 10, 13, TurnRule::Ban), Plan::Restriction { relation: Some(7), ref value, .. } if value == "no_right_turn")
        );
        let j = movements::solve(&store, &Regions::solve(&store), &Weights::default()).remove(0);
        let a = j.arms.iter().position(|x| x.way == 10).unwrap();
        let other = j.approaches.iter().find(|x| x.arm == a).unwrap().banned[0].0;
        let other = j.arms[other].way;
        assert_eq!(turn_to(&store, 10, other, TurnRule::Ban), Plan::Already);
        for rule in [TurnRule::Allow, TurnRule::Only] {
            assert!(
                matches!(turn_to(&store, 10, other, rule), Plan::Restriction { relation: Some(7), ref value, .. } if value.is_empty())
            );
        }
    }

    #[test]
    fn a_ban_is_named_by_its_turn_and_round_trips() {
        assert_eq!(ban_for(90.0), "no_left_turn");
        assert_eq!(ban_for(-80.0), "no_right_turn");
        assert_eq!(ban_for(5.0), "no_straight_on");
        assert_eq!(ban_for(170.0), "no_u_turn");
        let mut store = crossroads(TAGGED);
        let Plan::Restriction {
            relation: None,
            from: 10,
            via_node: Some(1),
            to: 13,
            value,
            ..
        } = ban(&store, 10, 13)
        else {
            panic!("{:?}", ban(&store, 10, 13));
        };
        assert_eq!(value, "no_right_turn");
        let member = |kind, id, role: &str| Member {
            kind,
            id,
            role: role.to_owned(),
        };
        store.set_relation(
            7,
            Relation {
                members: vec![
                    member(MemberKind::Way, 10, "from"),
                    member(MemberKind::Node, 1, "via"),
                    member(MemberKind::Way, 13, "to"),
                ],
                tags: tags(&[("type", "restriction"), ("restriction", &value)]),
            },
        );
        // banned now, and the same click allows it again
        let regions = Regions::solve(&store);
        let j = movements::solve(&store, &regions, &Weights::default()).remove(0);
        let a = j.arms.iter().position(|x| x.way == 10).unwrap();
        let e = j.arms.iter().position(|x| x.way == 13).unwrap();
        assert_eq!(refusal(&j, a, e), Some("banned"));
        assert!(
            matches!(ban(&store, 10, 13), Plan::Restriction { relation: Some(7), ref value, .. } if value.is_empty())
        );
        // a road leading nowhere in can't be banned from
        assert_eq!(ban(&store, 12, 13), Plan::Refused("no_lane"));
    }
    #[test]
    fn the_two_roads_of_a_way_through_the_junction_are_told_apart_by_their_next_node() {
        // a street running on through node 1 (way 20, west to east) and a side road south (way 13)
        let mut store = crossroads(TAGGED);
        store.set_way(
            20,
            Way {
                nodes: vec![2, 1, 4],
                tags: tags(&[("highway", "residential")]),
            },
        );
        for gone in [10, 11, 12] {
            store.delete_way(gone);
        }
        let regions = Regions::solve(&store);
        let plan = restrict(
            &store,
            &regions,
            &Weights::default(),
            (20, 1, 2),
            (20, 1, 4),
            TurnRule::Toggle,
        );
        assert!(
            matches!(&plan, Plan::Restriction { value, ends, .. } if value == "no_straight_on" && ends[0].1 == 2 && ends[1].1 == 4),
            "{plan:?}"
        );
        let back = restrict(
            &store,
            &regions,
            &Weights::default(),
            (20, 1, 4),
            (20, 1, 4),
            TurnRule::Toggle,
        );
        assert!(
            matches!(&back, Plan::Restriction { value, .. } if value == "no_u_turn"),
            "{back:?}"
        );
    }
}
