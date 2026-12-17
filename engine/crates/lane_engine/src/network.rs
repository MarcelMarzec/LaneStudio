//! Network: the engine's second stage. Lane roads (the `highway=*` values `core/roads.ts` lists) are chained into
//! roads from junction node to junction node: a road runs on through every node where it meets only the next way
//! along, whatever its tags, so a change of lanes along it becomes a lane section of one road (step 2c) rather than
//! a join between two. A node is a junction node where any other number of road ends meet: three or more (a
//! junction), one (a dead end), or a way crossing itself.
//!
//! The roads are rebuilt from every lane road after each batch, which is quick; each keeps its id while its ways
//! and nodes are unchanged, so what is built on a road (its reference line) is rebuilt only for the roads a batch
//! changed. Junction regions, which join several junction nodes into one junction, are [`crate::regions`].

use std::collections::{HashMap, HashSet};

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
#[derive(Debug, Default)]
pub struct Network {
    roads: HashMap<RoadId, Road>,
    /// each road by its pieces, so a road rebuilt the same keeps its id
    by_pieces: HashMap<Vec<Piece>, RoadId>,
    way_roads: HashMap<Id, Vec<RoadId>>,
    next_id: RoadId,
}

/// A piece of a way between two stops, before it is chained
struct Span {
    way: Id,
    from: usize,
    to: usize,
    start: Id,
    end: Id,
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

    /// Rebuilds the roads from the store; returns the roads that are new or gone since the last time (an edited
    /// road is both: gone under its old id, new under another), and the roads that kept their id but whose ways
    /// changed (`dirty`: their shape or tags may differ)
    pub fn update(&mut self, store: &Store, dirty: &[Id]) -> Changes {
        let built = chain(store);
        let dirty: HashSet<Id> = dirty.iter().copied().collect();
        let mut next: HashMap<RoadId, Road> = HashMap::with_capacity(built.len());
        let mut by_pieces = HashMap::with_capacity(built.len());
        let mut changes = Changes::default();
        for (nodes, pieces) in built {
            let id = match self.by_pieces.get(&pieces) {
                Some(&id) if !next.contains_key(&id) => {
                    if pieces.iter().any(|p| dirty.contains(&p.way)) {
                        changes.reshaped.push(id);
                    }
                    id
                }
                _ => {
                    self.next_id += 1;
                    changes.added.push(self.next_id);
                    self.next_id
                }
            };
            by_pieces.insert(pieces.clone(), id);
            next.insert(id, Road { id, nodes, pieces });
        }
        changes.removed = self.roads.keys().filter(|id| !next.contains_key(id)).copied().collect();
        self.way_roads.clear();
        for road in next.values() {
            for piece in &road.pieces {
                let list = self.way_roads.entry(piece.way).or_default();
                if !list.contains(&road.id) {
                    list.push(road.id);
                }
            }
        }
        self.roads = next;
        self.by_pieces = by_pieces;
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

/// Chains every lane road into roads, each as its nodes and pieces
fn chain(store: &Store) -> Vec<(Vec<Id>, Vec<Piece>)> {
    let mut lane_ways: Vec<(Id, &Way)> = store.ways().filter(|(_, w)| is_lane_road(w)).collect();
    // (ids in order, so the same data always chains the same way)
    lane_ways.sort_unstable_by_key(|(id, _)| *id);

    // a node's degree: the road ends meeting there, two for each time a way passes through
    let mut degree: HashMap<Id, u32> = HashMap::new();
    for (_, way) in &lane_ways {
        let last = way.nodes.len() - 1;
        for (i, n) in way.nodes.iter().enumerate() {
            *degree.entry(*n).or_default() += if i == 0 || i == last { 1 } else { 2 };
        }
    }
    let stop = |n: &Id| degree.get(n).copied().unwrap_or(0) != 2;

    // each way cut at its stops
    let mut spans: Vec<Span> = Vec::new();
    for (id, way) in &lane_ways {
        let last = way.nodes.len() - 1;
        let mut from = 0;
        for i in 1..=last {
            if i == last || stop(&way.nodes[i]) {
                spans.push(Span {
                    way: *id,
                    from,
                    to: i,
                    start: way.nodes[from],
                    end: way.nodes[i],
                });
                from = i;
            }
        }
    }

    // the spans ending at each node that isn't a stop: exactly two, which chain
    let mut at: HashMap<Id, Vec<usize>> = HashMap::new();
    for (i, span) in spans.iter().enumerate() {
        for n in [span.start, span.end] {
            if !stop(&n) {
                at.entry(n).or_default().push(i);
            }
        }
    }
    let other = |span: usize, node: Id| -> Option<usize> {
        let list = at.get(&node)?;
        // a span from a node back to itself (a closed way alone) is its own other end
        list.iter()
            .copied()
            .find(|&s| s != span)
            .or_else(|| (list.len() > 1).then_some(span))
    };

    let mut used = vec![false; spans.len()];
    let mut roads = Vec::new();
    for first in 0..spans.len() {
        if used[first] {
            continue;
        }
        // walk back from the span's start to the road's first span
        let mut start = first;
        let mut start_node = spans[first].start;
        let mut seen = HashSet::from([first]);
        while !stop(&start_node) {
            let Some(prev) = other(start, start_node) else { break };
            if !seen.insert(prev) || used[prev] {
                break;
            }
            start_node = if spans[prev].end == start_node {
                spans[prev].start
            } else {
                spans[prev].end
            };
            start = prev;
        }
        // then forward to its last, building it
        let mut pieces = Vec::new();
        let mut nodes = vec![start_node];
        let mut span = start;
        let mut node = start_node;
        loop {
            used[span] = true;
            let s = &spans[span];
            let reversed = s.start != node;
            let way = store.way(s.way).expect("a lane way");
            let (from, to) = (s.from, s.to);
            let run: Vec<Id> = if reversed {
                way.nodes[from..=to].iter().rev().copied().collect()
            } else {
                way.nodes[from..=to].to_vec()
            };
            nodes.extend_from_slice(&run[1..]);
            pieces.push(Piece {
                way: s.way,
                from,
                to,
                reversed,
            });
            node = *nodes.last().expect("a node");
            if stop(&node) {
                break;
            }
            match other(span, node) {
                Some(next) if !used[next] => span = next,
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
