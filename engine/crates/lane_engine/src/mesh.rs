//! The lane layer's meshes, by tile and zoom tier (plan step 2d).
//!
//! Each road is filed under the zoom 14 tile its first node is in, like a way in [`crate::tiles`], and a tile's mesh
//! holds the lanes of its roads: each lane a strip of triangles between its two edges, the edges as lines, and a pick
//! record per lane (its way, its lane and the triangles it covers). Positions are iD's Web Mercator from the tile's
//! corner, as the way lines are.
//!
//! Junctions (step 3c) are filed the same way, under their first node's tile: each node's surface as triangles in
//! the junctions' colour, and its stop lines and connectors as lines.
//!
//! One mesh serves each zoom tier: its lines are simplified to a quarter of a pixel at the tier's lowest zoom, and the
//! renderer scales widths in the shader, so it never meshes again while you zoom within a tier.

use std::collections::{HashMap, HashSet};
use std::f64::consts::PI;

use crate::geo::EARTH_RADIUS_M;
use crate::junctions::{self, Geometry};
use crate::movements::{self, Weights};
use crate::network::{Changes, RoadId};
use crate::reference::{Point, dot, len, sub};
use crate::regions::Regions;
use crate::roads::{RoadShape, Roads};
use crate::store::{Id, Store};
use crate::tags::lanes::Direction;
use crate::tiles::{TileKey, mercator, tile_of, tile_origin};
use crate::why::lane_guessed;

/// The lowest zoom of each tier: 16 and 17, 18 and 19, 20 on. Nothing is drawn below 16, where iD loads no data.
pub const TIER_ZOOMS: [u32; 3] = [16, 18, 20];
/// How far a simplified line may stray, in pixels at its tier's lowest zoom
const SIMPLIFY_PX: f64 = 0.25;

/// What one pick record holds, in numbers: the way, the lane's direction (0 forward, 1 backward, 2 both ways) and
/// index as the way's tags number them, its box (min x, min y, max x, max y), and its first vertex and vertex count
pub const PICK_NUMBERS: usize = 9;
/// What one fill vertex holds, in 32-bit words: x, y, its colour as four bytes, and 1 if its lane is a guess (shaded
/// when guess shading is on) or 0
pub const FILL_WORDS: usize = 4;

/// A tile's mesh for one tier
#[derive(Clone, Debug, Default, PartialEq)]
pub struct TileMesh {
    /// triangles, three vertices each: x, y, the colour's bits and the guess flag ([`FILL_WORDS`] a vertex)
    pub fills: Vec<f32>,
    /// the lanes' edges: x1, y1, x2, y2 for each segment
    pub lines: Vec<f32>,
    /// a record per lane ([`PICK_NUMBERS`] each)
    pub picks: Vec<f64>,
}

/// Which tile each road is in, and the roads in each tile
#[derive(Debug, Default)]
pub struct LaneTiles {
    road_tile: HashMap<RoadId, TileKey>,
    tile_roads: HashMap<TileKey, HashSet<RoadId>>,
}

impl LaneTiles {
    pub fn new() -> Self {
        Self::default()
    }

    /// Files the roads a rebuild changed under the tiles they are in now, and returns the tiles whose meshes
    /// changed (those the roads were in and those they are in now), in order
    pub fn update(&mut self, roads: &Roads, changes: &Changes) -> Vec<TileKey> {
        let mut changed = HashSet::new();
        for &id in changes.removed.iter().chain(&changes.added).chain(&changes.reshaped) {
            if let Some(old) = self.road_tile.remove(&id) {
                changed.insert(old);
                if let Some(set) = self.tile_roads.get_mut(&old) {
                    set.remove(&id);
                    if set.is_empty() {
                        self.tile_roads.remove(&old);
                    }
                }
            }
            if let Some(shape) = roads.shape(id) {
                let tile = tile_of(shape.origin.0, shape.origin.1);
                self.road_tile.insert(id, tile);
                self.tile_roads.entry(tile).or_default().insert(id);
                changed.insert(tile);
            }
        }
        let mut tiles: Vec<TileKey> = changed.into_iter().collect();
        tiles.sort_unstable();
        tiles
    }

