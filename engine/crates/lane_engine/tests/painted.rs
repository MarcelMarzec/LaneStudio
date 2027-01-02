//! What is painted on and beside a road from its tags: symbols, words, limits, works, managed roads, level crossings and
//! timed stretches, each on a small map built here.
use lane_engine::markings::{Fill, MarkingTiles, street_feature};
use lane_engine::roads::{RoadShape, Roads};
use lane_engine::store::{Member, MemberKind, Node, Relation, Store, Tags, Way};

fn tags(pairs: &[(&str, &str)]) -> Tags {
    pairs.iter().map(|(k, v)| ((*k).to_owned(), (*v).to_owned())).collect()
}

/// A map of nodes in metres round 51 N, and ways
struct Map(Store);

impl Map {
    fn new() -> Map {
        Map(Store::new())
    }

    fn node(&mut self, id: i64, x: f64, y: f64, t: &[(&str, &str)]) -> &mut Map {
        let north = 1.0 / 111_195.0;
        let (lon, lat) = (x * north / 51f64.to_radians().cos(), 51.0 + y * north);
        self.0.set_node(
            id,
            Node {
                lon,
                lat,
                tags: tags(t),
            },
        );
        self
    }

    fn way(&mut self, id: i64, nodes: &[i64], t: &[(&str, &str)]) -> &mut Map {
        let (nodes, tags) = (nodes.to_vec(), tags(t));
        self.0.set_way(id, Way { nodes, tags });
        self
    }

    /// the road through a node, and the way it starts with
    fn road(&mut self) -> RoadShape {
        let mut roads = Roads::new();
        let dirty = self.0.take_dirty();
        let changes = roads.update(&self.0, &dirty);
        assert_eq!(changes.added.len(), 1);
        roads.shape(changes.added[0]).unwrap().clone()
    }
}

/// a road of one way, 100 m east
fn straight(t: &[(&str, &str)]) -> RoadShape {
    let mut map = Map::new();
    map.node(1, 0.0, 0.0, &[]).node(2, 100.0, 0.0, &[]);
    map.way(10, &[1, 2], t);
    map.road()
}

/// how many of a road's marks have this colour (its fill, or its line's)
fn coloured(shape: &RoadShape, rgb: [u8; 3]) -> usize {
    let of = |c: [u8; 4]| c[..3] == rgb;
    let marks = shape.marks.iter();
    marks
        .filter(|m| m.fill.is_some_and(of) || m.line.is_some_and(|l| of(l.colour)))
        .count()
}

/// the pictures, words and limits painted on a road
fn painted(shape: &RoadShape) -> Vec<String> {
    let signs = shape.marks.iter().filter_map(|m| m.sign.as_ref());
    signs
        .map(|s| s.label.text.split('|').next().unwrap().to_owned())
        .collect()
}

#[test]
fn cycle_symbols_and_words_are_painted_where_the_tags_have_them() {
    let plain = straight(&[("highway", "secondary"), ("lanes", "2")]);
    assert!(plain.marks.is_empty(), "{:?}", plain.marks);
    // a symbol at 14 m, 54 m (the third would be past the end)
    let lane = straight(&[("highway", "secondary"), ("lanes", "2"), ("cycleway:left", "lane")]);
    assert_eq!(painted(&lane), ["maki-bicycle", "maki-bicycle"]);
    // sharrows, on the side they are tagged
    let shared = straight(&[
        ("highway", "secondary"),
        ("lanes", "2"),
        ("cycleway:left", "shared_lane"),
    ]);
    assert!(painted(&shared).len() >= 2 && painted(&shared).iter().all(|p| p == "lanes-sharrow"));
    // north of a road going east is its left
    assert!(shared.marks.iter().all(|m| m.points.iter().all(|p| p[1] > 0.0)));
    let bus = straight(&[
        ("highway", "secondary"),
        ("lanes", "2"),
        ("lanes:forward", "1"),
        ("lanes:backward", "1"),
        ("bus:lanes:forward", "designated"),
    ]);
    assert_eq!(painted(&bus)[0], "write:BUS LANE");
    let bay = straight(&[("highway", "secondary"), ("lanes", "2"), ("bus_bay", "left")]);
    assert_eq!(painted(&bay), ["write:BUS STOP"]);
    assert_eq!(coloured(&bay, [255, 204, 0]), 1, "its box");
}

