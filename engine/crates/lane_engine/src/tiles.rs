//! The map cut into tiles for drawing. Each way belongs to the tile its first node is in, and a tile's lines are
//! measured from its own corner, so they stay exact in the GPU's 32-bit floats at every zoom: the corner, in 64-bit
//! floats, is placed on screen once per frame.
//!
//! Positions are iD's Web Mercator: longitude in radians, and latitude stretched as Mercator does (`ln(tan(π/4 +
//! φ/2))`), y growing northwards. iD's projection puts a point on screen as `x * k + tx`, `ty - y * k`.

use std::collections::{HashMap, HashSet};
use std::f64::consts::PI;

use crate::store::{Id, Store};

/// Tiles are those of zoom 14 in the usual web map numbering: about 2.4 km across at the equator, 1.5 km in London
pub const TILE_ZOOM: u32 = 14;
const TILES: f64 = (1u32 << TILE_ZOOM) as f64;
/// Web Mercator stops here, as iD and every web map do
const MAX_LAT: f64 = 85.051_128_779_806_59;

/// A tile as `column * 2^14 + row`
pub type TileKey = u32;

/// A point in iD's Web Mercator
pub fn mercator(lon: f64, lat: f64) -> (f64, f64) {
    let lat = lat.clamp(-MAX_LAT, MAX_LAT).to_radians();
    (lon.to_radians(), (PI / 4.0 + lat / 2.0).tan().ln())
}

/// The tile a point is in
pub fn tile_of(lon: f64, lat: f64) -> TileKey {
    let (x, y) = mercator(lon, lat);
    let column = ((x + PI) / (2.0 * PI) * TILES).floor().clamp(0.0, TILES - 1.0) as u32;
    let row = ((PI - y) / (2.0 * PI) * TILES).floor().clamp(0.0, TILES - 1.0) as u32;
    (column << TILE_ZOOM) | row
}

/// A tile's north-west corner in iD's Web Mercator
pub fn tile_origin(key: TileKey) -> (f64, f64) {
    let column = f64::from(key >> TILE_ZOOM);
    let row = f64::from(key & ((1 << TILE_ZOOM) - 1));
    (column / TILES * 2.0 * PI - PI, PI - row / TILES * 2.0 * PI)
}

/// Which tile each way is in, and the ways in each tile
#[derive(Debug, Default)]
pub struct TileIndex {
    way_tile: HashMap<Id, TileKey>,
    tile_ways: HashMap<TileKey, HashSet<Id>>,
}

impl TileIndex {
    pub fn new() -> Self {
        Self::default()
    }

    /// Files ways that changed (as [`Store::take_dirty`] gives them) under the tiles they are in now, and returns the
    /// tiles whose lines changed: those the ways were in and those they are in now, in order
    pub fn update(&mut self, store: &Store, ways: &[Id]) -> Vec<TileKey> {
        let mut changed = HashSet::new();
        for &id in ways {
            if let Some(old) = self.way_tile.remove(&id) {
                changed.insert(old);
                if let Some(set) = self.tile_ways.get_mut(&old) {
                    set.remove(&id);
                    if set.is_empty() {
                        self.tile_ways.remove(&old);
                    }
                }
            }
            let first = store
                .way(id)
                .and_then(|way| way.nodes.first())
                .and_then(|&node| store.node(node));
            if let Some(node) = first {
                let tile = tile_of(node.lon, node.lat);
                self.way_tile.insert(id, tile);
                self.tile_ways.entry(tile).or_default().insert(id);
                changed.insert(tile);
            }
        }
        let mut tiles: Vec<TileKey> = changed.into_iter().collect();
        tiles.sort_unstable();
        tiles
    }

    /// Every tile with ways in it, in order
    pub fn tiles(&self) -> Vec<TileKey> {
        let mut tiles: Vec<TileKey> = self.tile_ways.keys().copied().collect();
        tiles.sort_unstable();
        tiles
    }

    /// The ways in a tile, in order
    pub fn ways(&self, key: TileKey) -> Vec<Id> {
        let mut ways: Vec<Id> = self
            .tile_ways
            .get(&key)
            .map(|set| set.iter().copied().collect())
            .unwrap_or_default();
        ways.sort_unstable();
        ways
    }