    /// Forgets every road, as a reset does
    pub fn clear(&mut self) {
        self.road_tile.clear();
        self.tile_roads.clear();
    }

    /// Every tile with roads in it, in order
    pub fn tiles(&self) -> Vec<TileKey> {
        let mut tiles: Vec<TileKey> = self.tile_roads.keys().copied().collect();
        tiles.sort_unstable();
        tiles
    }

    /// The roads in a tile, in order
    pub fn roads(&self, key: TileKey) -> Vec<RoadId> {
        let mut ids: Vec<RoadId> = self
            .tile_roads
            .get(&key)
            .map(|set| set.iter().copied().collect())
            .unwrap_or_default();
        ids.sort_unstable();
        ids
    }

    /// A tile's mesh for a tier (an index into [`TIER_ZOOMS`])
    pub fn mesh(&self, roads: &Roads, junctions: &JunctionTiles, key: TileKey, tier: usize) -> TileMesh {
        let zoom = TIER_ZOOMS[tier.min(TIER_ZOOMS.len() - 1)];
        let (ox, oy) = tile_origin(key);
        let mut mesh = TileMesh::default();
        for g in junctions.in_tile(key) {
            mesh_junction(g, (ox, oy), zoom, &mut mesh);
        }
        for id in self.roads(key) {
            if let Some(shape) = roads.shape(id) {
                mesh_road(shape, (ox, oy), zoom, &mut mesh);
            }
        }
        mesh
    }
}

/// Every junction's geometry, by its first node, and the tile it is filed under
#[derive(Debug, Default)]
pub struct JunctionTiles {
    junctions: HashMap<Id, (TileKey, Geometry)>,
}

impl JunctionTiles {
    pub fn new() -> Self {
        Self::default()
    }

    /// Works out every junction's geometry again and returns the tiles of those that changed, appeared or went
    pub fn update(&mut self, store: &Store, roads: &Roads, weights: &Weights) -> Vec<TileKey> {
        let regions = Regions::solve(store);
        let mut next: HashMap<Id, (TileKey, Geometry)> = HashMap::new();
        for j in movements::solve(store, &regions, weights) {
            let (Some(&first), Some(g)) = (j.nodes.first(), junctions::geometry(store, &j, roads.profile())) else {
                continue;
            };
            let Some(node) = store.node(first) else { continue };
            next.insert(first, (tile_of(node.lon, node.lat), g));
        }
        let mut changed = HashSet::new();
        for (id, (tile, g)) in &next {
            match self.junctions.get(id) {
                Some((old, before)) if old == tile && before == g => {}
                Some((old, _)) => {
                    changed.insert(*old);
                    changed.insert(*tile);
                }
                None => {
                    changed.insert(*tile);
                }
            }
        }
        for (id, (tile, _)) in &self.junctions {
            if !next.contains_key(id) {
                changed.insert(*tile);
            }
        }
        self.junctions = next;
        let mut tiles: Vec<TileKey> = changed.into_iter().collect();
        tiles.sort_unstable();
        tiles
    }

    /// Every tile with a junction in it, in order
    pub fn tiles(&self) -> Vec<TileKey> {
        let mut tiles: Vec<TileKey> = self.junctions.values().map(|(t, _)| *t).collect();
        tiles.sort_unstable();
        tiles.dedup();
        tiles
    }

    /// The junctions filed under a tile, in order of their first node
    fn in_tile(&self, key: TileKey) -> Vec<&Geometry> {
        let mut here: Vec<(&Id, &Geometry)> = self
            .junctions
            .iter()
            .filter(|(_, (t, _))| *t == key)
            .map(|(id, (_, g))| (id, g))
            .collect();
        here.sort_unstable_by_key(|(id, _)| **id);
        here.into_iter().map(|(_, g)| g).collect()
    }
}

/// The colour of a junction's surface, as four bytes
const JUNCTION_COLOUR: [u8; 4] = [96, 97, 104, 224];

