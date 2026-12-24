//! Junctions as the Connect tools draw them (`JunctionHandles` in modules/lanes/engine/protocol.ts): their roads, each
//! lane's end, how the lanes lead, and why they can't. A join of two ways, where lanes are gained and lost, is given
//! in the same shape, with what a drop writes there ([`Join::plan`]): the arrows on its lanes are for the junction
//! further on, so only a `type=connectivity` relation says how lanes lead across it.

use crate::connect::{self, LaneEnd, Plan, Want};
use crate::fit::Section;
use crate::json::Json;
use crate::junctions::Geometry;
use crate::leads::{self, JoinLink};
use crate::movements::{Junction, RelationLane, RelationProblem, Statement};
use crate::roads::Roads;
use crate::store::{Id, Store};
use crate::tags::lanes::{Direction, LaneRef};

/// How far from a join its lanes' ends are drawn, in metres, and the most of a short lane that is
const REACH_M: f64 = 7.0;
const REACH_SHARE: f64 = 0.4;

fn num(n: f64) -> Option<Json> {
    Some(Json::Num(n))
}

fn point(p: (f64, f64)) -> Json {
    Json::Arr(vec![Json::Num(p.0), Json::Num(p.1)])
}

fn points(line: &[(f64, f64)]) -> Json {
    Json::Arr(line.iter().map(|&p| point(p)).collect())
}

fn pair(p: (usize, usize)) -> Option<Json> {
    Some(Json::Arr(vec![Json::Num(p.0 as f64), Json::Num(p.1 as f64)]))
}

/// Lanes by name (`forward:0`), from the left
fn names(lanes: &[LaneRef]) -> Option<Json> {
    let name = |l: &LaneRef| Json::Str(format!("{}:{}", l.direction.as_str(), l.index));
    Some(Json::Arr(lanes.iter().map(name).collect()))
}

struct Arm {
    way: Id,
    node: Id,
    next: Id,
    forward: bool,
    shared: bool,
    out: f64,
    /// its lanes driving in and driving out, from the left
    lanes: [Vec<LaneRef>; 2],
}

struct Line {
    from: (usize, usize),
    to: (usize, usize),
    guessed: bool,
    flagged: bool,
    relation: Option<Id>,
    change: bool,
    line: Vec<(f64, f64)>,
}

