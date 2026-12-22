//! Route lines cross no more than they have to on real streets: the bus, tram and train routes around Old Street in
//! London, Zürich's Central and Sheffield's centre, as OpenStreetMap had them on 22 December 2026
//! (`test/spec/lanes/fixtures/route_lines/`, © OpenStreetMap contributors, ODbL).

use lane_engine::route_lines::{Wanted, build, crossings};
use lane_engine::{Id, Member, MemberKind, Node, Relation, Store, Way};

/// The fixture: nodes (`n id "lon lat"`), ways (`w id nodes`) and routes (`r id "kind id role,…" "key=value;…"`)
fn town(name: &str) -> Store {
    let path = format!(
        "{}/../../../test/spec/lanes/fixtures/route_lines/{name}.tsv",
        env!("CARGO_MANIFEST_DIR")
    );
    let mut store = Store::new();
    for line in std::fs::read_to_string(path).unwrap().lines() {
        let fields: Vec<&str> = line.split('\t').collect();
        let id: Id = fields[1].parse().unwrap();
        let numbers = || fields[2].split(' ');
        match fields[0] {
            "n" => {
                let at: Vec<f64> = numbers().map(|n| n.parse().unwrap()).collect();
                store.set_node(
                    id,
                    Node {
                        lon: at[0],
                        lat: at[1],
                        tags: vec![],
                    },
                );
            }
            "w" => {
                let nodes = numbers().map(|n| n.parse().unwrap()).collect();
                store.set_way(id, Way { nodes, tags: vec![] });
            }
            _ => {
                let member = |text: &str| {
                    let mut parts = text.splitn(3, ' ');
                    let kind = if parts.next() == Some("w") {
                        MemberKind::Way
                    } else {
                        MemberKind::Node
                    };
                    let id = parts.next().unwrap().parse().unwrap();
                    Member {
                        kind,
                        id,
                        role: parts.next().unwrap_or("").into(),
                    }
                };
                let tags = fields[3].split(';').filter_map(|t| t.split_once('='));
                let relation = Relation {
                    members: fields[2].split(',').map(member).collect(),
                    tags: tags.map(|(k, v)| (k.into(), v.into())).collect(),
                };
                store.set_relation(id, relation);
            }
        }
    }
    store
}

fn wanted<'a>() -> Wanted<'a> {
    Wanted {
        grouped: vec!["bus", "trolleybus", "tram", "light_rail", "subway", "train", "ferry"],
        single: vec![],
        also: vec![],
    }
}

/// Every crossing drawn is one two lines need whatever the order; `spare` allows for lines that part and meet again in
/// a ring, which the count of what is needed can't see
fn no_needless_crossing(name: &str, spare: u32) {
    let store = town(name);
    let (drawn, needed) = crossings(&store, &wanted());
    assert!(
        drawn >= needed && drawn <= needed + spare,
        "{name}: {drawn} crossings, {needed} needed"
    );
}

#[test]
fn old_street_has_no_needless_crossing() {
    no_needless_crossing("london", 0);
}

#[test]
fn zurich_has_no_needless_crossing() {
    no_needless_crossing("zurich", 0);
}

#[test]
fn sheffield_has_no_needless_crossing() {
    no_needless_crossing("sheffield", 1);
}

#[test]
fn every_route_is_on_a_line_and_every_stretch_has_each_line_once() {
    for name in ["london", "zurich", "sheffield"] {
        let store = town(name);
        let built = build(&store, &wanted());
        let routes: usize = built.lines.iter().map(Vec::len).sum();
        assert_eq!(routes, store.relations().count(), "{name}");
        for segment in &built.segments {
            let mut lines: Vec<usize> = segment.lines.iter().map(|share| share.line).collect();
            lines.sort_unstable();
            lines.dedup();
            assert_eq!(lines.len(), segment.lines.len(), "{name}");
            assert!(segment.nodes.len() > 1 && !lines.is_empty(), "{name}");
        }
    }
}