/// Adds a junction's surfaces, stop lines and connectors to a tile's mesh
fn mesh_junction(g: &Geometry, tile: (f64, f64), zoom: u32, mesh: &mut TileMesh) {
    let Some(&(lon0, lat0)) = g.surface.first().and_then(|r| r.first()) else {
        return;
    };
    let north = EARTH_RADIUS_M.to_radians();
    let east = north * lat0.to_radians().cos();
    let to_m = |p: &(f64, f64)| -> Point { [(p.0 - lon0) * east, (p.1 - lat0) * north] };
    let to_tile = |p: &Point| -> [f64; 2] {
        let (x, y) = mercator(lon0 + p[0] / east, lat0 + p[1] / north);
        [x - tile.0, y - tile.1]
    };
    let pixels_per_radian = 256.0 * f64::from(1u32 << zoom) / (2.0 * PI);
    let tolerance = SIMPLIFY_PX / pixels_per_radian * EARTH_RADIUS_M * lat0.to_radians().cos();
    let bits = f32::from_bits(u32::from_le_bytes(JUNCTION_COLOUR));
    // each node's surface: a fan from its middle (the surfaces are drawn round their node, so each sees it whole)
    for ring in &g.surface {
        let points: Vec<[f64; 2]> = ring.iter().map(|p| to_tile(&to_m(p))).collect();
        if points.len() < 3 {
            continue;
        }
        let n = points.len() as f64;
        let middle = points
            .iter()
            .fold([0.0, 0.0], |m, p| [m[0] + p[0] / n, m[1] + p[1] / n]);
        for k in 0..points.len() {
            let (a, b) = (points[k], points[(k + 1) % points.len()]);
            for p in [middle, a, b] {
                mesh.fills.extend([p[0] as f32, p[1] as f32, bits, 0.0]);
            }
        }
    }
    let lines = g
        .stop_lines
        .iter()
        .map(|(_, l)| l.to_vec())
        .chain(g.connectors.iter().map(|c| c.line.clone()));
    for line in lines {
        let metres: Vec<Point> = line.iter().map(to_m).collect();
        let points: Vec<[f64; 2]> = simplify(&metres, tolerance).iter().map(to_tile).collect();
        for w in points.windows(2) {
            mesh.lines
                .extend([w[0][0] as f32, w[0][1] as f32, w[1][0] as f32, w[1][1] as f32]);
        }
    }
}

/// A lane's colour as four bytes (red, green, blue, alpha), by the way it carries traffic
fn colour(direction: Direction) -> u32 {
    let [r, g, b, a]: [u8; 4] = match direction {
        Direction::Forward => [92, 94, 100, 224],
        Direction::Backward => [84, 86, 94, 224],
        Direction::BothWays => [112, 104, 88, 224],
    };
    u32::from_le_bytes([r, g, b, a])
}

fn direction_code(direction: Direction) -> f64 {
    match direction {
        Direction::Forward => 0.0,
        Direction::Backward => 1.0,
        Direction::BothWays => 2.0,
    }
}

