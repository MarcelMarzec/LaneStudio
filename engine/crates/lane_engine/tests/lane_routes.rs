//! Where a lane leads, on small maps built here: the routes on from it, what is closed to it, and what leads into it.
use lane_engine::graph::{self, LaneGraph, LaneId};
use lane_engine::lane_routes::{End, Routes, from_lane};
use lane_engine::movements::{self, Weights};
use lane_engine::regions::Regions;
use lane_engine::roads::Roads;
use lane_engine::route::{Graph, Mode};
use lane_engine::store::{Member, MemberKind, Node, Relation, Store, Tags, Way};
use lane_engine::tags::lanes::{Direction, LaneRef};

fn tags(pairs: &[(&str, &str)]) -> Tags {
    pairs.iter().map(|(k, v)| ((*k).to_owned(), (*v).to_owned())).collect()
}

/// A crossroads at node 1 with arms 200 m long: west (way 10, driven in, two lanes), north (11), east (12), south (13)
fn crossroads(west: &[(&str, &str)]) -> Store {
    let mut s = Store::new();
    let m = 1.0 / 111_195.0;
    for (id, x, y) in [
        (1, 0.0, 0.0),
        (2, -200.0, 0.0),
        (3, 0.0, 200.0),
        (4, 200.0, 0.0),
        (5, 0.0, -200.0),
    ] {
        let (lon, lat) = (x * m, y * m);
        s.set_node(id, Node { lon, lat, tags: vec![] });
    }
    let base = [("highway", "secondary"), ("lanes", "2"), ("oneway", "yes")];
    let mut way = |id, nodes: &[i64], t: &[(&str, &str)]| {
        let nodes = nodes.to_vec();
        s.set_way(id, Way { nodes, tags: tags(t) });
    };
    way(10, &[2, 1], &[&base, west].concat());
    way(11, &[1, 3], &base);
    way(12, &[1, 4], &base);
    way(13, &[1, 5], &base);
    s
}

struct World {
    store: Store,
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
    World { store, regions, lanes }
}

impl World {
    fn from(&self, way: i64, index: usize, mode: Mode) -> Routes {
        let direction = Direction::Forward;
        let lane = LaneRef { direction, index };
        let start = self.lanes.index[&LaneId { way, start: 0, lane }];
        let g = Graph::build(&self.store, mode);
        from_lane(&self.store, &self.lanes, &self.regions, &g, start)
    }
}

fn onto(routes: &Routes) -> Vec<(i64, &'static str)> {
    let mut out: Vec<_> = routes
        .onward
        .iter()
        .flat_map(|r| r.turns.iter().map(|t| (t.way, t.turn)))
        .collect();
    out.sort_unstable();
    out
}

#[test]
fn a_lane_leads_where_its_arrows_point() {
    let w = solve(crossroads(&[("turn:lanes", "left;through|right")]));
    let left = w.from(10, 0, Mode::CAR);
    assert_eq!(onto(&left), [(11, "left"), (12, "through")]);
    assert!(left.onward.iter().all(|r| r.end == End::DeadEnd && r.metres > 350.0));
    // (staying in its lane to the junction: the right turn is the other lane's)
    let right = w.from(10, 1, Mode::CAR);
    assert_eq!(onto(&right), [(13, "right")]);
    // and back: the lanes that lead into the left turn's
    let into = w.from(11, 1, Mode::CAR).incoming;
    let from: Vec<i64> = into.iter().map(|(l, _)| w.lanes.lanes[l[0]].way).collect();
    assert!(!from.is_empty() && from.iter().all(|&way| way == 10), "{from:?}");
}

#[test]
fn a_banned_turn_says_why_and_may_be_open_to_some() {
    let mut store = crossroads(&[("turn:lanes", "left;through|through;right")]);
    let member = |kind, id, role: &str| Member {
        kind,
        id,
        role: role.to_owned(),
    };
    store.set_relation(
        20,
        Relation {
            members: vec![
                member(MemberKind::Way, 10, "from"),
                member(MemberKind::Node, 1, "via"),
                member(MemberKind::Way, 13, "to"),
            ],
            tags: tags(&[
                ("type", "restriction"),
                ("restriction", "no_right_turn"),
                ("except", "bus"),
            ]),
        },
    );
    let w = solve(store);
    let car = w.from(10, 1, Mode::CAR);
    assert!(onto(&car).iter().all(|(way, _)| *way != 13));
    let closed: Vec<_> = car
        .closed
        .iter()
        .map(|c| (c.refused.way, c.refused.why.as_str()))
        .collect();
    assert_eq!(closed, [(13, "no_right_turn (r20)")]);
    let bus = w.from(10, 1, Mode::BUS);
    assert!(onto(&bus).contains(&(13, "right")), "{:?}", onto(&bus));
    assert!(bus.closed.is_empty());
}

#[test]
fn a_lane_kept_for_buses_leads_nowhere_for_cars() {
    let w = solve(crossroads(&[("bus:lanes", "designated|"), ("vehicle:lanes", "no|yes")]));
    assert!(w.from(10, 0, Mode::CAR).onward.is_empty());
    assert!(!w.from(10, 0, Mode::BUS).onward.is_empty());
}

/// A way: its id, nodes and tags
type Road<'a> = (i64, &'a [i64], &'a [(&'a str, &'a str)]);

