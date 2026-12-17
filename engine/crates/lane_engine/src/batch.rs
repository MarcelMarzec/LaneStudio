//! A batch of changes from iD, as the worker hands it over: numbers in flat arrays and tags in one string, so a
//! batch crosses into WebAssembly in a few copies whatever its size. `modules/lanes/engine/encode.ts` writes it.
//!
//! - `nodes`: `id, lon, lat` for each node.
//! - `ways`: `id, n, node id × n` for each way.
//! - `node_tags`, `way_tags`: one part per node or way, in the same order, parts joined by U+0002; a part is
//!   `key U+0001 value U+0001 key U+0001 value …`, empty for no tags. OSM data can't hold these characters.
//! - `deleted_nodes`, `deleted_ways`: ids.
//! - Relations come apart, in [`decode_relations`]: `relations` is `id, n, (kind, member id) × n` for each, kind 0
//!   for a node, 1 a way, 2 a relation; `relation_tags` as for ways; `relation_roles` one part per relation, its
//!   members' roles joined by U+0001; `deleted_relations` ids.
//!
//! Ids are whole numbers in `f64`s, exact up to 2⁵³.

use std::fmt;

use crate::store::{Id, Member, MemberKind, Node, Relation, Store, Tags, Way};

const PAIR: char = '\u{1}';
const PART: char = '\u{2}';
const MAX_ID: f64 = 9_007_199_254_740_992.0; // 2^53

#[derive(Debug, Default, PartialEq)]
pub struct Batch {
    /// forget everything first (iD's history was reset or restored)
    pub reset: bool,
    pub nodes: Vec<(Id, Node)>,
    pub ways: Vec<(Id, Way)>,
    pub deleted_nodes: Vec<Id>,
    pub deleted_ways: Vec<Id>,
    pub relations: Vec<(Id, Relation)>,
    pub deleted_relations: Vec<Id>,
}

#[derive(Debug, PartialEq)]
pub enum DecodeError {
    /// `nodes` isn't a whole number of `id, lon, lat` triples
    NodeArray(usize),
    /// `ways` ends inside a way
    WayArray,
    /// a number that should be an id isn't a whole number in range
    Id(f64),
    /// a tags string has a different number of parts than there are entities
    TagCount { expected: usize, found: usize },
    /// a part of a tags string has a key without a value
    TagPair,
    /// `relations` ends inside a relation, or a member's kind isn't 0, 1 or 2
    RelationArray,
    /// a relation's roles don't match its members
    RoleCount,
}

impl fmt::Display for DecodeError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::NodeArray(len) => {
                write!(f, "node array of {len} numbers is not id, lon, lat triples")
            }
            Self::WayArray => write!(f, "way array ends inside a way"),
            Self::Id(value) => write!(f, "{value} is not an id"),
            Self::TagCount { expected, found } => {
                write!(f, "tags for {found} entities, expected {expected}")
            }
            Self::TagPair => write!(f, "a tag key without a value"),
            Self::RelationArray => write!(f, "relation array ends inside a relation or has a bad member kind"),
            Self::RoleCount => write!(f, "a relation's roles don't match its members"),
        }
    }
}

impl std::error::Error for DecodeError {}

fn id(value: f64) -> Result<Id, DecodeError> {
    if value.fract() == 0.0 && value.abs() <= MAX_ID {
        Ok(value as Id)
    } else {
        Err(DecodeError::Id(value))
    }
}

fn ids(values: &[f64]) -> Result<Vec<Id>, DecodeError> {
    values.iter().map(|&v| id(v)).collect()
}

/// Splits a tags string into one list of tags per entity
pub fn decode_tags(text: &str, expected: usize) -> Result<Vec<Tags>, DecodeError> {
    if expected == 0 {
        return if text.is_empty() {
            Ok(vec![])
        } else {
            Err(DecodeError::TagCount { expected, found: 1 })
        };
    }
    let parts: Vec<&str> = text.split(PART).collect();
    if parts.len() != expected {
        return Err(DecodeError::TagCount {
            expected,
            found: parts.len(),
        });
    }
    parts
        .into_iter()
        .map(|part| {
            if part.is_empty() {
                return Ok(vec![]);
            }
            let fields: Vec<&str> = part.split(PAIR).collect();
            if !fields.len().is_multiple_of(2) {
                return Err(DecodeError::TagPair);
            }
            Ok(fields
                .chunks(2)
                .map(|kv| (kv[0].to_owned(), kv[1].to_owned()))
                .collect())
        })
        .collect()
}

