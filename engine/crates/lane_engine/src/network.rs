//! Network: the engine's second stage. Lane roads (the `highway=*` values `core/roads.ts` lists) are chained into
//! roads from junction node to junction node: a road runs on through every node where it meets only the next way
//! along, whatever its tags, so a change of lanes along it becomes a lane section of one road (step 2c) rather than
//! a join between two. A node is a junction node where any other number of road ends meet: three or more (a
//! junction), one (a dead end), or a way crossing itself.
//!
//! Only the roads at the nodes of the ways a batch changed are chained again, however many are loaded; each keeps its id
//! while its ways and nodes are unchanged, so what is built on a road (its reference line) is rebuilt only for the roads
//! a batch changed. Junction regions, which join several junction nodes into one junction, are [`crate::regions`].

use std::collections::{HashMap, HashSet};

use crate::regions::{Arm, Arms};
use crate::store::{Id, Store, Way};
use crate::tags::lanes::built_highway;

/// `highway=*` values that carry motor traffic lanes (as `modules/lanes/core/roads.ts`'s `laneRoadHighways`)
pub const LANE_ROAD_HIGHWAYS: &[&str] = &[
    "motorway",
    "motorway_link",
    "trunk",
    "trunk_link",
    "primary",
    "primary_link",
    "secondary",
    "secondary_link",
    "tertiary",
    "tertiary_link",
    "unclassified",
    "residential",
    "living_street",
    "service",
    "road",
    "busway",
    "bus_guideway",
    "escape",
    "track",
    "emergency_bay",
];

pub type RoadId = u32;

/// Whether a way is a lane road: a road with lanes (being built counts), drawn as a line, with two nodes or more.
/// An area (`area=yes`) is not.
pub fn is_lane_road(way: &Way) -> bool {
    way.nodes.len() > 1
        && built_highway(&way.tags).is_some_and(|h| LANE_ROAD_HIGHWAYS.contains(&h))
        && !way.tags.iter().any(|(k, v)| k == "area" && v == "yes")
}

/// Part of a way in a road: its nodes from index `from` to index `to` (in the way's order), run backwards when
/// `reversed`
#[derive(Clone, Debug, PartialEq, Eq, Hash)]
pub struct Piece {
    pub way: Id,
    pub from: usize,
    pub to: usize,
    pub reversed: bool,
}

/// A road from one junction node to the next
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Road {
    pub id: RoadId,
    /// its nodes in order, ends included; a loop with no junction on it starts and ends at the same node
    pub nodes: Vec<Id>,
    pub pieces: Vec<Piece>,
}

impl Road {
    pub fn is_loop(&self) -> bool {
        self.nodes.len() > 2 && self.nodes.first() == self.nodes.last()
    }
}

/// The roads, kept up to date batch by batch
#[derive(Debug)]
pub struct Network {
    /// the lane roads' arms at each node, and the nodes of those the last batch changed, as they were and are
    arms: Arms,
    touched: HashSet<Id>,
    roads: HashMap<RoadId, Road>,
    /// each road by its pieces, so a road rebuilt the same keeps its id
    by_pieces: HashMap<Vec<Piece>, RoadId>,
    way_roads: HashMap<Id, Vec<RoadId>>,
    next_id: RoadId,
}

/// A piece of a way between two stops, before it is chained: its way, and the indexes of its ends in it
type Span = (Id, usize, usize);

impl Default for Network {
    fn default() -> Self {
        Self {
            arms: Arms::new(is_lane_road),
            touched: HashSet::new(),
            roads: HashMap::new(),
            by_pieces: HashMap::new(),
            way_roads: HashMap::new(),
            next_id: 0,
        }
    }
}

impl Network {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn road(&self, id: RoadId) -> Option<&Road> {
        self.roads.get(&id)
    }

    pub fn roads(&self) -> impl Iterator<Item = &Road> {
        self.roads.values()
    }

    pub fn road_count(&self) -> usize {
        self.roads.len()
    }

    /// The roads a way is part of
    pub fn roads_of(&self, way: Id) -> &[RoadId] {
        self.way_roads.get(&way).map_or(&[], Vec::as_slice)
    }

    /// The lane roads' arms at each node
    pub(crate) fn arms(&self) -> &HashMap<Id, Vec<Arm>> {
        self.arms.at()
    }

    /// The nodes of the lane roads the last batch changed, as they were and as they are
    pub(crate) fn touched(&self) -> &HashSet<Id> {
        &self.touched
    }

