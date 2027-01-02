//! Junction regions (plan step 3a): which junction nodes make one junction. Each junction is found the same way,
//! from the roads' structure, so a fault is fixed by changing one rule, checked against every labelled junction in
//! the yardstick (`test/yardstick/regions.json`, reviewed by hand).
//!
//! A junction node is one where three or more road arms meet. Two junction nodes next to each other along a road
//! are one junction when:
//!
//! - the road between them is no longer than half of each road's width plus [`WIDTH_SLACK_M`]: their widths overlap;
//! - it is the two-way cross road between the carriageways of a dual carriageway, up to [`DUAL_JOIN_M`];
//! - it is the via way of a turn restriction, up to [`VIA_JOIN_M`];
//! - both have traffic signals within [`SIGNAL_REACH_M`] and are up to [`SIGNALS_JOIN_M`] apart;
//! - the road between them is tagged `junction=intersection` (proposed: Proposal:Junction=intersection), the mapper
//!   saying it is inside the intersection;
//!
//! and every junction node on a roundabout's ring of up to [`RING_MAX_M`] round is one junction. Roads on bridges
//! or in tunnels, and the ring's own ways, never join nodes by the rules above. A slip road (`*_link`) is no reason
//! of its own: most join junctions the labels keep apart.
//!
//! The rules were tuned on the whole labelled set at once, never per junction.

use std::collections::{BTreeMap, HashMap, HashSet};
use std::rc::Rc;

use crate::geo::distance_m;
use crate::store::{Id, MemberKind, PointGrid, Store, Tags, Way};

/// How far beyond the roads' overlapping widths two nodes still join, in metres
pub const WIDTH_SLACK_M: f64 = 5.0;
/// The longest cross road between dual carriageways that joins its ends, in metres
pub const DUAL_JOIN_M: f64 = 60.0;
/// The longest via way of a turn restriction that joins its ends, in metres
pub const VIA_JOIN_M: f64 = 25.0;
/// How near traffic signals are to a node to count as its, in metres
pub const SIGNAL_REACH_M: f64 = 20.0;
/// The longest road between two signalled nodes that joins them, in metres
pub const SIGNALS_JOIN_M: f64 = 25.0;
/// The longest roundabout ring that is one junction, in metres round
pub const RING_MAX_M: f64 = 700.0;
/// How far along a road the next junction node is looked for, in metres
const WALK_MAX_M: f64 = 150.0;
/// A lane's width for a road with no `width` tag, in metres
const LANE_M: f64 = 3.25;

const CAR_ROADS: &[&str] = &[
    "motorway",
    "trunk",
    "primary",
    "secondary",
    "tertiary",
    "unclassified",
    "residential",
    "living_street",
    "service",
    "motorway_link",
    "trunk_link",
    "primary_link",
    "secondary_link",
    "tertiary_link",
];
const MAJOR: &[&str] = &["motorway", "trunk", "primary", "secondary", "tertiary"];

pub(crate) fn tag<'a>(tags: &'a Tags, key: &str) -> Option<&'a str> {
    tags.iter().find(|(k, _)| k == key).map(|(_, v)| v.as_str())
}

/// Whether a way is a road of the junctions: a car road drawn as a line, not a parking aisle or driveway
pub(crate) fn is_junction_road(way: &Way) -> bool {
    way.nodes.len() > 1
        && tag(&way.tags, "highway").is_some_and(|h| CAR_ROADS.contains(&h))
        && tag(&way.tags, "area") != Some("yes")
        && !matches!(tag(&way.tags, "service"), Some("parking_aisle" | "driveway"))
}

pub(crate) fn is_ring(tags: &Tags) -> bool {
    matches!(tag(tags, "junction"), Some("roundabout" | "circular"))
}

pub(crate) fn is_raised(tags: &Tags) -> bool {
    ["bridge", "tunnel"]
        .iter()
        .any(|k| tag(tags, k).is_some_and(|v| v != "no"))
}

pub(crate) fn is_oneway(tags: &Tags) -> bool {
    matches!(tag(tags, "oneway"), Some("yes" | "1" | "-1")) || tag(tags, "highway") == Some("motorway") || is_ring(tags)
}

