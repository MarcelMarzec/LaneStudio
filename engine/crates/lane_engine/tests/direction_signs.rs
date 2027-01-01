//! Direction signs beside the roads whose destinations they say.
use lane_engine::roads::Roads;
use lane_engine::signs::Face;
use lane_engine::store::{Member, MemberKind, Node, Relation, Store, Tags, Way};

const M: f64 = 1.0 / 111_195.0;

fn tags(pairs: &[(&str, &str)]) -> Tags {
    pairs.iter().map(|(k, v)| ((*k).to_owned(), (*v).to_owned())).collect()
}

/// Ways 1 and 2, one after the other to the east at the equator (traffic keeps right), and 3 north from where they meet
fn store(first: &[(&str, &str)], second: &[(&str, &str)], third: Option<&[(&str, &str)]>) -> Store {
    let mut s = Store::new();
    for (id, x, y) in [(1, 0.0, 0.0), (2, 100.0, 0.0), (3, 200.0, 0.0), (4, 100.0, 100.0)] {
        let (lon, lat) = (x * M, y * M);
        s.set_node(id, Node { lon, lat, tags: vec![] });
    }
    for (id, nodes, t) in [
        (1, vec![1, 2], Some(first)),
        (2, vec![2, 3], Some(second)),
        (3, vec![2, 4], third),
    ] {
        if let Some(t) = t {
            let tags = tags(&[&[("highway", "trunk")], t].concat());
            s.set_way(id, Way { nodes, tags });
        }
    }
    s
}

/// Each direction sign's words, and where it stands in metres east and north
fn signs(store: &mut Store) -> Vec<(String, f64, f64)> {
    let mut roads = Roads::new();
    let dirty = store.take_dirty();
    roads.update(store, &dirty);
    let mut out = vec![];
    for shape in roads.ids().into_iter().filter_map(|id| roads.shape(id)) {
        for (at, sign) in shape.signs.iter().filter(|(_, s)| s.face == Face::Direction) {
            let (x, y) = (at[0] + shape.origin.0 / M, at[1] + shape.origin.1 / M);
            out.push((sign.label.text.clone(), x, y));
        }
    }
    out.sort_by(|a, b| a.1.total_cmp(&b.1));
    out
}

#[test]
fn a_roads_own_sign_stands_where_its_traffic_comes_onto_it_and_once() {
    let to = [("oneway", "yes"), ("lanes", "2"), ("destination", "Hull")];
    let found = signs(&mut store(&to, &to, None));
    assert_eq!(found.len(), 1, "{found:?}");
    let (words, x, y) = &found[0];
    assert!(
        words.starts_with("way|") && words.contains("destination=Hull"),
        "{words}"
    );
    // near its start, beyond the kerb on the right
    assert!(*x > 1.0 && *x < 20.0 && *y < -3.0, "{x} {y}");
}

#[test]
fn a_way_with_a_junction_part_way_along_has_its_signs_once() {
    let both = [
        ("oneway", "yes"),
        ("lanes", "2"),
        ("destination", "Hull"),
        ("destination:lanes", "Leeds|York"),
    ];
    let mut s = store(&both, &[], Some(&[("oneway", "yes")]));
    s.set_way(
        1,
        Way {
            nodes: vec![1, 2, 3],
            tags: tags(&[&[("highway", "trunk")], &both[..]].concat()),
        },
    );
    s.delete_way(2);
    let found = signs(&mut s);
    assert_eq!(found.len(), 2, "{found:?}");
    assert!(found[0].0.starts_with("way|") && found[0].1 < 20.0, "{found:?}");
    assert!(found[1].0.starts_with("lanes|") && found[1].1 > 160.0, "{found:?}");
}

#[test]
fn a_two_way_roads_signs_are_each_for_their_own_traffic() {
    let both = [
        ("lanes", "2"),
        ("destination:forward", "Hull"),
        ("destination:backward", "York"),
        // (says nothing of who sees it)
        ("destination:street", "High Street"),
    ];
    let found = signs(&mut store(&both, &[], None));
    assert_eq!(found.len(), 2, "{found:?}");
    assert!(found[0].0.contains("|forward|") && found[0].2 < 0.0);
    assert!(found[1].0.contains("|backward|") && found[1].2 > 0.0);
}

#[test]
fn the_lanes_signs_have_their_arrows_who_they_are_kept_for_and_the_roads_number() {
    let lanes = [
        ("oneway", "yes"),
        ("lanes", "3"),
        ("ref", "A45"),
        ("turn:lanes", "left;through||right"),
        ("bus:lanes", "||designated"),
        ("destination:lanes", "Hull|Hull|York"),
    ];
    let found = signs(&mut store(&lanes, &[], Some(&[])));
    let words = &found[0].0;
    assert!(
        words.contains("|3|left;through,,right|,,bus\u{1e}") && words.contains("\u{1e}ref=A45"),
        "{words}"
    );
}

#[test]
fn the_lanes_signs_stand_before_the_junction() {
    let lanes = [("oneway", "yes"), ("lanes", "2"), ("destination:lanes", "Hull|York")];
    let found = signs(&mut store(&lanes, &[], Some(&[])));
    assert_eq!(found.len(), 1);
    assert!(
        found[0].0.starts_with("lanes|") && found[0].0.contains("|2|,|,\u{1e}"),
        "{}",
        found[0].0
    );
    assert!(found[0].1 > 60.0, "{}", found[0].1);
}

#[test]
fn a_relation_with_no_sign_of_its_own_stands_on_the_road_it_is_seen_from() {
    let mut s = store(&[("oneway", "yes")], &[], Some(&[]));
    let member = |kind, id, role: &str| Member {
        kind,
        id,
        role: role.to_owned(),
    };
    let mut members = vec![
        member(MemberKind::Way, 1, "from"),
        member(MemberKind::Node, 2, "intersection"),
        member(MemberKind::Way, 3, "to"),
    ];
    let said = tags(&[("type", "destination_sign"), ("destination", "Hull")]);
    let relation = Relation {
        members: members.clone(),
        tags: said.clone(),
    };
    s.set_relation(7, relation);
    let found = signs(&mut s);
    assert_eq!(found.len(), 1);
    assert!(
        found[0].0.starts_with("relation|") && found[0].0.ends_with("\u{1f}r7"),
        "{}",
        found[0].0
    );
    // one at its own node is drawn there instead
    members.push(member(MemberKind::Node, 4, "sign"));
    s.set_relation(7, Relation { members, tags: said });
    let mut again = store(&[("oneway", "yes")], &[], Some(&[]));
    again.set_relation(7, s.relation(7).unwrap().clone());
    assert!(signs(&mut again).is_empty());
}