    /// A tile's lines: every segment of its ways as x1, y1, x2, y2 from the tile's corner. A node not loaded leaves a
    /// gap.
    pub fn lines(&self, store: &Store, key: TileKey) -> Vec<f32> {
        let (ox, oy) = tile_origin(key);
        let mut out = Vec::new();
        for id in self.ways(key) {
            let Some(way) = store.way(id) else { continue };
            let mut last: Option<(f32, f32)> = None;
            for node in &way.nodes {
                let Some(node) = store.node(*node) else {
                    last = None;
                    continue;
                };
                let (x, y) = mercator(node.lon, node.lat);
                let point = ((x - ox) as f32, (y - oy) as f32);
                if let Some((x1, y1)) = last {
                    out.extend_from_slice(&[x1, y1, point.0, point.1]);
                }
                last = Some(point);
            }
        }
        out
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::store::{Node, Way};

    fn node(lon: f64, lat: f64) -> Node {
        Node { lon, lat, tags: vec![] }
    }

    /// files the ways changed since last time, as the worker does after each batch
    fn refile(index: &mut TileIndex, store: &mut Store) -> Vec<TileKey> {
        let dirty = store.take_dirty();
        index.update(store, &dirty)
    }

    fn road(store: &mut Store, id: Id, nodes: &[(Id, f64, f64)]) {
        for &(node_id, lon, lat) in nodes {
            store.set_node(node_id, node(lon, lat));
        }
        store.set_way(
            id,
            Way {
                nodes: nodes.iter().map(|n| n.0).collect(),
                tags: vec![],
            },
        );
    }

    #[test]
    fn finds_the_tile_as_web_maps_number_it() {
        // Trafalgar Square is in tile 14/8186/5448
        assert_eq!(tile_of(-0.1281, 51.508), (8186 << TILE_ZOOM) | 5448);
        // the corner of the map, and the last tile before the far edge
        assert_eq!(tile_of(-180.0, 89.0), 0);
        assert_eq!(tile_of(180.0, -89.0), (16383 << TILE_ZOOM) | 16383);
    }

    #[test]
    fn puts_a_tiles_corner_at_or_before_every_point_in_it() {
        let (lon, lat) = (-0.1281, 51.508);
        let (x, y) = mercator(lon, lat);
        let (ox, oy) = tile_origin(tile_of(lon, lat));
        let size = 2.0 * PI / TILES;
        assert!((0.0..size).contains(&(x - ox)) && (0.0..size).contains(&(oy - y)));
    }

    #[test]
    fn files_ways_by_their_first_node_and_reports_the_tiles_they_leave() {
        let mut store = Store::new();
        road(&mut store, 1, &[(1, -0.1281, 51.508), (2, -0.1275, 51.508)]);
        let mut index = TileIndex::new();
        let here = tile_of(-0.1281, 51.508);
        assert_eq!(refile(&mut index, &mut store), vec![here]);
        assert_eq!(index.ways(here), vec![1]);

        // its first node moved to Greenwich: both tiles change
        store.set_node(1, node(0.0, 51.48));
        let there = tile_of(0.0, 51.48);
        let mut both = vec![here, there];
        both.sort_unstable();
        assert_eq!(refile(&mut index, &mut store), both);
        assert_eq!(index.tiles(), vec![there]);

        // deleted: its tile changes and is gone
        store.delete_way(1);
        assert_eq!(refile(&mut index, &mut store), vec![there]);
        assert!(index.tiles().is_empty());
    }

    #[test]
    fn measures_lines_from_the_tiles_corner() {
        let mut store = Store::new();
        road(
            &mut store,
            1,
            &[(1, -0.1281, 51.508), (2, -0.1275, 51.508), (3, -0.1275, 51.509)],
        );
        let mut index = TileIndex::new();
        let tile = refile(&mut index, &mut store)[0];
        let lines = index.lines(&store, tile);
        assert_eq!(lines.len(), 8);

        let (ox, oy) = tile_origin(tile);
        let (x, y) = mercator(-0.1275, 51.509);
        // within 1e-10 radians, about 0.4 mm: a fiftieth of a pixel at zoom 22
        assert!((f64::from(lines[6]) - (x - ox)).abs() < 1e-10);
        assert!((f64::from(lines[7]) - (y - oy)).abs() < 1e-10);
        // segments join: the first ends where the second starts
        assert_eq!(lines[2..4], lines[4..6]);
    }

    #[test]
    fn leaves_a_gap_for_a_node_not_loaded() {
        let mut store = Store::new();
        road(&mut store, 1, &[(1, 0.0, 51.0), (2, 0.0, 51.001), (3, 0.0, 51.002)]);
        store.delete_node(2);
        let mut index = TileIndex::new();
        let tile = refile(&mut index, &mut store)[0];
        assert!(index.lines(&store, tile).is_empty());
    }
}