struct Handles {
    nodes: Vec<Id>,
    arms: Vec<Arm>,
    /// arm, lane, driving out, where
    ends: Vec<(usize, usize, bool, (f64, f64))>,
    lines: Vec<Line>,
    refused: Vec<(usize, usize, &'static str)>,
    restrictions: Vec<(usize, usize, Id, String)>,
    /// the relations that say how lanes lead: from arm, to arm, relation, and the value it would have if it said what
    /// is worked out without it
    relations: Vec<(usize, usize, Id, String)>,
    surface: Vec<Vec<(f64, f64)>>,
    /// two ways joining, not a junction
    join: bool,
}

impl Handles {
    fn json(self) -> Json {
        let arms = self.arms.iter().map(|a| {
            Json::obj([
                ("way", num(a.way as f64)),
                ("node", num(a.node as f64)),
                ("next", num(a.next as f64)),
                ("forward", Some(Json::Bool(a.forward))),
                ("shared", Some(Json::Bool(a.shared))),
                ("out", num(a.out)),
                ("in", names(&a.lanes[0])),
                ("leaving", names(&a.lanes[1])),
            ])
        });
        let ends = self.ends.iter().map(|&(arm, lane, leaving, at)| {
            Json::obj([
                ("arm", num(arm as f64)),
                ("lane", num(lane as f64)),
                ("leaving", Some(Json::Bool(leaving))),
                ("point", Some(point(at))),
            ])
        });
        let lines = self.lines.iter().map(|c| {
            Json::obj([
                ("from", pair(c.from)),
                ("to", pair(c.to)),
                ("guessed", Some(Json::Bool(c.guessed))),
                ("flagged", Some(Json::Bool(c.flagged))),
                ("relation", c.relation.map(|r| Json::Num(r as f64))),
                ("optional", c.change.then_some(Json::Bool(true))),
                ("line", Some(points(&c.line))),
            ])
        });
        let of_turn = |(a, e, id, value): &(usize, usize, Id, String)| {
            Json::Arr(vec![
                Json::Num(*a as f64),
                Json::Num(*e as f64),
                Json::Num(*id as f64),
                Json::Str(value.clone()),
            ])
        };
        let refused = self.refused.iter().map(|&(a, e, why)| {
            Json::Arr(vec![
                Json::Num(a as f64),
                Json::Num(e as f64),
                Json::Str(why.to_owned()),
            ])
        });
        let nodes = self.nodes.iter().map(|&n| Json::Num(n as f64));
        Json::obj([
            ("join", self.join.then_some(Json::Bool(true))),
            ("nodes", Some(Json::Arr(nodes.collect()))),
            ("arms", Some(Json::Arr(arms.collect()))),
            ("laneEnds", Some(Json::Arr(ends.collect()))),
            ("connectors", Some(Json::Arr(lines.collect()))),
            ("refused", Some(Json::Arr(refused.collect()))),
            (
                "restrictions",
                Some(Json::Arr(self.restrictions.iter().map(of_turn).collect())),
            ),
            (
                "relations",
                Some(Json::Arr(self.relations.iter().map(of_turn).collect())),
            ),
            (
                "surface",
                Some(Json::Arr(self.surface.iter().map(|r| points(r)).collect())),
            ),
        ])
    }
}

/// A junction, with its geometry and how its lanes would lead if no relation said (`default`, where one does)
pub fn junction(store: &Store, j: &Junction, g: &Geometry, default: Option<&Junction>) -> Json {
    let arms = j.arms.iter().map(|a| {
        let (leaving, arriving) = match (a.shared, a.forward) {
            (true, _) => (Direction::BothWays, Direction::BothWays),
            (_, true) => (Direction::Forward, Direction::Backward),
            _ => (Direction::Backward, Direction::Forward),
        };
        let lanes = |direction, n: usize| (0..n).map(|index| LaneRef { direction, index }).collect();
        Arm {
            way: a.way,
            node: a.node,
            next: a.path.get(1).copied().unwrap_or(a.node),
            forward: a.forward,
            shared: a.shared,
            out: a.out,
            lanes: [lanes(arriving, a.approach.len()), lanes(leaving, a.exit_lanes)],
        }
    });
    let pairs_of = |j: &Junction, a: usize, e: usize| {
        let approach = j.approaches.iter().find(|x| x.arm == a);
        let pairs = approach.into_iter().flat_map(|x| &x.pairs);
        pairs.filter(|p| p.exit == e).copied().collect::<Vec<_>>()
    };
    let mut relations = vec![];
    let mut restrictions = vec![];
    for a in 0..j.arms.len() {
        for e in 0..j.arms.len() {
            let turns = connect::restrictions_between(store, j, a, e);
            restrictions.extend(turns.into_iter().map(|(id, value)| (a, e, id, value)));
            let Some(default) = default else { continue };
            // (one the junction can't follow says nothing)
            let ignored = |id: Id| {
                let bad = |p: &RelationProblem| matches!(p, RelationProblem::Syntax | RelationProblem::Banned);
                j.problems.iter().any(|(r, p)| *r == id && bad(p))
            };
            if let Some(id) = connect::connectivity_relation(store, j, a, e).filter(|&id| !ignored(id)) {
                relations.push((a, e, id, connect::connectivity_value(&pairs_of(default, a, e))));
            }
        }
    }
    let lines = g.connectors.iter().map(|c| {
        let said = relations.iter().find(|r| (r.0, r.1) == (c.from.0, c.to.0));
        let pairs = pairs_of(j, c.from.0, c.to.0);
        Line {
            from: c.from,
            to: c.to,
            guessed: c.guessed,
            flagged: c.flagged,
            relation: said.map(|r| r.2),
            change: pairs.iter().any(|p| p.lane == c.from.1 && p.to == c.to.1 && p.change),
            line: c.line.clone(),
        }
    });
    let refused = j.approaches.iter().flat_map(|x| {
        let to = (0..j.arms.len()).filter_map(|e| Some((x.arm, e, connect::refusal(j, x.arm, e)?)));
        to.collect::<Vec<_>>()
    });
    let ends = g.lane_ends.iter().map(|e| (e.arm, e.lane, e.leaving, e.point));
    Handles {
        nodes: j.nodes.clone(),
        arms: arms.collect(),
        ends: ends.collect(),
        lines: lines.collect(),
        refused: refused.collect(),
        restrictions,
        relations,
        surface: g.surface.clone(),
        join: false,
    }
    .json()
}

/// A lane's end at a join: its side, and its place from the left
type End = (usize, usize);
/// A lane leading into another, or doing so by a lane change
type Led = (End, End, bool);

/// A join of two ways of a road: the section that ends at its node and the one that starts there, looking along the
/// road, and the next node along each
pub struct Join<'a> {
    pub node: Id,
    sides: [&'a Section; 2],
    next: [Id; 2],
}

/// The joins of different ways at the nodes asked for
pub fn joins<'a>(roads: &'a Roads, asked: &dyn Fn(Id) -> bool) -> Vec<Join<'a>> {
    let mut out = vec![];
    for road in roads.network.roads() {
        let Some(shape) = roads.shape(road.id) else { continue };
        let sections = &shape.sections;
        for (k, a) in sections.iter().enumerate() {
            let k = if k + 1 < sections.len() { k + 1 } else { 0 };
            let Some(b) = sections.get(k) else { continue };
            let node = |i: usize| road.nodes.get(i).copied();
            let (Some(at), Some(start)) = (node(a.to), node(b.from)) else {
                continue;
            };
            let next = (a.to.checked_sub(1).and_then(node), node(b.from + 1));
            if let (true, (Some(before), Some(after))) = (at == start && a.way != b.way && asked(at), next) {
                out.push(Join {
                    node: at,
                    sides: [a, b],
                    next: [before, after],
                });
            }
        }
    }
    out
}