/// The number a value starts with, as JavaScript's parseFloat reads it (`3.5 m` is 3.5)
fn leading_number(value: &str) -> Option<f64> {
    let value = value.trim_start();
    (1..=value.len())
        .rev()
        .filter(|&end| value.is_char_boundary(end))
        .find_map(|end| value[..end].parse::<f64>().ok().filter(|n| n.is_finite()))
}

/// A road's width in metres: its `width` tag, or its `lanes` (one for a one-way road, two otherwise) of 3.25 m
fn width(tags: &Tags) -> f64 {
    if let Some(width) = tag(tags, "width").and_then(leading_number).filter(|w| *w > 0.0) {
        return width;
    }
    let lanes = tag(tags, "lanes")
        .and_then(|v| v.trim().parse::<f64>().ok())
        .filter(|n| *n != 0.0 && n.is_finite())
        .unwrap_or(if is_oneway(tags) { 1.0 } else { 2.0 });
    lanes * LANE_M
}

/// One road leaving a node: the way, the node's index in it and whether it leaves along the way's order
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) struct Arm {
    pub way: Id,
    pub at: usize,
    pub forward: bool,
}

/// Every node's arms on the junctions' roads
pub(crate) fn junction_arms(store: &Store) -> HashMap<Id, Vec<Arm>> {
    arms_of(store, is_junction_road)
}

/// Every node's arms on the roads that pass a test
pub(crate) fn arms_of(store: &Store, road: fn(&Way) -> bool) -> HashMap<Id, Vec<Arm>> {
    let mut arms: HashMap<Id, Vec<Arm>> = HashMap::new();
    for (id, way) in store.ways().filter(|(_, w)| road(w)) {
        add_arms(&mut arms, id, way);
    }
    for list in arms.values_mut() {
        list.sort_unstable_by_key(|a| (a.way, a.at, a.forward));
    }
    arms
}

/// Adds a way's arms at each of its nodes
fn add_arms(arms: &mut HashMap<Id, Vec<Arm>>, id: Id, way: &Way) {
    let last = way.nodes.len() - 1;
    for (at, node) in way.nodes.iter().enumerate() {
        let entry = arms.entry(*node).or_default();
        if at > 0 {
            entry.push(Arm {
                way: id,
                at,
                forward: false,
            });
        }
        if at < last {
            entry.push(Arm {
                way: id,
                at,
                forward: true,
            });
        }
    }
}

/// Where an arm leads: the next junction node along it within [`WALK_MAX_M`] (if any), how far, and the nodes on the
/// way there, the start and that node included
pub(crate) struct Walk {
    pub to: Option<Id>,
    pub length: f64,
    pub nodes: Vec<Id>,
}

pub(crate) fn walk(store: &Store, arms: &HashMap<Id, Vec<Arm>>, arm: &Arm) -> Walk {
    let is_junction = |n: &Id| arms.get(n).is_some_and(|a| a.len() >= 3);
    let Some(w) = store.way(arm.way) else {
        return Walk {
            to: None,
            length: 0.0,
            nodes: vec![],
        };
    };
    let mut nodes = vec![w.nodes[arm.at]];
    let mut length = 0.0;
    let mut k = arm.at;
    loop {
        let next = if arm.forward { k + 1 } else { k.wrapping_sub(1) };
        let (Some(&a), Some(&b)) = (w.nodes.get(k), w.nodes.get(next)) else {
            break;
        };
        let (Some(pa), Some(pb)) = (store.node(a), store.node(b)) else {
            break;
        };
        length += distance_m((pa.lon, pa.lat), (pb.lon, pb.lat));
        nodes.push(b);
        k = next;
        if length > WALK_MAX_M {
            break;
        }
        if is_junction(&b) {
            return Walk {
                to: Some(b),
                length,
                nodes,
            };
        }
    }
    Walk {
        to: None,
        length,
        nodes,
    }
}

/// The arms of each node on some of the roads, kept from one batch to the next
#[derive(Debug)]
pub(crate) struct Arms {
    road: fn(&Way) -> bool,
    at: HashMap<Id, Vec<Arm>>,
    /// each of the roads' nodes when last read
    nodes: HashMap<Id, Vec<Id>>,
}

impl Arms {
    pub fn new(road: fn(&Way) -> bool) -> Self {
        Self {
            road,
            at: HashMap::new(),
            nodes: HashMap::new(),
        }
    }

