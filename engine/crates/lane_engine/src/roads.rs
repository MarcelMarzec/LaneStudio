//! Roads: the engine's third stage begins. Each road from the [`Network`] gets its shape: its nodes in metres in a
//! frame of its own, the road's width along each segment, and its [reference line](crate::reference), rebuilt only
//! for the roads a batch changed.
//!
//! A way's width is its `width` tag where that reads as a width (wiki: Key:width), otherwise its lanes (as the lane
//! model counts them, untagged roads included) times the region profile's lane width for its `highway=*`. Lane
//! sections and the fit of the lanes onto the line come in step 2c.

use std::collections::HashMap;

use crate::geo::EARTH_RADIUS_M;
use crate::json::Json;
use crate::network::{Changes, Network, Road, RoadId};
use crate::reference::{Point, ReferenceLine, reference_line};
use crate::store::{Id, Store, Tags};
use crate::tags::lanes::{DriveSide, built_highway, parse_lanes};
use crate::tags::profile::Profile;
use crate::tags::{tag, units};

/// The width of a lane where neither the tags nor the profile give one, in metres
const FALLBACK_LANE_WIDTH: f64 = 3.0;

/// A road's shape
#[derive(Clone, Debug, PartialEq)]
pub struct RoadShape {
    /// the frame's origin: longitude and latitude in degrees, at the road's first node
    pub origin: (f64, f64),
    /// the road's nodes in metres, east and north of the origin
    pub points: Vec<Point>,
    /// the road's width along each segment between its nodes, in metres
    pub widths: Vec<f64>,
    pub line: ReferenceLine,
}

/// Every road with its shape, kept up to date batch by batch
#[derive(Debug)]
pub struct Roads {
    pub network: Network,
    shapes: HashMap<RoadId, RoadShape>,
    profile: Option<Profile>,
}

impl Default for Roads {
    fn default() -> Self {
        Self::new()
    }
}

impl Roads {
    /// Roads with the UK's profile, the only one so far
    pub fn new() -> Self {
        Self {
            network: Network::new(),
            shapes: HashMap::new(),
            profile: Profile::for_country("GB"),
        }
    }

    pub fn shape(&self, id: RoadId) -> Option<&RoadShape> {
        self.shapes.get(&id)
    }

    pub fn count(&self) -> usize {
        self.shapes.len()
    }

    /// Rebuilds the roads after a batch, with the ways it changed (as [`Store::take_dirty`] gives them), and the
    /// shapes of the roads that are new or were edited
    pub fn update(&mut self, store: &Store, dirty: &[Id]) -> Changes {
        let changes = self.network.update(store, dirty);
        for id in &changes.removed {
            self.shapes.remove(id);
        }
        let mut widths = HashMap::new();
        for &id in changes.added.iter().chain(&changes.reshaped) {
            if let Some(road) = self.network.road(id) {
                if let Some(shape) = shape(store, road, self.profile.as_ref(), &mut widths) {
                    self.shapes.insert(id, shape);
                } else {
                    self.shapes.remove(&id);
                }
            }
        }
        changes
    }

    /// Every road's id, ways and shape in brief, as JSON, for tests and the yardstick
    pub fn summary_json(&self) -> Json {
        let mut ids: Vec<&RoadId> = self.shapes.keys().collect();
        ids.sort_unstable();
        Json::Arr(
            ids.into_iter()
                .filter_map(|id| {
                    let road = self.network.road(*id)?;
                    let shape = &self.shapes[id];
                    let mut ways: Vec<Json> = Vec::new();
                    for piece in &road.pieces {
                        let way = Json::Num(piece.way as f64);
                        if !ways.contains(&way) {
                            ways.push(way);
                        }
                    }
                    let mut json = shape.line.to_json();
                    if let Json::Obj(pairs) = &mut json {
                        pairs.insert(0, ("id".into(), Json::Num(f64::from(*id))));
                        pairs.insert(1, ("ways".into(), Json::Arr(ways)));
                        pairs.push(("nodes".into(), Json::Num(road.nodes.len() as f64)));
                        pairs.push(("points".into(), Json::Num(shape.line.points.len() as f64)));
                        let narrowest = shape.widths.iter().copied().fold(f64::INFINITY, f64::min);
                        let widest = shape.widths.iter().copied().fold(0.0, f64::max);
                        pairs.push(("narrowest".into(), Json::Num(narrowest)));
                        pairs.push(("widest".into(), Json::Num(widest)));
                    }
                    Some(json)
                })
                .collect(),
        )
    }
}

impl RoadShape {
    /// The shape in full, as JSON: the origin, the nodes and the reference line's points in metres, and the widths
    pub fn to_json(&self) -> Json {
        let points = |ps: &[Point]| {
            Json::Arr(
                ps.iter()
                    .map(|p| Json::Arr(vec![Json::Num(p[0]), Json::Num(p[1])]))
                    .collect(),
            )
        };
        let mut json = self.line.to_json();
        if let Json::Obj(pairs) = &mut json {
            pairs.insert(
                0,
                (
                    "origin".into(),
                    Json::Arr(vec![Json::Num(self.origin.0), Json::Num(self.origin.1)]),
                ),
            );
            pairs.push(("nodes".into(), points(&self.points)));
            pairs.push((
                "widths".into(),
                Json::Arr(self.widths.iter().map(|w| Json::Num(*w)).collect()),
            ));
            pairs.push(("line".into(), points(&self.line.points)));
        }
        json
    }
}

