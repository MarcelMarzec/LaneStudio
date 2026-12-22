//! Lanes across a join of two ways: as a connectivity relation there says, and what connecting them writes.
use lane_engine::connect::{LaneEnd, Plan, Want};
use lane_engine::fit::matching;
use lane_engine::graph::{self, Kind, LaneGraph};
use lane_engine::handles;
use lane_engine::movements::{self, Weights};
use lane_engine::regions::Regions;
use lane_engine::roads::Roads;
use lane_engine::store::{Member, MemberKind, Node, Relation, Store, Tags, Way};

fn tags(pairs: &[(&str, &str)]) -> Tags {
    pairs.iter().map(|(k, v)| ((*k).to_owned(), (*v).to_owned())).collect()
}

/// A road east: way 10 to node 1, then way 11
fn road(first: &[(&str, &str)], second: &[(&str, &str)]) -> Store {
    let mut s = Store::new();
    let m = 1.0 / 111_195.0;
    for (id, x) in [(2, -200.0), (1, 0.0), (3, 200.0)] {
        let (lon, lat, tags) = (x * m, 0.0, vec![]);
        s.set_node(id, Node { lon, lat, tags });
    }
    for (id, nodes, t) in [(10, vec![2, 1], first), (11, vec![1, 3], second)] {
        let tags = tags(&[&[("highway", "primary")], t].concat());
        s.set_way(id, Way { nodes, tags });
    }
    s
}

fn connectivity(s: &mut Store, id: i64, from: i64, to: i64, value: &str) {
    let member = |kind, id, role: &str| Member {
        kind,
        id,
        role: role.to_owned(),
    };
    let members = vec![
        member(MemberKind::Way, from, "from"),
        member(MemberKind::Node, 1, "via"),
        member(MemberKind::Way, to, "to"),
    ];
    let tags = tags(&[("type", "connectivity"), ("connectivity", value)]);
    s.set_relation(id, Relation { members, tags });
}

fn lay(store: &mut Store) -> Roads {
    let mut roads = Roads::new();
    let dirty = store.take_dirty();
    roads.update(store, &dirty);
    roads
}

fn lanes(store: &mut Store) -> LaneGraph {
    let roads = lay(store);
    let regions = Regions::solve(store);
    let junctions = movements::solve(store, &regions, &Weights::default());
    graph::build(store, &roads, &regions, &junctions)
}

/// The links across the join, as `way lane>way lane`
fn links(g: &LaneGraph) -> Vec<(String, Kind)> {
    let name = |i: usize| {
        let l = g.lanes[i];
        format!("{}{}{}", l.way, &l.lane.direction.as_str()[..1], l.lane.index + 1)
    };
    let across = g.links.iter().filter(|l| g.lanes[l.from].way != g.lanes[l.to].way);
    let mut out: Vec<_> = across
        .map(|l| (format!("{}>{}", name(l.from), name(l.to)), l.kind))
        .collect();
    out.sort_by(|a, b| a.0.cmp(&b.0));
    out
}

const TWO: &[(&str, &str)] = &[("oneway", "yes"), ("lanes", "2")];
const THREE: &[(&str, &str)] = &[("oneway", "yes"), ("lanes", "3")];

#[test]
fn a_relation_says_which_lanes_lead_into_which() {
    let mut s = road(TWO, THREE);
    // (a lane gained is taken to open on the right)
    let guessed = links(&lanes(&mut s));
    assert!(guessed.contains(&("10f2>11f2".into(), Kind::Along)), "{guessed:?}");
    // the relation says it opens in the middle
    connectivity(&mut s, 5, 10, 11, "1:1|2:(2),3");
    let said = [
        ("10f1>11f1", Kind::Along),
        ("10f2>11f2", Kind::Fork),
        ("10f2>11f3", Kind::Along),
    ];
    assert_eq!(links(&lanes(&mut s)), said.map(|(l, k)| (l.to_owned(), k)));
    // and the lanes are laid so: the first lane's right edge and the second's left go on either side of it
    let mut s = road(TWO, THREE);
    connectivity(&mut s, 5, 10, 11, "1:1|2:(2),3");
    let roads = lay(&mut s);
    let shape = roads.network.roads().find_map(|r| roads.shape(r.id)).unwrap();
    let pairs = matching(&shape.sections[0], &shape.sections[1]);
    assert_eq!(pairs, (vec![(0, 0), (1, 1), (1, 2), (2, 3)], true));
}

