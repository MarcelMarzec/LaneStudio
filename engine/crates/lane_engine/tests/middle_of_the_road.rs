//! What runs down the middle of a road: medians and dividers (`median=*`, `divider=*`), and the gap between the two
//! carriageways of a street.
use lane_engine::roads::Roads;
use lane_engine::store::{Node, Store, Tags, Way};

const M: f64 = 1.0 / 111_195.0;
/// (at the equator, where traffic keeps right)
fn put(s: &mut Store, way: i64, points: &[(f64, f64)], tags: &[(&str, &str)]) {
    let nodes: Vec<i64> = (0..points.len() as i64).map(|i| way * 10 + i).collect();
    for (id, (x, y)) in nodes.iter().zip(points) {
        s.set_node(
            *id,
            Node {
                lon: x * M,
                lat: y * M,
                tags: vec![],
            },
        );
    }
    let tags: Tags = tags.iter().map(|(k, v)| ((*k).to_owned(), (*v).to_owned())).collect();
    s.set_way(way, Way { nodes, tags });
}

fn lay(roads: &mut Roads, store: &mut Store) -> Vec<u32> {
    let dirty = store.take_dirty();
    let changes = roads.update(store, &dirty);
    changes.added.into_iter().chain(changes.reshaped).collect()
}

fn one(tags: &[(&str, &str)]) -> Roads {
    let mut store = Store::new();
    put(&mut store, 1, &[(0.0, 0.0), (100.0, 0.0)], tags);
    let mut roads = Roads::new();
    lay(&mut roads, &mut store);
    roads
}

#[test]
fn a_median_widens_the_road_and_has_a_line_each_side_in_place_of_the_centre_line() {
    let base = [("highway", "primary"), ("lanes", "2"), ("width:lanes", "3|3")];
    let shape = |more: &[(&str, &str)]| {
        let roads = one(&[&base[..], more].concat());
        roads.shape(roads.ids()[0]).unwrap().clone()
    };
    let edges = |s: &lane_engine::roads::RoadShape| s.sections[0].edges_at(0.5);
    let plain = shape(&[]);
    assert_eq!(edges(&plain), [-3.0, 0.0, 3.0]);
    let median = shape(&[("median", "stripes"), ("median:width", "1.5")]);
    assert_eq!(edges(&median), [-3.75, 0.0, 3.75]);
    let offsets: Vec<f64> = median.paint[0][1].iter().map(|s| s.offset).collect();
    assert_eq!(offsets, [-0.75, 0.75]);
    // inside the kerbs `width` is measured between
    let inside = shape(&[("median", "yes"), ("width", "6")]);
    assert_eq!(edges(&inside), [-3.0, 0.0, 3.0]);
    // none, and on a one-way road, where it means nothing
    assert!(shape(&[("median", "no")]).sections[0].median().is_none());
    assert!(
        shape(&[("median", "yes"), ("oneway", "yes")]).sections[0]
            .median()
            .is_none()
    );
}

#[test]
fn a_divider_says_what_the_line_down_the_middle_is() {
    let lines = |v: &str| {
        let roads = one(&[("highway", "primary"), ("lanes", "2"), ("divider", v)]);
        let paint = &roads.shape(roads.ids()[0]).unwrap().paint[0][1];
        paint.iter().map(|s| s.dash.gap == 0.0).collect::<Vec<_>>()
    };
    assert_eq!(lines("solid_line"), [true]);
    assert_eq!(lines("double_solid_line"), [true, true]);
    assert_eq!(lines("dashed_line"), [false]);
    assert!(lines("no").is_empty());
}

#[test]
fn the_gap_between_two_carriageways_is_filled_once_and_follows_them() {
    let half = [("highway", "trunk"), ("oneway", "yes"), ("lanes", "2"), ("ref", "A46")];
    let mut store = Store::new();
    put(&mut store, 1, &[(0.0, 0.0), (100.0, 0.0)], &half);
    // the other way, on its left, as traffic keeps right
    put(&mut store, 2, &[(100.0, 14.0), (0.0, 14.0)], &half);
    // another road beside them
    put(
        &mut store,
        3,
        &[(100.0, 26.0), (0.0, 26.0)],
        &[("highway", "trunk"), ("oneway", "yes"), ("ref", "A1")],
    );
    let mut roads = Roads::new();
    lay(&mut roads, &mut store);
    let gaps = |roads: &Roads| -> Vec<(f64, f64)> {
        let shapes = roads.ids().into_iter().filter_map(|id| roads.shape(id));
        shapes
            .flat_map(|s| s.reservations.clone())
            .map(|g| {
                let along = (g.near[0][0] - g.near[g.near.len() - 1][0]).abs();
                (along, (g.far[0][1] - g.near[0][1]).abs())
            })
            .collect()
    };
    let found = gaps(&roads);
    assert_eq!(found.len(), 1);
    let (along, across) = found[0];
    assert!((along - 100.0).abs() < 1.0, "{along}");
    assert!(across > 5.0 && across < 8.0, "{across}");
    // moved out of reach: the gap goes, and the road that drew it is drawn again though it was not edited
    put(&mut store, 2, &[(100.0, 60.0), (0.0, 60.0)], &half);
    let redrawn = lay(&mut roads, &mut store);
    assert!(gaps(&roads).is_empty());
    assert_eq!(redrawn.len(), 2);
}
