//! How roads are laid where they change: lanes gained beside `placement`, roads carried on past a junction, and roads
//! in mapped carriageway areas.
use lane_engine::roads::{RoadShape, Roads};
use lane_engine::store::{Id, Member, MemberKind, Node, Relation, Store, Tags, Way};

type Pairs<'a> = &'a [(&'a str, &'a str)];
type Spot = (f64, f64);

const M: f64 = 1.0 / 111_194.926_644_558_74;
const ONE_WAY_2: Pairs = &[("highway", "trunk"), ("oneway", "yes"), ("lanes", "2")];
const ONE_WAY_3: Pairs = &[("highway", "trunk"), ("oneway", "yes"), ("lanes", "3")];
const TWO_WAY: Pairs = &[("highway", "secondary"), ("lanes", "2")];

fn tags(pairs: Pairs) -> Tags {
    pairs.iter().map(|(k, v)| ((*k).to_owned(), (*v).to_owned())).collect()
}

fn with<'a>(pairs: Pairs<'a>, more: Pairs<'a>) -> Vec<(&'a str, &'a str)> {
    [pairs, more].concat()
}

/// Ways through points in metres (east, north) at the equator; a point used twice is one node. Way `10 + k` is the
/// `k`th; the first point of a ring is its last too.
fn draw(ways: &[(&[Spot], Pairs)]) -> Store {
    let mut s = Store::new();
    let mut at: Vec<Spot> = vec![];
    for (k, (points, t)) in ways.iter().enumerate() {
        let mut nodes = vec![];
        for p in *points {
            let i = at.iter().position(|q| q == p).unwrap_or_else(|| {
                at.push(*p);
                at.len() - 1
            });
            let id = i as Id + 1;
            let (lon, lat, tags) = (p.0 * M, p.1 * M, vec![]);
            s.set_node(id, Node { lon, lat, tags });
            nodes.push(id);
        }
        s.set_way(10_000 + k as Id, Way { nodes, tags: tags(t) });
    }
    s
}

fn lay(store: &mut Store) -> Roads {
    let mut roads = Roads::new();
    let dirty = store.take_dirty();
    roads.update(store, &dirty);
    roads
}

/// The shape a way is drawn in, and which of its sections it is
fn shape_of(roads: &Roads, way: Id) -> (&RoadShape, usize) {
    let id = roads.network.roads_of(way)[0];
    let shape = roads.shape(id).unwrap();
    (shape, shape.sections.iter().position(|s| s.way == way).unwrap())
}

/// A way's outer lane edges in metres on the map, left then right along the road
fn kerbs(roads: &Roads, way: Id) -> [Vec<Spot>; 2] {
    let (shape, k) = shape_of(roads, way);
    let edges = &shape.lanes[k].edges;
    [edges.first().unwrap(), edges.last().unwrap()].map(|e| {
        let metres = |p: (f64, f64)| (p.0 / M, p.1 / M);
        e.iter().map(|p| metres(shape.lon_lat(*p))).collect()
    })
}

/// How far north a line running east is at `x`
fn north(line: &[Spot], x: f64) -> f64 {
    let w = line
        .windows(2)
        .find(|w| w[0].0.min(w[1].0) - 1e-6 <= x && x <= w[0].0.max(w[1].0) + 1e-6);
    let [a, b] = w.unwrap_or_else(|| panic!("nothing at {x}: {line:?}")) else {
        unreachable!()
    };
    a.1 + (b.1 - a.1) * if b.0 == a.0 { 0.0 } else { (x - a.0) / (b.0 - a.0) }
}

/// The steepest a line is, as metres across for each along
fn steepest(line: &[Spot]) -> f64 {
    let slope = |w: &[Spot]| (w[1].1 - w[0].1).abs() / (w[1].0 - w[0].0).abs().max(1e-6);
    line.windows(2).filter(|w| w[0] != w[1]).map(slope).fold(0.0, f64::max)
}