impl Join<'_> {
    /// A side's lanes driving in (`leaving` false) or out, from the driver's left, with their places along the road; a
    /// lane used both ways last
    fn lanes(&self, side: usize, leaving: bool) -> Vec<(usize, LaneRef)> {
        let s = self.sides[side];
        // (driving into the join is with the road on its first side and against it on its second)
        let with_road = leaving == (side == 1);
        let mut out: Vec<(usize, LaneRef)> = s
            .refs()
            .into_iter()
            .enumerate()
            .filter(|(k, _)| s.with_road(*k).is_none_or(|w| w == with_road))
            .collect();
        out.sort_by_key(|(_, r)| (r.direction == Direction::BothWays, r.index));
        out
    }

    /// The lane ends a link joins: (side, place) driving in, and driving out
    fn ends(&self, l: &JoinLink) -> Option<(End, End)> {
        let place = |side: usize, leaving: bool, k: usize| {
            let lanes = self.lanes(side, leaving);
            lanes.iter().position(|(at, _)| *at == k).map(|p| (side, p))
        };
        if l.with_road {
            Some((place(0, false, l.a)?, place(1, true, l.b)?))
        } else {
            Some((place(1, false, l.b)?, place(0, true, l.a)?))
        }
    }

    /// The value of a relation for the traffic from side `from` with these links
    fn value(&self, from: usize, links: &[Led]) -> String {
        let lane = |side: usize, leaving: bool, place: usize| match self.lanes(side, leaving).get(place) {
            Some((_, r)) if r.direction == Direction::BothWays => RelationLane::BothWays,
            _ => RelationLane::Number(place + 1),
        };
        let of = links.iter().filter(|(a, _, _)| a.0 == from);
        let statements: Vec<Statement> = of
            .map(|&(a, b, change)| (lane(a.0, false, a.1), vec![(lane(b.0, true, b.1), change)]))
            .collect();
        connect::value_of(statements)
    }

    /// What dropping one of its lanes onto another writes, saying so by a lane change or as a relation ([`Want`]), or
    /// (with no want) taking the connection away
    pub fn plan(&self, from: LaneEnd, to: LaneEnd, want: Option<Want>) -> Plan {
        let side = |end: LaneEnd| {
            let at = |s: usize| self.sides[s].way == end.way && end.node == self.node;
            (0..2).find(|&s| at(s))
        };
        let (Some(a), Some(b)) = (side(from), side(to)) else {
            return Plan::Refused("no_lane");
        };
        if a == b {
            return Plan::Refused("u_turn");
        }
        if from.lane >= self.lanes(a, false).len() || to.lane >= self.lanes(b, true).len() {
            return Plan::Refused("no_lane");
        }
        let links = leads::across(self.sides[0], self.sides[1]);
        let relation = links
            .iter()
            .find(|l| l.with_road == (a == 0) && l.relation.is_some())
            .and_then(|l| l.relation);
        let of_way = links.iter().filter(|l| l.with_road == (a == 0));
        let mut now: Vec<Led> = of_way
            .filter_map(|l| self.ends(l).map(|(x, y)| (x, y, l.change)))
            .collect();
        let it = ((a, from.lane), (b, to.lane));
        let there = now.iter().find(|l| (l.0, l.1) == it).map(|l| l.2);
        let done = match want {
            Some(Want::Declare) => relation.is_some() || now.is_empty(),
            Some(want) => there == Some(want == Want::Change),
            None if there.is_none() => return Plan::Refused("not_connected"),
            None => false,
        };
        if done {
            return Plan::Already;
        }
        if want != Some(Want::Declare) {
            now.retain(|l| (l.0, l.1) != it);
            now.extend(want.map(|w| (it.0, it.1, w == Want::Change)));
        }
        if now.is_empty() {
            return Plan::Refused("last_lane");
        }
        Plan::Connectivity {
            relation,
            from: from.way,
            via_node: Some(self.node),
            via_ways: vec![],
            to: to.way,
            value: self.value(a, &now),
            ends: [(self.node, self.next[a]), (self.node, self.next[b])],
        }
    }

    /// The join as a junction of two roads is given
    pub fn json(&self, store: &Store, roads: &Roads) -> Json {
        let arms = [0, 1].map(|side| {
            let s = self.sides[side];
            let lanes = |leaving| self.lanes(side, leaving).into_iter().map(|(_, r)| r).collect();
            Arm {
                way: s.way,
                node: self.node,
                next: self.next[side],
                forward: s.reversed != (side == 1),
                shared: false,
                out: bearing(store, self.node, self.next[side]),
                lanes: [lanes(false), lanes(true)],
            }
        });
        // each lane near the join, driving in or out: how far its end is drawn from the join, and the way it goes
        let mut near = std::collections::HashMap::new();
        let mut ends = vec![];
        for side in 0..2 {
            for leaving in [false, true] {
                for (place, (_, lane)) in self.lanes(side, leaving).into_iter().enumerate() {
                    if let Some((at, on)) = self.end(store, roads, side, lane) {
                        ends.push((side, place, leaving, at));
                        near.insert((side, place, leaving), (at, on));
                    }
                }
            }
        }
        let links = leads::across(self.sides[0], self.sides[1]);
        let lines = links.iter().filter_map(|l| {
            let (from, to) = self.ends(l)?;
            let (p, q) = (near.get(&(from.0, from.1, false))?, near.get(&(to.0, to.1, true))?);
            Some(Line {
                from,
                to,
                guessed: l.guessed,
                flagged: false,
                relation: l.relation,
                change: l.change,
                line: bend(*p, *q),
            })
        });
        let default = leads::worked_out(self.sides[0], self.sides[1]);
        let relations = [0, 1].into_iter().filter_map(|a| {
            let said = links.iter().find(|l| l.with_road == (a == 0) && l.relation.is_some())?;
            let of_way = default.iter().filter(|l| l.with_road == (a == 0));
            let without: Vec<Led> = of_way
                .filter_map(|l| self.ends(l).map(|(x, y)| (x, y, false)))
                .collect();
            Some((a, 1 - a, said.relation?, self.value(a, &without)))
        });
        Handles {
            nodes: vec![self.node],
            lines: lines.collect(),
            relations: relations.collect(),
            arms: arms.into(),
            ends,
            refused: vec![(0, 0, "u_turn"), (1, 1, "u_turn")],
            restrictions: vec![],
            surface: vec![],
            join: true,
        }
        .json()
    }

    /// Where a lane's end is drawn, [`REACH_M`] from the join, and its own end at the join
    fn end(&self, store: &Store, roads: &Roads, side: usize, lane: LaneRef) -> Option<((f64, f64), (f64, f64))> {
        let s = self.sides[side];
        let mut line = roads.lane_line(s.way, &store.way(s.way)?.nodes, s.span, lane);
        let node = store.node(self.node)?;
        let far = |p: &(f64, f64)| (p.0 - node.lon).powi(2) + (p.1 - node.lat).powi(2);
        if far(line.first()?) > far(line.last()?) {
            line.reverse();
        }
        let step = |p: (f64, f64), q: (f64, f64)| crate::geo::distance_m(p, q);
        let length: f64 = line.windows(2).map(|w| step(w[0], w[1])).sum();
        let mut left = REACH_M.min(length * REACH_SHARE);
        for w in line.windows(2) {
            let d = step(w[0], w[1]);
            if d >= left && d > 0.0 {
                let f = left / d;
                let at = (w[0].0 + (w[1].0 - w[0].0) * f, w[0].1 + (w[1].1 - w[0].1) * f);
                return Some((at, line[0]));
            }
            left -= d;
        }
        None
    }
}

/// The direction from one node to another, in degrees anticlockwise from east
fn bearing(store: &Store, from: Id, to: Id) -> f64 {
    let (Some(a), Some(b)) = (store.node(from), store.node(to)) else {
        return 0.0;
    };
    let east = (b.lon - a.lon) * a.lat.to_radians().cos();
    (b.lat - a.lat).atan2(east).to_degrees()
}

/// A curve from one lane end to another, each given with the point at the join its lane runs to
fn bend((p, a): ((f64, f64), (f64, f64)), (q, b): ((f64, f64), (f64, f64))) -> Vec<(f64, f64)> {
    let steps = 10;
    let at = |t: f64| {
        let u = 1.0 - t;
        let w = [u * u * u, 3.0 * u * u * t, 3.0 * u * t * t, t * t * t];
        (
            w[0] * p.0 + w[1] * a.0 + w[2] * b.0 + w[3] * q.0,
            w[0] * p.1 + w[1] * a.1 + w[2] * b.1 + w[3] * q.1,
        )
    };
    (0..=steps).map(|k| at(f64::from(k) / f64::from(steps))).collect()
}
