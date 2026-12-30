//! Direction signs, drawn from the destinations tagged on roads, lanes and relations (wiki: Key:destination,
//! Relation:destination_sign), so a sign and what a road says it leads to are always the same.
//!
//! - A road's `destination=*` stands beside it where its traffic comes onto it, which is where the wiki puts the key.
//! - Its lanes' (`destination:lanes=*`) stand beside it where they lead into the junction, side by side as on a gantry.
//! - A `type=destination_sign` relation stands at its `sign` node, or, with none, beside the road it is seen from.
//!
//! The words of a sign's label are its tags, as they are: the page lays the sign out from them with the same code as
//! the sidebar's (`modules/lanes/engine/direction_sign.ts`). A label is boards with [`NEXT_BOARD`] between them, each a
//! head, `way|GB|trunk|forward|2` (what it is of, its country, its road's class, and its traffic's direction and lanes),
//! then each tag, with [`NEXT_FACE`] before it.

use crate::fit::{Section, SectionLines};
use crate::labels::Label;
use crate::reference::{Point, len, sub};
use crate::signs::{Face, NEXT_FACE, NODE_MARK, Sign};
use crate::store::{Id, MemberKind, Relation, Store, Tags};
use crate::tags::lanes::{Direction, DriveSide};
use crate::tags::tag;

/// What separates the boards on one post in a label's words
pub const NEXT_BOARD: char = '\u{1d}';

/// How far from its start a road's own sign stands, and from its end its lanes' and one seen from it alone, in metres
const START_M: f64 = 8.0;
const LANES_BACK_M: f64 = 20.0;
const SEEN_BACK_M: f64 = 32.0;
/// and how far beyond what is beside the road
const BESIDE_M: f64 = 1.0;

const WHITE: [u8; 4] = [255, 255, 255, 255];
const DARK: [u8; 4] = [20, 20, 20, 255];

/// A sign with these boards, a click on which finds the road or relation it is of (`w1`, `r1`)
fn sign(boards: &[String], of: &str, outward: Option<f64>) -> Sign {
    let text = boards.join(&NEXT_BOARD.to_string());
    let label = Label {
        text: format!("{text}{NODE_MARK}{of}"),
        background: WHITE,
        colour: DARK,
    };
    Sign::new(Face::Direction, label).facing(outward)
}

/// A board: its head, then the tags it is read from
fn board<'a>(head: &str, tags: impl Iterator<Item = &'a (String, String)>) -> String {
    let mut out = head.to_owned();
    for (k, v) in tags {
        // (a separator in a value would start another tag)
        if !v.contains([NEXT_FACE, NODE_MARK, NEXT_BOARD]) {
            out.push(NEXT_FACE);
            out.push_str(&format!("{k}={v}"));
        }
    }
    out
}

/// Whether a key says something of a sign for everyone, for traffic going `direction` (or any): its places, road
/// numbers, street or symbols, by lane (`lanes`) or not
fn says(key: &str, lanes: bool, direction: &str, one_way: bool) -> bool {
    let mut parts: Vec<&str> = key.split(':').collect();
    let directed = parts.last() == Some(&direction);
    if directed {
        parts.pop();
    } else if !one_way {
        return false;
    }
    let by_lane = parts.last() == Some(&"lanes");
    if by_lane {
        parts.pop();
    }
    by_lane == lanes
        && matches!(
            parts[..],
            ["destination"]
                | ["destination", "ref" | "int_ref" | "street" | "symbol" | "to"]
                | ["destination", "ref" | "street", "to"]
        )
}

/// The tags of a way about where it leads
fn destinations(tags: &Tags) -> impl Iterator<Item = &(String, String)> {
    tags.iter().filter(|(k, v)| {
        (k == "destination" || k.starts_with("destination:")) && !v.trim_matches(['|', ';', ' ']).is_empty()
    })
}

/// A relation's board, or `None` where it isn't a destination sign or says nothing
fn relation_board(store: &Store, relation: &Relation) -> Option<String> {
    if tag(&relation.tags, "type") != Some("destination_sign") || destinations(&relation.tags).next().is_none() {
        return None;
    }
    let road = ["to", "from"].iter().find_map(|role| {
        let mut ways = relation
            .members
            .iter()
            .filter(|m| m.kind == MemberKind::Way && m.role == *role);
        ways.find_map(|m| Some((m.id, store.way(m.id)?)))
    });
    let country = road
        .and_then(|(id, _)| store.profile(id))
        .map_or("", |p| p.country.as_str());
    let class = road.and_then(|(_, w)| tag(&w.tags, "highway")).unwrap_or("");
    let own = |k: &str| {
        k == "destination"
            || k.starts_with("destination:")
            || k.starts_with("colour:")
            || matches!(k, "distance" | "time" | "osmc:symbol")
    };
    Some(board(
        &format!("relation|{country}|{class}||"),
        relation.tags.iter().filter(|(k, _)| own(k)),
    ))
}

/// The sign at a relation's `sign` node
pub fn at_node(store: &Store, id: Id, relation: &Relation) -> Option<Sign> {
    Some(sign(&[relation_board(store, relation)?], &format!("r{id}"), None))
}

/// Whether a relation's sign has a node it stands at
fn stands(store: &Store, relation: &Relation) -> bool {
    let mut members = relation.members.iter();
    members.any(|m| m.kind == MemberKind::Node && m.role == "sign" && store.node(m.id).is_some())
}