impl Batch {
    pub fn decode(
        reset: bool,
        nodes: &[f64],
        node_tags: &str,
        ways: &[f64],
        way_tags: &str,
        deleted_nodes: &[f64],
        deleted_ways: &[f64],
    ) -> Result<Self, DecodeError> {
        if !nodes.len().is_multiple_of(3) {
            return Err(DecodeError::NodeArray(nodes.len()));
        }
        let node_count = nodes.len() / 3;
        let mut node_tag_lists = decode_tags(node_tags, node_count)?.into_iter();
        let mut decoded_nodes = Vec::with_capacity(node_count);
        for triple in nodes.as_chunks::<3>().0 {
            let tags = node_tag_lists.next().unwrap_or_default();
            decoded_nodes.push((
                id(triple[0])?,
                Node {
                    lon: triple[1],
                    lat: triple[2],
                    tags,
                },
            ));
        }

        let mut decoded_ways = Vec::new();
        let mut i = 0;
        while i < ways.len() {
            let way_id = id(ways[i])?;
            let count = ways.get(i + 1).copied().ok_or(DecodeError::WayArray)?;
            if count < 0.0 || count.fract() != 0.0 {
                return Err(DecodeError::WayArray);
            }
            let start = i + 2;
            let end = start + count as usize;
            let refs = ways.get(start..end).ok_or(DecodeError::WayArray)?;
            decoded_ways.push((
                way_id,
                Way {
                    nodes: ids(refs)?,
                    tags: vec![],
                },
            ));
            i = end;
        }
        let way_tag_lists = decode_tags(way_tags, decoded_ways.len())?;
        for ((_, way), tags) in decoded_ways.iter_mut().zip(way_tag_lists) {
            way.tags = tags;
        }

        Ok(Self {
            reset,
            nodes: decoded_nodes,
            ways: decoded_ways,
            deleted_nodes: ids(deleted_nodes)?,
            deleted_ways: ids(deleted_ways)?,
            relations: vec![],
            deleted_relations: vec![],
        })
    }

    /// Adds relations to the batch, encoded as the module describes
    pub fn decode_relations(
        &mut self,
        relations: &[f64],
        tags: &str,
        roles: &str,
        deleted: &[f64],
    ) -> Result<(), DecodeError> {
        let mut decoded = Vec::new();
        let mut i = 0;
        while i < relations.len() {
            let relation_id = id(relations[i])?;
            let count = relations.get(i + 1).copied().ok_or(DecodeError::RelationArray)?;
            if count < 0.0 || count.fract() != 0.0 {
                return Err(DecodeError::RelationArray);
            }
            let start = i + 2;
            let end = start + 2 * count as usize;
            let pairs = relations.get(start..end).ok_or(DecodeError::RelationArray)?;
            let members = pairs
                .as_chunks::<2>()
                .0
                .iter()
                .map(|[kind, member]| {
                    let kind = match *kind as i64 {
                        0 if kind.fract() == 0.0 => MemberKind::Node,
                        1 if kind.fract() == 0.0 => MemberKind::Way,
                        2 if kind.fract() == 0.0 => MemberKind::Relation,
                        _ => return Err(DecodeError::RelationArray),
                    };
                    Ok(Member {
                        kind,
                        id: id(*member)?,
                        role: String::new(),
                    })
                })
                .collect::<Result<Vec<_>, _>>()?;
            decoded.push((relation_id, Relation { members, tags: vec![] }));
            i = end;
        }
        let tag_lists = decode_tags(tags, decoded.len())?;
        let role_parts: Vec<&str> = if decoded.is_empty() {
            vec![]
        } else {
            roles.split(PART).collect()
        };
        if role_parts.len() != decoded.len() {
            return Err(DecodeError::RoleCount);
        }
        for (((_, relation), tags), part) in decoded.iter_mut().zip(tag_lists).zip(role_parts) {
            relation.tags = tags;
            if relation.members.is_empty() {
                continue;
            }
            let parts: Vec<&str> = part.split(PAIR).collect();
            if parts.len() != relation.members.len() {
                return Err(DecodeError::RoleCount);
            }
            for (member, role) in relation.members.iter_mut().zip(parts) {
                role.clone_into(&mut member.role);
            }
        }
        self.relations = decoded;
        self.deleted_relations = ids(deleted)?;
        Ok(())
    }