#[test]
fn a_lane_gained_beside_placement_opens_gradually() {
    // (the second lane carries on where it was: `placement` holds the way on the first one's right edge)
    let placed = with(ONE_WAY_3, &[("placement", "right_of:1")]);
    let mut s = draw(&[
        (&[(-90.0, 0.0), (-30.0, 0.0)], ONE_WAY_2),
        (&[(-30.0, 0.0), (30.0, 0.0)], &placed),
        (&[(30.0, 0.0), (90.0, 0.0)], ONE_WAY_2),
    ]);
    let roads = lay(&mut s);
    let [mut left, mut right] = [vec![], vec![]];
    for way in 10_000..10_003 {
        let [l, r] = kerbs(&roads, way);
        left.extend(l);
        right.extend(r);
    }
    assert!(steepest(&left) < 0.01, "{left:?}");
    assert!(steepest(&right) < 0.25, "{right:?}");
    // and it is a whole lane wide between
    assert!(north(&right, 0.0) < north(&right, -60.0) - 3.0, "{right:?}");
}

#[test]
fn a_transition_leaves_and_arrives_along_the_roads_it_joins() {
    let far_right = with(ONE_WAY_3, &[("placement", "middle_of:3")]);
    let across = with(ONE_WAY_3, &[("placement", "transition")]);
    let far_left = with(ONE_WAY_3, &[("placement", "middle_of:1")]);
    let mut s = draw(&[
        (&[(-90.0, 0.0), (-30.0, 0.0)], &far_right),
        (&[(-30.0, 0.0), (30.0, 0.0)], &across),
        (&[(30.0, 0.0), (90.0, 0.0)], &far_left),
    ]);
    let roads = lay(&mut s);
    let [left, _] = kerbs(&roads, 10_001);
    let moved = |a: f64, b: f64| (north(&left, a) - north(&left, b)).abs();
    assert!(moved(-30.0, 30.0) > 6.0, "{left:?}");
    assert!(moved(-30.0, -26.0) < 0.15 && moved(26.0, 30.0) < 0.15, "{left:?}");
}

#[test]
fn a_road_carries_on_past_a_side_road_where_placement_lays_it() {
    let offset = with(TWO_WAY, &[("placement:forward", "right_of:1")]);
    let mut s = draw(&[
        (&[(-90.0, 0.0), (0.0, 0.0)], &offset),
        (&[(0.0, 0.0), (90.0, 0.0)], TWO_WAY),
        (&[(0.0, 0.0), (0.0, -40.0)], TWO_WAY),
    ]);
    let roads = lay(&mut s);
    let ([before, _], [after, _]) = (kerbs(&roads, 10_000), kerbs(&roads, 10_001));
    let step = (north(&before, -20.0) - after[0].1).abs();
    assert!(step < 0.8, "{step}: {after:?}");
    assert!(steepest(&after) < 0.25, "{after:?}");
    // by its far end it is back on its way
    assert!((north(&after, 80.0) - 3.5).abs() < 0.6, "{after:?}");
}

#[test]
fn a_name_goes_where_the_lanes_are() {
    let offset = with(TWO_WAY, &[("placement:forward", "right_of:1")]);
    let mut s = draw(&[
        (&[(0.0, 0.0), (100.0, 0.0)], &offset),
        (&[(0.0, 50.0), (100.0, 50.0)], TWO_WAY),
    ]);
    let roads = lay(&mut s);
    assert_eq!(roads.name_line(10_001), None);
    let line = roads.name_line(10_000).unwrap();
    let [left, right] = kerbs(&roads, 10_000);
    let middle = (north(&left, 50.0) + north(&right, 50.0)) / 2.0;
    assert!(middle.abs() > 1.5);
    assert!(line.iter().all(|p| (p.1 / M - middle).abs() < 0.05), "{line:?}");
}

/// A ring with its first point again at its end
fn ring(points: &[Spot]) -> Vec<Spot> {
    points.iter().chain(points.first()).copied().collect()
}

const AREA: Pairs = &[("area:highway", "secondary")];