/// The nodes a relation's `from` road can meet it at: its intersection, and those of the ways it goes on by
fn meets(store: &Store, relation: &Relation) -> Vec<Id> {
    let mut out = vec![];
    for m in &relation.members {
        match (m.kind, m.role.as_str()) {
            (MemberKind::Node, "intersection" | "via") => return vec![m.id],
            (MemberKind::Way, "via" | "to") => out.extend(store.way(m.id).into_iter().flat_map(|w| &w.nodes)),
            _ => {}
        }
    }
    out
}

/// The line along the outside of everything beside a section on one side, looking along the road
fn outside(lines: &SectionLines, side: usize) -> Option<&Vec<Point>> {
    let edge = if side == 0 {
        lines.edges.first()
    } else {
        lines.edges.last()
    };
    lines.sides[side].last().or(edge)
}

/// The signs beside a road: `nodes` its nodes, `points` where they are
pub fn beside_road(store: &Store, nodes: &[Id], sections: &[Section], lines: &[SectionLines]) -> Vec<(Point, Sign)> {
    let mut out = vec![];
    for (k, section) in sections.iter().enumerate() {
        let Some(way) = store.way(section.way) else { continue };
        let signed = store.signs_from(section.way);
        let tagged = destinations(&way.tags).next().is_some();
        if signed.is_empty() && !tagged {
            continue;
        }
        let model = &section.layout.model;
        let country = store.profile(section.way).map_or("", |p| p.country.as_str());
        let class = tag(&way.tags, "highway").unwrap_or("");
        let keep_left = store.drive_side(section.way) == DriveSide::Left;
        for direction in [Direction::Forward, Direction::Backward] {
            if model.oneway.is_some_and(|o| o != direction) || model.lanes[direction.index()].is_empty() {
                continue;
            }
            // whether this traffic goes the road's way, and its near side looking along the road
            let along = (direction == Direction::Forward) != section.reversed;
            let side = usize::from(keep_left != along);
            let Some(line) = outside(&lines[k], side) else { continue };
            // a place that far from where the traffic comes into the section, or leaves it, and the way out from the road
            let place = |at_end: bool, d: f64| -> Option<(Point, f64)> {
                let length: f64 = line.windows(2).map(|w| len(sub(w[1], w[0]))).sum();
                let d = d.min(length / 2.0);
                let from_end = at_end == along;
                let (at, on) = (
                    crate::mesh::back_along(line, from_end, d)?,
                    crate::mesh::back_along(line, from_end, d + (length - d).min(1.0) * 0.9)?,
                );
                // (the road's own way there)
                let sense = if from_end { -1.0 } else { 1.0 };
                let run = [(on[0] - at[0]) * sense, (on[1] - at[1]) * sense];
                let n = len(run);
                if n < 1e-9 {
                    return None;
                }
                let right = [run[1] / n, -run[0] / n];
                let sign = if side == 0 { -1.0 } else { 1.0 };
                let outward = [right[0] * sign, right[1] * sign];
                Some((
                    [at[0] + outward[0] * BESIDE_M, at[1] + outward[1] * BESIDE_M],
                    outward[0].atan2(outward[1]),
                ))
            };
            let name = direction.as_str();
            let one_way = model.oneway.is_some();
            let said = |tags: &Tags, lanes: bool| destinations(tags).any(|(key, _)| says(key, lanes, name, one_way));
            // the section its traffic comes from and goes on to, along the road
            let step = |on: bool| {
                if on == along {
                    Some(k + 1).filter(|j| *j < sections.len())
                } else {
                    k.checked_sub(1)
                }
            };
            let alike = |j: usize| {
                store.way(sections[j].way).is_some_and(|other| {
                    let list = |tags| destinations(tags).cloned().collect::<Vec<_>>();
                    let mut lists = [list(&way.tags), list(&other.tags)];
                    lists.iter_mut().for_each(|l| l.sort_unstable());
                    sections[j].reversed == section.reversed && lists[0] == lists[1]
                })
            };
            let count = model.lanes[direction.index()].len();
            let of = format!("w{}", section.way);
            // once along pieces that say the same
            if said(&way.tags, false)
                && !step(false).is_some_and(alike)
                && let Some((at, outward)) = place(false, START_M)
            {
                let head = format!("way|{country}|{class}|{name}|");
                out.push((at, sign(&[board(&head, destinations(&way.tags))], &of, Some(outward))));
            }
            if said(&way.tags, true)
                && !step(true).is_some_and(alike)
                && let Some((at, outward)) = place(true, LANES_BACK_M)
            {
                let head = format!("lanes|{country}|{class}|{name}|{count}");
                out.push((at, sign(&[board(&head, destinations(&way.tags))], &of, Some(outward))));
            }
            // the signs seen from it alone, at the end they are seen at
            let end = if along { section.to } else { section.from };
            let mut boards = vec![];
            let mut first = None;
            for id in &signed {
                let Some(relation) = store.relation(*id).filter(|r| !stands(store, r)) else {
                    continue;
                };
                if nodes.get(end).is_some_and(|n| meets(store, relation).contains(n))
                    && let Some(board) = relation_board(store, relation)
                {
                    boards.push(board);
                    first.get_or_insert(*id);
                }
            }
            if let (Some(id), Some((at, outward))) = (first, place(true, SEEN_BACK_M)) {
                out.push((at, sign(&boards, &format!("r{id}"), Some(outward))));
            }
        }
    }
    out
}