#[test]
fn a_symbol_mapped_on_the_road_is_drawn_the_way_it_faces() {
    let at = |t: &[(&str, &str)]| {
        let mut map = Map::new();
        map.node(1, 0.0, 0.0, &[])
            .node(2, 50.0, 0.0, t)
            .node(3, 100.0, 0.0, &[]);
        map.way(10, &[1, 2, 3], &[("highway", "residential")]);
        map.road().marks
    };
    let walk = [("road_marking", "symbol"), ("symbol", "pedestrian")];
    let marks = at(&walk);
    assert_eq!(marks.len(), 1);
    // read along the way: east, a quarter turn from north
    let turned = |marks: &[lane_engine::crossings::Mark]| marks[0].sign.as_ref().unwrap().facing.unwrap().to_degrees();
    assert!((turned(&marks) - 90.0).abs() < 0.1);
    let back = at(&[walk[0], walk[1], ("direction", "backward")]);
    assert!((turned(&back) + 90.0).abs() < 0.1);
    assert!(at(&[walk[0], ("symbol", "bus")]).is_empty(), "a word, not a picture");
}

#[test]
fn a_limit_is_painted_where_it_changes() {
    let two = |a: &[(&str, &str)], b: &[(&str, &str)]| {
        let mut map = Map::new();
        map.node(1, 0.0, 0.0, &[])
            .node(2, 100.0, 0.0, &[])
            .node(3, 200.0, 0.0, &[]);
        let base = [("highway", "secondary"), ("lanes", "2")];
        map.way(10, &[1, 2], &[&base, a].concat());
        map.way(11, &[2, 3], &[&base, b].concat());
        map.road()
    };
    let same = two(&[("maxspeed", "30 mph")], &[("maxspeed", "30 mph")]);
    assert!(painted(&same).is_empty());
    // one each way, each 10 m into the stretch it is for
    let changes = two(&[("maxspeed", "30 mph")], &[("maxspeed", "40 mph")]);
    let mut limits = painted(&changes);
    limits.sort();
    assert_eq!(limits, ["roundel:30", "roundel:40"]);
    // into the national limit: its sign one way, the number the other
    let national = [("maxspeed", "60 mph"), ("maxspeed:type", "GB:nsl_single")];
    let out = two(&[("maxspeed", "30 mph")], &national);
    let mut limits = painted(&out);
    limits.sort();
    assert_eq!(limits, ["roundel:30", "roundel:national"]);
    // a limit untagged before says nothing of a change
    assert!(painted(&two(&[], &[("maxspeed", "40 mph")])).is_empty());
}

#[test]
fn works_and_managed_roads_look_their_part() {
    let built = straight(&[("highway", "construction"), ("construction", "secondary")]);
    assert_eq!(built.building, [true]);
    let kerb = built.paint[0].first().unwrap();
    assert!(kerb[0].dash.gap > 0.0 && kerb[0].colour[..3] == [255, 140, 26]);
    let open = straight(&[("highway", "secondary"), ("construction", "minor")]);
    assert_eq!(open.building, [false]);
    assert!(coloured(&open, [255, 106, 0]) > 10, "cones along both kerbs");
    let managed = |t: &[(&str, &str)]| {
        let base = [("highway", "motorway"), ("oneway", "yes"), ("lanes", "3")];
        let shape = straight(&[&base, t].concat());
        let words = shape.signs.iter().map(|(_, s)| s.label.text.clone());
        let board = words.filter(|w| w.contains("_lanes.labels.")).collect::<String>();
        (coloured(&shape, [111, 208, 255]), board)
    };
    assert_eq!(managed(&[]), (0, String::new()));
    assert_eq!(
        managed(&[("active_traffic_management", "yes"), ("shoulder", "no")]),
        (2, "{_lanes.labels.all_lanes_running}".to_owned())
    );
    assert_eq!(
        managed(&[("maxspeed:variable", "yes")]),
        (0, "{_lanes.labels.variable_speed}".to_owned())
    );
}