/// A way's width in metres: its `width` tag, or its lanes times the profile's lane width
pub fn way_width(tags: &Tags, profile: Option<&Profile>) -> f64 {
    let tagged = tag(tags, "width")
        .and_then(|v| units::parse_value("width", v))
        .and_then(|v| v.number())
        .filter(|w| (1.0..=100.0).contains(w));
    if let Some(width) = tagged {
        return width;
    }
    let lanes: usize = parse_lanes(tags, DriveSide::Left).lanes.iter().map(Vec::len).sum();
    let highway = built_highway(tags).unwrap_or("road");
    let lane = profile
        .and_then(|p| p.lane_width(highway))
        .unwrap_or(FALLBACK_LANE_WIDTH);
    lanes.max(1) as f64 * lane
}

/// A road's shape, or `None` when a node is missing
fn shape(store: &Store, road: &Road, profile: Option<&Profile>, widths: &mut HashMap<Id, f64>) -> Option<RoadShape> {
    let first = store.node(*road.nodes.first()?)?;
    let origin = (first.lon, first.lat);
    let metres_per_degree = EARTH_RADIUS_M.to_radians();
    let east = metres_per_degree * origin.1.to_radians().cos();
    let points = road
        .nodes
        .iter()
        .map(|id| {
            let node = store.node(*id)?;
            Some([(node.lon - origin.0) * east, (node.lat - origin.1) * metres_per_degree])
        })
        .collect::<Option<Vec<Point>>>()?;
    let mut segment_widths = Vec::with_capacity(points.len().saturating_sub(1));
    for piece in &road.pieces {
        let width = *widths
            .entry(piece.way)
            .or_insert_with(|| store.way(piece.way).map_or(0.0, |w| way_width(&w.tags, profile)));
        segment_widths.extend(std::iter::repeat_n(width, piece.to.abs_diff(piece.from)));
    }
    let line = reference_line(&points, &segment_widths);
    Some(RoadShape {
        origin,
        points,
        widths: segment_widths,
        line,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::store::{Node, Way};

    fn tags(pairs: &[(&str, &str)]) -> Tags {
        pairs.iter().map(|(k, v)| (k.to_string(), v.to_string())).collect()
    }

    #[test]
    fn a_way_is_as_wide_as_its_width_tag_or_its_lanes() {
        let gb = Profile::for_country("GB");
        assert_eq!(
            way_width(&tags(&[("highway", "primary"), ("width", "7.3")]), gb.as_ref()),
            7.3
        );
        let lanes = way_width(&tags(&[("highway", "primary"), ("lanes", "4")]), gb.as_ref());
        let one = gb.as_ref().unwrap().lane_width("primary").unwrap();
        assert!((lanes - 4.0 * one).abs() < 1e-9);
        // untagged: two lanes for a two-way road
        let untagged = way_width(&tags(&[("highway", "primary")]), gb.as_ref());
        assert!((untagged - 2.0 * one).abs() < 1e-9);
        // a width that isn't one is left out
        assert_eq!(
            way_width(
                &tags(&[("highway", "primary"), ("width", "wide"), ("lanes", "1")]),
                gb.as_ref()
            ),
            one
        );
    }

    #[test]
    fn a_bent_road_gets_a_smooth_reference_line() {
        let mut store = Store::new();
        let node = |lon: f64, lat: f64| Node {
            lon,
            lat,
            tags: Tags::new(),
        };
        // an L of two ways, joined at n2, bending 90° at it
        store.set_node(1, node(0.0, 51.0));
        store.set_node(2, node(0.0, 51.001));
        store.set_node(3, node(0.0015, 51.001));
        store.set_way(
            10,
            Way {
                nodes: vec![1, 2],
                tags: tags(&[("highway", "primary")]),
            },
        );
        store.set_way(
            11,
            Way {
                nodes: vec![2, 3],
                tags: tags(&[("highway", "primary"), ("width", "12")]),
            },
        );
        let mut roads = Roads::new();
        let dirty = store.take_dirty();
        let changes = roads.update(&store, &dirty);
        assert_eq!(changes.added.len(), 1);
        let shape = roads.shape(changes.added[0]).unwrap();
        assert_eq!(shape.points.len(), 3);
        assert_eq!(shape.widths.len(), 2);
        assert!(shape.line.max_turn_deg() <= crate::reference::MAX_TURN_DEG + 1e-9);
        // the corner is rounded for the wider way
        assert!(shape.line.tightest >= 6.0 - 1e-9, "{}", shape.line.tightest);

        // moving a node rebuilds the road's line; deleting a way takes its road away
        store.set_node(3, node(0.002, 51.001));
        let dirty = store.take_dirty();
        let changes = roads.update(&store, &dirty);
        assert_eq!(changes.reshaped.len(), 1);
        store.delete_way(11);
        store.delete_way(10);
        let dirty = store.take_dirty();
        let changes = roads.update(&store, &dirty);
        assert_eq!((changes.removed.len(), roads.count()), (1, 0));
    }
}
