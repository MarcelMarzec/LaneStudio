//! Lane Studio's engine for the browser: [`lane_engine`] as WebAssembly, driven by the worker in
//! `engine/worker.ts`. `npm run build:engine` builds it and generates its TypeScript types.

use lane_engine::{Batch, Id, Store, TileIndex, TileKey, tiles};
use wasm_bindgen::prelude::*;

/// The engine's copy of the map
#[wasm_bindgen]
#[derive(Default)]
pub struct Engine {
    store: Store,
    tiles: TileIndex,
}

#[wasm_bindgen]
impl Engine {
    #[wasm_bindgen(constructor)]
    pub fn new() -> Engine {
        Engine::default()
    }

    /// Applies a batch of changes, encoded as `lane_engine::batch` describes
    #[allow(clippy::too_many_arguments)]
    pub fn apply(
        &mut self,
        reset: bool,
        nodes: &[f64],
        node_tags: &str,
        ways: &[f64],
        way_tags: &str,
        deleted_nodes: &[f64],
        deleted_ways: &[f64],
    ) -> Result<(), JsError> {
        Batch::decode(reset, nodes, node_tags, ways, way_tags, deleted_nodes, deleted_ways)?.apply(&mut self.store);
        Ok(())
    }

    /// How many nodes the engine has
    #[wasm_bindgen(js_name = nodeCount)]
    pub fn node_count(&self) -> u32 {
        self.store.node_count() as u32
    }

    /// How many ways the engine has
    #[wasm_bindgen(js_name = wayCount)]
    pub fn way_count(&self) -> u32 {
        self.store.way_count() as u32
    }

    /// The ways changed since the last call, deleted ones included
    #[wasm_bindgen(js_name = takeDirty)]
    pub fn take_dirty(&mut self) -> Vec<f64> {
        self.store.take_dirty().into_iter().map(|id| id as f64).collect()
    }

    /// Files the given ways (from [`Engine::take_dirty`]) under their tiles, and returns the tiles whose lines
    /// changed
    #[wasm_bindgen(js_name = updateTiles)]
    pub fn update_tiles(&mut self, ways: &[f64]) -> Vec<f64> {
        let ways: Vec<Id> = ways.iter().map(|&id| id as Id).collect();
        self.tiles
            .update(&self.store, &ways)
            .into_iter()
            .map(f64::from)
            .collect()
    }

    /// Every tile with ways in it
    #[wasm_bindgen(js_name = allTiles)]
    pub fn all_tiles(&self) -> Vec<f64> {
        self.tiles.tiles().into_iter().map(f64::from).collect()
    }

    /// A tile's lines: x1, y1, x2, y2 for each segment, in iD's Web Mercator from the tile's corner
    #[wasm_bindgen(js_name = tileLines)]
    pub fn tile_lines(&self, key: f64) -> Vec<f32> {
        self.tiles.lines(&self.store, key as TileKey)
    }

    /// A way's length in metres, or NaN for a way the engine doesn't have
    #[wasm_bindgen(js_name = wayLength)]
    pub fn way_length(&self, id: f64) -> f64 {
        self.store.way_length_m(id as i64).unwrap_or(f64::NAN)
    }
}

/// A tile's north-west corner in iD's Web Mercator, as x and y
#[wasm_bindgen(js_name = tileOrigin)]
pub fn tile_origin(key: f64) -> Vec<f64> {
    let (x, y) = tiles::tile_origin(key as TileKey);
    vec![x, y]
}

/// The engine's version, from its Cargo.toml
#[wasm_bindgen(js_name = engineVersion)]
pub fn engine_version() -> String {
    env!("CARGO_PKG_VERSION").to_owned()
}
