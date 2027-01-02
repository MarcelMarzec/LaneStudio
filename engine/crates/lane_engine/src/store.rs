//! The engine's copy of the map: nodes and ways by id, and which ways each node is in.

use crate::tags::profile::Profile;
use std::collections::{HashMap, HashSet};

use crate::geo::distance_m;
use crate::tags::lanes::DriveSide;

/// An OSM id as iD numbers it: positive for saved entities, negative for new ones. Nodes and ways are counted
/// apart, so a node and a way may share a number.
pub type Id = i64;

/// An entity's tags as key and value pairs, in the order they came
pub type Tags = Vec<(String, String)>;

#[derive(Clone, Debug, PartialEq)]
pub struct Node {
    /// longitude in degrees
    pub lon: f64,
    /// latitude in degrees
    pub lat: f64,
    pub tags: Tags,
}

/// What a relation member is
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum MemberKind {
    Node,
    Way,
    Relation,
}

/// A relation member: its kind, id and role
#[derive(Clone, Debug, PartialEq)]
pub struct Member {
    pub kind: MemberKind,
    pub id: Id,
    pub role: String,
}

/// A relation: its members in order, and its tags
#[derive(Clone, Debug, PartialEq)]
pub struct Relation {
    pub members: Vec<Member>,
    pub tags: Tags,
}

#[derive(Clone, Debug, PartialEq)]
pub struct Way {
    /// the ids of its nodes, in order; a closed way starts and ends with the same node
    pub nodes: Vec<Id>,
    pub tags: Tags,
}

/// Nodes and ways, kept up to date one change at a time. Every change marks the ways whose shape or tags it
/// touched, so what is built from them is rebuilt for those ways only.
#[derive(Debug, Default)]
pub struct Store {
    nodes: HashMap<Id, Node>,
    ways: HashMap<Id, Way>,
    relations: HashMap<Id, Relation>,
    /// the connectivity relations (`type=connectivity`) through each node, by their via node
    connects: HashMap<Id, Vec<Id>>,
    /// the direction signs (`type=destination_sign`) seen from each way, by their `from` ways
    signed: HashMap<Id, Vec<Id>>,
    /// the relations each way is a member of
    member_of: HashMap<Id, Vec<Id>>,
    /// where the traffic signals are, and every place one was put or taken from, in order
    signals: PointGrid,
    signal_changes: Vec<(f64, f64)>,
    /// the ways each node is in, whether or not the node itself is loaded
    node_ways: HashMap<Id, Vec<Id>>,
    /// ways changed (added, reshaped, retagged or deleted) since the last [`Store::take_dirty`]
    dirty: HashSet<Id>,
    /// nodes changed (added, moved, retagged or deleted) since the last [`Store::take_dirty_nodes`]
    dirty_nodes: HashSet<Id>,
    /// the ways in left-hand traffic (the page says which, from where they are); the rest keep right
    left: HashSet<Id>,
    /// the region profile of each way's country, as the page says where it is
    profiles: HashMap<Id, &'static Profile>,
    /// the time the map shows, for conditional values (plan step 5e); `None` shows every way as its base tags say
    time: Option<chrono::NaiveDateTime>,
    /// how many times its width every lane is drawn (the page's Lane width setting); `None` as tagged
    width_scale: Option<f64>,
}

/// Points filed in cells of [`PointGrid::CELL`] degrees, to find those near a place
#[derive(Debug, Default)]
pub(crate) struct PointGrid(HashMap<(i64, i64), Vec<(f64, f64)>>);

impl PointGrid {
    const CELL: f64 = 0.002;

    fn cell(p: (f64, f64)) -> (i64, i64) {
        ((p.0 / Self::CELL).floor() as i64, (p.1 / Self::CELL).floor() as i64)
    }

    pub(crate) fn add(&mut self, p: (f64, f64)) {
        self.0.entry(Self::cell(p)).or_default().push(p);
    }

