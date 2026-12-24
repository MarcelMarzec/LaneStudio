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
    let lanes = graph::build(&store, &roads, &regions, &junctions);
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