    /// Applies the batch: a reset first, then nodes, ways, and deletions
    pub fn apply(self, store: &mut Store) {
        if self.reset {
            store.clear();
        }
        for (id, node) in self.nodes {
            store.set_node(id, node);
        }
        for (id, way) in self.ways {
            store.set_way(id, way);
        }
        for (id, relation) in self.relations {
            store.set_relation(id, relation);
        }
        for id in self.deleted_relations {
            store.delete_relation(id);
        }
        for id in self.deleted_ways {
            store.delete_way(id);
        }
        for id in self.deleted_nodes {
            store.delete_node(id);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn decodes_relations_with_their_roles() {
        let mut batch = Batch::default();
        batch
            .decode_relations(
                &[9.0, 3.0, 1.0, 10.0, 1.0, 11.0, 0.0, 5.0, 8.0, 0.0],
                "type\u{1}restriction\u{1}restriction\u{1}no_left_turn\u{2}type\u{1}route",
                "from\u{1}via\u{1}\u{2}",
                &[4.0],
            )
            .unwrap();
        let (id, relation) = &batch.relations[0];
        assert_eq!(*id, 9);
        let roles: Vec<&str> = relation.members.iter().map(|m| m.role.as_str()).collect();
        assert_eq!(roles, ["from", "via", ""]);
        assert_eq!(relation.members[2].kind, MemberKind::Node);
        assert_eq!(batch.relations[1].1.members.len(), 0);
        assert_eq!(batch.relations[1].1.tags, vec![("type".to_owned(), "route".to_owned())]);
        assert_eq!(batch.deleted_relations, vec![4]);
        let mut bad = Batch::default();
        assert_eq!(
            bad.decode_relations(&[9.0, 1.0, 3.0, 10.0], "", "", &[]),
            Err(DecodeError::RelationArray)
        );
    }

    #[test]
    fn decodes_nodes_ways_tags_and_deletions() {
        let batch = Batch::decode(
            false,
            &[1.0, -0.1, 51.5, -2.0, -0.2, 51.6],
            "highway\u{1}traffic_signals\u{2}",
            &[7.0, 2.0, 1.0, -2.0],
            "highway\u{1}primary\u{1}lanes\u{1}2",
            &[3.0],
            &[8.0],
        )
        .unwrap();
        assert_eq!(batch.nodes.len(), 2);
        assert_eq!(
            batch.nodes[0].1.tags,
            vec![("highway".into(), "traffic_signals".into())]
        );
        assert_eq!(batch.nodes[1].0, -2);
        assert!(batch.nodes[1].1.tags.is_empty());
        assert_eq!(batch.ways[0].0, 7);
        assert_eq!(batch.ways[0].1.nodes, vec![1, -2]);
        assert_eq!(batch.ways[0].1.tags.len(), 2);
        assert_eq!(batch.deleted_nodes, vec![3]);
        assert_eq!(batch.deleted_ways, vec![8]);
    }

    #[test]
    fn an_empty_batch_is_fine() {
        assert_eq!(
            Batch::decode(true, &[], "", &[], "", &[], &[]).unwrap(),
            Batch {
                reset: true,
                ..Batch::default()
            }
        );
    }

    #[test]
    fn refuses_broken_arrays() {
        assert_eq!(
            Batch::decode(false, &[1.0, 2.0], "", &[], "", &[], &[]),
            Err(DecodeError::NodeArray(2))
        );
        assert_eq!(
            Batch::decode(false, &[], "", &[7.0, 3.0, 1.0], "", &[], &[]),
            Err(DecodeError::WayArray)
        );
        assert_eq!(
            Batch::decode(false, &[1.5, 0.0, 0.0], "", &[], "", &[], &[]),
            Err(DecodeError::Id(1.5))
        );
        assert_eq!(
            Batch::decode(false, &[1.0, 0.0, 0.0], "a\u{2}b", &[], "", &[], &[]),
            Err(DecodeError::TagCount { expected: 1, found: 2 })
        );
        assert_eq!(decode_tags("highway", 1), Err(DecodeError::TagPair));
    }

    #[test]
    fn applies_in_order_and_marks_what_changed() {
        let mut store = Store::new();
        Batch::decode(
            false,
            &[1.0, 0.0, 51.0, 2.0, 0.0, 51.001],
            "\u{2}",
            &[10.0, 2.0, 1.0, 2.0],
            "",
            &[],
            &[],
        )
        .unwrap()
        .apply(&mut store);
        assert_eq!(store.take_dirty(), vec![10]);

        Batch::decode(false, &[2.0, 0.001, 51.001], "", &[], "", &[], &[])
            .unwrap()
            .apply(&mut store);
        assert_eq!(store.take_dirty(), vec![10]);

        Batch::decode(true, &[], "", &[], "", &[], &[])
            .unwrap()
            .apply(&mut store);
        assert_eq!((store.node_count(), store.way_count()), (0, 0));
    }
}