    fn remove(&mut self, p: (f64, f64)) {
        let cell = Self::cell(p);
        if let Some(points) = self.0.get_mut(&cell) {
            if let Some(i) = points.iter().position(|q| *q == p) {
                points.swap_remove(i);
            }
            if points.is_empty() {
                self.0.remove(&cell);
            }
        }
    }

    /// Whether a point is within `reach` metres (reach well under a cell's size)
    pub(crate) fn near(&self, p: (f64, f64), reach: f64) -> bool {
        let (x, y) = Self::cell(p);
        (x - 1..=x + 1).any(|cx| {
            (y - 1..=y + 1).any(|cy| {
                self.0
                    .get(&(cx, cy))
                    .is_some_and(|points| points.iter().any(|q| distance_m(*q, p) <= reach))
            })
        })
    }
}

/// Where a node is, if it is a traffic signal
fn signal_at(node: &Node) -> Option<(f64, f64)> {
    let signal = node.tags.iter().any(|(k, v)| k == "highway" && v == "traffic_signals");
    signal.then_some((node.lon, node.lat))
}

/// The via nodes of a connectivity relation; none for another relation
fn connects_at(relation: &Relation) -> Vec<Id> {
    if !relation.tags.iter().any(|(k, v)| k == "type" && v == "connectivity") {
        return vec![];
    }
    let vias = relation
        .members
        .iter()
        .filter(|m| m.kind == MemberKind::Node && m.role == "via");
    vias.map(|m| m.id).collect()
}

/// The ways a direction sign is seen from; none for another relation
fn seen_from(relation: &Relation) -> Vec<Id> {
    if !relation
        .tags
        .iter()
        .any(|(k, v)| k == "type" && v == "destination_sign")
    {
        return vec![];
    }
    let from = relation
        .members
        .iter()
        .filter(|m| m.kind == MemberKind::Way && m.role == "from");
    from.map(|m| m.id).collect()
}

impl Store {
    pub fn new() -> Self {
        Self::default()
    }

    /// Forgets everything, as when iD's history is reset
    pub fn clear(&mut self) {
        let ways: Vec<Id> = self.ways.keys().copied().collect();
        self.dirty.extend(ways);
        let nodes: Vec<Id> = self.nodes.keys().copied().collect();
        self.dirty_nodes.extend(nodes);
        self.nodes.clear();
        self.ways.clear();
        self.relations.clear();
        self.connects.clear();
        self.signed.clear();
        self.member_of.clear();
        self.signals = PointGrid::default();
        self.node_ways.clear();
        self.left.clear();
        self.profiles.clear();
    }

    pub fn node(&self, id: Id) -> Option<&Node> {
        self.nodes.get(&id)
    }

    /// Every node, in no particular order
    pub fn nodes(&self) -> impl Iterator<Item = (Id, &Node)> {
        self.nodes.iter().map(|(id, node)| (*id, node))
    }

    /// Every way, in no particular order
    pub fn ways(&self) -> impl Iterator<Item = (Id, &Way)> {
        self.ways.iter().map(|(id, way)| (*id, way))
    }

    pub fn way(&self, id: Id) -> Option<&Way> {
        self.ways.get(&id)
    }

    /// Every relation, in no particular order
    pub fn relations(&self) -> impl Iterator<Item = (Id, &Relation)> {
        self.relations.iter().map(|(id, relation)| (*id, relation))
    }

    pub fn relation(&self, id: Id) -> Option<&Relation> {
        self.relations.get(&id)
    }

    /// Adds or replaces a relation; the ways and nodes it had or has as members are marked
    pub fn set_relation(&mut self, id: Id, relation: Relation) {
        if self.relations.get(&id) == Some(&relation) {
            return;
        }
        self.forget_places(id);
        for node in connects_at(&relation) {
            self.connects.entry(node).or_default().push(id);
        }
        for way in seen_from(&relation) {
            self.signed.entry(way).or_default().push(id);
        }
        for member in relation.members.iter().filter(|m| m.kind == MemberKind::Way) {
            let of = self.member_of.entry(member.id).or_default();
            if !of.contains(&id) {
                of.push(id);
            }
        }
        self.mark_members(id);
        self.relations.insert(id, relation);
        self.mark_members(id);
    }