    pub fn at(&self) -> &HashMap<Id, Vec<Arm>> {
        &self.at
    }

    pub fn is_empty(&self) -> bool {
        self.nodes.is_empty()
    }

    /// Reads the ways a batch changed again, and returns every node they have or had
    pub fn update(&mut self, store: &Store, dirty: &[Id]) -> HashSet<Id> {
        let mut touched: HashSet<Id> = HashSet::new();
        let mut gone: HashSet<Id> = HashSet::new();
        for id in dirty {
            if let Some(nodes) = self.nodes.remove(id) {
                touched.extend(nodes);
                gone.insert(*id);
            }
        }
        for node in &touched {
            if let Some(arms) = self.at.get_mut(node) {
                arms.retain(|arm| !gone.contains(&arm.way));
            }
        }
        for &id in dirty {
            let Some(way) = store.way(id).filter(|w| (self.road)(w)) else {
                continue;
            };
            if self.nodes.insert(id, way.nodes.clone()).is_some() {
                continue;
            }
            touched.extend(&way.nodes);
            add_arms(&mut self.at, id, way);
        }
        for node in &touched {
            match self.at.get_mut(node) {
                Some(arms) if !arms.is_empty() => arms.sort_unstable_by_key(|a| (a.way, a.at, a.forward)),
                Some(_) => {
                    self.at.remove(node);
                }
                None => {}
            }
        }
        touched
    }
}

/// The junctions found, each as its junction nodes in id order
#[derive(Debug, Default)]
pub struct Regions {
    /// each by its first node
    regions: BTreeMap<Id, Vec<Id>>,
    /// the first node of the junction each junction node is in
    first_of: HashMap<Id, Id>,
    /// how many of the store's changes of traffic signals have been looked at
    signals_seen: usize,
}

impl Regions {
    /// Every junction, in order of its first node, as its junction nodes
    pub fn all(&self) -> impl ExactSizeIterator<Item = &Vec<Id>> {
        self.regions.values()
    }

    /// The junction whose first node this is
    pub(crate) fn get(&self, first: Id) -> Option<&Vec<Id>> {
        self.regions.get(&first)
    }

    /// The junction a junction node is in (a junction of its own if no rule joins it to another)
    pub fn of(&self, node: Id) -> Option<&[Id]> {
        self.regions.get(self.first_of.get(&node)?).map(Vec::as_slice)
    }

    /// Every node of the junction a node is in: its junction nodes, and those between them along the roads inside it
    /// (the bends of a roundabout's ring); none for a node in no junction
    pub(crate) fn inside(&self, store: &Store, node: Id) -> Vec<Id> {
        let Some(nodes) = self.of(node) else { return vec![] };
        let mut out = nodes.to_vec();
        let mut ways: Vec<Id> = nodes.iter().flat_map(|&n| store.ways_of(n)).copied().collect();
        ways.sort_unstable();
        ways.dedup();
        for way in ways
            .iter()
            .filter_map(|&w| store.way(w))
            .filter(|w| is_junction_road(w))
        {
            let mut since: Option<usize> = None;
            for (k, n) in way.nodes.iter().enumerate().filter(|(_, n)| self.of(**n).is_some()) {
                let here = nodes.binary_search(n).is_ok();
                if let Some(from) = since.filter(|_| here) {
                    out.extend(&way.nodes[from + 1..k]);
                }
                since = here.then_some(k);
            }
        }
        out
    }

    /// Finds every junction in the store by the module's rules
    pub fn solve(store: &Store) -> Self {
        let arms = junction_arms(store);
        let mut regions = Self::default();
        regions.update(store, &arms, &arms.keys().copied().collect());
        regions
    }

