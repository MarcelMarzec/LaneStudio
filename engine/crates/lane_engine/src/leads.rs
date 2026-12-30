//! How lanes lead across a join of two ways: by the `type=connectivity` relation there, as the wiki's
//! Relation:connectivity reads it, else by the lanes that line up ([`crate::fit::matching`]).
//!
//! A join is seen along the road: section `a` ends where section `b` starts, and a lane is its place from the left
//! looking along the road. A relation speaks for the traffic going from its from way to its to way; the other way's
//! traffic keeps the lanes worked out.

use crate::fit::{Section, matching};
use crate::graph::Kind;
use crate::movements::{RelationLane, parse_connectivity};
use crate::regions::tag;
use crate::store::{Id, MemberKind, Store};
use crate::tags::lanes::{Direction, LaneRef};

/// One lane leading into another as a relation says: lane `a` of the earlier section and lane `b` of the later one
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Lead {
    pub a: usize,
    pub b: usize,
    /// for the traffic going the road's way (from `a` into `b`)
    pub with_road: bool,
    /// reached only by changing lane (in brackets)
    pub change: bool,
    pub relation: Id,
}

/// One lane leading into another across a join
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct JoinLink {
    pub a: usize,
    pub b: usize,
    pub with_road: bool,
    pub kind: Kind,
    pub guessed: bool,
    pub change: bool,
    pub relation: Option<Id>,
}

/// The lane of a section a relation names, for the traffic going the road's way or against it
fn place(section: &Section, lane: RelationLane, with_road: bool) -> Option<usize> {
    let direction = if with_road != section.reversed {
        Direction::Forward
    } else {
        Direction::Backward
    };
    let lane = match lane {
        RelationLane::Number(n) => LaneRef {
            direction,
            index: n.checked_sub(1)?,
        },
        RelationLane::BothWays => LaneRef {
            direction: Direction::BothWays,
            index: 0,
        },
    };
    section.refs().iter().position(|r| *r == lane)
}

/// What the connectivity relations at a join say (lanes its ways don't have left out)
pub fn declared(store: &Store, node: Id, a: &Section, b: &Section) -> Vec<Lead> {
    let mut out: Vec<Lead> = vec![];
    if a.way == b.way {
        return out;
    }
    for id in store.connectivity_at(node) {
        let Some(relation) = store.relation(id) else { continue };
        let way = |role: &str| {
            let member = |m: &&crate::store::Member| m.kind == MemberKind::Way && m.role == role;
            relation.members.iter().find(member).map(|m| m.id)
        };
        let with_road = match (way("from"), way("to")) {
            (Some(from), Some(to)) if from == a.way && to == b.way => true,
            (Some(from), Some(to)) if from == b.way && to == a.way => false,
            _ => continue,
        };
        let statements = tag(&relation.tags, "connectivity").and_then(parse_connectivity);
        // (the first relation for a direction is the one read)
        if out.iter().any(|l| l.with_road == with_road) {
            continue;
        }
        for (from, to) in statements.unwrap_or_default() {
            for (to, change) in to {
                let (la, lb) = if with_road { (from, to) } else { (to, from) };
                if let (Some(pa), Some(pb)) = (place(a, la, with_road), place(b, lb, with_road)) {
                    out.push(Lead {
                        a: pa,
                        b: pb,
                        with_road,
                        change,
                        relation: id,
                    });
                }
            }
        }
    }
    out
}

/// The lane edges that carry on where a relation says which lanes do, as [`matching`] gives them: a lane leading into
/// two widens into them, and one between two that carry on opens from nothing. The lanes of a direction no relation
/// speaks for line up with each other from the middle of the road. `None` without a relation.
pub fn edge_pairs(a: &Section, b: &Section) -> Option<Vec<(usize, usize)>> {
    let mut lanes: Vec<(usize, usize)> = a.leads.iter().filter(|l| !l.change).map(|l| (l.a, l.b)).collect();
    if lanes.is_empty() {
        return None;
    }
    let (na, nb) = (a.layout.refs.len(), b.layout.refs.len());
    for way in [Some(true), Some(false), None] {
        if way.is_some_and(|w| a.leads.iter().any(|l| l.with_road == w)) {
            continue;
        }
        let of = |s: &Section, n: usize| -> Vec<usize> { (0..n).filter(|&k| s.with_road(k) == way).collect() };
        let (la, lb) = (of(a, na), of(b, nb));
        // (against the road's traffic when it is on the left of the rest: its lane by the middle is its last)
        let last_first = la.first() == Some(&0);
        let pairs: Vec<(usize, usize)> = if last_first {
            la.iter().rev().copied().zip(lb.iter().rev().copied()).collect()
        } else {
            la.into_iter().zip(lb).collect()
        };
        let free = |p: &(usize, usize)| !lanes.iter().any(|l| l.0 == p.0 || l.1 == p.1);
        let pairs: Vec<(usize, usize)> = pairs.into_iter().filter(free).collect();
        lanes.extend(pairs);
    }
    let into = |k: usize| lanes.iter().filter(move |l| l.0 == k).map(|l| l.1);
    let mut pairs: Vec<(usize, usize)> = vec![];
    for i in 0..=na {
        let left = i.checked_sub(1).and_then(|k| into(k).max()).map(|j| j + 1);
        let right = into(i).min();
        match (left, right) {
            // (two lanes leading into one: no edge between them carries on)
            (Some(l), Some(r)) if l > r => {}
            (Some(l), Some(r)) => {
                pairs.push((i, l));
                if r != l {
                    pairs.push((i, r));
                }
            }
            (Some(j), None) | (None, Some(j)) => pairs.push((i, j)),
            (None, None) => {}
        }
    }
    // (lanes that cross say nothing of the edges)
    (pairs.len() >= 2 && pairs.windows(2).all(|p| p[0].1 < p[1].1)).then_some(pairs)
}