    /// Rebuilds the roads a batch changed (`dirty`: its ways; the first time, every road); returns the roads that are new
    /// or gone since the last time (an edited road is both: gone under its old id, new under another), and the roads that
    /// kept their id but whose ways changed (their shape or tags may differ)
    pub fn update(&mut self, store: &Store, dirty: &[Id]) -> Changes {
        self.touched = if self.arms.is_empty() {
            self.arms
                .update(store, &store.ways().map(|(id, _)| id).collect::<Vec<_>>())
        } else {
            self.arms.update(store, dirty)
        };
        // the ways of every road that may be another now: those at the nodes touched, and those chained to them
        let at_touched = self
            .touched
            .iter()
            .flat_map(|n| self.arms.at().get(n).into_iter().flatten());
        let mut ways: HashSet<Id> = at_touched.map(|arm| arm.way).collect();
        let before: HashSet<RoadId> = (ways.iter().chain(dirty))
            .flat_map(|way| self.roads_of(*way))
            .copied()
            .collect();
        let chained = before.iter().flat_map(|id| &self.roads[id].pieces).map(|p| p.way);
        ways.extend(chained.filter(|way| store.way(*way).is_some_and(is_lane_road)));
        let built = chain(store, self.arms.at(), ways);

        let dirty: HashSet<Id> = dirty.iter().copied().collect();
        let mut changes = Changes::default();
        let mut kept: HashSet<RoadId> = HashSet::new();
        for (nodes, pieces) in built {
            let id = match self.by_pieces.get(&pieces) {
                Some(&id) if kept.insert(id) => {
                    if pieces.iter().any(|p| dirty.contains(&p.way)) {
                        changes.reshaped.push(id);
                    }
                    id
                }
                _ => {
                    self.next_id += 1;
                    changes.added.push(self.next_id);
                    kept.insert(self.next_id);
                    for piece in &pieces {
                        let list = self.way_roads.entry(piece.way).or_default();
                        if !list.contains(&self.next_id) {
                            list.push(self.next_id);
                        }
                    }
                    self.by_pieces.insert(pieces.clone(), self.next_id);
                    self.next_id
                }
            };
            self.roads.insert(id, Road { id, nodes, pieces });
        }
        changes.removed = before.into_iter().filter(|id| !kept.contains(id)).collect();
        for id in &changes.removed {
            let Some(road) = self.roads.remove(id) else { continue };
            if self.by_pieces.get(&road.pieces) == Some(id) {
                self.by_pieces.remove(&road.pieces);
            }
            for piece in &road.pieces {
                if let Some(list) = self.way_roads.get_mut(&piece.way) {
                    list.retain(|r| r != id);
                    if list.is_empty() {
                        self.way_roads.remove(&piece.way);
                    }
                }
            }
        }
        changes.added.sort_unstable();
        changes.removed.sort_unstable();
        changes.reshaped.sort_unstable();
        changes
    }
}

/// What a rebuild changed
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct Changes {
    pub added: Vec<RoadId>,
    pub removed: Vec<RoadId>,
    /// roads kept whose ways were edited
    pub reshaped: Vec<RoadId>,
}