    fn forget_places(&mut self, id: Id) {
        for node in self.relations.get(&id).map(connects_at).unwrap_or_default() {
            if let Some(ids) = self.connects.get_mut(&node) {
                ids.retain(|&r| r != id);
            }
        }
        for way in self.relations.get(&id).map(seen_from).unwrap_or_default() {
            if let Some(ids) = self.signed.get_mut(&way) {
                ids.retain(|&r| r != id);
            }
        }
        let members: Vec<Id> = self.relations.get(&id).map_or(vec![], |r| {
            let ways = r.members.iter().filter(|m| m.kind == MemberKind::Way);
            ways.map(|m| m.id).collect()
        });
        for way in members {
            if let Some(ids) = self.member_of.get_mut(&way) {
                ids.retain(|&r| r != id);
                if ids.is_empty() {
                    self.member_of.remove(&way);
                }
            }
        }
    }

    /// The relations a way is a member of, in no particular order
    pub fn relations_of(&self, way: Id) -> impl Iterator<Item = (Id, &Relation)> {
        let ids = self.member_of.get(&way).into_iter().flatten();
        ids.filter_map(|id| Some((*id, self.relations.get(id)?)))
    }

    /// Whether traffic signals are within `reach` metres of a place, on a road or off it (on a crossing's footway, say)
    pub(crate) fn signals_near(&self, p: (f64, f64), reach: f64) -> bool {
        self.signals.near(p, reach)
    }

    /// Every place a traffic signal was put or taken from, in order: what comes after those already seen is new
    pub(crate) fn signal_changes(&self) -> &[(f64, f64)] {
        &self.signal_changes
    }

    /// Files a node's traffic signals, in place of those it was before
    fn file_signal(&mut self, id: Id, now: Option<(f64, f64)>) {
        let was = self.nodes.get(&id).and_then(signal_at);
        if was == now {
            return;
        }
        if let Some(p) = was {
            self.signals.remove(p);
        }
        if let Some(p) = now {
            self.signals.add(p);
        }
        self.signal_changes.extend(was.into_iter().chain(now));
    }

    /// The direction signs seen from a way, in id order
    pub fn signs_from(&self, way: Id) -> Vec<Id> {
        let mut ids = self.signed.get(&way).cloned().unwrap_or_default();
        ids.sort_unstable();
        ids
    }

    /// The connectivity relations whose via node this is, in id order
    pub fn connectivity_at(&self, node: Id) -> Vec<Id> {
        let mut ids = self.connects.get(&node).cloned().unwrap_or_default();
        ids.sort_unstable();
        ids
    }

    /// Removes a relation; the ways it had as members are marked
    pub fn delete_relation(&mut self, id: Id) {
        self.mark_members(id);
        self.forget_places(id);
        self.relations.remove(&id);
    }

    fn mark_members(&mut self, id: Id) {
        if let Some(relation) = self.relations.get(&id) {
            let ways = relation
                .members
                .iter()
                .filter(|m| m.kind == MemberKind::Way)
                .map(|m| m.id);
            self.dirty
                .extend(ways.filter(|w| self.ways.contains_key(w)).collect::<Vec<_>>());
            // and its nodes (a destination sign's sign nodes are drawn from it)
            let nodes = relation
                .members
                .iter()
                .filter(|m| m.kind == MemberKind::Node)
                .map(|m| m.id);
            let nodes: Vec<Id> = nodes.filter(|n| self.nodes.contains_key(n)).collect();
            // (a stretch timed by average speed cameras is drawn along the way its nodes are on)
            if crate::works::is_timed(relation) {
                let ways = nodes.iter().filter_map(|n| self.node_ways.get(n)).flatten();
                self.dirty.extend(ways.copied());
            }
            self.dirty_nodes.extend(nodes);
        }
    }