    /// Finds the junctions again where a batch changed something: `touched` are the nodes of the roads it changed, as
    /// they were and as they are. Returns the nodes whose junction is another than before.
    pub(crate) fn update(&mut self, store: &Store, arms: &HashMap<Id, Vec<Arm>>, touched: &HashSet<Id>) -> HashSet<Id> {
        let mut again: Vec<Id> = touched.iter().copied().collect();
        // (and the junctions where signals appeared or went)
        let changes = store.signal_changes();
        if changes.len() > self.signals_seen {
            let mut signals = PointGrid::default();
            changes[self.signals_seen..].iter().for_each(|p| signals.add(*p));
            self.signals_seen = changes.len();
            again.extend(self.first_of.keys().filter(|n| {
                store
                    .node(**n)
                    .is_some_and(|at| signals.near((at.lon, at.lat), SIGNAL_REACH_M))
            }));
        }
        again.sort_unstable();
        let mut before: HashMap<Id, Vec<Id>> = HashMap::new();
        let mut found: HashSet<Id> = HashSet::new();
        let mut finder = Finder::new(store, arms);
        while let Some(node) = again.pop() {
            if found.contains(&node) {
                continue;
            }
            let nodes = finder.junction(node);
            // (what it was part of, and what it now takes in, are found again too)
            for member in nodes.iter().chain([&node]) {
                let Some(first) = self.first_of.get(member).copied() else {
                    continue;
                };
                if let Some(was) = self.regions.remove(&first) {
                    for n in &was {
                        self.first_of.remove(n);
                    }
                    again.extend(&was);
                    before.insert(first, was);
                }
            }
            let Some(&first) = nodes.first() else { continue };
            found.extend(&nodes);
            self.first_of.extend(nodes.iter().map(|n| (*n, first)));
            self.regions.insert(first, nodes);
        }
        let mut changed: HashSet<Id> = HashSet::new();
        for node in &found {
            let first = self.first_of[node];
            if before.get(&first) != self.regions.get(&first) {
                changed.insert(*node);
            }
        }
        for (first, was) in before {
            if self.regions.get(&first) != Some(&was) {
                changed.extend(was);
            }
        }
        changed
    }
}

/// Finds junctions by the module's rules, one at a time from any of their nodes
struct Finder<'a> {
    store: &'a Store,
    arms: &'a HashMap<Id, Vec<Arm>>,
    /// what junction nodes are like, and the junction nodes on each ring by its ways, once asked
    nodes: HashMap<Id, Like>,
    rings: HashMap<Id, Rc<Vec<Id>>>,
}

/// What a junction node is like: how wide its widest road is, and whether it is signalled, and on a major one-way road
#[derive(Clone, Copy)]
struct Like {
    width: f64,
    signalled: bool,
    on_carriageway: bool,
}

impl<'a> Finder<'a> {
    fn new(store: &'a Store, arms: &'a HashMap<Id, Vec<Arm>>) -> Self {
        Self {
            store,
            arms,
            nodes: HashMap::new(),
            rings: HashMap::new(),
        }
    }

    fn is_junction(&self, node: Id) -> bool {
        self.arms.get(&node).is_some_and(|a| a.len() >= 3)
    }

    /// Every node of the junction a node is in, in id order; none where it is no junction
    fn junction(&mut self, node: Id) -> Vec<Id> {
        if !self.is_junction(node) {
            return vec![];
        }
        let mut nodes = HashSet::from([node]);
        let mut next = vec![node];
        while let Some(node) = next.pop() {
            for other in self.joined_to(node) {
                if nodes.insert(other) {
                    next.push(other);
                }
            }
        }
        let mut nodes: Vec<Id> = nodes.into_iter().collect();
        nodes.sort_unstable();
        nodes
    }

    /// The junction nodes the rules join one to: those on its roundabout's ring, and the next along each of its arms
    fn joined_to(&mut self, node: Id) -> Vec<Id> {
        let (store, arms) = (self.store, self.arms);
        let mut out = vec![];
        for arm in &arms[&node] {
            let way = store.way(arm.way).expect("arms are of stored ways");
            if is_ring(&way.tags) {
                out.extend(self.ring(arm.way).iter());
                continue;
            }
            if is_raised(&way.tags) {
                continue;
            }
            let Walk {
                to: Some(to), length, ..
            } = walk(store, arms, arm)
            else {
                continue;
            };
            let (u, v) = (self.like(node), self.like(to));
            let joins = length <= (u.width + v.width) / 2.0 + WIDTH_SLACK_M
                || (u.on_carriageway && v.on_carriageway && !is_oneway(&way.tags) && length <= DUAL_JOIN_M)
                || (length <= VIA_JOIN_M && is_via(store, arm.way))
                || (u.signalled && v.signalled && length <= SIGNALS_JOIN_M)
                || tag(&way.tags, "junction") == Some("intersection");
            if joins {
                out.push(to);
            }
        }
        out
    }

