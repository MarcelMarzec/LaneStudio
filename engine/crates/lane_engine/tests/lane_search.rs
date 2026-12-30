//! Routes from A to B found lane by lane, on small maps built here: restrictions over several roads, the lane each turn
//! is made from, turning back round a roundabout, and how the line is drawn.
use lane_engine::graph::{self, Kind, LaneGraph};
use lane_engine::lane_route::LaneLines;
use lane_engine::lane_search::{Found, between, route};
use lane_engine::movements::{self, Weights};
use lane_engine::regions::Regions;
use lane_engine::roads::Roads;
use lane_engine::route::{Graph, Mode};
use lane_engine::store::{Member, MemberKind, Node, Relation, Store, Tags, Way};

const M: f64 = 1.0 / 111_195.0;

fn tags(pairs: &[(&str, &str)]) -> Tags {
    pairs.iter().map(|(k, v)| ((*k).to_owned(), (*v).to_owned())).collect()
}

/// A way: its id, nodes and tags
type Road<'a> = (i64, &'a [i64], &'a [(&'a str, &'a str)]);

/// The lanes a route drives, each as its way and place, and its line in metres
type Driven = (Vec<(i64, usize)>, Vec<(f64, f64)>);

/// Nodes in metres and ways, on a map of their own (traffic keeps right)
fn map(nodes: &[(i64, f64, f64)], ways: &[Road]) -> Store {
    let mut s = Store::new();
    for &(id, x, y) in nodes {
        let (lon, lat) = (x * M, y * M);
        s.set_node(id, Node { lon, lat, tags: vec![] });
    }
    for &(id, nodes, t) in ways {
        let nodes = nodes.to_vec();
        s.set_way(id, Way { nodes, tags: tags(t) });
    }
    s
}

struct World {
    store: Store,
    roads: Roads,
    regions: Regions,
    lanes: LaneGraph,
}

fn solve(mut store: Store) -> World {
    let mut roads = Roads::new();
    let dirty = store.take_dirty();
    roads.update(&store, &dirty);
    let regions = Regions::solve(&store);
    let junctions = movements::solve(&store, &regions, &Weights::default());
    let mut lanes = graph::build(&store, &roads, &regions, &junctions);
    lanes.lead_on(&store, &regions, &Weights::default());
    World {
        store,
        roads,
        regions,
        lanes,
    }
}

impl World {
    fn lines(&self) -> LaneLines<'_> {
        LaneLines {
            store: &self.store,
            roads: &self.roads,
            lanes: &self.lanes,
            across: &|_, _| None,
        }
    }

    /// The route from one place to another, in metres
    fn between(&self, from: (f64, f64), to: (f64, f64)) -> Option<Found> {
        let g = Graph::build(&self.store, Mode::CAR);
        let at = |p: (f64, f64)| (p.0 * M, p.1 * M);
        between(&self.lines(), &self.regions, &g, at(from), at(to))
    }

    /// The lanes it drives, each as its way and place, and its line in metres
    fn driven(&self, found: &Found, from: (f64, f64), to: (f64, f64)) -> Driven {
        let lane = |&l: &usize| (self.lanes.lanes[l].way, self.lanes.lanes[l].lane.index);
        let at = |p: (f64, f64)| Some((p.0 * M, p.1 * M));
        let line = self
            .lines()
            .drawn_from(&found.lanes.lanes, &found.lanes.links, at(from), at(to));
        (
            found.lanes.lanes.iter().map(lane).collect(),
            line.iter().map(|p| (p.0 / M, p.1 / M)).collect(),
        )
    }
}

/// The sharpest corner of a line, in degrees
fn sharpest(line: &[(f64, f64)]) -> f64 {
    let turn = |w: &[(f64, f64)]| {
        let (a, b) = ((w[1].0 - w[0].0, w[1].1 - w[0].1), (w[2].0 - w[1].0, w[2].1 - w[1].1));
        (a.0 * b.1 - a.1 * b.0).atan2(a.0 * b.0 + a.1 * b.1).to_degrees().abs()
    };
    line.windows(3).map(turn).fold(0.0, f64::max)
}

const ONE_WAY: &[(&str, &str)] = &[("highway", "secondary"), ("lanes", "2"), ("oneway", "yes")];
const TWO_WAY: &[(&str, &str)] = &[("highway", "secondary"), ("lanes", "2")];

/// A road east (10, 11, 12) crossed at 100 m and 200 m by roads north (21, 22), joined at their far ends (23)
fn ladder() -> Store {
    map(
        &[
            (1, 0.0, 0.0),
            (2, 100.0, 0.0),
            (3, 200.0, 0.0),
            (4, 300.0, 0.0),
            (5, 200.0, 100.0),
            (6, 300.0, 100.0),
        ],
        &[
            (10, &[1, 2], TWO_WAY),
            (11, &[2, 3], TWO_WAY),
            (12, &[3, 4], TWO_WAY),
            (13, &[3, 5], TWO_WAY),
            (14, &[5, 6], TWO_WAY),
            (15, &[6, 4], TWO_WAY),
            (16, &[2, 5], TWO_WAY),
        ],
    )
}

