//! Lane guidance along a route (plan step 6e): a step at each junction the route turns at, changes road at, or where
//! not every lane leads on, with the approach's lanes as the lane graph has them.
//!
//! Each step names the turn by its angle, the road it turns onto (`name`, else `ref`) and where it leads: a
//! `type=destination_sign` relation from the approach to the exit, else the exit's own `destination` and
//! `destination:ref` (wiki: Key:destination, tagged on the way that leads to the places), else the lanes to use's
//! `destination:lanes`. The approach's lanes come left to right with their `turn:lanes` arrows and
//! `destination:lanes`, which lead on (a finite cost to go) and which to use (the cheapest). Every other way out of
//! the junction node that the route can't take says why: the turn restriction relation, a barrier, or the tag that
//! keeps the mode off.

use crate::graph::LaneGraph;
use crate::lane_route::LaneRoute;
use crate::regions::{Regions, tag};
use crate::route::{Active, Graph, Refusal, Route, at_time, passable};
use crate::store::{Id, MemberKind, Store, Tags};
use crate::tags::lanes::parse_lanes;
use crate::tags::profile::Profile;

/// A lane of a step's approach, left to right driving in
#[derive(Clone, Debug, PartialEq)]
pub struct GuideLane {
    pub index: usize,
    /// its `turn:lanes` value, as tagged
    pub arrows: String,
    pub destination: String,
    pub leads_on: bool,
    pub to_use: bool,
}

/// A way out of the junction the route can't take, and the tag or relation that says so
#[derive(Clone, Debug, PartialEq)]
pub struct Refused {
    pub way: Id,
    pub why: String,
    /// the node it would lead to
    pub to: Id,
}

#[derive(Clone, Debug, PartialEq)]
pub struct Step {
    pub node: Id,
    pub at: (f64, f64),
    /// how far along the route, and how long to get there
    pub metres: f64,
    pub seconds: f64,
    /// `straight`, `slight_left`, `left`, `sharp_left`, `uturn`, … the wiki's `turn:lanes` words; `arrive` at the end
    pub turn: &'static str,
    pub from_way: Id,
    pub way: Id,
    pub road: String,
    pub destination: String,
    pub lanes: Vec<GuideLane>,
    pub refused: Vec<Refused>,
}

/// A turn's word by its angle (degrees, anticlockwise positive: to the left), as `turn:lanes` names turns
pub fn turn_word(angle: f64) -> &'static str {
    let a = angle.abs();
    let left = angle > 0.0;
    match a {
        _ if a < 25.0 => "through",
        _ if a < 60.0 => {
            if left {
                "slight_left"
            } else {
                "slight_right"
            }
        }
        _ if a < 140.0 => {
            if left {
                "left"
            } else {
                "right"
            }
        }
        _ if a < 170.0 => {
            if left {
                "sharp_left"
            } else {
                "sharp_right"
            }
        }
        _ => "reverse",
    }
}

pub(crate) fn wrap(angle: f64) -> f64 {
    let a = angle.rem_euclid(360.0);
    if a > 180.0 { a - 360.0 } else { a }
}

/// The places a way leads to, the way it is driven: `destination:ref` then `destination`, directed keys first
fn destination_of(tags: &Tags, forward: bool) -> String {
    let d = if forward { "forward" } else { "backward" };
    let get = |key: &str| tag(tags, &format!("{key}:{d}")).or_else(|| tag(tags, key));
    words(get("destination:ref"), get("destination"))
}

fn words(reference: Option<&str>, places: Option<&str>) -> String {
    let tidy = |v: &str| {
        v.split(';')
            .map(str::trim)
            .filter(|p| !p.is_empty())
            .collect::<Vec<_>>()
            .join(", ")
    };
    [reference.map(tidy), places.map(tidy)]
        .into_iter()
        .flatten()
        .filter(|p| !p.is_empty())
        .collect::<Vec<_>>()
        .join(" ")
}

/// The road's name, else its number
fn road_of(tags: &Tags) -> String {
    tag(tags, "name").or_else(|| tag(tags, "ref")).unwrap_or("").to_owned()
}

/// How many ways of the mode's roads meet at a node, counting a way through it twice
fn branches(store: &Store, g: &Graph, node: Id) -> usize {
    store
        .ways_of(node)
        .iter()
        .filter_map(|&w| store.way(w))
        .filter(|w| g.mode.uses(&w.tags))
        .map(|w| {
            let ends = usize::from(w.nodes.first() == Some(&node)) + usize::from(w.nodes.last() == Some(&node));
            let closed = w.nodes.len() > 2 && w.nodes.first() == w.nodes.last();
            if closed || ends == 0 { 2 } else { 1 }
        })
        .sum()
}