/// Adds a road's lanes to a tile's mesh
fn mesh_road(shape: &RoadShape, tile: (f64, f64), zoom: u32, mesh: &mut TileMesh) {
    let metres_per_degree = EARTH_RADIUS_M.to_radians();
    let east = metres_per_degree * shape.origin.1.to_radians().cos();
    // metres east and north of the road's first node to the tile's own Web Mercator
    let to_tile = |p: &Point| -> [f64; 2] {
        let (x, y) = mercator(shape.origin.0 + p[0] / east, shape.origin.1 + p[1] / metres_per_degree);
        [x - tile.0, y - tile.1]
    };
    // a quarter of a pixel at the tier's lowest zoom, in metres here
    let pixels_per_radian = 256.0 * f64::from(1u32 << zoom) / (2.0 * PI);
    let tolerance = SIMPLIFY_PX / pixels_per_radian * EARTH_RADIUS_M * shape.origin.1.to_radians().cos();

    for (section, lines) in shape.sections.iter().zip(&shape.lanes) {
        let edges: Vec<Vec<[f64; 2]>> = lines
            .edges
            .iter()
            .map(|edge| simplify(edge, tolerance).iter().map(to_tile).collect())
            .collect();
        for edge in &edges {
            for w in edge.windows(2) {
                mesh.lines
                    .extend([w[0][0] as f32, w[0][1] as f32, w[1][0] as f32, w[1][1] as f32]);
            }
        }
        // lanes left to right along the road; the way numbers them its own way round
        let refs = section.refs();
        let guess = if lane_guessed(section) { 1.0 } else { 0.0 };
        for (k, lane) in refs.iter().enumerate() {
            let (Some(left), Some(right)) = (edges.get(k), edges.get(k + 1)) else {
                continue;
            };
            let first = mesh.fills.len() / FILL_WORDS;
            let bits = f32::from_bits(colour(lane.direction));
            let mut bounds = [f64::INFINITY, f64::INFINITY, f64::NEG_INFINITY, f64::NEG_INFINITY];
            for triangle in strip(left, right) {
                for p in triangle {
                    mesh.fills.extend([p[0] as f32, p[1] as f32, bits, guess]);
                    bounds = [
                        bounds[0].min(p[0]),
                        bounds[1].min(p[1]),
                        bounds[2].max(p[0]),
                        bounds[3].max(p[1]),
                    ];
                }
            }
            let count = mesh.fills.len() / FILL_WORDS - first;
            if count == 0 {
                continue;
            }
            mesh.picks.extend([
                section.way as f64,
                direction_code(lane.direction),
                lane.index as f64,
                bounds[0],
                bounds[1],
                bounds[2],
                bounds[3],
                first as f64,
                count as f64,
            ]);
        }
    }
}

/// Triangles filling the band between two lines running the same way: each step moves along whichever line is
/// further behind, measured as a share of its length, so lines with different numbers of points still zip together
fn strip(left: &[[f64; 2]], right: &[[f64; 2]]) -> Vec<[[f64; 2]; 3]> {
    if left.len() < 2 && right.len() < 2 || left.is_empty() || right.is_empty() {
        return vec![];
    }
    let shares = |line: &[[f64; 2]]| -> Vec<f64> {
        let mut s = vec![0.0];
        for w in line.windows(2) {
            s.push(s[s.len() - 1] + len(sub(w[1], w[0])));
        }
        let total = s[s.len() - 1];
        s.iter().map(|v| if total > 0.0 { v / total } else { 0.0 }).collect()
    };
    let (sl, sr) = (shares(left), shares(right));
    let (mut i, mut j) = (0, 0);
    let mut out = Vec::with_capacity(left.len() + right.len());
    while i + 1 < left.len() || j + 1 < right.len() {
        let step_left = j + 1 >= right.len() || (i + 1 < left.len() && sl[i + 1] <= sr[j + 1]);
        if step_left {
            out.push([left[i], right[j], left[i + 1]]);
            i += 1;
        } else {
            out.push([left[i], right[j], right[j + 1]]);
            j += 1;
        }
    }
    out
}

/// A line with the points it can do without, keeping it within `tolerance` of where it was (Douglas and Peucker)
fn simplify(line: &[Point], tolerance: f64) -> Vec<Point> {
    if line.len() < 3 {
        return line.to_vec();
    }
    let mut keep = vec![false; line.len()];
    keep[0] = true;
    keep[line.len() - 1] = true;
    let mut stack = vec![(0, line.len() - 1)];
    while let Some((a, b)) = stack.pop() {
        let (mut worst, mut at) = (0.0, a);
        for i in a + 1..b {
            let d = to_segment(line[i], line[a], line[b]);
            if d > worst {
                (worst, at) = (d, i);
            }
        }
        if worst > tolerance {
            keep[at] = true;
            stack.push((a, at));
            stack.push((at, b));
        }
    }
    line.iter().zip(keep).filter(|(_, k)| *k).map(|(p, _)| *p).collect()
}