#[test]
fn a_restriction_over_several_roads_holds_to_its_end() {
    let (from, to) = ((50.0, 0.0), (200.0, 60.0));
    let ways = |w: &World| {
        let found = w.between(from, to).unwrap();
        w.driven(&found, from, to).0.iter().map(|l| l.0).collect::<Vec<_>>()
    };
    assert_eq!(ways(&solve(ladder())), [10, 11, 13]);
    // from 10 along 11 there is no turn into 13: the route finds another way, whichever lane it is in
    let mut store = ladder();
    let way = |id, role: &str| Member {
        kind: MemberKind::Way,
        id,
        role: role.to_owned(),
    };
    store.set_relation(
        90,
        Relation {
            members: vec![way(10, "from"), way(11, "via"), way(13, "to")],
            tags: tags(&[("type", "restriction"), ("restriction", "no_left_turn")]),
        },
    );
    assert_eq!(ways(&solve(store)), [10, 16, 13]);
}

/// A road of two lanes east, each for its own turn at the junction 300 m on: left (north, 11) and right (south, 13)
fn fork() -> World {
    let arrows = [ONE_WAY, &[("turn:lanes", "left|right")]].concat();
    solve(map(
        &[(1, 0.0, 0.0), (2, 300.0, 0.0), (3, 300.0, 100.0), (4, 300.0, -100.0)],
        &[(10, &[1, 2], &arrows), (11, &[2, 3], ONE_WAY), (13, &[2, 4], ONE_WAY)],
    ))
}

#[test]
fn a_turn_is_made_from_its_lane_after_one_smooth_change() {
    let w = fork();
    // from the left lane to the road on the right
    let (from, to) = ((40.0, 1.75), (300.0, -60.0));
    let found = w.between(from, to).unwrap();
    let (lanes, line) = w.driven(&found, from, to);
    assert_eq!(lanes[..2], [(10, 0), (10, 1)], "{lanes:?}");
    assert_eq!(found.lanes.links.iter().filter(|k| **k == Kind::Change).count(), 1);
    // it starts at A, moves over within 100 m and never swings back
    let along: Vec<&(f64, f64)> = line.iter().filter(|p| p.0 < 280.0).collect();
    assert!((along[0].0 - 40.0).abs() < 1.0, "{:?}", along[0]);
    assert!(along.windows(2).all(|p| p[1].1 <= p[0].1 + 1e-6), "{along:?}");
    let settled = along.iter().find(|p| p.1 < -1.0).unwrap();
    assert!(settled.0 < 140.0, "{settled:?}");
    let change: Vec<(f64, f64)> = along.into_iter().copied().collect();
    assert!(sharpest(&change) < 10.0, "{}°", sharpest(&change));
}

#[test]
fn a_route_stays_in_its_lane_where_that_leads_on() {
    let w = fork();
    let found = w.between((40.0, 1.75), (300.0, 60.0)).unwrap();
    assert!(!found.lanes.links.contains(&Kind::Change));
}

#[test]
fn a_dual_carriageway_turns_back_round_the_roundabout() {
    // a ring 40 m across, driven anticlockwise; a dual carriageway from the west and a road east
    let ring = [ONE_WAY, &[("junction", "roundabout")]].concat();
    let (r, side) = (20.0, 7.0_f64);
    let at = |x: f64, y: f64| (x, y);
    let west = (r * r - side * side).sqrt();
    let points = [
        (1, at(-west, -side)),
        (2, at(0.0, -r)),
        (3, at(r, 0.0)),
        (4, at(0.0, r)),
        (5, at(-west, side)),
        (6, at(-200.0, -side)),
        (7, at(-200.0, side)),
        (8, at(200.0, 0.0)),
    ];
    let nodes: Vec<(i64, f64, f64)> = points.iter().map(|&(n, p)| (n, p.0, p.1)).collect();
    let w = solve(map(
        &nodes,
        &[
            (31, &[1, 2, 3], &ring),
            (32, &[3, 4, 5], &ring),
            (33, &[5, 1], &ring),
            (41, &[6, 1], ONE_WAY),
            (42, &[5, 7], ONE_WAY),
            (43, &[3, 8], TWO_WAY),
        ],
    ));
    let (from, to) = ((-150.0, -side), (-150.0, side));
    let found = w.between(from, to).unwrap();
    let (lanes, line) = w.driven(&found, from, to);
    assert!(lanes.iter().all(|l| l.0 == 41 || l.0 == 42), "{lanes:?}");
    // the line goes round the island, not over it
    assert!(line.iter().any(|p| p.0 > 10.0), "{line:?}");
    assert!(line.iter().all(|p| p.0.hypot(p.1) > 10.0), "{line:?}");
}

#[test]
fn a_two_way_road_leads_into_one_shared_lane_and_out_of_it() {
    let one: &[(&str, &str)] = &[("highway", "secondary"), ("lanes", "1")];
    let w = solve(map(
        &[(1, 0.0, 0.0), (2, 100.0, 0.0), (3, 200.0, 0.0), (4, 300.0, 0.0)],
        &[(10, &[1, 2], TWO_WAY), (11, &[2, 3], one), (12, &[3, 4], TWO_WAY)],
    ));
    for (from, to) in [((20.0, 0.0), (280.0, 0.0)), ((280.0, 0.0), (20.0, 0.0))] {
        let found = w.between(from, to).unwrap();
        assert!((found.route.metres - 260.0).abs() < 1.0, "{found:?}");
    }
}

#[test]
fn on_foot_the_roads_say_the_way() {
    let w = solve(map(
        &[(1, 0.0, 0.0), (2, 100.0, 0.0), (3, 200.0, 0.0)],
        &[(10, &[1, 2], TWO_WAY), (11, &[2, 3], &[("highway", "footway")])],
    ));
    let g = Graph::build(&w.store, Mode::FOOT);
    let (on_foot, _) = route(&w.lines(), &w.regions, &g, (20.0 * M, 0.0), (180.0 * M, 0.0)).unwrap();
    assert_eq!(on_foot.arcs.len(), 2);
}