    fn like(&mut self, node: Id) -> Like {
        if let Some(like) = self.nodes.get(&node) {
            return *like;
        }
        let tags = || {
            let ways = self.arms[&node].iter().filter_map(|a| self.store.way(a.way));
            ways.map(|w| &w.tags)
        };
        let like = Like {
            width: tags().map(width).fold(0.0, f64::max),
            signalled: self
                .store
                .node(node)
                .is_some_and(|n| self.store.signals_near((n.lon, n.lat), SIGNAL_REACH_M)),
            on_carriageway: tags().any(|tags| {
                is_oneway(tags) && tag(tags, "highway").is_some_and(|h| MAJOR.contains(&h)) && !is_ring(tags)
            }),
        };
        self.nodes.insert(node, like);
        like
    }

    /// The junction nodes on the roundabout a way is part of the ring of; none on one over [`RING_MAX_M`] round
    fn ring(&mut self, way: Id) -> Rc<Vec<Id>> {
        if let Some(ring) = self.rings.get(&way) {
            return ring.clone();
        }
        let on_ring = |id: Id| self.store.way(id).filter(|w| is_junction_road(w) && is_ring(&w.tags));
        let mut members = HashSet::from([way]);
        let mut next = vec![way];
        let mut nodes = vec![];
        while let Some(way) = next.pop().and_then(on_ring) {
            for node in &way.nodes {
                nodes.push(*node);
                for &other in self.store.ways_of(*node) {
                    if !members.contains(&other) && on_ring(other).is_some() {
                        members.insert(other);
                        next.push(other);
                    }
                }
            }
        }
        let length: f64 = members.iter().filter_map(|w| self.store.way_length_m(*w)).sum();
        nodes.retain(|n| length <= RING_MAX_M && self.is_junction(*n));
        nodes.sort_unstable();
        nodes.dedup();
        let ring = Rc::new(nodes);
        self.rings.extend(members.into_iter().map(|w| (w, ring.clone())));
        ring
    }
}

