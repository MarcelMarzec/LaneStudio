//! The lane layer's meshes, by tile and zoom tier (plan step 2d).
//!
//! Each road is filed under the zoom 14 tile its first node is in, like a way in [`crate::tiles`], and a tile's mesh
//! holds the lanes of its roads: each lane a strip of triangles between its two edges, the edges as lines, and a pick
//! record per lane (its way, its lane and the triangles it covers). Positions are iD's Web Mercator from the tile's
//! corner, as the way lines are.
//!
//! One mesh serves each zoom tier: its lines are simplified to a quarter of a pixel at the tier's lowest zoom, and the
//! renderer scales widths in the shader, so it never meshes again while you zoom within a tier.

use std::collections::{HashMap, HashSet};
use std::f64::consts::PI;

use crate::geo::EARTH_RADIUS_M;
use crate::network::{Changes, RoadId};
use crate::reference::{Point, dot, len, sub};
use crate::roads::{RoadShape, Roads};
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
    pub fn mesh(&self, roads: &Roads, key: TileKey, tier: usize) -> TileMesh {
        let zoom = TIER_ZOOMS[tier.min(TIER_ZOOMS.len() - 1)];
        let (ox, oy) = tile_origin(key);
        let mut mesh = TileMesh::default();
        for id in self.roads(key) {
            if let Some(shape) = roads.shape(id) {
                mesh_road(shape, (ox, oy), zoom, &mut mesh);
            }
        }
        mesh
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
}
