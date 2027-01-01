//! Lane Studio's engine.
//!
//! Phase 0 of the rework: the engine keeps its own copy of the map's nodes and ways, updated with every edit
//! iD makes, and knows which ways each edit touched. It files them by tile and gives each tile's lines for the
//! renderer to check its plumbing with. The street model, lane graph and meshes are built on this in the phases
//! that follow; they recompute only what [`Store::take_dirty`] reports.
//!
//! Phase 2 begins with [`tags`]: a way's tags read by the wiki's rules, once, for every stage after. Phase 3 begins
//! with [`regions`]: which junction nodes make one junction, [`movements`]: where each lane arriving there goes, and
//! [`graph`]: every lane linked to the next, and [`connect`]: what connecting two lanes writes.
//!
//! Positions are longitude and latitude in degrees as iD has them; lengths are in metres.

pub mod access;
pub mod areas;
pub mod arrows;
mod barriers;
pub mod batch;
pub mod connect;
pub mod crossings;
pub mod direction_signs;
pub mod dressing;
pub mod facts;
pub mod features;
pub mod fit;
pub mod fixtures;
pub mod geo;
pub mod graph;
pub mod guidance;
pub mod handles;
pub mod heads;
pub mod id_style;
pub mod json;
pub mod junctions;
pub mod labels;
pub mod lane_colours;
pub mod lane_route;
pub mod lane_routes;
pub mod lane_search;
pub mod layout;
pub mod leads;
pub mod limits;
pub mod map_labels;
pub mod map_lines;
pub mod map_points;
pub mod markings;
pub mod mesh;
pub mod movements;
pub mod network;
pub mod paint;
pub mod reference;
pub mod regions;
pub mod reservation;
pub mod roads;
pub mod roadside;
pub mod route;
pub mod route_lines;
pub mod signs;
pub mod store;
pub mod structures;
pub mod surfaces;
pub mod symbols;
pub mod tags;
pub mod tiles;
pub mod values;
pub mod why;
pub mod works;

pub use batch::{Batch, DecodeError};
pub use store::{Id, Member, MemberKind, Node, Relation, Store, Tags, Way};
pub use tiles::{TileIndex, TileKey};

/// A number no other call gives: what is kept of a piece of the map is as it was while its stamp is the same
pub(crate) fn stamp() -> u64 {
    static LAST: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);
    LAST.fetch_add(1, std::sync::atomic::Ordering::Relaxed) + 1
}

/// The length of a vector. (`f64::hypot` guards against numbers far larger and smaller than any on a map, and takes
/// twenty times as long in the browser, where it is done in software.)
pub(crate) fn hypot(x: f64, y: f64) -> f64 {
    (x * x + y * y).sqrt()
}