/// Whether a refusal is only a one-way road's direction (`oneway=yes`, `oneway:bus=-1`, a roundabout, a motorway)
fn against_one_way(why: &str) -> bool {
    why.starts_with("oneway") || why.starts_with("junction=") || why == "highway=motorway"
}

/// The ways out of `node` the route could not take from arc `a` (other than going back), each with why: turn
/// restrictions (those its traffic may be part way along, `came`, among them), barriers, access and limits; not one-way
/// roads leading in
pub(crate) fn refused_at(store: &Store, g: &Graph, a: usize, taken: Option<usize>, came: &[Active]) -> Vec<Refused> {
    let x = &g.arcs[a];
    let node = x.to;
    let mut out = vec![];
    for &w in store.ways_of(node) {
        let Some(way) = store.way(w) else { continue };
        if !g.mode.uses(&way.tags) {
            continue;
        }
        let profile = store.profile(w).unwrap_or_else(Profile::world);
        for (k, &n) in way.nodes.iter().enumerate() {
            if n != node {
                continue;
            }
            for (next, forward) in [(k + 1, true), (k.wrapping_sub(1), false)] {
                let Some(&to) = way.nodes.get(next) else { continue };
                let going = taken.is_some_and(|t| w == g.arcs[t].way && to == g.arcs[t].to);
                if to == x.from || going {
                    continue;
                }
                let why = match g.arc(w, node, to) {
                    Some(b) => match came
                        .iter()
                        .map(|&active| g.on(a, b, active).err())
                        .min_by_key(Option::is_some)
                        .flatten()
                    {
                        Some(Refusal::Restriction(r)) => {
                            let value = store
                                .relation(r)
                                .and_then(|rel| tag(&rel.tags, "restriction"))
                                .unwrap_or("");
                            format!("{value} (r{r})").trim().to_owned()
                        }
                        Some(Refusal::Barrier(n)) => {
                            let kind = store.node(n).and_then(|p| tag(&p.tags, "barrier")).unwrap_or("yes");
                            format!("barrier={kind} (n{n})")
                        }
                        Some(Refusal::UTurn) | None => continue,
                    },
                    None => {
                        let q = crate::access::Question {
                            mode: g.mode.key,
                            at: g.at,
                            ..Default::default()
                        };
                        match passable(&at_time(&way.tags, &q), &g.mode, forward, g.at, profile) {
                            // (a one-way road coming in, which its arrows show, would crowd every step: left out)
                            Err(why) if against_one_way(&why) => continue,
                            Err(why) if !why.is_empty() => why,
                            _ => continue,
                        }
                    }
                };
                if !out.iter().any(|r: &Refused| r.way == w && r.why == why) {
                    out.push(Refused { way: w, why, to });
                }
            }
        }
    }
    out
}