    pub fn node_count(&self) -> usize {
        self.nodes.len()
    }

    pub fn way_count(&self) -> usize {
        self.ways.len()
    }

    /// The ways a node is in
    pub fn ways_of(&self, node: Id) -> &[Id] {
        self.node_ways.get(&node).map_or(&[], Vec::as_slice)
    }

    /// Adds or replaces a node. A node that moved or changed its tags marks the ways it is in.
    pub fn set_node(&mut self, id: Id, node: Node) {
        if self.nodes.get(&id) == Some(&node) {
            return;
        }
        self.file_signal(id, signal_at(&node));
        self.nodes.insert(id, node);
        self.dirty_nodes.insert(id);
        self.mark_ways_of(id);
    }

    /// Adds or replaces a way, and marks it if it changed
    pub fn set_way(&mut self, id: Id, way: Way) {
        match self.ways.get(&id) {
            Some(old) if *old == way => return,
            Some(old) if old.nodes == way.nodes => {}
            Some(_) => {
                self.unlink(id);
                self.link(id, &way.nodes);
            }
            None => self.link(id, &way.nodes),
        }
        self.ways.insert(id, way);
        self.dirty.insert(id);
    }

    /// Removes a node; the ways it was in are marked
    pub fn delete_node(&mut self, id: Id) {
        self.file_signal(id, None);
        if self.nodes.remove(&id).is_some() {
            self.dirty_nodes.insert(id);
            self.mark_ways_of(id);
        }
    }

    /// Removes a way; it is marked, so whatever was built from it is dropped
    pub fn delete_way(&mut self, id: Id) {
        if self.ways.contains_key(&id) {
            self.unlink(id);
            self.ways.remove(&id);
            self.left.remove(&id);
            self.profiles.remove(&id);
            self.dirty.insert(id);
        }
    }

    /// Says which side traffic keeps to on a way; a change marks it
    pub fn set_drive_side(&mut self, id: Id, side: DriveSide) {
        let changed = match side {
            DriveSide::Left => self.left.insert(id),
            DriveSide::Right => self.left.remove(&id),
        };
        if changed && self.ways.contains_key(&id) {
            self.dirty.insert(id);
        }
    }

    /// The side traffic keeps to on a way: the right unless the page said the left
    pub fn drive_side(&self, id: Id) -> DriveSide {
        // a way that says which side traffic keeps to (wiki: Key:driving_side, where it differs from the country's)
        let own = self.ways.get(&id).and_then(|w| {
            w.tags
                .iter()
                .find(|(k, _)| k == "driving_side")
                .map(|(_, v)| v.as_str())
        });
        match own {
            Some("left") => return DriveSide::Left,
            Some("right") => return DriveSide::Right,
            _ => {}
        }
        if self.left.contains(&id) {
            DriveSide::Left
        } else {
            DriveSide::Right
        }
    }

    /// Says which country a way is in (a two-letter code, or empty where none is known); a change marks it
    pub fn set_country(&mut self, id: Id, country: &str) {
        let profile = Profile::of(country);
        if self
            .profiles
            .insert(id, profile)
            .is_some_and(|p| std::ptr::eq(p, profile))
        {
            return;
        }
        if self.ways.contains_key(&id) {
            self.dirty.insert(id);
        }
    }