#[test]
fn a_relation_speaks_for_its_own_direction() {
    let first = &[("lanes", "4"), ("lanes:forward", "3"), ("lanes:backward", "1")];
    let second = &[("lanes", "3"), ("lanes:forward", "2"), ("lanes:backward", "1")];
    let mut s = road(first, second);
    connectivity(&mut s, 5, 10, 11, "2:1|3:2");
    let found = links(&lanes(&mut s));
    let names: Vec<&str> = found.iter().map(|l| l.0.as_str()).collect();
    assert_eq!(names, ["10f2>11f1", "10f3>11f2", "11b1>10b1"]);
    // (drawn the other way round, the way is the same road)
    let mut s = road(first, second);
    let way = s.way(11).unwrap().clone();
    let nodes = way.nodes.iter().rev().copied().collect();
    let turned = &[
        ("lanes", "3"),
        ("lanes:forward", "1"),
        ("lanes:backward", "2"),
        ("highway", "primary"),
    ];
    s.set_way(
        11,
        Way {
            nodes,
            tags: tags(turned),
        },
    );
    connectivity(&mut s, 5, 10, 11, "2:1|3:2");
    let found = links(&lanes(&mut s));
    let names: Vec<&str> = found.iter().map(|l| l.0.as_str()).collect();
    assert_eq!(names, ["10f2>11b1", "10f3>11b2", "11f1>10b1"]);
}

#[test]
fn connecting_lanes_where_two_ways_join_writes_a_relation() {
    let end = |way, lane| LaneEnd {
        way,
        node: 1,
        next: 0,
        lane,
    };
    let plan = |s: &mut Store, from, to, want| {
        let roads = lay(s);
        let joins = handles::joins(&roads, &|n| n == 1);
        joins[0].plan(end(10, from), end(11, to), want)
    };
    let written = |p: Plan| match p {
        Plan::Connectivity { relation, value, .. } => (relation, value),
        other => panic!("{other:?}"),
    };
    let new = || road(TWO, THREE);
    assert_eq!(plan(&mut new(), 0, 0, Some(Want::Lead)), Plan::Already);
    let p = plan(&mut new(), 0, 1, Some(Want::Change));
    assert_eq!(written(p), (None, "1:1,(2)|2:2,3".into()));
    let p = plan(&mut new(), 1, 2, None);
    assert_eq!(written(p), (None, "1:1|2:2".into()));
    let p = plan(&mut new(), 0, 0, Some(Want::Declare));
    assert_eq!(written(p), (None, "1:1|2:2,3".into()));
    assert_eq!(plan(&mut new(), 0, 2, None), Plan::Refused("not_connected"));
    // over the relation there is
    let mut s = new();
    connectivity(&mut s, 5, 10, 11, "2:3");
    let p = plan(&mut s, 0, 0, Some(Want::Lead));
    assert_eq!(written(p), (Some(5), "1:1|2:3".into()));
    let mut s = new();
    connectivity(&mut s, 5, 10, 11, "2:3");
    assert_eq!(plan(&mut s, 0, 0, Some(Want::Declare)), Plan::Already);
}

#[test]
fn a_join_is_given_as_a_junction_of_two_roads() {
    let mut s = road(TWO, THREE);
    connectivity(&mut s, 5, 10, 11, "1:1|2:2");
    let roads = lay(&mut s);
    let joins = handles::joins(&roads, &|_| true);
    assert_eq!(joins.len(), 1);
    let json = joins[0].json(&s, &roads).to_string();
    for part in [
        r#""in":["forward:0","forward:1"]"#,
        r#""leaving":["forward:0","forward:1","forward:2"]"#,
        r#""relations":[[0,1,5,"1:1|2:2,3"]]"#,
        r#""relation":5"#,
        r#""join":true"#,
    ] {
        assert!(json.contains(part), "{part} in {json}");
    }
}