#[test]
fn a_road_follows_its_area_as_one_corner_of_it_moves() {
    let bulge = ring(&[
        (10.0, -3.5),
        (90.0, -3.5),
        (90.0, 3.5),
        (58.0, 3.5),
        (50.0, 8.0),
        (42.0, 3.5),
        (10.0, 3.5),
    ]);
    for more in [&[][..], &[("placement:forward", "right_of:1")]] {
        let road = with(TWO_WAY, more);
        let mut s = draw(&[(&[(0.0, 0.0), (100.0, 0.0)], &road), (&bulge, AREA)]);
        let roads = lay(&mut s);
        let [left, right] = kerbs(&roads, 10_000);
        for (x, y) in [(20.0, 3.5), (46.0, 5.75), (50.0, 8.0), (54.0, 5.75), (80.0, 3.5)] {
            let at = north(&left, x);
            assert!((at - y).abs() < 0.7, "{more:?} at {x}: {at}, not {y}");
        }
        assert!((north(&right, 50.0) + 3.5).abs() < 0.05, "{more:?} {right:?}");
    }
}

#[test]
fn an_area_two_roads_share_is_neithers_outline() {
    let both = ring(&[(10.0, -3.5), (90.0, -3.5), (90.0, 11.0), (10.0, 11.0)]);
    let mut s = draw(&[
        (&[(0.0, 0.0), (100.0, 0.0)], TWO_WAY),
        (&[(0.0, 7.5), (100.0, 7.5)], TWO_WAY),
        (&both, AREA),
    ]);
    let mut roads = lay(&mut s);
    assert!(north(&kerbs(&roads, 10_000)[0], 50.0) < 4.0);
    // and with the other road gone it is the first one's
    s.delete_way(10_001);
    let dirty = s.take_dirty();
    roads.update(&s, &dirty);
    let left = north(&kerbs(&roads, 10_000)[0], 50.0);
    assert!((left - 11.0).abs() < 0.05, "{left}");
}

#[test]
fn a_road_passes_an_island_in_a_multipolygon_on_both_sides() {
    let outer = ring(&[(5.0, -6.0), (95.0, -6.0), (95.0, 6.0), (5.0, 6.0)]);
    let hole = ring(&[(40.0, -1.5), (60.0, -1.5), (60.0, 1.5), (40.0, 1.5)]);
    let mut s = draw(&[(&[(0.0, 0.0), (100.0, 0.0)], TWO_WAY), (&outer, &[]), (&hole, &[])]);
    let member = |id, role: &str| Member {
        kind: MemberKind::Way,
        id,
        role: role.into(),
    };
    let relation = Relation {
        members: vec![member(10_001, "outer"), member(10_002, "inner")],
        tags: tags(&with(AREA, &[("type", "multipolygon")])),
    };
    let plain = lay(&mut s);
    let marks = plain.shape(plain.network.roads_of(10_000)[0]).unwrap().marks.len();
    s.set_relation(1, relation);
    let roads = lay(&mut {
        // (every way again, with the relation)
        for id in 10_000..10_003 {
            let way = s.way(id).unwrap().clone();
            s.set_way(id, way);
        }
        s
    });
    let [left, right] = kerbs(&roads, 10_000);
    for x in [20.0, 50.0, 80.0] {
        assert!((north(&left, x) - 6.0).abs() < 0.05 && (north(&right, x) + 6.0).abs() < 0.05);
    }
    // the island is drawn over it
    let (shape, _) = shape_of(&roads, 10_000);
    assert_eq!(shape.marks.len(), marks + 1);
}

/// A lane that merges closes on its own side, whichever way the road is looked along
#[test]
fn a_lane_closes_into_the_one_it_merges_into() {
    let one: Pairs = &[("highway", "motorway_link"), ("oneway", "yes"), ("lanes", "1")];
    let two = &with(
        ONE_WAY_2,
        &[("placement", "middle_of:1"), ("turn:lanes", "none|merge_to_left")],
    );
    let (wide, on): (&[Spot], &[Spot]) = (&[(0.0, 0.0), (0.0, 100.0)], &[(0.0, 100.0), (0.0, 300.0)]);
    for ways in [[(wide, two as Pairs), (on, one)], [(on, one), (wide, two as Pairs)]] {
        let roads = lay(&mut draw(&ways));
        let way = 10_000 + ways.iter().position(|w| w.0 == wide).unwrap() as Id;
        let [left, right] = kerbs(&roads, way);
        let end = |line: &[Spot]| line.last().unwrap().0;
        assert!((end(&left) + 1.825).abs() < 0.05, "{left:?}");
        assert!((end(&right) - 1.825).abs() < 0.05, "{right:?}");
    }
}