/// Chains lane roads into roads, each as its nodes and pieces: every road any of these ways is part of
fn chain(store: &Store, arms: &HashMap<Id, Vec<Arm>>, ways: HashSet<Id>) -> Vec<(Vec<Id>, Vec<Piece>)> {
    // a node where any number of road ends but two meet (a way passing through has two of them)
    let stop = |n: &Id| arms.get(n).map_or(0, Vec::len) != 2;
    let nodes_of = |way: Id| &store.way(way).expect("a lane way").nodes;

    // each way cut at its stops (in id order, so the same data always chains the same way)
    let mut ways: Vec<Id> = ways.into_iter().collect();
    ways.sort_unstable();
    let mut spans: Vec<Span> = Vec::new();
    for &id in &ways {
        let nodes = nodes_of(id);
        let mut from = 0;
        for to in 1..nodes.len() {
            if to + 1 == nodes.len() || stop(&nodes[to]) {
                spans.push((id, from, to));
                from = to;
            }
        }
    }

    // the span an arm is the start or end of
    let span_of = |arm: &Arm| -> Span {
        let nodes = nodes_of(arm.way);
        let cut = |i: usize| i == 0 || i + 1 == nodes.len() || stop(&nodes[i]);
        if arm.forward {
            let to = (arm.at + 1..nodes.len()).find(|&i| cut(i)).unwrap_or(arm.at);
            (arm.way, arm.at, to)
        } else {
            let from = (0..arm.at).rev().find(|&i| cut(i)).unwrap_or(arm.at);
            (arm.way, from, arm.at)
        }
    };
    // the other of the two spans ending at a node that isn't a stop
    let other = |span: Span, node: Id| -> Option<Span> {
        let here: Vec<Span> = arms.get(&node)?.iter().map(span_of).collect();
        // (a span from a node back to itself, a closed way alone, is its own other end)
        here.iter()
            .copied()
            .find(|s| *s != span)
            .or_else(|| (here.len() > 1).then_some(span))
    };
    let ends = |span: Span| (nodes_of(span.0)[span.1], nodes_of(span.0)[span.2]);

    let mut used: HashSet<Span> = HashSet::new();
    let mut roads = Vec::new();
    for &first in &spans {
        if used.contains(&first) {
            continue;
        }
        // walk back from the span's start to the road's first span
        let mut start = first;
        let mut start_node = ends(first).0;
        let mut seen = HashSet::from([first]);
        while !stop(&start_node) {
            let Some(prev) = other(start, start_node) else { break };
            if !seen.insert(prev) || used.contains(&prev) {
                break;
            }
            let (from, to) = ends(prev);
            start_node = if to == start_node { from } else { to };
            start = prev;
        }
        // then forward to its last, building it
        let mut pieces = Vec::new();
        let mut nodes = vec![start_node];
        let mut span = start;
        let mut node = start_node;
        loop {
            used.insert(span);
            let (way, from, to) = span;
            let reversed = ends(span).0 != node;
            let run = &nodes_of(way)[from..=to];
            if reversed {
                nodes.extend(run.iter().rev().skip(1));
            } else {
                nodes.extend(&run[1..]);
            }
            pieces.push(Piece {
                way,
                from,
                to,
                reversed,
            });
            node = *nodes.last().expect("a node");
            if stop(&node) {
                break;
            }
            match other(span, node) {
                Some(next) if !used.contains(&next) => span = next,
                _ => break,
            }
        }
        roads.push((nodes, pieces));
    }
    roads
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::store::Node;

    fn store(ways: &[(Id, &[Id], &str)]) -> Store {
        let mut store = Store::new();
        for (id, nodes, highway) in ways {
            for n in *nodes {
                store.set_node(
                    *n,
                    Node {
                        lon: *n as f64 * 0.001,
                        lat: 51.0,
                        tags: vec![],
                    },
                );
            }
            let tags = vec![("highway".to_owned(), (*highway).to_owned())];
            store.set_way(
                *id,
                Way {
                    nodes: nodes.to_vec(),
                    tags,
                },
            );
        }
        store
    }

    fn roads(network: &Network) -> Vec<Vec<Id>> {
        let mut r: Vec<Vec<Id>> = network.roads().map(|r| r.nodes.clone()).collect();
        r.sort();
        r
    }

    #[test]
    fn ways_meeting_end_to_end_are_one_road() {
        // 1-2-3 and 3-4 (drawn the other way: 4-3) chain into 1…4
        let s = store(&[(10, &[1, 2, 3], "primary"), (11, &[4, 3], "primary")]);
        let mut n = Network::new();
        n.update(&s, &[]);
        assert_eq!(roads(&n), [vec![1, 2, 3, 4]]);
        let road = n.roads().next().unwrap();
        assert_eq!(
            road.pieces[1],
            Piece {
                way: 11,
                from: 0,
                to: 1,
                reversed: true
            }
        );
    }

    #[test]
    fn a_junction_node_ends_roads() {
        // a crossroads at 3: four roads; a footway doesn't count
        let s = store(&[
            (10, &[1, 2, 3, 4, 5], "primary"),
            (11, &[6, 3, 7], "residential"),
            (12, &[8, 2], "footway"),
        ]);
        let mut n = Network::new();
        n.update(&s, &[]);
        assert_eq!(roads(&n), [vec![1, 2, 3], vec![3, 4, 5], vec![3, 7], vec![6, 3]]);
        assert_eq!(n.road_count(), 4);
        assert!(n.roads().all(|r| r.nodes.contains(&3)));
    }

    #[test]
    fn a_ring_with_no_junction_is_a_loop() {
        let s = store(&[(10, &[1, 2, 3, 1], "primary")]);
        let mut n = Network::new();
        n.update(&s, &[]);
        let road = n.roads().next().unwrap();
        assert!(road.is_loop());
        assert_eq!(road.nodes, [1, 2, 3, 1]);
    }

    #[test]
    fn a_roads_id_is_kept_until_its_ways_change() {
        let mut s = store(&[
            (10, &[1, 2, 3], "primary"),
            (11, &[3, 4], "primary"),
            (12, &[5, 6], "primary"),
        ]);
        let mut n = Network::new();
        let first = n.update(&s, &[]);
        assert_eq!(first.added.len(), 2);
        // a new road at 3 makes it a junction: the first road splits in two, the other is untouched
        s.set_node(
            7,
            Node {
                lon: 0.0,
                lat: 51.0,
                tags: vec![],
            },
        );
        s.set_way(
            13,
            Way {
                nodes: vec![3, 7],
                tags: vec![("highway".into(), "service".into())],
            },
        );
        let changes = n.update(&s, &[13]);
        assert_eq!((changes.added.len(), changes.removed.len()), (3, 1));
        assert!(n.road(first.added[1]).is_some() || n.road(first.added[0]).is_some());
        // retagging way 12 keeps its road, marked reshaped
        let id = n.roads_of(12)[0];
        let changes = n.update(&s, &[12]);
        assert_eq!(changes.reshaped, [id]);
        assert!(changes.added.is_empty());
    }
}
