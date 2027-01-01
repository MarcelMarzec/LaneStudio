//! How power and telecom networks are drawn: lines by what they are tagged with, what holds them turned to them, and the
//! Layers pane's switches.
use lane_engine::fixtures::{Fixture, FixtureTiles};
use lane_engine::markings::{Marking, MarkingTiles};
use lane_engine::signs::{Face, SignTiles};
use lane_engine::store::{Id, Node, Store, Tags, Way};
use lane_engine::utilities::Hidden;

type Pairs<'a> = &'a [(&'a str, &'a str)];

const M: f64 = 1.0 / 111_194.926_644_558_74;
const HV: Pairs = &[("power", "line"), ("voltage", "400000"), ("cables", "6")];

fn tags(pairs: Pairs) -> Tags {
    pairs.iter().map(|(k, v)| ((*k).to_owned(), (*v).to_owned())).collect()
}

/// A way through points in metres (east, north) at the equator: nodes 1, 2…, the second with tags of its own
fn way(points: &[(f64, f64)], way: Pairs, second: Pairs) -> Store {
    let mut store = Store::new();
    let closed = points.len() > 2 && points.first() == points.last();
    let count = points.len() - usize::from(closed);
    for (k, (x, y)) in points.iter().take(count).enumerate() {
        store.set_node(
            k as Id + 1,
            Node {
                lon: x * M,
                lat: y * M,
                tags: tags(if k == 1 { second } else { &[] }),
            },
        );
    }
    let mut nodes: Vec<Id> = (1..=count as Id).collect();
    if closed {
        nodes.push(1);
    }
    store.set_way(1, Way { nodes, tags: tags(way) });
    store
}

fn fixtures(store: &Store, hidden: Hidden) -> Vec<Fixture> {
    let mut tiles = FixtureTiles::default();
    tiles.hidden = hidden;
    let nodes: Vec<Id> = store.nodes().map(|(id, _)| id).collect();
    tiles.update(store, &[1], &nodes);
    tiles.tiles().iter().flat_map(|t| tiles.in_tile(*t)).cloned().collect()
}

fn markings(store: &Store) -> Vec<Marking> {
    let mut tiles = MarkingTiles::new();
    tiles.update(store, &[1]);
    tiles.tiles().iter().flat_map(|t| tiles.in_tile(*t)).cloned().collect()
}

/// How far a fixture's shapes reach from its place, east or west and north or south
fn reach(f: &Fixture) -> (f64, f64) {
    let points = f.marks.iter().flat_map(|m| &m.points);
    points.fold((0.0, 0.0), |(x, y), p| {
        (f64::max(x, p[0].abs()), f64::max(y, p[1].abs()))
    })
}

const STRAIGHT: [(f64, f64); 3] = [(-200.0, 0.0), (0.0, 0.0), (200.0, 0.0)];

#[test]
fn a_tower_stands_across_its_line_with_arms_out_to_the_wires() {
    let store = way(&STRAIGHT, HV, &[("power", "tower"), ("design", "one-level")]);
    let drawn = fixtures(&store, Hidden::default());
    let tower = drawn.iter().find(|f| f.badge.is_some()).unwrap();
    let (along, across) = reach(tower);
    // the line runs east, so its arms run north and south, 9 m to the outermost of its 400 kV wires
    assert!(along < 6.0, "{along}");
    assert!((9.0..10.0).contains(&across), "{across}");
    // a badge beside it with its design from the ground, clear of the arms
    let (at, sign) = tower.badge.as_ref().unwrap();
    assert!(at[1].abs() > across);
    assert!(sign.label.text.starts_with("roentgen-power_tower_1_level"));
    assert_eq!(sign.node, Some(2));
}

#[test]
fn round_a_bend_the_arms_reach_further() {
    let bend = [(-200.0, 0.0), (0.0, 0.0), (0.0, 200.0)];
    let store = way(&bend, HV, &[("power", "tower")]);
    let drawn = fixtures(&store, Hidden::default());
    let tower = drawn.iter().find(|f| f.badge.is_some()).unwrap();
    // half way round a right angle, the outermost wires are √2 as far out
    let far = tower.marks.iter().flat_map(|m| &m.points);
    let far = far.map(|p| p[0].hypot(p[1])).fold(0.0, f64::max);
    assert!((12.7..13.6).contains(&far), "{far}");
}