    /// The region profile a way is drawn with: its country's, the world default where its country has none, and
    /// Great Britain's for a way the page gave no country (as in the engine's own tests)
    #[inline(never)]
    pub fn profile(&self, id: Id) -> Option<&'static Profile> {
        Some(self.profiles.get(&id).copied().unwrap_or_else(|| Profile::of("GB")))
    }

    /// Sets the time the map shows; the ways with a conditional lane key are marked, as they may look different
    pub fn set_time(&mut self, time: Option<chrono::NaiveDateTime>) {
        if self.time == time {
            return;
        }
        self.time = time;
        let timed: Vec<Id> = self
            .ways
            .iter()
            .filter(|(_, w)| {
                w.tags
                    .iter()
                    .any(|(k, _)| k.contains(":lanes") && k.ends_with(":conditional"))
            })
            .map(|(id, _)| *id)
            .collect();
        self.dirty.extend(timed);
    }

    /// Sets how many times its width every lane is drawn (the page's Lane width setting); every road with lanes is marked,
    /// as it looks different
    pub fn set_width_scale(&mut self, scale: f64) {
        let scale = Some(scale).filter(|s| s.is_finite() && *s > 0.0 && *s != 1.0);
        if self.width_scale == scale {
            return;
        }
        self.width_scale = scale;
        let roads = self.ways.iter().filter(|(_, w)| crate::network::is_lane_road(w));
        let roads: Vec<Id> = roads.map(|(id, _)| *id).collect();
        self.dirty.extend(roads);
    }

    /// How many times its width every lane is drawn
    pub fn width_scale(&self) -> f64 {
        self.width_scale.unwrap_or(1.0)
    }

    /// The time the map shows
    pub fn time(&self) -> Option<chrono::NaiveDateTime> {
        self.time
    }

    /// The ways changed since the last call, in id order, deleted ones included
    pub fn take_dirty(&mut self) -> Vec<Id> {
        let mut ids: Vec<Id> = self.dirty.drain().collect();
        ids.sort_unstable();
        ids
    }

    /// The nodes changed since the last call, in id order, deleted ones included
    pub fn take_dirty_nodes(&mut self) -> Vec<Id> {
        let mut ids: Vec<Id> = self.dirty_nodes.drain().collect();
        ids.sort_unstable();
        ids
    }

    /// A way's length in metres along its loaded nodes, or `None` for a way that isn't loaded
    pub fn way_length_m(&self, id: Id) -> Option<f64> {
        let way = self.ways.get(&id)?;
        let points: Vec<(f64, f64)> = way
            .nodes
            .iter()
            .filter_map(|n| self.nodes.get(n))
            .map(|n| (n.lon, n.lat))
            .collect();
        Some(points.windows(2).map(|pair| distance_m(pair[0], pair[1])).sum())
    }

    fn mark_ways_of(&mut self, node: Id) {
        if let Some(ways) = self.node_ways.get(&node) {
            self.dirty.extend(ways.iter().copied());
        }
    }

    fn link(&mut self, way: Id, nodes: &[Id]) {
        for &node in nodes {
            let ways = self.node_ways.entry(node).or_default();
            if !ways.contains(&way) {
                ways.push(way);
            }
        }
    }

    fn unlink(&mut self, way: Id) {
        let Some(old) = self.ways.get(&way) else {
            return;
        };
        for node in &old.nodes {
            // (a node taken off a way may now be drawn as a point, or not at all)
            self.dirty_nodes.insert(*node);
            if let Some(ways) = self.node_ways.get_mut(node) {
                ways.retain(|&w| w != way);
                if ways.is_empty() {
                    self.node_ways.remove(node);
                }
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn node(lon: f64, lat: f64) -> Node {
        Node { lon, lat, tags: vec![] }
    }

    fn way(nodes: &[Id], highway: &str) -> Way {
        Way {
            nodes: nodes.to_vec(),
            tags: vec![("highway".into(), highway.into())],
        }
    }

    /// a road of two segments, each 0.001° of latitude (about 111 m)
    fn road() -> Store {
        let mut store = Store::new();
        store.set_node(1, node(0.0, 51.0));
        store.set_node(2, node(0.0, 51.001));
        store.set_node(3, node(0.0, 51.002));
        store.set_way(10, way(&[1, 2, 3], "primary"));
        store.take_dirty();
        store
    }

    #[test]
    fn a_relation_marks_its_member_ways() {
        let mut store = road();
        store.take_dirty();
        let member = |id| Member {
            kind: MemberKind::Way,
            id,
            role: "via".to_owned(),
        };
        store.set_relation(
            5,
            Relation {
                members: vec![member(10)],
                tags: vec![],
            },
        );
        assert_eq!(store.take_dirty(), vec![10]);
        store.set_relation(
            5,
            Relation {
                members: vec![member(10)],
                tags: vec![],
            },
        );
        assert!(store.take_dirty().is_empty());
        store.delete_relation(5);
        assert_eq!(store.take_dirty(), vec![10]);
        assert!(store.relation(5).is_none());
    }

    #[test]
    fn a_ways_country_picks_its_profile_and_a_change_marks_it() {
        let mut store = Store::new();
        store.set_way(
            10,
            Way {
                nodes: vec![1, 2],
                tags: vec![],
            },
        );
        store.take_dirty();
        // none said: Great Britain's, as the engine's own tests expect
        assert_eq!(store.profile(10).map(|p| p.country.as_str()), Some("GB"));
        store.set_country(10, "ZZ");
        assert_eq!(store.take_dirty(), vec![10]);
        assert_eq!(store.profile(10).map(|p| p.name.as_str()), Some("World default"));
        store.set_country(10, "ZZ");
        assert!(store.take_dirty().is_empty());
    }

    #[test]
    fn a_new_way_is_dirty_once() {
        let mut store = Store::new();
        store.set_way(10, way(&[1, 2], "primary"));
        assert_eq!(store.take_dirty(), vec![10]);
        assert!(store.take_dirty().is_empty());
    }

    #[test]
    fn moving_a_node_marks_its_ways_only() {
        let mut store = road();
        store.set_node(4, node(1.0, 51.0));
        store.set_node(5, node(1.0, 51.001));
        store.set_way(20, way(&[4, 5], "residential"));
        store.take_dirty();

        store.set_node(2, node(0.0005, 51.001));
        assert_eq!(store.take_dirty(), vec![10]);
    }

    #[test]
    fn the_same_node_again_marks_nothing() {
        let mut store = road();
        store.set_node(2, node(0.0, 51.001));
        store.set_way(10, way(&[1, 2, 3], "primary"));
        assert!(store.take_dirty().is_empty());
    }

    #[test]
    fn retagging_a_way_marks_it() {
        let mut store = road();
        store.set_way(10, way(&[1, 2, 3], "secondary"));
        assert_eq!(store.take_dirty(), vec![10]);
    }

    #[test]
    fn a_node_left_out_of_a_way_no_longer_marks_it() {
        let mut store = road();
        store.set_way(10, way(&[1, 3], "primary"));
        store.take_dirty();
        assert!(store.ways_of(2).is_empty());
        store.set_node(2, node(0.5, 51.5));
        assert!(store.take_dirty().is_empty());
    }

    #[test]
    fn a_closed_way_is_listed_once_at_its_first_node() {
        let mut store = road();
        store.set_way(30, way(&[1, 2, 3, 1], "service"));
        assert_eq!(store.ways_of(1), &[10, 30]);
    }

    #[test]
    fn deleting_marks_and_forgets() {
        let mut store = road();
        store.delete_node(3);
        assert_eq!(store.take_dirty(), vec![10]);
        store.delete_way(10);
        assert_eq!(store.take_dirty(), vec![10]);
        assert_eq!(store.way_count(), 0);
        assert!(store.ways_of(1).is_empty());
        assert_eq!(store.way_length_m(10), None);
    }

    #[test]
    fn clear_marks_every_way() {
        let mut store = road();
        store.clear();
        assert_eq!(store.take_dirty(), vec![10]);
        assert_eq!(store.node_count(), 0);
    }

    #[test]
    fn a_way_is_measured_along_its_loaded_nodes() {
        let store = road();
        let length = store.way_length_m(10).unwrap();
        assert!((length - 222.39).abs() < 0.1, "{length}");
    }
}