fn to_segment(p: Point, a: Point, b: Point) -> f64 {
    let ab = sub(b, a);
    let l2 = dot(ab, ab);
    let t = if l2 > 0.0 {
        (dot(sub(p, a), ab) / l2).clamp(0.0, 1.0)
    } else {
        0.0
    };
    len(sub(p, [a[0] + ab[0] * t, a[1] + ab[1] * t]))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn zips_lines_with_different_points_into_a_band_of_triangles() {
        let left = [[0.0, 1.0], [5.0, 1.0], [10.0, 1.0]];
        let right = [[0.0, 0.0], [2.0, 0.0], [4.0, 0.0], [10.0, 0.0]];
        let triangles = strip(&left, &right);
        // one triangle per step along either line
        assert_eq!(triangles.len(), 5);
        // together they cover the band exactly: 10 by 1
        let area: f64 = triangles
            .iter()
            .map(|[a, b, c]| ((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])).abs() / 2.0)
            .sum();
        assert!((area - 10.0).abs() < 1e-9, "{area}");
    }

    #[test]
    fn simplifies_a_line_to_within_its_tolerance() {
        let line: Vec<Point> = (0..=100)
            .map(|i| {
                let x = f64::from(i);
                [x, (x / 10.0).sin() * 0.01]
            })
            .collect();
        assert_eq!(simplify(&line, 0.05).len(), 2);
        let kept = simplify(&line, 0.001);
        assert!(kept.len() > 2 && kept.len() < line.len());
        for p in &line {
            let near = kept
                .windows(2)
                .map(|w| to_segment(*p, w[0], w[1]))
                .fold(f64::INFINITY, f64::min);
            assert!(near <= 0.001 + 1e-12);
        }
    }

    #[test]
    fn sets_a_tolerance_of_a_quarter_pixel_at_each_tiers_lowest_zoom() {
        // at zoom 16 on the equator a pixel is about 2.39 m
        let pixels_per_radian = 256.0 * f64::from(1u32 << TIER_ZOOMS[0]) / (2.0 * PI);
        let metres = SIMPLIFY_PX / pixels_per_radian * EARTH_RADIUS_M;
        assert!((metres - 0.597).abs() < 0.01, "{metres}");
    }

    #[test]
    fn draws_a_junctions_surface_stop_lines_and_connectors_in_its_tile() {
        use crate::store::{Node, Way};
        const M: f64 = 1.0 / 111_195.0;
        let mut store = Store::new();
        for (id, x, y) in [
            (1, 0.0, 0.0),
            (2, -100.0, 0.0),
            (3, 0.0, 100.0),
            (4, 100.0, 0.0),
            (5, 0.0, -100.0),
        ] {
            store.set_node(
                id,
                Node {
                    lon: 0.1 + x * M,
                    lat: 51.5 + y * M,
                    tags: vec![],
                },
            );
        }
        let tags = vec![
            ("highway".to_owned(), "primary".to_owned()),
            ("lanes".to_owned(), "2".to_owned()),
        ];
        for (id, nodes) in [(10, vec![2, 1]), (11, vec![1, 3]), (12, vec![1, 4]), (13, vec![1, 5])] {
            store.set_way(
                id,
                Way {
                    nodes,
                    tags: tags.clone(),
                },
            );
        }
        let mut roads = Roads::new();
        let dirty = store.take_dirty();
        roads.update(&store, &dirty);
        let mut junctions = JunctionTiles::new();
        let tiles = junctions.update(&store, &roads, &Weights::default());
        assert_eq!(tiles, vec![tile_of(0.1, 51.5)]);
        // nothing changed: no tile to redraw
        assert!(junctions.update(&store, &roads, &Weights::default()).is_empty());
        let mut mesh = TileMesh::default();
        mesh_junction(junctions.in_tile(tiles[0])[0], tile_origin(tiles[0]), 18, &mut mesh);
        assert!(mesh.fills.len() >= 3 * FILL_WORDS * 8, "{}", mesh.fills.len());
        // four stop lines and twelve connectors, each at least one segment
        assert!(mesh.lines.len() / 4 >= 16, "{}", mesh.lines.len());
    }
}