/// The guidance for a route over `g`: its steps in order, the last one arriving. With the lane graph and its junction
/// regions, each step has its lanes (from the route lane by lane where given, else from the junction's own stretch of
/// the route) and a junction of several nodes is one step.
pub fn steps(
    store: &Store,
    g: &Graph,
    route: &Route,
    lanes: Option<(&LaneGraph, &Regions, Option<&LaneRoute>)>,
) -> Vec<Step> {
    let arcs = &route.arcs;
    let mut out = vec![];
    if arcs.is_empty() {
        return out;
    }
    let region = |node: Id| {
        lanes
            .and_then(|(_, regions, _)| regions.of(node))
            .and_then(|r| r.first().copied())
    };
    // the restrictions the route is part way along at each of its arcs
    let mut active = vec![0];
    for w in arcs.windows(2) {
        active.push(g.on(w[0], w[1], active[active.len() - 1]).unwrap_or(0));
    }
    let (mut metres, mut seconds) = (0.0, 0.0);
    let mut i = 0;
    while i < arcs.len() {
        let a = arcs[i];
        metres += g.arcs[a].metres;
        seconds += g.arcs[a].seconds;
        if i + 1 == arcs.len() {
            break;
        }
        let node = g.arcs[a].to;
        let here = region(node);
        if here.is_none() && branches(store, g, node) < 3 {
            seconds += g.turn_cost(a, arcs[i + 1]);
            i += 1;
            continue;
        }
        // through a junction of several nodes to the arc that leaves it
        let mut j = i + 1;
        let mut refused = refused_at(store, g, a, Some(arcs[j]), &[active[i]]);
        while here.is_some() && j + 1 < arcs.len() && region(g.arcs[arcs[j]].to) == here {
            for r in refused_at(store, g, arcs[j], Some(arcs[j + 1]), &[active[j]]) {
                if !refused.contains(&r) {
                    refused.push(r);
                }
            }
            j += 1;
        }
        let (approach, exit) = (&g.arcs[a], &g.arcs[arcs[j]]);
        let turn = turn_word(wrap(exit.heading - approach.heading));
        let exit_tags = store.way(exit.way).map(|w| &w.tags);
        let mut guide = vec![];
        if let Some((lane_graph, regions, whole)) = lanes {
            let tags = store
                .way(approach.way)
                .map(|w| parse_lanes(&w.tags, store.drive_side(approach.way)));
            let here = match whole {
                Some(lr) => lr.lanes_at(i),
                None => {
                    let part = Route {
                        arcs: arcs[i..=j].to_vec(),
                        metres: 0.0,
                        seconds: 0.0,
                    };
                    crate::lane_route::lanes_along(store, lane_graph, regions, g, &part, None)
                        .map(|lr| lr.lanes_at(0))
                        .unwrap_or_default()
                }
            };
            for (l, cost, to_use) in here {
                let id = lane_graph.lanes[l];
                let value = |key: &str| {
                    tags.as_ref()
                        .and_then(|m| m.lanes[id.lane.direction.index()].get(id.lane.index))
                        .and_then(|lane| lane.value(key))
                        .map(str::to_owned)
                        .filter(|v| !v.is_empty())
                };
                guide.push(GuideLane {
                    index: id.lane.index,
                    arrows: value("turn:lanes").unwrap_or_default(),
                    destination: words(
                        value("destination:ref:lanes").as_deref(),
                        value("destination:lanes").as_deref(),
                    ),
                    leads_on: cost.is_some(),
                    to_use,
                });
            }
            guide.sort_by_key(|lane| lane.index);
            guide.dedup_by_key(|lane| lane.index);
        }
        let sign = store.relations().find_map(|(_, rel)| {
            let member = |role: &str, way: Id| {
                rel.members
                    .iter()
                    .any(|m| m.kind == MemberKind::Way && m.role == role && m.id == way)
            };
            (tag(&rel.tags, "type") == Some("destination_sign")
                && member("to", exit.way)
                && (member("from", approach.way)
                    // (round a roundabout, from the road before the ring's own ways, its `via` members)
                    || (member("via", approach.way)
                        && arcs[..i]
                            .iter()
                            .rev()
                            .map(|&a| g.arcs[a].way)
                            .find(|&way| !member("via", way))
                            .is_some_and(|way| member("from", way)))))
            .then(|| words(tag(&rel.tags, "destination:ref"), tag(&rel.tags, "destination")))
            .filter(|d| !d.is_empty())
        });
        let destination = sign
            .or_else(|| {
                exit_tags
                    .map(|t| destination_of(t, exit.forward))
                    .filter(|d| !d.is_empty())
            })
            .or_else(|| {
                guide
                    .iter()
                    .find(|lane| lane.to_use && !lane.destination.is_empty())
                    .map(|lane| lane.destination.clone())
            })
            .unwrap_or_default();
        let road = exit_tags.map(road_of).unwrap_or_default();
        let same_road = approach.way == exit.way
            || store
                .way(approach.way)
                .map(|w| road_of(&w.tags))
                .is_some_and(|r| !r.is_empty() && r == road);
        // (bearing along the same road is no step, unless a lane there doesn't lead on)
        let bend = matches!(turn, "through" | "slight_left" | "slight_right");
        let matters = !bend || !same_road || guide.iter().any(|l| !l.leads_on);
        if matters {
            let at = store.node(node).map_or((0.0, 0.0), |n| (n.lon, n.lat));
            out.push(Step {
                node,
                at,
                metres,
                seconds,
                turn,
                from_way: approach.way,
                way: exit.way,
                road,
                destination,
                lanes: guide,
                refused,
            });
        }
        for k in i..j {
            seconds += g.turn_cost(arcs[k], arcs[k + 1]);
            if k + 1 < j {
                metres += g.arcs[arcs[k + 1]].metres;
                seconds += g.arcs[arcs[k + 1]].seconds;
            }
        }
        i = j;
    }
    let last = &g.arcs[arcs[arcs.len() - 1]];
    out.push(Step {
        node: last.to,
        at: store.node(last.to).map_or((0.0, 0.0), |n| (n.lon, n.lat)),
        metres,
        seconds,
        turn: "arrive",
        from_way: last.way,
        way: last.way,
        road: store.way(last.way).map(|w| road_of(&w.tags)).unwrap_or_default(),
        destination: String::new(),
        lanes: vec![],
        refused: vec![],
    });
    out
}