#[test]
fn areas_of_works_and_solar_panels_are_street_features() {
    let ring = || vec![(0.0, 51.0), (0.001, 51.0), (0.001, 51.001), (0.0, 51.0)];
    let draw = |t: &[(&str, &str)]| street_feature(&tags(t), ring(), None);
    let site = draw(&[("landuse", "construction")]).unwrap();
    assert!(site.ground.is_some() && site.under);
    assert_eq!(draw(&[("building", "construction")]).unwrap().fill, Fill::Grid);
    assert_eq!(draw(&[("construction:leisure", "park")]).unwrap().fill, Fill::Stripes);
    let solar = draw(&[("power", "generator"), ("generator:source", "solar")]).unwrap();
    assert!(solar.ground.is_some() && solar.fill == Fill::Grid);
    assert!(draw(&[("building", "yes")]).is_none());
    assert!(draw(&[("building", "yes"), ("construction:building", "yes")]).is_none());
}

#[test]
fn a_level_crossing_has_its_panels_barriers_and_boards() {
    let cross = |t: &[(&str, &str)], second: bool| {
        let node = [&[("railway", "level_crossing")], t].concat();
        let mut map = Map::new();
        map.node(1, -100.0, 0.0, &[]).node(2, 0.0, 0.0, &node);
        map.node(3, 100.0, 0.0, &[]);
        map.node(4, 0.0, -100.0, &[]).node(5, 0.0, 100.0, &[]);
        map.way(20, &[4, 2, 5], &[("railway", "rail")]);
        if second {
            map.node(6, 4.0, 0.0, &node);
            map.node(7, 4.0, -100.0, &[]).node(8, 4.0, 100.0, &[]);
            map.way(21, &[7, 6, 8], &[("railway", "rail")]);
            map.way(10, &[1, 2, 6, 3], &[("highway", "tertiary"), ("lanes", "2")]);
        } else {
            map.way(10, &[1, 2, 3], &[("highway", "tertiary"), ("lanes", "2")]);
        }
        map.road()
    };
    const RED: [u8; 3] = [210, 30, 40];
    let full = cross(&[("crossing:barrier", "full")], false);
    assert_eq!(coloured(&full, [70, 72, 76]), 1, "rubber panels");
    assert_eq!(coloured(&full, [205, 210, 218]), 2, "two rails");
    let booms = coloured(&full, RED);
    assert!(booms >= 6);
    // two tracks side by side: panels on both, one pair of barriers
    let double = cross(&[("crossing:barrier", "full")], true);
    assert_eq!(coloured(&double, [70, 72, 76]), 2);
    assert_eq!(coloured(&double, RED), booms);
    let open = cross(&[("crossing", "uncontrolled"), ("crossing:whistle", "yes")], false);
    let boards = open
        .signs
        .iter()
        .filter(|(_, s)| s.label.text.starts_with("lanes-whistle|"))
        .collect::<Vec<_>>();
    assert_eq!(boards.len(), 2);
    assert!(
        boards.iter().all(|(p, _)| ((p[1].abs()) - 40.0).abs() < 0.5),
        "{boards:?}"
    );
}

#[test]
fn a_timed_stretch_runs_between_its_cameras() {
    let mut map = Map::new();
    for (i, x) in [0.0, 100.0, 200.0, 300.0].into_iter().enumerate() {
        map.node(i as i64 + 1, x, 0.0, &[]);
    }
    map.way(10, &[1, 2, 3, 4], &[("highway", "trunk")]);
    let mut store = map.0;
    let mut tiles = MarkingTiles::new();
    let dirty = store.take_dirty();
    assert!(tiles.update(&store, &dirty).is_empty());
    let member = |id, role: &str| Member {
        kind: MemberKind::Node,
        id,
        role: role.to_owned(),
    };
    store.set_relation(
        30,
        Relation {
            members: vec![member(2, "from"), member(3, "to")],
            tags: tags(&[("type", "enforcement"), ("enforcement", "average_speed")]),
        },
    );
    let dirty = store.take_dirty();
    assert!(!tiles.update(&store, &dirty).is_empty());
    store.delete_relation(30);
    let dirty = store.take_dirty();
    assert!(!tiles.update(&store, &dirty).is_empty(), "gone again");
    assert!(tiles.update(&store, &[10]).is_empty());
}

/// a road's zigzags (the lines as thin as its zigzags are drawn), in its metres
fn zigzags(shape: &RoadShape) -> Vec<Vec<[f64; 2]>> {
    let zigs = shape
        .marks
        .iter()
        .filter(|m| m.line.is_some_and(|l| l.dash.width == -1.6));
    zigs.map(|m| m.points.clone()).collect()
}