/// Every lane leading into another across the join of two sections (in order along the road). A lane used both ways (a
/// road of one shared lane, a centre turn lane) carries on into lanes going either way, and they into it.
pub fn across(a: &Section, b: &Section) -> Vec<JoinLink> {
    let mut out = worked_out(a, b);
    for with_road in [true, false] {
        let said: Vec<&Lead> = a.leads.iter().filter(|l| l.with_road == with_road).collect();
        if said.is_empty() {
            continue;
        }
        out.retain(|l| l.with_road != with_road);
        let from = |l: &Lead| if with_road { l.a } else { l.b };
        let to = |l: &Lead| if with_road { l.b } else { l.a };
        for l in &said {
            let others = |same: &dyn Fn(&Lead) -> bool| said.iter().filter(|x| !x.change && same(x)).count();
            let kind = if l.change || others(&|x| from(x) == from(l)) > 1 {
                Kind::Fork
            } else if others(&|x| to(x) == to(l)) > 1 {
                Kind::Merge
            } else {
                Kind::Along
            };
            out.push(JoinLink {
                a: l.a,
                b: l.b,
                with_road,
                kind,
                guessed: false,
                change: l.change,
                relation: Some(l.relation),
            });
        }
    }
    out
}

/// The same as if no relation said anything
pub fn worked_out(a: &Section, b: &Section) -> Vec<JoinLink> {
    let mut a = a.clone();
    a.leads.clear();
    let mut out = vec![];
    let (pairs, known) = matching(&a, b);
    let (na, nb) = (a.layout.refs.len(), b.layout.refs.len());
    let fits = |x: Option<bool>, y: Option<bool>| x.is_none() || y.is_none() || x == y;
    let mut carry_a: Vec<Option<usize>> = (0..na)
        .map(|k| {
            // (an edge may carry on into both sides of a lane gained beside it)
            (0..nb).find(|&j| {
                pairs.contains(&(k, j)) && pairs.contains(&(k + 1, j + 1)) && fits(a.with_road(k), b.with_road(j))
            })
        })
        .collect();
    // (never two lanes carrying on into one)
    let mut carry_b: Vec<Option<usize>> = vec![None; nb];
    for (k, c) in carry_a.iter_mut().enumerate() {
        if let Some(j) = *c {
            if carry_b[j].is_some() {
                *c = None;
            } else {
                carry_b[j] = Some(k);
            }
        }
    }
    // links lane k of `a` and lane j of `b` the way traffic goes: (a to b, b to a)
    let ways = |k: usize, j: usize| match (a.with_road(k), b.with_road(j)) {
        (Some(w), _) | (None, Some(w)) => (w, !w),
        (None, None) => (true, true),
    };
    let mut both = |k: usize, j: usize, gained_in_b: bool| {
        let (forward, backward) = ways(k, j);
        // (each way of a shared lane is the only lane of its traffic)
        let shared = a.with_road(k).is_none() != b.with_road(j).is_none() && na.max(nb) == 2;
        let (into_b, into_a) = match carry_a[k] {
            Some(x) if x == j => (Kind::Along, Kind::Along),
            _ if shared => (Kind::Along, Kind::Along),
            _ if gained_in_b => (Kind::Fork, Kind::Merge),
            _ => (Kind::Merge, Kind::Fork),
        };
        for (runs, with_road, kind) in [(forward, true, into_b), (backward, false, into_a)] {
            if runs {
                out.push(JoinLink {
                    a: k,
                    b: j,
                    with_road,
                    kind,
                    guessed: !known,
                    change: false,
                    relation: None,
                });
            }
        }
    };
    let nearest = |k: usize, carry: &[Option<usize>], same: &dyn Fn(usize) -> bool| -> Option<usize> {
        (0..carry.len())
            .filter(|&q| carry[q].is_some() && same(q))
            .min_by_key(|&q| q.abs_diff(k))
    };
    for k in 0..na {
        match carry_a[k] {
            Some(j) => both(k, j, false),
            None => {
                let w = a.with_road(k);
                // (the lanes of a two-way road both lead into one shared lane)
                let into_shared = |q: usize| carry_a[q].is_some_and(|j| b.with_road(j).is_none());
                let Some(q) = nearest(k, &carry_a, &|q| fits(a.with_road(q), w) || into_shared(q)) else {
                    continue;
                };
                both(k, carry_a[q].unwrap_or_default(), false);
            }
        }
    }
    for j in 0..nb {
        if carry_b[j].is_some() {
            continue;
        }
        let w = b.with_road(j);
        let into_shared = |q: usize| carry_b[q].is_some_and(|k| a.with_road(k).is_none());
        let Some(q) = nearest(j, &carry_b, &|q| fits(b.with_road(q), w) || into_shared(q)) else {
            continue;
        };
        both(carry_b[q].unwrap_or_default(), j, true);
    }
    out
}