impl Step {
    pub fn to_json(&self) -> crate::json::Json {
        use crate::json::Json;
        let lanes = self
            .lanes
            .iter()
            .map(|l| {
                Json::obj([
                    ("index", Some(Json::Num(l.index as f64))),
                    ("arrows", Some(Json::Str(l.arrows.clone()))),
                    ("destination", Some(Json::Str(l.destination.clone()))),
                    ("leadsOn", Some(Json::Bool(l.leads_on))),
                    ("use", Some(Json::Bool(l.to_use))),
                ])
            })
            .collect();
        let refused = self
            .refused
            .iter()
            .map(|r| {
                Json::obj([
                    ("way", Some(Json::Num(r.way as f64))),
                    ("why", Some(Json::Str(r.why.clone()))),
                ])
            })
            .collect();
        Json::obj([
            ("node", Some(Json::Num(self.node as f64))),
            ("at", Some(Json::Arr(vec![Json::Num(self.at.0), Json::Num(self.at.1)]))),
            ("metres", Some(Json::Num(self.metres.round()))),
            ("seconds", Some(Json::Num(self.seconds.round()))),
            ("turn", Some(Json::Str(self.turn.to_owned()))),
            ("fromWay", Some(Json::Num(self.from_way as f64))),
            ("way", Some(Json::Num(self.way as f64))),
            ("road", Some(Json::Str(self.road.clone()))),
            ("destination", Some(Json::Str(self.destination.clone()))),
            ("lanes", Some(Json::Arr(lanes))),
            ("refused", Some(Json::Arr(refused))),
        ])
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::graph::build;
    use crate::lane_route::lanes_along;
    use crate::movements::{Weights, solve};
    use crate::roads::Roads;
    use crate::route::{Mode, Search};
    use crate::store::{Member, Node, Relation, Way};

    const M: f64 = 1.0 / 111_195.0;

    fn tags(pairs: &[(&str, &str)]) -> Tags {
        pairs.iter().map(|(k, v)| ((*k).to_owned(), (*v).to_owned())).collect()
    }

    /// A crossroads at node 1: in from the west by way 9 (node 6 to 2) and way 10 (2 to 1, two lanes: left, and
    /// through or right, to the hospital and the city); out north by 11, east by 12 (one-way out), south by 13
    fn crossroads() -> Store {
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
        let two = [("highway", "primary"), ("oneway", "yes"), ("lanes", "2")];
        let mut road = |id, nodes: Vec<Id>, t: Tags| s.set_way(id, Way { nodes, tags: t });
        road(9, vec![6, 2], tags(&two));
        let mut approach = tags(&two);
        approach.extend(tags(&[
            ("turn:lanes", "left|through;right"),
            ("destination:lanes", "Hospital|City"),
            ("name", "West Road"),
        ]));
        road(10, vec![2, 1], approach);
        road(
            11,
            vec![1, 3],
            tags(&[("highway", "residential"), ("name", "Hospital Lane")]),
        );
        road(12, vec![1, 4], tags(&two));
        road(
            13,
            vec![1, 5],
            tags(&[("highway", "residential"), ("name", "South Street")]),
        );
        s
    }

    fn guide(mut s: Store, to: Id, far: Id) -> Vec<Step> {
        let mut roads = Roads::new();
        let dirty = s.take_dirty();
        roads.update(&s, &dirty);
        let regions = Regions::solve(&s);
        let junctions = solve(&s, &regions, &Weights::default());
        let lanes = build(&s, &roads, &regions, &junctions);
        let g = Graph::build(&s, Mode::CAR);
        let at = s.node(far).map(|n| (n.lon, n.lat)).unwrap();
        let route = g
            .search(&Search {
                starts: vec![(g.arc(9, 6, 2).unwrap(), 0.0)],
                goals: vec![(g.arc(to, 1, far).unwrap(), 0.0)],
                goal_at: at,
                within: None,
                restrictions: true,
                u_turns: true,
            })
            .unwrap();
        let lr = lanes_along(&s, &lanes, &regions, &g, &route, None).unwrap();
        steps(&s, &g, &route, Some((&lanes, &regions, Some(&lr))))
    }

    #[test]
    fn a_turn_shows_its_lanes_and_where_it_leads() {
        let steps = guide(crossroads(), 11, 3);
        assert_eq!(steps.len(), 2, "{steps:?}");
        let turn = &steps[0];
        assert_eq!((turn.node, turn.turn, turn.road.as_str()), (1, "left", "Hospital Lane"));
        assert_eq!(turn.destination, "Hospital");
        let lanes: Vec<_> = turn
            .lanes
            .iter()
            .map(|l| (l.index, l.arrows.as_str(), l.to_use))
            .collect();
        assert_eq!(lanes, vec![(0, "left", true), (1, "through;right", false)]);
        assert!((turn.metres - 300.0).abs() < 1.0);
        assert_eq!(steps[1].turn, "arrive");
        // straight on to the east: the right lane, to the city
        let steps = guide(crossroads(), 12, 4);
        assert_eq!(steps[0].turn, "through");
        assert_eq!(steps[0].destination, "City");
        assert!(steps[0].lanes.iter().all(|l| l.to_use == (l.index == 1)));
    }

    #[test]
    fn the_exit_signed_wins_and_refused_turns_say_why() {
        let mut s = crossroads();
        s.set_relation(
            100,
            Relation {
                members: vec![
                    Member {
                        kind: MemberKind::Way,
                        id: 10,
                        role: "from".to_owned(),
                    },
                    Member {
                        kind: MemberKind::Node,
                        id: 1,
                        role: "via".to_owned(),
                    },
                    Member {
                        kind: MemberKind::Way,
                        id: 13,
                        role: "to".to_owned(),
                    },
                ],
                tags: tags(&[("type", "restriction"), ("restriction", "no_right_turn")]),
            },
        );
        s.set_relation(
            101,
            Relation {
                members: vec![
                    Member {
                        kind: MemberKind::Way,
                        id: 10,
                        role: "from".to_owned(),
                    },
                    Member {
                        kind: MemberKind::Way,
                        id: 11,
                        role: "to".to_owned(),
                    },
                ],
                tags: tags(&[("type", "destination_sign"), ("destination", "Royal Infirmary")]),
            },
        );
        let mut north = s.way(11).unwrap().clone();
        north.tags.push(("destination".to_owned(), "Elsewhere".to_owned()));
        s.set_way(11, north);
        let steps = guide(s, 11, 3);
        assert_eq!(steps[0].destination, "Royal Infirmary");
        assert_eq!(
            steps[0].refused,
            vec![Refused {
                way: 13,
                why: "no_right_turn (r100)".to_owned(),
                to: 5,
            }]
        );
        // a sign seen before a roundabout, whose own ways are its `via` members
        let mut s = crossroads();
        let member = |id, role: &str| Member {
            kind: MemberKind::Way,
            id,
            role: role.to_owned(),
        };
        for (id, from, place) in [(102, 13, "Not this way"), (103, 9, "Round the ring")] {
            s.set_relation(
                id,
                Relation {
                    members: vec![member(from, "from"), member(10, "via"), member(11, "to")],
                    tags: tags(&[("type", "destination_sign"), ("destination", place)]),
                },
            );
        }
        assert_eq!(guide(s, 11, 3)[0].destination, "Round the ring");
        // a way closed to the mode names its tag
        let mut s = crossroads();
        let mut south = s.way(13).unwrap().clone();
        south.tags.push(("motor_vehicle".to_owned(), "no".to_owned()));
        s.set_way(13, south);
        let steps = guide(s, 11, 3);
        assert_eq!(steps[0].refused[0].why, "motor_vehicle=no");
        // a one-way road coming in is left out: its arrows say so
        let mut s = crossroads();
        let mut south = s.way(13).unwrap().clone();
        south.tags.push(("oneway".to_owned(), "-1".to_owned()));
        s.set_way(13, south);
        let steps = guide(s, 11, 3);
        assert!(
            steps
                .first()
                .is_none_or(|step| step.refused.iter().all(|r| r.way != 13))
        );
    }

    #[test]
    fn turns_are_named_by_angle() {
        assert_eq!(turn_word(5.0), "through");
        assert_eq!(turn_word(45.0), "slight_left");
        assert_eq!(turn_word(-90.0), "right");
        assert_eq!(turn_word(-150.0), "sharp_right");
        assert_eq!(turn_word(178.0), "reverse");
    }
}
