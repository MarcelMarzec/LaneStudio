//! Lane Studio's engine for the browser: [`lane_engine`] as WebAssembly, driven by the worker in
//! `modules/lanes/engine/worker.ts`. `npm run build:engine` builds it and generates its TypeScript types.

use lane_engine::{Batch, Store};
use wasm_bindgen::prelude::*;

/// The engine's copy of the map
#[wasm_bindgen]
#[derive(Default)]
pub struct Engine {
    store: Store,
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

    /// A way's length in metres, or NaN for a way the engine doesn't have
    #[wasm_bindgen(js_name = wayLength)]
    pub fn way_length(&self, id: f64) -> f64 {
        self.store.way_length_m(id as i64).unwrap_or(f64::NAN)
    }
}

/// The engine's version, from its Cargo.toml
#[wasm_bindgen(js_name = engineVersion)]
pub fn engine_version() -> String {
    env!("CARGO_PKG_VERSION").to_owned()
}