/// Nodes in metres and ways, on a map of their own
fn map(nodes: &[(i64, f64, f64)], ways: &[Road]) -> Store {
    let mut s = Store::new();
    let m = 1.0 / 111_195.0;
    for &(id, x, y) in nodes {
        let (lon, lat) = (x * m, y * m);
        s.set_node(id, Node { lon, lat, tags: vec![] });
    }
    for &(id, nodes, t) in ways {
        let nodes = nodes.to_vec();
        s.set_way(id, Way { nodes, tags: tags(t) });
    }
    s
}

fn metres(routes: &Routes) -> f64 {
    routes.onward.iter().map(|r| r.metres).fold(0.0, f64::max)
}

const ROAD: &[(&str, &str)] = &[("highway", "secondary"), ("lanes", "2"), ("oneway", "yes")];
const DRIVEWAY: &[(&str, &str)] = &[("highway", "service"), ("service", "driveway")];

#[test]
fn a_road_goes_on_past_its_driveways() {
    // six driveways, one every 50 m, off a road 350 m long
    let mut nodes: Vec<(i64, f64, f64)> = (0..8).map(|k| (k + 1, 50.0 * k as f64, 0.0)).collect();
    nodes.extend((1..7).map(|k| (20 + k, 50.0 * k as f64, 30.0)));
    let sides: Vec<[i64; 2]> = (1..7).map(|k| [k + 1, 20 + k]).collect();
    let mut ways: Vec<Road> = vec![(10, &[1, 2, 3, 4, 5, 6, 7, 8], ROAD)];
    ways.extend(sides.iter().map(|side| (side[1], &side[..], DRIVEWAY)));
    let w = solve(map(&nodes, &ways));
    for lane in 0..2 {
        let routes = w.from(10, lane, Mode::CAR);
        assert!(
            (metres(&routes) - 350.0).abs() < 1.0,
            "lane {lane}: {}",
            metres(&routes)
        );
        assert!(
            routes
                .onward
                .iter()
                .any(|r| r.turns.is_empty() && r.end == End::DeadEnd)
        );
        // (the first few driveways are routes of their own)
        assert!(routes.onward.len() <= 5, "{}", routes.onward.len());
    }
}

#[test]
fn a_shared_lane_leads_on_whichever_way_it_was_drawn() {
    // a one-lane road drawn towards the one it goes on into, and that one against it, with a driveway between
    let nodes = [(1, 0.0, 0.0), (2, 100.0, 0.0), (3, 200.0, 0.0), (4, 100.0, 30.0)];
    let one: &[(&str, &str)] = &[("highway", "unclassified"), ("lanes", "1")];
    let w = solve(map(
        &nodes,
        &[(10, &[1, 2], one), (11, &[3, 2], one), (12, &[2, 4], DRIVEWAY)],
    ));
    let lane = LaneRef {
        direction: Direction::BothWays,
        index: 0,
    };
    let start = w.lanes.index[&LaneId {
        way: 10,
        start: 0,
        lane,
    }];
    let g = Graph::build(&w.store, Mode::CAR);
    let routes = from_lane(&w.store, &w.lanes, &w.regions, &g, start);
    assert!((metres(&routes) - 200.0).abs() < 1.0, "{routes:?}");
}

/// A roundabout of four ways 20 m across, each quarter a way of its own (31 to 34, driven clockwise from the west), a
/// road out from each corner, 100 m long
fn roundabout() -> Store {
    let ring: &[(&str, &str)] = &[("highway", "primary"), ("junction", "roundabout"), ("lanes", "1")];
    let road: &[(&str, &str)] = &[("highway", "primary"), ("lanes", "2")];
    let nodes = [
        (1, -10.0, 0.0),
        (2, 0.0, 10.0),
        (3, 10.0, 0.0),
        (4, 0.0, -10.0),
        (5, -110.0, 0.0),
        (6, 0.0, 110.0),
        (7, 110.0, 0.0),
        (8, 0.0, -110.0),
    ];
    map(
        &nodes,
        &[
            (31, &[1, 2], ring),
            (32, &[2, 3], ring),
            (33, &[3, 4], ring),
            (34, &[4, 1], ring),
            (41, &[1, 5], road),
            (42, &[2, 6], road),
            (43, &[3, 7], road),
            (44, &[4, 8], road),
        ],
    )
}

#[test]
fn a_lane_round_a_roundabout_leads_to_every_exit() {
    let w = solve(roundabout());
    assert_eq!(w.regions.of(1).map(<[i64]>::len), Some(4));
    let routes = w.from(31, 0, Mode::CAR);
    let mut exits: Vec<i64> = onto(&routes).into_iter().map(|(way, _)| way).collect();
    exits.dedup();
    assert_eq!(exits, [41, 42, 43, 44], "{:?}", routes.onward);
    assert!(routes.onward.iter().all(|r| r.metres > 100.0));
    assert!(!routes.incoming.is_empty());
}

#[test]
fn a_lane_that_becomes_a_bus_lane_leads_on_beside_it() {
    let nodes = [(1, 0.0, 0.0), (2, 100.0, 0.0), (3, 200.0, 0.0)];
    let bus: &[(&str, &str)] = &[("bus:lanes", "designated|"), ("vehicle:lanes", "no|yes")];
    let w = solve(map(
        &nodes,
        &[(10, &[1, 2], ROAD), (11, &[2, 3], &[ROAD, bus].concat())],
    ));
    assert!(metres(&w.from(10, 0, Mode::CAR)) > 190.0);
    assert!(metres(&w.from(10, 0, Mode::BUS)) > 190.0);
}