/// how far a point is from a line
fn off(line: &[[f64; 2]], p: [f64; 2]) -> f64 {
    let to = |w: &[[f64; 2]]| {
        let d = [w[1][0] - w[0][0], w[1][1] - w[0][1]];
        let e = [p[0] - w[0][0], p[1] - w[0][1]];
        let t = ((e[0] * d[0] + e[1] * d[1]) / (d[0] * d[0] + d[1] * d[1]).max(1e-12)).clamp(0.0, 1.0);
        (e[0] - d[0] * t).hypot(e[1] - d[1] * t)
    };
    line.windows(2).map(to).fold(f64::INFINITY, f64::min)
}

const LIGHTS: &[(&str, &str)] = &[("highway", "crossing"), ("crossing", "traffic_signals")];

#[test]
fn zigzags_follow_the_road_round_a_bend() {
    // a crossing 8 m before a bend to the left, and another way on from the bend
    let mut map = Map::new();
    map.node(1, 0.0, 0.0, &[])
        .node(2, 40.0, 0.0, LIGHTS)
        .node(3, 48.0, 0.0, &[])
        .node(4, 56.0, 8.0, &[])
        .node(5, 58.0, 60.0, &[]);
    map.way(10, &[1, 2, 3, 4], &[("highway", "secondary"), ("lanes", "2")]);
    map.way(
        11,
        &[4, 5],
        &[("highway", "secondary"), ("lanes", "2"), ("maxspeed", "30 mph")],
    );
    let shape = map.road();
    let zigs = zigzags(&shape);
    // along each kerb and the line between the two directions, both ways from the crossing, eight marks each
    assert_eq!(zigs.len(), 6);
    assert!(zigs.iter().all(|z| z.len() == 9), "{zigs:?}");
    for (k, inset) in [(0, 0.3), (1, 0.0), (2, 0.3)] {
        let line: Vec<_> = shape.lanes.iter().flat_map(|l| l.edges[k].clone()).collect();
        let along = zigs.iter().filter(|z| {
            let far = z.iter().map(|p| off(&line, *p));
            far.clone().all(|d| d < inset + 0.2) && (inset == 0.0 || far.clone().all(|d| d > 0.1))
        });
        assert_eq!(along.count(), 2, "line {k}: {zigs:?}");
    }
    // and the line traffic waits at is square across the road where it is
    let waits = shape
        .marks
        .iter()
        .filter(|m| m.line.is_some_and(|l| l.dash.width == -3.0));
    assert_eq!(waits.count(), 2);
}

#[test]
fn zigzags_stop_at_a_junction_and_at_the_next_crossing() {
    let road = [("highway", "secondary"), ("lanes", "2")];
    // a crossroads 18 m after the crossing
    let mut map = Map::new();
    map.node(1, 0.0, 0.0, &[])
        .node(2, 42.0, 0.0, LIGHTS)
        .node(3, 60.0, 0.0, &[])
        .node(4, 120.0, 0.0, &[])
        .node(5, 60.0, 60.0, &[])
        .node(6, 60.0, -60.0, &[]);
    map.way(10, &[1, 2, 3], &road).way(11, &[3, 4], &road);
    map.way(12, &[5, 3, 6], &road);
    let mut roads = Roads::new();
    let dirty = map.0.take_dirty();
    let changes = roads.update(&map.0, &dirty);
    let shapes = changes.added.iter().filter_map(|id| roads.shape(*id));
    let shape = shapes.into_iter().find(|s| !zigzags(s).is_empty()).unwrap();
    let mouth = shape.lanes[0].edges[0].iter().map(|p| p[0]).fold(0.0, f64::max);
    let last = zigzags(shape).iter().flatten().map(|p| p[0]).fold(0.0, f64::max);
    assert!(mouth < 57.0 && last > 50.0 && last < mouth, "{last} of {mouth}");

    // two crossings 20 m apart: the stretch between them is marked once
    let mut map = Map::new();
    map.node(1, 0.0, 0.0, &[])
        .node(2, 40.0, 0.0, LIGHTS)
        .node(3, 60.0, 0.0, LIGHTS)
        .node(4, 100.0, 0.0, &[]);
    map.way(10, &[1, 2, 3, 4], &road);
    let zigs = zigzags(&map.road());
    let between = zigs.iter().filter(|z| z.iter().all(|p| p[0] > 40.0 && p[0] < 60.0));
    assert_eq!(between.count(), 3);
    assert_eq!(zigs.len(), 9);
}