#[test]
fn each_design_draws_its_arms() {
    let marks = |design: &str| {
        let store = way(&STRAIGHT, HV, &[("power", "tower"), ("design", design)]);
        let drawn = fixtures(&store, Hidden::default());
        drawn.iter().find(|f| f.badge.is_some()).unwrap().marks.len()
    };
    assert!(marks("one-level") < marks("two-level"));
    assert!(marks("two-level") < marks("three-level"));
    assert!(marks("guyed_h-frame") > marks("h-frame"));
    // (a value nobody documents is drawn as the usual one)
    assert_eq!(marks("one-level"), marks("something_else"));
}

#[test]
fn voltages_are_written_along_lines_and_sites() {
    let store = way(&STRAIGHT, &[("power", "line"), ("voltage", "400000;132000")], &[]);
    let words: Vec<String> = fixtures(&store, Hidden::default())
        .into_iter()
        .filter_map(|f| f.words.map(|(_, _, label)| label.text))
        .collect();
    assert_eq!(words, ["400 / 132 kV", "400 / 132 kV"]);
    let square = [(0.0, 0.0), (90.0, 0.0), (90.0, 60.0), (0.0, 60.0), (0.0, 0.0)];
    let site = way(&square, &[("power", "substation"), ("voltage", "132000;33000")], &[]);
    let drawn = fixtures(&site, Hidden::default());
    assert_eq!(drawn.len(), 1);
    assert_eq!(drawn[0].words.as_ref().unwrap().2.text, "132 / 33 kV");
}

#[test]
fn what_is_drawn_as_itself_gets_no_second_badge() {
    let store = way(&STRAIGHT, HV, &[("power", "pole")]);
    let mut signs = SignTiles::new();
    signs.update(&store, &[2]);
    assert!(signs.tiles().is_empty());
    // a telecom connection point has a picture, in place of the cabinet it is in
    let mut store = Store::new();
    store.set_node(
        7,
        Node {
            lon: 0.0,
            lat: 0.0,
            tags: tags(&[
                ("man_made", "street_cabinet"),
                ("utility", "telecom"),
                ("telecom", "connection_point"),
            ]),
        },
    );
    signs.update(&store, &[7]);
    let tile = signs.tiles()[0];
    let (_, sign, _) = signs.in_tile(tile)[0];
    assert_eq!(sign.face, Face::Picture);
    assert!(sign.label.text.starts_with("pinhead-utility_shutoff_with_cable"));
}

#[test]
fn the_layers_pane_hides_a_network() {
    let store = way(&STRAIGHT, HV, &[("power", "tower")]);
    let power = Hidden {
        power: true,
        telecom: false,
    };
    assert!(fixtures(&store, power).is_empty());
    assert!(
        !fixtures(
            &store,
            Hidden {
                telecom: true,
                power: false
            }
        )
        .is_empty()
    );
    let mut tiles = MarkingTiles::new();
    tiles.update(&store, &[1]);
    assert!(!tiles.tiles().is_empty());
    tiles.hidden = power;
    assert!(!tiles.update(&store, &[1]).is_empty());
    assert!(tiles.tiles().is_empty());
}

#[test]
fn masts_carry_what_they_are_tagged_with() {
    let marks = |more: Pairs| {
        let mut store = Store::new();
        store.set_node(
            1,
            Node {
                lon: 0.0,
                lat: 0.0,
                tags: tags(
                    &[
                        &[("man_made", "mast"), ("tower:type", "communication"), ("height", "60")][..],
                        more,
                    ]
                    .concat(),
                ),
            },
        );
        let mut tiles = FixtureTiles::default();
        tiles.update(&store, &[], &[1]);
        let tile = tiles.tiles()[0];
        tiles.in_tile(tile)[0].clone()
    };
    // guy wires run half as far out as the mast is tall
    let guyed = marks(&[("tower:construction", "guyed_tube")]);
    assert!((reach(&guyed).1 - 30.5).abs() < 0.1);
    assert!(reach(&marks(&[("communication:mobile_phone", "yes")])).0 < 3.0);
}

#[test]
fn a_line_is_drawn_over_everything_from_far_out() {
    let store = way(&STRAIGHT, HV, &[]);
    let drawn = markings(&store);
    assert!(drawn.iter().all(|m| !m.under && !m.detail_only && m.lines.len() == 6));
}