/// Whether a way is the via way of a turn restriction
fn is_via(store: &Store, way: Id) -> bool {
    store.relations_of(way).any(|(_, r)| {
        tag(&r.tags, "type") == Some("restriction")
            && r.members
                .iter()
                .any(|m| m.kind == MemberKind::Way && m.id == way && m.role == "via")
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::store::{Member, Node, Relation};

    /// 1 m in degrees of latitude, near enough
    const M: f64 = 1.0 / 111_195.0;

    fn node(store: &mut Store, id: Id, x: f64, y: f64, tags: &[(&str, &str)]) {
        let tags = tags.iter().map(|(k, v)| ((*k).to_owned(), (*v).to_owned())).collect();
        store.set_node(
            id,
            Node {
                lon: x * M,
                lat: y * M,
                tags,
            },
        );
    }

    fn way(store: &mut Store, id: Id, nodes: &[Id], tags: &[(&str, &str)]) {
        let tags = tags.iter().map(|(k, v)| ((*k).to_owned(), (*v).to_owned())).collect();
        store.set_way(
            id,
            Way {
                nodes: nodes.to_vec(),
                tags,
            },
        );
    }

    /// Two T-junctions `gap` metres apart on a main road: nodes 2 and 3, each with a side road
    fn two_tees(gap: f64, main: &[(&str, &str)], signals: bool) -> Store {
        let mut s = Store::new();
        node(&mut s, 1, -100.0, 0.0, &[]);
        node(&mut s, 2, 0.0, 0.0, &[]);
        node(&mut s, 3, gap, 0.0, &[]);
        node(&mut s, 4, gap + 100.0, 0.0, &[]);
        node(&mut s, 5, 0.0, -100.0, &[]);
        node(&mut s, 6, gap, 100.0, &[]);
        if signals {
            node(&mut s, 7, 5.0, 3.0, &[("highway", "traffic_signals")]);
            node(&mut s, 8, gap - 5.0, -3.0, &[("highway", "traffic_signals")]);
        }
        way(&mut s, 10, &[1, 2, 3, 4], main);
        way(&mut s, 11, &[2, 5], &[("highway", "residential")]);
        way(&mut s, 12, &[3, 6], &[("highway", "residential")]);
        s
    }

    fn joined(store: &Store) -> bool {
        Regions::solve(store).of(2) == Some(&[2, 3][..])
    }

    #[test]
    fn junctions_whose_widths_overlap_are_one() {
        // two lanes of 3.25 m each side: 6.5 m, so up to 6.5 / 2 + 6.5 / 2 + 5 = 11.5 m apart
        assert!(joined(&two_tees(11.0, &[("highway", "primary")], false)));
        assert!(!joined(&two_tees(12.0, &[("highway", "primary")], false)));
        assert!(joined(&two_tees(
            20.0,
            &[("highway", "primary"), ("width", "30 m")],
            false
        )));
    }

    #[test]
    fn signalled_junctions_close_together_are_one() {
        assert!(joined(&two_tees(24.0, &[("highway", "primary")], true)));
        assert!(!joined(&two_tees(26.0, &[("highway", "primary")], true)));
        assert!(!joined(&two_tees(24.0, &[("highway", "primary")], false)));
    }

    #[test]
    fn a_bridge_never_joins() {
        let store = two_tees(5.0, &[("highway", "primary"), ("bridge", "yes")], false);
        assert!(!joined(&store));
    }

    #[test]
    fn a_restrictions_via_way_joins_its_ends() {
        let mut store = two_tees(20.0, &[("highway", "primary")], false);
        assert!(!joined(&store));
        // the stretch between the two junctions as a way of its own, the via of a restriction
        way(&mut store, 10, &[1, 2], &[("highway", "primary")]);
        way(&mut store, 13, &[2, 3], &[("highway", "primary")]);
        way(&mut store, 14, &[3, 4], &[("highway", "primary")]);
        let member = |id, role: &str| Member {
            kind: MemberKind::Way,
            id,
            role: role.to_owned(),
        };
        store.set_relation(
            1,
            Relation {
                members: vec![member(11, "from"), member(13, "via"), member(12, "to")],
                tags: vec![("type".to_owned(), "restriction".to_owned())],
            },
        );
        assert!(joined(&store));
    }

    #[test]
    fn a_way_tagged_inside_an_intersection_joins_its_ends() {
        let mut store = two_tees(60.0, &[("highway", "primary")], false);
        assert!(!joined(&store));
        // (Proposal:Junction=intersection: the stretch between the junctions, split off and tagged)
        way(&mut store, 10, &[1, 2], &[("highway", "primary")]);
        way(
            &mut store,
            13,
            &[2, 3],
            &[("highway", "primary"), ("junction", "intersection")],
        );
        way(&mut store, 14, &[3, 4], &[("highway", "primary")]);
        assert!(joined(&store));
    }

    #[test]
    fn a_small_roundabout_is_one_junction() {
        // a ring of four nodes 30 m across, each with an arm
        let mut s = Store::new();
        let ring = [(15.0, 0.0), (0.0, 15.0), (-15.0, 0.0), (0.0, -15.0)];
        for (i, (x, y)) in ring.iter().enumerate() {
            node(&mut s, i as Id + 1, *x, *y, &[]);
            node(&mut s, i as Id + 11, x * 8.0, y * 8.0, &[]);
            way(
                &mut s,
                i as Id + 21,
                &[i as Id + 1, i as Id + 11],
                &[("highway", "tertiary")],
            );
        }
        way(
            &mut s,
            30,
            &[1, 2, 3, 4, 1],
            &[("highway", "tertiary"), ("junction", "roundabout")],
        );
        let regions = Regions::solve(&s);
        assert_eq!(regions.of(3), Some(&[1, 2, 3, 4][..]));
        assert_eq!(regions.all().len(), 1);
    }

    #[test]
    fn widths_read_as_the_yardstick_reads_them() {
        let tags = |pairs: &[(&str, &str)]| -> Tags {
            pairs.iter().map(|(k, v)| ((*k).to_owned(), (*v).to_owned())).collect()
        };
        assert_eq!(width(&tags(&[("width", "7.5 m")])), 7.5);
        assert_eq!(width(&tags(&[("lanes", "3")])), 9.75);
        assert_eq!(width(&tags(&[("lanes", "2;3"), ("oneway", "yes")])), 3.25);
        assert_eq!(width(&tags(&[])), 6.5);
    }
}
