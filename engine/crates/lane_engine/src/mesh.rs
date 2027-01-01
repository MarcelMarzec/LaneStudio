//! The lane layer's meshes, by tile and zoom tier (plan step 2d).
//!
//! Each road is filed under the zoom 14 tile its first node is in, like a way in [`crate::tiles`], and a tile's mesh
//! holds the lanes of its roads: each lane a strip of triangles between its two edges, the edges as lines, and a pick
//! record per lane (its way, its lane and the triangles it covers). Positions are iD's Web Mercator from the tile's
//! corner, as the way lines are.
//!
//! Junctions (step 3c) are filed the same way, under their first node's tile, as [`crate::dressing`] draws them: each
//! node's surface as triangles in the junctions' colour, and its kerbs, guide lines and stop lines as lines.
//!
//! One mesh serves each zoom tier: its lines are simplified to a quarter of a pixel at the tier's lowest zoom, and the
//! renderer scales widths in the shader, so it never meshes again while you zoom within a tier.

use std::collections::{BTreeSet, HashMap, HashSet};
use std::f64::consts::PI;

use crate::arrows;
use crate::dressing::{self, Area, Dressing, Ground};
use crate::fit::SectionLines;
use crate::geo::EARTH_RADIUS_M;
use crate::junctions::{self, Control, Geometry};
use crate::lane_colours::{self, LaneColours};
use crate::markings::{Fill, Marking, MarkingTiles, Pattern};
use crate::movements::{self, Weights};
use crate::network::{Changes, RoadId};
use crate::paint::{self, Kind, Stroke};
use crate::reference::{Point, add, dot, len, scale, sub};
use crate::roads::{RoadShape, Roads};
use crate::roadside::{Orientation, Parking, Strip, StripKind, Use};
use crate::signs::SignTiles;
use crate::store::{Id, Store};
use crate::surfaces::{self, Look, Texture};
use crate::tags::lanes::Direction;
use crate::tags::profile::Dash;
use crate::tiles::{TileKey, mercator, tile_of, tile_origin};
use crate::why::lane_guessed;

/// The lowest zoom of each tier: 16 and 17, 18 and 19, 20 on. Nothing is drawn below 16, where iD loads no data.
pub const TIER_ZOOMS: [u32; 3] = [16, 18, 20];
/// How far a simplified line may stray, in pixels at its tier's lowest zoom
const SIMPLIFY_PX: f64 = 0.25;

/// What one pick record holds, in numbers: the way, the lane's direction (0 forward, 1 backward, 2 both ways; or 3 for
/// a shoulder, 4 for a node drawn as a surface, whose id is in the way's place) and index as the way's tags number them
/// (a shoulder's 0 on its way's left, 1 on its right), the places in the way's nodes its piece runs between, its box (min x, min y, max x, max y), and its first vertex and vertex count
pub const PICK_NUMBERS: usize = 11;
/// What one fill vertex holds, in 32-bit words: x, y, its colour as four bytes, and how it is drawn ([`Texture::word`]):
/// twice its texture (0 for paint), plus 1 if its lane is a guess (shaded when guess shading is on)
pub const FILL_WORDS: usize = 4;

/// What one painted segment holds, in 32-bit words: x1, y1, x2, y2; its width, mark, gap and how far along its line
/// it starts, all in the tile's units (radians of Web Mercator); and its colour as four bytes. A gap of 0 is a
/// continuous line; a width of 0 a hairline, one pixel wide at every zoom; a negative width, mark or gap is in CSS
/// pixels ([`Dash::px`]).
pub const PAINT_WORDS: usize = 9;

/// What one label holds, in 32-bit words: x, y (the tile's units), its angle (radians anticlockwise from east, along
/// the road), its kind (0 a lane's label, 1 a road number shield), the zoom it shows from, its priority, and its text
/// and background colours as four bytes each. Its words are in [`TileMesh::label_text`], in the same order.
pub const LABEL_WORDS: usize = 8;
/// A lane's label sits this far back from the end it drives to, behind its arrows, in metres
const LABEL_BACK_M: f64 = 14.0;
/// Lane labels show from this zoom; shields from the first tier
const LANE_LABEL_ZOOM: u32 = 19;

/// A tile's mesh for one tier
#[derive(Clone, Debug, Default, PartialEq)]
pub struct TileMesh {
    /// triangles, three vertices each: x, y, the colour's bits and how it is drawn ([`FILL_WORDS`] a vertex)
    pub fills: Vec<f32>,
    /// how many vertices of the fills, and segments of the lines, are drawn before every tile's roads (mapped areas
    /// under them, water, the track bed a road crosses)
    pub under: (usize, usize),
    /// the first vertex of the fills drawn over every tile's roads (paint filled as shapes, mapped markings), since a
    /// road crossing a tile edge is meshed in each tile it crosses
    pub over: usize,
    /// junction paint filled as shapes, until it is put over the roads
    teeth: Vec<f32>,
    /// the lines painted between lanes, kerbs, guide and stop lines, a segment at a time ([`PAINT_WORDS`] each)
    pub lines: Vec<f32>,
    /// a record per lane, shoulder and turning head or bay ([`PICK_NUMBERS`] each)
    pub picks: Vec<f64>,
    /// labels ([`LABEL_WORDS`] each), and each one's words
    pub labels: Vec<f32>,
    pub label_text: Vec<String>,
}

/// Adds a triangle, in the tile's units, to fill vertices: every fill goes through here, with its [`Look`]
pub(crate) fn push_look(fills: &mut Vec<f32>, triangle: [[f64; 2]; 3], look: Look, guess: bool) {
    let bits = f32::from_bits(u32::from_le_bytes(look.colour));
    let word = look.texture.word(guess);
    for p in triangle {
        fills.extend([p[0] as f32, p[1] as f32, bits, word]);
    }
}

/// Paint on a surface: never faded with it
fn paint(colour: [u8; 4]) -> Look {
    Look {
        colour,
        texture: Texture::Paint,
    }
}

/// A surface in a mode's colour
fn laid(colour: u32) -> Look {
    Look {
        colour: lane_colours::rgba(colour),
        texture: Texture::Solid,
    }
}

impl TileMesh {
    /// Adds a triangle of a surface or of paint, in the tile's units
    pub(crate) fn push_fill(&mut self, triangle: [[f64; 2]; 3], look: Look) {
        push_look(&mut self.fills, triangle, look, false);
    }

    /// Fills the band between two lines running the same way
    fn push_band(&mut self, left: &[[f64; 2]], right: &[[f64; 2]], look: Look) {
        for triangle in strip_triangles(left, right) {
            self.push_fill(triangle, look);
        }
    }

    /// Adds a label at a point of the tile
    fn push_label(
        &mut self,
        at: [f64; 2],
        angle: f64,
        kind: f32,
        zoom: u32,
        priority: f32,
        label: &crate::labels::Label,
    ) {
        self.labels.extend([
            at[0] as f32,
            at[1] as f32,
            angle as f32,
            // (a lane's plain note is outlined, not boxed)
            if kind == 0.0 && crate::labels::is_plain(label) {
                f32::from(crate::signs::Face::Note as u8)
            } else {
                kind
            },
            zoom as f32,
            priority,
            f32::from_bits(u32::from_le_bytes(label.colour)),
            f32::from_bits(u32::from_le_bytes(label.background)),
        ]);
        self.label_text.push(label.text.clone());
    }

    /// Adds a sign or a point in the street: its angle is the way it faces, and its words end with the node it is of
    fn push_sign(&mut self, at: [f64; 2], sign: &crate::signs::Sign, zoom: u32, priority: f32) {
        use crate::signs::{Face, NO_FACING, NODE_MARK};
        let picture = matches!(sign.face, Face::Picture | Face::Post | Face::Ground);
        let angle = if picture || matches!(sign.face, Face::Signal | Face::Wigwag | Face::Direction) {
            sign.facing.unwrap_or(NO_FACING)
        } else {
            0.0
        };
        self.push_label(at, angle, sign.face as u8 as f32, zoom, priority, &sign.label);
        if let (true, Some(node), Some(text)) = (picture, sign.node, self.label_text.last_mut()) {
            text.push(NODE_MARK);
            text.push_str(&node.to_string());
        }
    }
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

    /// The tiles of the roads any of these ways is part of
    pub fn tiles_of(&self, roads: &Roads, ways: &HashSet<Id>) -> Vec<TileKey> {
        self.road_tile
            .iter()
            .filter(|(id, _)| {
                roads
                    .shape(**id)
                    .is_some_and(|shape| shape.sections.iter().any(|s| ways.contains(&s.way)))
            })
            .map(|(_, tile)| *tile)
            .collect()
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

    /// A tile's mesh for a tier (an index into [`TIER_ZOOMS`]), its lanes in a mode's `colours` where they are on. What
    /// `kept` holds of it from the last time and hasn't changed since is not meshed again.
    #[allow(clippy::too_many_arguments)]
    pub fn mesh(
        &self,
        roads: &Roads,
        junctions: &JunctionTiles,
        markings: &MarkingTiles,
        signs: &SignTiles,
        colours: &LaneColours,
        key: TileKey,
        tier: usize,
        mut kept: Option<&mut KeptMesh>,
    ) -> TileMesh {
        let zoom = TIER_ZOOMS[tier.min(TIER_ZOOMS.len() - 1)];
        let (ox, oy) = tile_origin(key);
        let mut mesh = TileMesh::default();
        if let Some(kept) = &mut kept {
            kept.start((key, tier), &mut mesh);
        }
        let marked = [markings.stamp(key), 0, 0, 0];
        // the gaps between carriageways, under whatever is mapped there
        for shape in self.roads(key).iter().filter_map(|id| roads.shape(*id)) {
            mesh_reservations(shape, (ox, oy), &mut mesh);
        }
        // mapped areas under the roads, the largest first, so a car park's spaces and a plaza's islands lie on it; then
        // the paths, each one's rounded ends before any path, so where two meet neither covers the other
        add_part(&mut kept, Part::Under, marked, &mut mesh, |mesh| {
            let mut under: Vec<(f64, &Marking)> = (markings.in_tile(key).into_iter())
                .filter(|m| m.under)
                .map(|m| (m.size(), m))
                .collect();
            under.sort_by(|a, b| b.0.total_cmp(&a.0));
            for (_, m) in &under {
                mesh_ends(m, (ox, oy), zoom, mesh);
            }
            for (_, m) in &under {
                mesh_marking(m, (ox, oy), zoom, mesh);
            }
        });
        mesh.under = (mesh.fills.len() / FILL_WORDS, mesh.lines.len() / PAINT_WORDS);
        for (id, ways, ground, g, dressing) in junctions.in_tile(key) {
            let stamps = [junctions.stamp_at(id), colours.stamp(), 0, 0];
            add_part(&mut kept, Part::Junction(id), stamps, &mut mesh, |mesh| {
                let surface = colours.junction(ways).map_or(ground, laid);
                mesh_junction(g, dressing, surface, (ox, oy), zoom, mesh);
            });
        }
        // (the lowest first: what is drawn last is what shows)
        let mut here = self.roads(key);
        here.sort_by_key(|id| roads.shape(*id).map(|shape| shape.order));
        for id in here {
            if let (Some(shape), Some(road)) = (roads.shape(id), roads.network.road(id)) {
                let ends = [road.nodes.first(), road.nodes.last()].map(|n| n.copied());
                let [first, last] = ends.map(|n| n.map_or(0, |n| junctions.stamp_at(n)));
                let stamps = [roads.stamp(id), first, last, colours.stamp()];
                add_part(&mut kept, Part::Road(id), stamps, &mut mesh, |mesh| {
                    let ends = ends.map(|n| n.and_then(|n| junctions.at(n)));
                    mesh_road(id, shape, ends, colours, (ox, oy), zoom, mesh);
                });
            }
        }
        // (junction paint filled as shapes, as teeth, goes over the roads' ends)
        mesh.over = mesh.fills.len() / FILL_WORDS;
        let teeth = std::mem::take(&mut mesh.teeth);
        mesh.fills.extend(teeth);
        // mapped markings on top of the lanes
        add_part(&mut kept, Part::Over, marked, &mut mesh, |mesh| {
            for m in markings.in_tile(key).into_iter().filter(|m| !m.under) {
                mesh_ends(m, (ox, oy), zoom, mesh);
                mesh_marking(m, (ox, oy), zoom, mesh);
            }
        });
        // what stands on tracks and in the water, and paint off the roads
        if zoom >= MARKING_DETAIL_ZOOM {
            for fixture in markings.fixtures.in_tile(key) {
                mesh_fixture(fixture, (ox, oy), &mut mesh);
            }
        }
        // signs off the roads, where they stand
        if zoom >= MARKING_DETAIL_ZOOM {
            for (at, sign, rank) in signs.in_tile(key) {
                let (x, y) = mercator(at[0], at[1]);
                mesh.push_sign(
                    [x - ox, y - oy],
                    sign,
                    rank.zoom.max(MARKING_DETAIL_ZOOM),
                    rank.priority,
                );
            }
        }
        if let Some(kept) = kept {
            kept.finish(&mesh);
        }
        mesh
    }
}

/// A piece of a tile's mesh, kept by itself
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
enum Part {
    Under,
    Over,
    Junction(Id),
    Road(RoadId),
}

/// The pieces of the mesh of a tile's tier last made, for while it is edited: a step of a drag changes a road or two, and
/// the rest is put together again as it was. Each piece has the stamps of what it was made from ([`crate::stamp`]).
#[derive(Debug, Default)]
pub struct KeptMesh {
    of: Option<(TileKey, usize)>,
    parts: HashMap<Part, ([u64; 4], TileMesh, bool)>,
    /// how much the whole came to last time
    sizes: [usize; 4],
}

impl KeptMesh {
    /// The tile and tier it is of
    pub fn of(&self) -> Option<(TileKey, usize)> {
        self.of
    }

    fn start(&mut self, of: (TileKey, usize), mesh: &mut TileMesh) {
        if self.of != Some(of) {
            *self = Self {
                of: Some(of),
                ..Self::default()
            };
        }
        for (_, _, used) in self.parts.values_mut() {
            *used = false;
        }
        let [fills, lines, picks, labels] = self.sizes.map(|size| size + size / 16);
        mesh.fills.reserve(fills);
        mesh.lines.reserve(lines);
        mesh.picks.reserve(picks);
        mesh.labels.reserve(labels);
    }

    fn finish(&mut self, mesh: &TileMesh) {
        self.parts.retain(|_, (_, _, used)| *used);
        self.sizes = [mesh.fills.len(), mesh.lines.len(), mesh.picks.len(), mesh.labels.len()];
    }
}

/// Adds a piece to a tile's mesh: as it was `kept`, where its stamps are the same, else as `make` makes it
fn add_part(
    kept: &mut Option<&mut KeptMesh>,
    part: Part,
    stamps: [u64; 4],
    mesh: &mut TileMesh,
    make: impl FnOnce(&mut TileMesh),
) {
    let Some(kept) = kept else { return make(mesh) };
    let entry = kept.parts.entry(part).or_default();
    if entry.0 != stamps {
        let mut made = TileMesh::default();
        make(&mut made);
        (entry.0, entry.1) = (stamps, made);
    }
    entry.2 = true;
    let piece = &entry.1;
    // (a pick record says which vertices are its own)
    let first = (mesh.fills.len() / FILL_WORDS) as f64;
    for pick in piece.picks.chunks(PICK_NUMBERS) {
        mesh.picks.extend(pick);
        let at = mesh.picks.len() - 2;
        mesh.picks[at] += first;
    }
    mesh.fills.extend(&piece.fills);
    mesh.teeth.extend(&piece.teeth);
    mesh.lines.extend(&piece.lines);
    mesh.labels.extend(&piece.labels);
    mesh.label_text.extend(piece.label_text.iter().cloned());
}

/// Every junction's geometry, by its first node, and the tile it is filed under
#[derive(Debug, Default)]
pub struct JunctionTiles {
    junctions: HashMap<Id, (TileKey, Geometry)>,
    /// those filed under each tile, in order of their first node
    by_tile: HashMap<TileKey, BTreeSet<Id>>,
    /// each as it is drawn, and which junction (or join) each of their nodes is in
    dressings: HashMap<Id, Dressing>,
    of_node: HashMap<Id, Id>,
    /// each junction's roads, the most major first: a mode's colours paint it as that road ([`LaneColours::junction`])
    roads: HashMap<Id, Vec<Id>>,
    /// what each junction's ground is made of ([`junction_ground`])
    grounds: HashMap<Id, Look>,
    /// what each junction was worked out from: its nodes, then every node of the roads leaving it and inside it, as far
    /// as they were followed
    made_from: HashMap<Id, (Vec<Id>, Vec<Id>)>,
    /// the junctions each node is among those of
    near: HashMap<Id, Vec<Id>>,
    /// another number for a junction each time it changes ([`crate::stamp`])
    stamps: HashMap<Id, u64>,
}

/// A junction as it was before it was worked out again
struct Was {
    tile: TileKey,
    geometry: Geometry,
    dressing: Option<Dressing>,
    ground: Option<Look>,
    stamp: Option<u64>,
}

/// What a junction's ground is made of: what most of its most major roads are (`surface=*`), a road running through
/// counting twice. Cobbles run on through a street's own corners, and tarmac across the end of a gravel drive.
fn junction_ground(store: &Store, nodes: &[Id], ways: &[Id]) -> Look {
    let of = |way: &Id| {
        let way = store.way(*way)?;
        let get = |key: &str| way.tags.iter().find(|(k, _)| k == key).map(|(_, v)| v.as_str());
        let ends = [way.nodes.first(), way.nodes.last()];
        let through = nodes.iter().any(|n| way.nodes.contains(n) && !ends.contains(&Some(n)));
        let made_of = surfaces::material(get("surface")).unwrap_or(surfaces::Material::Asphalt);
        Some((
            junctions::highway_rank(get("highway").unwrap_or("")),
            made_of,
            1 + usize::from(through),
        ))
    };
    let found: Vec<_> = ways.iter().filter_map(of).collect();
    let top = found.iter().map(|(rank, ..)| *rank).max();
    let mut counts: Vec<(surfaces::Material, usize)> = vec![];
    for (_, made_of, n) in found.iter().filter(|(rank, ..)| Some(*rank) == top) {
        match counts.iter_mut().find(|(m, _)| m == made_of) {
            Some((_, count)) => *count += n,
            None => counts.push((*made_of, *n)),
        }
    }
    let most = counts.iter().map(|(_, n)| *n).max();
    match counts.iter().find(|(_, n)| Some(*n) == most) {
        Some((made_of, _)) if *made_of != surfaces::Material::Asphalt => surfaces::of(*made_of),
        _ => surfaces::plain(JUNCTION_COLOUR),
    }
}

/// What a road's own ground is made of, where its lanes are all alike: its end's round and its turning heads are laid
/// as they are
fn road_ground(shape: &RoadShape, s: usize) -> Look {
    let mut looks = shape.looks.get(s).into_iter().flatten().map(|look| lane_surface(*look));
    let first = looks.next();
    first
        .filter(|first| looks.all(|look| look == *first))
        .unwrap_or(surfaces::plain(ROAD_COLOUR))
}

/// The nodes near which a batch changed something a junction may be worked out from: those of the ways it changed (as
/// [`Store::take_dirty`] gives them), and the nodes it changed or took off a way ([`Store::take_dirty_nodes`])
pub fn changed_nodes(store: &Store, ways: &[Id], nodes: &[Id]) -> HashSet<Id> {
    let mut changed: HashSet<Id> = nodes.iter().copied().collect();
    for way in ways.iter().filter_map(|id| store.way(*id)) {
        changed.extend(way.nodes.iter().copied());
    }
    changed
}

impl JunctionTiles {
    pub fn new() -> Self {
        Self::default()
    }

    /// Works out the junctions a batch changed something at again ([`changed_nodes`]), or with `None` every one, and
    /// returns the tiles of those that changed, appeared or went. The roads are those the batch left.
    pub fn update(
        &mut self,
        store: &Store,
        roads: &Roads,
        weights: &Weights,
        changed: Option<&HashSet<Id>>,
    ) -> Vec<TileKey> {
        let (regions, arms, lanes) = (roads.regions(), roads.arms(), roads.network.arms());
        let nodes: HashSet<Id> = match changed {
            Some(changed) => changed.union(roads.changed_regions()).copied().collect(),
            None => (arms.keys().chain(lanes.keys()).chain(self.near.keys()))
                .copied()
                .collect(),
        };
        // the junctions worked out from any of those nodes are taken out, and every one their nodes are in now found again
        let mut before: HashMap<Id, Was> = HashMap::new();
        let mut again: HashSet<Id> = nodes.clone();
        for id in nodes
            .iter()
            .filter_map(|n| self.near.get(n))
            .flatten()
            .copied()
            .collect::<HashSet<_>>()
        {
            if let Some((of, _)) = self.made_from.get(&id) {
                again.extend(of);
            }
            before.extend(self.take(id).map(|was| (id, was)));
        }
        let mut found: BTreeSet<Id> = BTreeSet::new();
        let mut joined: BTreeSet<Id> = BTreeSet::new();
        for node in again {
            match regions.of(node) {
                Some(region) => found.extend(region.first()),
                None => {
                    joined.insert(node);
                }
            }
        }
        for first in found.iter() {
            before.extend(self.take(*first).map(|was| (*first, was)));
        }
        let asked = found.iter().filter_map(|first| regions.get(*first));
        for j in movements::solve_these(store, arms, asked, weights) {
            let (Some(&first), Some(g)) = (
                j.nodes.first(),
                junctions::geometry_with(store, arms, &j, &|k| roads.across(k)),
            ) else {
                continue;
            };
            let Some(node) = store.node(first) else { continue };
            let dressing = dressing::junction(store, roads, arms, &j, weights);
            let mut ways: Vec<Id> = j.arms.iter().map(|arm| arm.way).collect();
            let rank = |way: &Id| {
                let tags = store.way(*way).map(|w| &w.tags);
                let highway = tags.and_then(|t| t.iter().find(|(k, _)| k == "highway").map(|(_, v)| v.as_str()));
                std::cmp::Reverse(junctions::highway_rank(highway.unwrap_or("")))
            };
            ways.sort_by_key(|way| (rank(way), *way));
            ways.dedup();
            let ground = junction_ground(store, &j.nodes, &ways);
            let mut near = j.nodes.clone();
            near.extend(j.arms.iter().flat_map(|arm| arm.path.iter().copied()));
            near.extend(j.links.iter().flat_map(|link| link.nodes.iter().copied()));
            near.sort_unstable();
            near.dedup();
            let tile = tile_of(node.lon, node.lat);
            self.put(first, tile, g, dressing, ground, ways, (j.nodes, near));
        }
        // and the roads meeting where no junction is: driveways and parking aisles
        for node in joined {
            let Some(join) = junctions::join_at(store, regions, lanes, node, &|k| roads.across(k)) else {
                continue;
            };
            if let (Some(at), Some(g)) = (store.node(node), junctions::join_geometry(&join)) {
                let dressing = dressing::join(store, roads, &join);
                let ground = junction_ground(store, &[node], &join.ways);
                let tile = tile_of(at.lon, at.lat);
                self.put(node, tile, g, dressing, ground, join.ways, (vec![node], vec![node]));
                found.insert(node);
            }
        }
        let mut changed: HashSet<TileKey> = HashSet::new();
        for id in &found {
            let Some((tile, g)) = self.junctions.get(id) else {
                continue;
            };
            let was = before.remove(id);
            let same = was.as_ref().is_some_and(|was| {
                was.tile == *tile
                    && was.geometry == *g
                    && was.dressing.as_ref() == self.dressings.get(id)
                    && was.ground.as_ref() == self.grounds.get(id)
            });
            if same {
                self.stamps
                    .extend(was.and_then(|was| was.stamp).map(|stamp| (*id, stamp)));
            } else {
                changed.extend(was.map(|was| was.tile).iter().chain([tile]));
            }
        }
        changed.extend(before.values().map(|was| was.tile));
        let mut tiles: Vec<TileKey> = changed.into_iter().collect();
        tiles.sort_unstable();
        tiles
    }

    /// Takes a junction out
    fn take(&mut self, id: Id) -> Option<Was> {
        let (nodes, near) = self.made_from.remove(&id)?;
        for node in near {
            if let Some(ids) = self.near.get_mut(&node) {
                ids.retain(|i| *i != id);
                if ids.is_empty() {
                    self.near.remove(&node);
                }
            }
        }
        for node in nodes {
            self.of_node.remove(&node);
        }
        self.roads.remove(&id);
        let (tile, geometry) = self.junctions.remove(&id)?;
        if let Some(ids) = self.by_tile.get_mut(&tile) {
            ids.remove(&id);
            if ids.is_empty() {
                self.by_tile.remove(&tile);
            }
        }
        Some(Was {
            tile,
            geometry,
            dressing: self.dressings.remove(&id),
            ground: self.grounds.remove(&id),
            stamp: self.stamps.remove(&id),
        })
    }

    /// Puts a junction in, by its first node: `made_from` its nodes, then every node it was worked out from
    #[allow(clippy::too_many_arguments)]
    fn put(
        &mut self,
        id: Id,
        tile: TileKey,
        geometry: Geometry,
        dressing: Dressing,
        ground: Look,
        ways: Vec<Id>,
        made_from: (Vec<Id>, Vec<Id>),
    ) {
        for node in &made_from.1 {
            self.near.entry(*node).or_default().push(id);
        }
        self.of_node.extend(made_from.0.iter().map(|n| (*n, id)));
        self.made_from.insert(id, made_from);
        self.by_tile.entry(tile).or_default().insert(id);
        self.junctions.insert(id, (tile, geometry));
        self.dressings.insert(id, dressing);
        self.grounds.insert(id, ground);
        self.roads.insert(id, ways);
        self.stamps.insert(id, crate::stamp());
    }

    /// Every tile with a junction in it, in order
    pub fn tiles(&self) -> Vec<TileKey> {
        let mut tiles: Vec<TileKey> = self.by_tile.keys().copied().collect();
        tiles.sort_unstable();
        tiles
    }

    /// A junction's geometry, by its first node
    pub fn geometry(&self, junction: Id) -> Option<&Geometry> {
        self.junctions.get(&junction).map(|(_, g)| g)
    }

    /// The line a junction (by its first node) lays between two of its lanes, each by its arm and place there
    pub fn connector(&self, junction: Id, from: (usize, usize), to: (usize, usize)) -> Option<Vec<(f64, f64)>> {
        let (_, g) = self.junctions.get(&junction)?;
        let found = g.connectors.iter().find(|c| c.from == from && c.to == to);
        found.map(|c| c.line.clone())
    }

    /// The junction (or join) a node is in, as it is drawn
    fn at(&self, node: Id) -> Option<&Dressing> {
        self.dressings.get(self.of_node.get(&node)?)
    }

    /// Another number whenever the junction (or join) a node is in may be drawn differently
    fn stamp_at(&self, node: Id) -> u64 {
        let first = self.of_node.get(&node);
        first
            .and_then(|first| self.stamps.get(first))
            .copied()
            .unwrap_or_default()
    }

    /// How a junction is drawn, by its first node
    pub fn dressing(&self, node: Id) -> Option<&Dressing> {
        self.dressings.get(&node)
    }

    /// The junctions filed under a tile, in order of their first node: their roads, what their ground is made of, their
    /// geometry and how they are drawn
    fn in_tile(&self, key: TileKey) -> Vec<(Id, &[Id], Look, &Geometry, &Dressing)> {
        let here = self.by_tile.get(&key).into_iter().flatten();
        here.filter_map(|id| {
            let ways = self.roads.get(id).map_or(&[][..], Vec::as_slice);
            let (_, g) = self.junctions.get(id)?;
            Some((*id, ways, *self.grounds.get(id)?, g, self.dressings.get(id)?))
        })
        .collect()
    }

    /// The tiles of the junctions any of these ways meets at
    pub fn tiles_of(&self, ways: &HashSet<Id>) -> Vec<TileKey> {
        self.junctions
            .iter()
            .filter(|(id, _)| {
                self.roads
                    .get(id)
                    .is_some_and(|roads| roads.iter().any(|way| ways.contains(way)))
            })
            .map(|(_, (tile, _))| *tile)
            .collect()
    }
}

/// a roundabout's ring between two roads, shorter than this, keeps only the lane line by its island
const RING_STUB_M: f64 = 10.0;
/// a road the junctions cover shows the lines between its lanes where at least this much of it is left between them
const SHORTEST_OWN_LINE_M: f64 = 3.0;

/// The colour of a junction's surface, as four bytes
const JUNCTION_COLOUR: [u8; 4] = [74, 80, 94, 139];

/// Adds a junction's surfaces, kerbs, guide lines and stop lines to a tile's mesh
///
/// Filled paint drawn over the roads' ends (a give-way line of teeth) goes in the mesh's `teeth`
fn mesh_junction(g: &Geometry, drawn: &Dressing, surface: Look, tile: (f64, f64), zoom: u32, mesh: &mut TileMesh) {
    let Some(&(lon0, lat0)) = drawn
        .surfaces
        .first()
        .map(|(middle, _)| middle)
        .or_else(|| g.minis.first()?.circle.first())
    else {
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
    let per_radian = EARTH_RADIUS_M * lat0.to_radians().cos();
    // each node's surface: a fan from its node, which sees it whole
    for (middle, ring) in &drawn.surfaces {
        let middle = to_tile(&to_m(middle));
        let mut points: Vec<Point> = ring.iter().map(to_m).collect();
        points.extend(points.first().copied());
        let points: Vec<[f64; 2]> = simplify(&points, tolerance).iter().map(to_tile).collect();
        for w in points.windows(2) {
            mesh.push_fill([middle, w[0], w[1]], surface);
        }
    }
    // a mini-roundabout's circle of road, a click on which is its node, and its white disc over the roads' ends
    for mini in &g.minis {
        let circle: Vec<Point> = mini.circle.iter().map(to_m).collect();
        fill_picked(
            &circle,
            &to_tile,
            surface,
            [mini.node as f64, PICK_NODE, 0.0, 0.0, 0.0],
            mesh,
        );
        let disc: Vec<Point> = mini.disc.iter().map(to_m).collect();
        for t in ear_clip(&disc) {
            push_look(
                &mut mesh.teeth,
                t.map(|p| to_tile(&p)),
                paint(crate::crossings::MINI_DISC),
                false,
            );
        }
    }
    for mini in &g.minis {
        let mut edge: Vec<Point> = mini.disc.iter().map(to_m).collect();
        edge.extend(edge.first().copied());
        push_stroke(mesh, &edge, &to_tile, &crate::crossings::mini_edge(), per_radian);
    }
    // the verges and pavements round its corners, as the roads' are filled
    for corner in &drawn.pavements {
        let line = |line: &[(f64, f64)]| -> Vec<[f64; 2]> { line.iter().map(|p| to_tile(&to_m(p))).collect() };
        let pavement = strip_look(&corner.strip, surface);
        mesh.push_band(&line(&corner.inner), &line(&corner.outer), pavement);
    }
    let line = |line: &[(f64, f64)]| -> Vec<Point> { simplify(&line.iter().map(to_m).collect::<Vec<_>>(), tolerance) };
    for kerb in &drawn.kerbs {
        push_stroke(mesh, &line(kerb), &to_tile, &KERB_STROKE, per_radian);
    }
    // each lane's edges across it
    if zoom >= GUIDE_ZOOM {
        for guide in &drawn.guides {
            let line = line(&guide.line);
            for stroke in &guide.strokes {
                push_stroke(mesh, &moved(&line, stroke.offset), &to_tile, stroke, per_radian);
            }
        }
    }
    if zoom >= ARROW_ZOOM {
        let stroke = Stroke {
            offset: 0.0,
            dash: Dash {
                width: 0.2,
                mark: 0.0,
                gap: 0.0,
            },
            colour: [255, 255, 255, 235],
        };
        for triangle in &drawn.triangles {
            push_stroke(mesh, &line(triangle), &to_tile, &stroke, per_radian);
        }
    }
    // each approach's line by what its traffic stops for, as the region paints it
    for (control, line) in &drawn.stops {
        let metres: Vec<Point> = line.iter().map(to_m).collect();
        // a signal's head a metre past the stop line's kerb end: keeping left its first point, keeping right its second
        if *control == Control::Signals
            && zoom >= MARKING_DETAIL_ZOOM
            && let [a, b] = metres[..]
        {
            let (end, other) = if g.keep_left { (a, b) } else { (b, a) };
            let d = sub(end, other);
            let n = len(d).max(1e-9);
            let at = [end[0] + d[0] / n, end[1] + d[1] / n];
            // facing the traffic it stops: `d` points to that traffic's near side
            let k = if g.keep_left { 1.0 } else { -1.0 };
            let facing = (-d[1] * k).atan2(d[0] * k);
            let head = crate::signs::signal_head().facing(Some(facing));
            mesh.push_sign(to_tile(&at), &head, MARKING_DETAIL_ZOOM, SIGN_PRIORITY);
        }
        let paint = g.profile.and_then(|p| p.paint.as_ref());
        if let Some(paint) =
            paint.filter(|p| p.give_way_teeth && *control == Control::GiveWay && zoom >= MARKING_DETAIL_ZOOM)
        {
            // the teeth point at the traffic coming, which runs over the line with its left end on the left
            let look = self::paint(paint.colour);
            let size = (paint.give_way.mark, paint.give_way.width, paint.give_way.gap);
            for t in teeth_sized(&metres, size) {
                push_look(&mut mesh.teeth, t.map(|p| to_tile(&p)), look, false);
            }
            continue;
        }
        for stroke in paint::control_strokes(*control, g.profile) {
            push_stroke(mesh, &moved(&metres, stroke.offset), &to_tile, &stroke, per_radian);
        }
    }
}

/// Lanes' edges across junctions are drawn from this zoom
const GUIDE_ZOOM: u32 = 18;

/// A line moved `offset` metres to its right
fn moved(line: &[Point], offset: f64) -> Vec<Point> {
    if offset == 0.0 {
        line.to_vec()
    } else {
        offset_line(line, offset)
    }
}

/// Adds a line's segments to a mesh, painted as `stroke` (sizes in metres, `per_radian` metres to the tile's units, or
/// negative in pixels)
fn push_stroke(
    mesh: &mut TileMesh,
    metres: &[Point],
    to_tile: &dyn Fn(&Point) -> [f64; 2],
    stroke: &Stroke,
    per_radian: f64,
) {
    let bits = f32::from_bits(u32::from_le_bytes(stroke.colour));
    let size = |m: f64| if m < 0.0 { m as f32 } else { (m / per_radian) as f32 };
    let mut along = 0.0;
    let mut previous: Option<(Point, [f64; 2])> = None;
    for p in metres {
        let here = to_tile(p);
        if let Some((m, t)) = previous {
            mesh.lines.extend([
                t[0] as f32,
                t[1] as f32,
                here[0] as f32,
                here[1] as f32,
                size(stroke.dash.width),
                size(stroke.dash.mark),
                size(stroke.dash.gap),
                size(along),
                bits,
            ]);
            along += len(sub(*p, m));
        }
        previous = Some((*p, here));
    }
}

/// Adds shapes in metres to a mesh: each filled, outlined or both
fn push_marks(
    marks: &[crate::crossings::Mark],
    to_tile: &dyn Fn(&Point) -> [f64; 2],
    per_radian: f64,
    mesh: &mut TileMesh,
) {
    for m in marks {
        if let (Some(sign), Some(at)) = (&m.sign, m.points.first()) {
            mesh.push_sign(to_tile(at), sign, MARKING_DETAIL_ZOOM, PAINTED_PRIORITY);
            continue;
        }
        if let Some(colour) = m.fill {
            for t in ear_clip(&m.points) {
                mesh.push_fill(t.map(|p| to_tile(&p)), paint(colour));
            }
        }
        if let Some(stroke) = &m.line {
            let mut line = m.points.clone();
            if m.closed
                && let Some(&first) = line.first()
            {
                line.push(first);
            }
            push_stroke(mesh, &line, to_tile, stroke, per_radian);
        }
    }
}

/// Adds what stands at a place ([`crate::fixtures`])
fn mesh_fixture(fixture: &crate::fixtures::Fixture, tile: (f64, f64), mesh: &mut TileMesh) {
    let (lon, lat) = fixture.at;
    let north = EARTH_RADIUS_M.to_radians();
    let east = north * lat.to_radians().cos();
    let to_tile = |p: &Point| -> [f64; 2] {
        let (x, y) = mercator(lon + p[0] / east, lat + p[1] / north);
        [x - tile.0, y - tile.1]
    };
    let per_radian = EARTH_RADIUS_M * lat.to_radians().cos();
    push_marks(&fixture.marks, &to_tile, per_radian, mesh);
}

/// A section's outer lines, left and right looking along the road: its roadside's outermost, else its lane edges
fn outer_lines(lines: &SectionLines) -> Option<(&[Point], &[Point])> {
    let left = lines.sides[0].last().or_else(|| lines.edges.first())?;
    let right = lines.sides[1].last().or_else(|| lines.edges.last())?;
    Some((left, right))
}

const PARAPET: [u8; 4] = [168, 168, 172, 240];
const TUNNEL: [u8; 4] = [16, 18, 22, 150];
const WALL: [u8; 4] = [150, 150, 155, 220];
const SLOPE: [u8; 4] = [150, 120, 80, 217];
/// a slope's wedges: how far from one to the next, how far down the slope, and how wide, in metres
const SLOPE_M: (f64, f64, f64) = (2.5, 2.0, 0.9);
const FORD: [u8; 4] = [70, 150, 230, 120];

/// A structure along a section (plan step 5f): parapets outside a bridge's edges, a tunnel's shade and dashed walls,
/// a slope's ticks on its sides, a ford's water across
fn mesh_structure(
    structure: crate::structures::Structure,
    lines: &SectionLines,
    tolerance: f64,
    to_tile: &dyn Fn(&Point) -> [f64; 2],
    per_radian: f64,
    mesh: &mut TileMesh,
) {
    use crate::structures::Structure;
    let Some((left, right)) = outer_lines(lines) else {
        return;
    };
    let stroke = |width: f64, mark: f64, gap: f64, colour: [u8; 4]| Stroke {
        offset: 0.0,
        dash: Dash { width, mark, gap },
        colour,
    };
    let fill = |mesh: &mut TileMesh, colour: [u8; 4], (left, right): (&[Point], &[Point])| {
        let l: Vec<[f64; 2]> = simplify(left, tolerance).iter().map(to_tile).collect();
        let r: Vec<[f64; 2]> = simplify(right, tolerance).iter().map(to_tile).collect();
        mesh.push_band(&l, &r, paint(colour));
    };
    // a line just outside each edge (left outward is to the line's left)
    let outside = |mesh: &mut TileMesh, d: f64, s: &Stroke| {
        push_stroke(
            mesh,
            &simplify(&offset_line(left, -d), tolerance),
            to_tile,
            s,
            per_radian,
        );
        push_stroke(
            mesh,
            &simplify(&offset_line(right, d), tolerance),
            to_tile,
            s,
            per_radian,
        );
    };
    // wedges down a slope, every 2.5 m, pointing downhill: an embankment falls away from the road, a cutting falls to it
    // from the ground outside
    let wedges = |mesh: &mut TileMesh, line: &[Point], outward: f64, embankment: bool| {
        for (at, u) in along_line(line, SLOPE_M.0 / 2.0).into_iter().skip(1).step_by(2) {
            let out = scale([u[1], -u[0]], outward * SLOPE_M.1);
            let half = scale(u, SLOPE_M.2 / 2.0);
            let (top, foot) = if embankment {
                (at, add(at, out))
            } else {
                (add(at, out), at)
            };
            mesh.push_fill(
                [add(top, half), foot, sub(top, half)].map(|p| to_tile(&p)),
                paint(SLOPE),
            );
        }
    };
    match structure {
        Structure::Bridge => outside(mesh, 0.25, &stroke(0.35, 0.0, 0.0, PARAPET)),
        Structure::Tunnel | Structure::Covered => {
            fill(mesh, TUNNEL, (left, right));
            outside(mesh, 0.15, &stroke(0.3, 1.0, 1.0, WALL));
        }
        Structure::Cutting { left: l, right: r } | Structure::Embankment { left: l, right: r } => {
            let embankment = matches!(structure, Structure::Embankment { .. });
            if l {
                wedges(mesh, left, -1.0, embankment);
            }
            if r {
                wedges(mesh, right, 1.0, embankment);
            }
        }
        // (the water crosses the carriageway, not the pavements)
        Structure::Ford => {
            if let (Some(left), Some(right)) = (lines.edges.first(), lines.edges.last()) {
                fill(mesh, FORD, (left, right));
            }
        }
    }
}

/// A line moved `d` metres to its right, each point along the mean of its segments' normals
pub(crate) fn offset_line(line: &[Point], d: f64) -> Vec<Point> {
    let normal = |a: Point, b: Point| {
        let v = sub(b, a);
        let l = len(v).max(1e-9);
        [v[1] / l, -v[0] / l]
    };
    (0..line.len())
        .map(|i| {
            let before = (i > 0).then(|| normal(line[i - 1], line[i]));
            let after = (i + 1 < line.len()).then(|| normal(line[i], line[i + 1]));
            let n = match (before, after) {
                (Some(a), Some(b)) => {
                    let m = [a[0] + b[0], a[1] + b[1]];
                    let l = len(m).max(1e-9);
                    // (the mitre: as far out as the segments' own offsets meet, within reason)
                    let scale = (1.0 / dot([m[0] / l, m[1] / l], a).max(0.5)).min(2.0);
                    [m[0] / l * scale, m[1] / l * scale]
                }
                (Some(a), None) | (None, Some(a)) => a,
                (None, None) => [0.0, 0.0],
            };
            [line[i][0] + n[0] * d, line[i][1] + n[1] * d]
        })
        .collect()
}

/// A lane's colour by its look: a coloured surface, else its type's colour (bus red, taxi and PSV amber, cycle green,
/// pedestrian sand, as today's layer), else the road's
fn look_colour(look: paint::Look) -> [u8; 4] {
    if let Some(c) = look.colour {
        return c;
    }
    match look.kind {
        // (each as the original's: its colour, half see-through, over the road's)
        Kind::Bus => [167, 49, 51, 180],
        Kind::Psv | Kind::Taxi => [188, 134, 35, 180],
        Kind::Bicycle => [37, 126, 82, 180],
        Kind::Pedestrian => [186, 175, 148, 189],
        _ => ROAD_COLOUR,
    }
}

/// A lane's surface: its [`look_colour`], or what an ordinary lane is made of (`surface=*`) where that isn't asphalt
fn lane_surface(look: paint::Look) -> Look {
    match look.surface {
        Some(material)
            if look.colour.is_none() && look.kind == Kind::General && material != surfaces::Material::Asphalt =>
        {
            surfaces::of(material)
        }
        _ => surfaces::plain(look_colour(look)),
    }
}

/// A pattern over a lane by its type, from zoom 18: stripes over a restricted lane (white) or a variable one (amber),
/// diamonds along an HOV lane, as today's layer draws them
fn mesh_lane_pattern(
    kind: Kind,
    left: &[Point],
    right: &[Point],
    to_tile: &dyn Fn(&Point) -> [f64; 2],
    per_radian: f64,
    mesh: &mut TileMesh,
) {
    let stroke = |colour: [u8; 4]| Stroke {
        offset: 0.0,
        dash: Dash::px(1.5, 0.0, 0.0),
        colour,
    };
    match kind {
        Kind::Restricted | Kind::Variable => {
            let (spacing, colour) = if kind == Kind::Restricted {
                (1.5, [255, 255, 255, 150])
            } else {
                (3.0, [230, 160, 30, 220])
            };
            let ring: Vec<Point> = left.iter().chain(right.iter().rev()).copied().collect();
            let stroke = stroke(colour);
            for segment in hatch(&ring, &[], Fill::Stripes, spacing, 45.0) {
                push_stroke(mesh, &segment, to_tile, &stroke, per_radian);
            }
        }
        // a lattice of small diamonds
        Kind::Hov => {
            let stroke = Stroke {
                offset: 0.0,
                dash: Dash::px(1.0, 0.0, 0.0),
                colour: [255, 255, 255, 110],
            };
            let ring: Vec<Point> = left.iter().chain(right.iter().rev()).copied().collect();
            for angle in [60.0, 120.0] {
                for segment in hatch(&ring, &[], Fill::Stripes, 1.2, angle) {
                    push_stroke(mesh, &segment, to_tile, &stroke, per_radian);
                }
            }
        }
        _ => {}
    }
}

/// The stripes over a lane in a mode's colour
fn mesh_laid_pattern(
    pattern: lane_colours::Pattern,
    left: &[Point],
    right: &[Point],
    to_tile: &dyn Fn(&Point) -> [f64; 2],
    per_radian: f64,
    mesh: &mut TileMesh,
) {
    use lane_colours::Pattern;
    let colour = match pattern {
        Pattern::Stripes | Pattern::Crossed => [0, 0, 0, 120],
        Pattern::BlueStripes => [29, 91, 191, 255],
        Pattern::WhiteStripes => [255, 255, 255, 200],
    };
    let stroke = Stroke {
        offset: 0.0,
        dash: Dash {
            width: if pattern == Pattern::Crossed { 0.2 } else { 0.5 },
            mark: 0.0,
            gap: 0.0,
        },
        colour,
    };
    let ring: Vec<Point> = left.iter().chain(right.iter().rev()).copied().collect();
    let angles: &[f64] = if pattern == Pattern::Crossed {
        &[45.0, 135.0]
    } else {
        &[45.0]
    };
    for &angle in angles {
        for segment in hatch(&ring, &[], Fill::Stripes, 3.0, angle) {
            push_stroke(mesh, &segment, to_tile, &stroke, per_radian);
        }
    }
}

/// The road's colour: a plain lane's, and what is on the carriageway beside the lanes
const ROAD_COLOUR: [u8; 4] = [67, 72, 82, 139];
/// an emergency bay's
const EMERGENCY_BAY: [u8; 4] = [214, 112, 30, 217];

fn direction_code(direction: Direction) -> f64 {
    match direction {
        Direction::Forward => 0.0,
        Direction::Backward => 1.0,
        Direction::BothWays => 2.0,
    }
}

/// What a pick record's second number says was picked, past the lanes' directions ([`direction_code`]): a shoulder
/// (its index 0 on its way's left, 1 on its right), or a node drawn as a surface, whose id is in the way's place
const PICK_SHOULDER: f64 = 3.0;
const PICK_NODE: f64 = 4.0;

/// Adds the pick record of what `mesh` was filled with since its vertex `first`: the way (or node), what it is and its
/// index, and the places of the first and last node of its piece in the way's nodes
fn push_pick(id: [f64; 5], first: usize, mesh: &mut TileMesh) {
    let count = mesh.fills.len() / FILL_WORDS - first;
    if count == 0 {
        return;
    }
    let bounds = mesh.fills[first * FILL_WORDS..].chunks(FILL_WORDS).fold(
        [f64::INFINITY, f64::INFINITY, f64::NEG_INFINITY, f64::NEG_INFINITY],
        |b, v| {
            let (x, y) = (f64::from(v[0]), f64::from(v[1]));
            [b[0].min(x), b[1].min(y), b[2].max(x), b[3].max(y)]
        },
    );
    mesh.picks.extend(id);
    mesh.picks.extend(bounds);
    mesh.picks.extend([first as f64, count as f64]);
}

/// Fills a ring, in metres, with its pick record
fn fill_picked(ring: &[Point], to_tile: &dyn Fn(&Point) -> [f64; 2], look: Look, id: [f64; 5], mesh: &mut TileMesh) {
    let first = mesh.fills.len() / FILL_WORDS;
    for t in ear_clip(ring) {
        mesh.push_fill(t.map(|p| to_tile(&p)), look);
    }
    push_pick(id, first, mesh);
}

/// Adds a road's turning heads and bays: the pavement round each, its surface, its kerbs and its island
fn mesh_heads(
    shape: &RoadShape,
    colours: &LaneColours,
    to_tile: &dyn Fn(&Point) -> [f64; 2],
    per_radian: f64,
    mesh: &mut TileMesh,
) {
    for head in &shape.heads {
        for ring in &head.pavements {
            let (kerb, outer) = ring.split_at(ring.len() / 2);
            let a: Vec<[f64; 2]> = kerb.iter().map(to_tile).collect();
            let b: Vec<[f64; 2]> = outer.iter().rev().map(to_tile).collect();
            mesh.push_band(&a, &b, surfaces::PAVEMENT);
        }
        let ways: Vec<Id> = shape.sections.iter().map(|s| s.way).collect();
        // (an emergency bay is orange, as UK refuge areas are)
        let plain = || match head.emergency {
            true => surfaces::plain(EMERGENCY_BAY),
            false => road_ground(shape, 0),
        };
        let surface = colours.junction(&ways).map_or_else(plain, laid);
        fill_picked(
            &head.ring,
            to_tile,
            surface,
            [head.node as f64, PICK_NODE, 0.0, 0.0, 0.0],
            mesh,
        );
        for kerb in &head.kerbs {
            push_stroke(mesh, kerb, to_tile, &KERB_STROKE, per_radian);
        }
        if let Some(island) = &head.island {
            for t in ear_clip(island) {
                mesh.push_fill(t.map(|p| to_tile(&p)), surfaces::ISLAND);
            }
            let mut kerb = island.clone();
            kerb.extend(island.first());
            push_stroke(mesh, &kerb, to_tile, &KERB_STROKE, per_radian);
        }
    }
}

/// Rounds a road off where nothing joins its end, its kerb running on round it
fn mesh_dead_end(
    shape: &RoadShape,
    colours: &LaneColours,
    at_end: bool,
    to_tile: &dyn Fn(&Point) -> [f64; 2],
    per_radian: f64,
    mesh: &mut TileMesh,
) {
    let s = if at_end { shape.sections.len() - 1 } else { 0 };
    let Some([left, right]) = dressing::section_kerbs(shape, s) else {
        return;
    };
    // from one kerb's end round to the other's, the road on the right
    let ends = if at_end {
        [left.last(), right.last()]
    } else {
        [right.first(), left.first()]
    };
    let [Some(&a), Some(&b)] = ends else { return };
    let middle = [(a[0] + b[0]) / 2.0, (a[1] + b[1]) / 2.0];
    let across = sub(a, middle);
    let ahead = [across[1], -across[0]];
    let arc: Vec<Point> = (0..=16)
        .map(|k| {
            let t = f64::from(k) / 16.0 * PI;
            let (c, s) = (t.cos(), t.sin());
            [
                middle[0] + across[0] * c + ahead[0] * s,
                middle[1] + across[1] * c + ahead[1] * s,
            ]
        })
        .collect();
    let road = colours
        .junction(&[shape.sections[s].way])
        .map_or_else(|| road_ground(shape, s), laid);
    for w in arc.windows(2) {
        mesh.push_fill([middle, w[0], w[1]].map(|p| to_tile(&p)), road);
    }
    push_stroke(mesh, &arc, to_tile, &KERB_STROKE, per_radian);
}

/// Adds the gaps a road shades between it and the other carriageway of its street
fn mesh_reservations(shape: &RoadShape, tile: (f64, f64), mesh: &mut TileMesh) {
    let north = EARTH_RADIUS_M.to_radians();
    let east = north * shape.origin.1.to_radians().cos();
    let to_tile = |p: &Point| -> [f64; 2] {
        let (x, y) = mercator(shape.origin.0 + p[0] / east, shape.origin.1 + p[1] / north);
        [x - tile.0, y - tile.1]
    };
    for gap in &shape.reservations {
        let [near, far] = [&gap.near, &gap.far].map(|l| l.iter().map(to_tile).collect::<Vec<_>>());
        for triangle in strip_triangles(&near, &far) {
            push_look(&mut mesh.fills, triangle, surfaces::RESERVATION, true);
        }
    }
}

/// Adds a road's lanes to a tile's mesh
/// (`ends`: the junction or join at each of its ends)
fn mesh_road(
    id: RoadId,
    shape: &RoadShape,
    ends: [Option<&Dressing>; 2],
    colours: &LaneColours,
    tile: (f64, f64),
    zoom: u32,
    mesh: &mut TileMesh,
) {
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

    let per_radian = EARTH_RADIUS_M * shape.origin.1.to_radians().cos();
    // the road of the junctions at its ends, which its lines end at: its kerbs and edge lines at any of it, its other
    // lines at a node's surface
    let near: Vec<&Ground> = ends
        .iter()
        .flatten()
        .flat_map(|d| &d.ground)
        .filter(|g| g.road != Some(id))
        .collect();
    let ground: Vec<(bool, Area)> = near
        .into_iter()
        .map(|g| (g.road.is_none(), dressing::area_in(&g.ring, shape.origin)))
        .collect();
    let any: Vec<&Area> = ground.iter().map(|(_, a)| a).collect();
    let surfaces: Vec<&Area> = ground.iter().filter(|(node, _)| *node).map(|(_, a)| a).collect();
    // its roadside, and its heads and bays over it, under the lanes
    for (s, (section, lines)) in shape.sections.iter().zip(&shape.lanes).enumerate() {
        mesh_roadside(
            shape, s, section, lines, &any, zoom, tolerance, &to_tile, per_radian, mesh,
        );
    }
    mesh_heads(shape, colours, &to_tile, per_radian, mesh);
    for at_end in [false, true] {
        if shape.dead_ends[usize::from(at_end)] {
            mesh_dead_end(shape, colours, at_end, &to_tile, per_radian, mesh);
        }
    }
    for (s, (section, lines)) in shape.sections.iter().zip(&shape.lanes).enumerate() {
        let edges: Vec<Vec<[f64; 2]>> = lines
            .edges
            .iter()
            .map(|edge| simplify(edge, tolerance).iter().map(to_tile).collect())
            .collect();
        // each edge's paint, by the region's rules (on a road the junctions cover, `paint_cut`, only the lines between
        // its lanes, where none of the lines across the junction carries them on)
        let own = lines.paint_cut.is_some();
        // (but a roundabout's lanes run on past the roads that join it)
        let ring = shape.rings.get(s) == Some(&true);
        // (where it widens for a few metres between two of them, only the line that goes on round, by the island)
        let run = |line: &[Point]| line.windows(2).map(|w| len(sub(w[1], w[0]))).sum::<f64>();
        let short = ring && lines.edges.len() > 3 && lines.edges.iter().all(|e| run(e) < RING_STUB_M);
        let by_island = if shape.keep_left.get(s) == Some(&true) {
            lines.edges.len().saturating_sub(2)
        } else {
            1
        };
        for (k, edge) in lines.edges.iter().enumerate() {
            let outer = k == 0 || k + 1 == lines.edges.len();
            let carried = || {
                let mut drawn = ends.iter().flatten();
                run(edge) < SHORTEST_OWN_LINE_M || drawn.any(|d| dressing::carried(d, edge, shape.origin))
            };
            if !own && (outer || !ring && carried()) || short && !outer && k != by_island {
                continue;
            }
            for stroke in shape.paint.get(s).and_then(|p| p.get(k)).into_iter().flatten() {
                let line = moved(edge, stroke.offset);
                // (the road's outer edges open where a head or bay joins it)
                let parts = if outer {
                    crate::heads::outside(&line, &shape.heads)
                } else {
                    vec![line]
                };
                for part in parts {
                    let areas: &[&Area] = match (outer, ring) {
                        (true, _) => &any,
                        (false, true) => &[],
                        // (it starts and ends at the junctions' mouths already)
                        _ if !own => &[],
                        (false, false) => &surfaces,
                    };
                    for line in dressing::outside(&part, areas) {
                        push_stroke(mesh, &simplify(&line, tolerance), &to_tile, stroke, per_radian);
                    }
                }
            }
        }
        // lanes left to right along the road; the way numbers them its own way round
        let refs = section.refs();
        let guess = lane_guessed(section);
        for (k, lane) in refs.iter().enumerate() {
            let (Some(left), Some(right)) = (edges.get(k), edges.get(k + 1)) else {
                continue;
            };
            let first = mesh.fills.len() / FILL_WORDS;
            let look = shape.looks.get(s).and_then(|l| l.get(k)).copied();
            let laid = colours.lane(section.way, lane.direction, lane.index);
            let surface = match laid {
                Some(packed) => self::laid(packed),
                // (one the junctions cover, as their ground is)
                None if !own => match look.and_then(|look| look.surface) {
                    None | Some(surfaces::Material::Asphalt) => surfaces::plain(JUNCTION_COLOUR),
                    Some(material) => surfaces::of(material),
                },
                None => look.map_or(surfaces::plain(ROAD_COLOUR), lane_surface),
            };
            if let Some(pattern) = laid.and_then(lane_colours::pattern)
                && let (Some(l), Some(r)) = (lines.edges.get(k), lines.edges.get(k + 1))
            {
                mesh_laid_pattern(pattern, l, r, &to_tile, per_radian, mesh);
            }
            if laid.is_none()
                && zoom >= MARKING_DETAIL_ZOOM
                && let Some(look) = look
                && let (Some(l), Some(r)) = (lines.edges.get(k), lines.edges.get(k + 1))
            {
                mesh_lane_pattern(look.kind, l, r, &to_tile, per_radian, mesh);
            }
            // a road being built is striped as works
            if laid.is_none()
                && zoom >= MARKING_DETAIL_ZOOM
                && shape.building.get(s) == Some(&true)
                && let (Some(l), Some(r)) = (lines.edges.get(k), lines.edges.get(k + 1))
            {
                let (stroke, spacing) = crate::works::road_stripes();
                let ring: Vec<Point> = l.iter().chain(r.iter().rev()).copied().collect();
                for segment in hatch(&ring, &[], Fill::Stripes, spacing, 45.0) {
                    push_stroke(mesh, &segment, &to_tile, &stroke, per_radian);
                }
            }
            for triangle in strip_triangles(left, right) {
                push_look(&mut mesh.fills, triangle, surface, guess);
            }
            let (from, to) = (section.span.0 as f64, section.span.1 as f64);
            push_pick(
                [
                    section.way as f64,
                    direction_code(lane.direction),
                    lane.index as f64,
                    from,
                    to,
                ],
                first,
                mesh,
            );
        }
        // a median down its middle, over the lanes it is between
        if own && let Some((at, median)) = section.median() {
            for part in dressing::outside(&lines.edges[at], &surfaces) {
                let sides = [-0.5, 0.5].map(|side| offset_line(&simplify(&part, tolerance), side * median.width));
                if let Some(material) = &median.surface {
                    let look = surfaces::tagged(Some(material)).unwrap_or(surfaces::plain(MEDIAN_COLOUR));
                    let [left, right] = sides.each_ref().map(|l| l.iter().map(to_tile).collect::<Vec<_>>());
                    mesh.push_band(&left, &right, look);
                } else if median.stripes && zoom >= MARKING_DETAIL_ZOOM {
                    let ring: Vec<Point> = sides[0].iter().chain(sides[1].iter().rev()).copied().collect();
                    for segment in hatch(&ring, &[], Fill::Stripes, MEDIAN_STRIPES_M, 45.0) {
                        push_stroke(mesh, &segment, &to_tile, &MEDIAN_STRIPE, per_radian);
                    }
                }
            }
        }
        // arrows on top of the lanes they are painted in
        if zoom >= ARROW_ZOOM && own {
            let last = shape.sections.len() - 1;
            // how far back from each of its ends its traffic stops, at the road's own ends
            let stop = [(false, s == 0), (true, s == last)].map(|(at_end, here)| {
                let found = ends[usize::from(at_end)]?
                    .stops_back
                    .iter()
                    .find(|(end, _)| *end == (id, at_end));
                found.filter(|_| here).map(|(_, back)| *back)
            });
            mesh_arrows(shape, s, section, &lines.edges, stop, &to_tile, mesh);
        }
        if zoom >= ARROW_ZOOM {
            for (k, label) in shape.labels.get(s).into_iter().flatten().enumerate() {
                let (Some(label), Some(with), Some(left), Some(right)) =
                    (label, section.with_road(k), lines.edges.get(k), lines.edges.get(k + 1))
                else {
                    continue;
                };
                let middle = |d: f64| {
                    let (a, b) = (back_along(left, with, d)?, back_along(right, with, d)?);
                    Some([(a[0] + b[0]) / 2.0, (a[1] + b[1]) / 2.0])
                };
                // behind the arrows, or the lane's middle on a short lane
                let length = left.windows(2).map(|w| len(sub(w[1], w[0]))).sum::<f64>();
                let back = LABEL_BACK_M.min(length / 2.0);
                let (Some(at), Some(ahead)) = (middle(back), middle((back - 1.0).max(0.0))) else {
                    continue;
                };
                let (t, u) = (to_tile(&at), to_tile(&ahead));
                let angle = (u[1] - t[1]).atan2(u[0] - t[0]);
                mesh.push_label(t, angle, 0.0, LANE_LABEL_ZOOM, 10.0, label);
            }
        }
    }
    // bridges, tunnels, slopes and fords, over the lanes
    if zoom >= MARKING_DETAIL_ZOOM - 2 {
        for (s, lines) in shape.lanes.iter().enumerate() {
            for structure in shape.structures.get(s).into_iter().flatten() {
                mesh_structure(*structure, lines, tolerance, &to_tile, per_radian, mesh);
            }
        }
    }
    // crossings and traffic calming, over the lanes
    if zoom >= MARKING_DETAIL_ZOOM {
        push_marks(&shape.marks, &to_tile, per_radian, mesh);
    }
    // its signs, beside it
    if zoom >= MARKING_DETAIL_ZOOM {
        for (p, sign) in &shape.signs {
            // (a note of what the road's tags say waits until there is room for it)
            let note = sign.face == crate::signs::Face::Note;
            let (from, priority) = if note {
                (LANE_LABEL_ZOOM, 2.0)
            } else if sign.face == crate::signs::Face::Direction {
                // (the page finds room for one among the signals and signs there, which are placed first)
                (MARKING_DETAIL_ZOOM, SIGN_PRIORITY - 0.5)
            } else {
                (MARKING_DETAIL_ZOOM, SIGN_PRIORITY)
            };
            mesh.push_sign(to_tile(p), sign, from, priority);
        }
    }
    // words painted on it, read along it
    if zoom >= MARKING_DETAIL_ZOOM {
        for (p, sign) in &shape.words {
            mesh.push_sign(to_tile(p), sign, MARKING_DETAIL_ZOOM, 9.0);
        }
    }
    // the road's numbers (each tier's mesh holds those shown before the next)
    for number in shape.numbers.iter().filter(|n| n.zoom <= zoom + 1) {
        let priority = number.priority;
        mesh.push_label(to_tile(&number.at), 0.0, 1.0, number.zoom, priority, &number.label);
    }
}

/// A median of a surface not known, and the stripes painted on one: how far apart, and each
const MEDIAN_COLOUR: [u8; 4] = [170, 170, 165, 115];
const MEDIAN_STRIPES_M: f64 = 2.0;
const MEDIAN_STRIPE: Stroke = Stroke {
    offset: 0.0,
    dash: Dash {
        width: 0.2,
        mark: 0.0,
        gap: 0.0,
    },
    colour: [255, 255, 255, 170],
};

/// The kerb between a road and what lies beyond it
const KERB_STROKE: Stroke = Stroke {
    offset: 0.0,
    dash: paint::KERB_LINE,
    colour: paint::KERB_COLOUR,
};

/// A roadside strip's look: a pavement's tagged surface (`sidewalk:<side>:surface`), a coloured surface, parking by
/// what it is kept for, else what the strip is; what is part of the road is the road's colour (`road`)
fn strip_look(strip: &Strip, road: Look) -> Look {
    let [r, g, b, a] = surfaces::PAVEMENT.colour;
    if let Some(c) = strip.cycle.as_ref().and_then(|c| c.colour) {
        return surfaces::plain(c);
    }
    surfaces::plain(match strip.kind {
        StripKind::SidewalkUnknown => return surfaces::UNKNOWN_PAVEMENT,
        StripKind::Verge => return surfaces::tagged(strip.surface.as_deref()).unwrap_or(surfaces::GRASS),
        StripKind::CycleBuffer | StripKind::BusBay => return road,
        StripKind::Sidewalk | StripKind::SidewalkLane => {
            if let Some(look) = surfaces::tagged(strip.surface.as_deref()) {
                return look;
            }
            let lane = strip.kind == StripKind::SidewalkLane;
            [
                r,
                g,
                b,
                if lane {
                    115
                } else if strip.assumed {
                    128
                } else {
                    a
                },
            ]
        }
        StripKind::Shoulder => [110, 115, 125, 140],
        StripKind::CycleLane => [45, 170, 95, 140],
        StripKind::CycleTrack => [45, 170, 95, 178],
        StripKind::BusLane => [204, 51, 51, 140],
        StripKind::Parking => {
            let position = strip.parking.as_ref().map(|p| p.position);
            match strip.parking.as_ref().and_then(|p| p.kept_for) {
                Some(Use::Loading) => [150, 125, 30, 140],
                Some(Use::Charging) => [30, 150, 80, 140],
                Some(Use::Disabled) => [40, 90, 190, 140],
                Some(Use::Permit) => [120, 80, 160, 140],
                None if position == Some("on_kerb") => [r, g, b, 153],
                None if position == Some("shoulder") => [130, 125, 110, 128],
                None => [90, 96, 106, 115],
            }
        }
    })
}

/// The bays of a parking strip with painted bays, from zoom 18: a line across every 6 m where cars park along the
/// kerb, every 2.4 m where they park across it (leaning 45 degrees where diagonal, the other way for `back_in`); the
/// sizes are a symbol's, not a region's yet
fn mesh_bays(
    parking: &Parking,
    inner: &[Point],
    outer: &[Point],
    forward: bool,
    to_tile: &dyn Fn(&Point) -> [f64; 2],
    per_radian: f64,
    mesh: &mut TileMesh,
) {
    let length = |line: &[Point]| line.windows(2).map(|w| len(sub(w[1], w[0]))).sum::<f64>();
    let bay = match parking.orientation {
        Orientation::Parallel => 6.0,
        _ => 2.4,
    };
    let steps = (length(inner).max(length(outer)) / bay).floor();
    if steps < 1.0 {
        return;
    }
    let (a, b) = (
        along_line(inner, length(inner) / steps),
        along_line(outer, length(outer) / steps),
    );
    let stroke = Stroke {
        offset: 0.0,
        dash: Dash::px(1.5, 0.0, 0.0),
        colour: [242, 242, 242, 200],
    };
    for (i, ((p, u), (q, _))) in a.iter().zip(&b).enumerate() {
        let mut q = *q;
        if parking.orientation == Orientation::Diagonal {
            // leaning along the road by as much as the strip is wide, the way its traffic drives in, and none past
            // the strip's end
            let wide = len(sub(q, *p));
            let lean = if forward == parking.back_in { wide } else { -wide };
            let along = i as f64 * length(inner) / steps + lean;
            if along < 0.0 || along > length(inner) {
                continue;
            }
            q = [q[0] + u[0] * lean, q[1] + u[1] * lean];
        }
        push_stroke(mesh, &[*p, q], to_tile, &stroke, per_radian);
    }
}

/// Adds a section's roadside to a tile's mesh: each strip filled between its lines, its lines and the kerb's paint,
/// stripes over a cycle lane's buffer and bays in parking
#[allow(clippy::too_many_arguments)]
fn mesh_roadside(
    shape: &RoadShape,
    s: usize,
    section: &crate::fit::Section,
    lines: &crate::fit::SectionLines,
    ground: &[&Area],
    zoom: u32,
    tolerance: f64,
    to_tile: &dyn Fn(&Point) -> [f64; 2],
    per_radian: f64,
    mesh: &mut TileMesh,
) {
    // (a road the junctions cover has only its kerbs, where they are the junction's outline)
    if lines.paint_cut.is_none() {
        for kerb in dressing::section_kerbs(shape, s).into_iter().flatten() {
            for part in dressing::outside(kerb, ground) {
                push_stroke(mesh, &simplify(&part, tolerance), to_tile, &KERB_STROKE, per_radian);
            }
        }
        return;
    }
    let strips = section.road_strips();
    let (Some(first), Some(last)) = (lines.edges.first(), lines.edges.last()) else {
        return;
    };
    for side in 0..2 {
        let lane_edge = if side == 0 { first } else { last };
        let line_of = |i: usize| -> &[Point] { if i == 0 { lane_edge } else { &lines.sides[side][i - 1] } };
        // (no pavement is expected between two carriageways)
        let between = crate::reservation::inner_side(shape, s) == Some(side) && shape.between.contains(&s);
        for (i, strip) in strips[side].iter().enumerate() {
            if between && strip.kind == StripKind::SidewalkUnknown {
                continue;
            }
            let (inner, outer) = (line_of(i), line_of(i + 1));
            let (a, b): (Vec<[f64; 2]>, Vec<[f64; 2]>) = (
                simplify(inner, tolerance).iter().map(to_tile).collect(),
                simplify(outer, tolerance).iter().map(to_tile).collect(),
            );
            let look = strip_look(strip, surfaces::plain(ROAD_COLOUR));
            // (left to right across the road, as the lanes are)
            let (l, r) = if side == 0 { (&b, &a) } else { (&a, &b) };
            let start = mesh.fills.len() / FILL_WORDS;
            for triangle in strip_triangles(l, r) {
                push_look(
                    &mut mesh.fills,
                    triangle,
                    look,
                    strip.kind == StripKind::SidewalkUnknown,
                );
            }
            if strip.kind == StripKind::Shoulder {
                // (its way's left or right: the road's, unless the way runs against it)
                let right = (side == 1) != section.reversed;
                let (from, to) = (section.span.0 as f64, section.span.1 as f64);
                push_pick(
                    [section.way as f64, PICK_SHOULDER, f64::from(u8::from(right)), from, to],
                    start,
                    mesh,
                );
            }
            if zoom >= MARKING_DETAIL_ZOOM {
                if strip.kind == StripKind::CycleBuffer {
                    let ring: Vec<Point> = inner.iter().chain(outer.iter().rev()).copied().collect();
                    let stroke = Stroke {
                        offset: 0.0,
                        dash: Dash {
                            width: 0.1,
                            mark: 0.0,
                            gap: 0.0,
                        },
                        colour: [255, 255, 255, 170],
                    };
                    for segment in hatch(&ring, &[], Fill::Stripes, 1.5, 45.0) {
                        push_stroke(mesh, &segment, to_tile, &stroke, per_radian);
                    }
                }
                if let Some(parking) = strip.parking.as_ref().filter(|p| p.markings) {
                    mesh_bays(parking, inner, outer, side == 1, to_tile, per_radian, mesh);
                }
                if let Some(cycle) = strip.cycle.as_ref() {
                    mesh_cycle_arrows(cycle.travel, section.reversed, inner, outer, to_tile, mesh);
                }
            }
            if zoom >= MARKING_DETAIL_ZOOM
                && let Some(text) = strip.parking.as_ref().and_then(|p| p.badge.clone())
            {
                let half = |line: &[Point]| {
                    let length: f64 = line.windows(2).map(|w| len(sub(w[1], w[0]))).sum();
                    back_along(line, false, length / 2.0)
                };
                if let (Some(a), Some(b)) = (half(inner), half(outer)) {
                    let badge = crate::signs::parking_badge(&text);
                    let at = to_tile(&[(a[0] + b[0]) / 2.0, (a[1] + b[1]) / 2.0]);
                    mesh.push_sign(at, &badge, LANE_LABEL_ZOOM, 6.0);
                }
            }
        }
        for (i, strokes) in shape
            .roadside
            .get(s)
            .map(|r| &r[side])
            .into_iter()
            .flatten()
            .enumerate()
        {
            let line = line_of(i);
            for stroke in strokes {
                for part in crate::heads::outside(&moved(line, stroke.offset), &shape.heads) {
                    for line in dressing::outside(&part, ground) {
                        push_stroke(mesh, &simplify(&line, tolerance), to_tile, stroke, per_radian);
                    }
                }
            }
        }
    }
}

/// Zigzags and sharks' teeth are drawn as symbols: a zigzag's half width and step, a tooth's base and height, metres
const ZIGZAG_M: (f64, f64) = (0.25, 2.0);
const TOOTH_M: (f64, f64) = (0.5, 0.6);
/// Patterns and arrows of mapped markings are drawn from this zoom; their lines from the first tier
const MARKING_DETAIL_ZOOM: u32 = 18;
/// signs are placed after lane labels (10) and before parking words (6)
const SIGN_PRIORITY: f32 = 8.0;
/// and what is painted on the road before them
const PAINTED_PRIORITY: f32 = 9.0;

/// Adds a mapped marking ([`crate::markings`]) to a tile's mesh
fn mesh_marking(m: &Marking, tile: (f64, f64), zoom: u32, mesh: &mut TileMesh) {
    let Some(&(lon0, lat0)) = m.points.first() else {
        return;
    };
    let north = EARTH_RADIUS_M.to_radians();
    let east = north * lat0.to_radians().cos();
    let to_tile = |p: &Point| -> [f64; 2] {
        let (x, y) = mercator(lon0 + p[0] / east, lat0 + p[1] / north);
        [x - tile.0, y - tile.1]
    };
    let per_radian = EARTH_RADIUS_M * lat0.to_radians().cos();
    let points: Vec<Point> = m
        .points
        .iter()
        .map(|p| [(p.0 - lon0) * east, (p.1 - lat0) * north])
        .collect();
    let look = Look {
        colour: m.colour,
        texture: m.texture,
    };
    let triangle = |mesh: &mut TileMesh, t: [Point; 3]| mesh.push_fill(t.map(|p| to_tile(&p)), look);
    let detail = zoom >= MARKING_DETAIL_ZOOM;
    if m.detail_only && !detail {
        return;
    }
    if m.band > 0.0 && points.len() >= 2 {
        let whole = (-m.band / 2.0, m.band / 2.0, look);
        // (its whole width, then the parts of it in a look of their own: the side people walk on, a ramp up steps)
        for (from, to, look) in std::iter::once(whole).chain(m.parts.iter().copied()) {
            let (l, r) = (offset_line(&points, from), offset_line(&points, to));
            let (l, r): (Vec<[f64; 2]>, Vec<[f64; 2]>) =
                (l.iter().map(to_tile).collect(), r.iter().map(to_tile).collect());
            mesh.push_band(&l, &r, look);
        }
    }
    let to_m = |p: &(f64, f64)| [(p.0 - lon0) * east, (p.1 - lat0) * north];
    let holes: Vec<Vec<Point>> = m
        .holes
        .iter()
        .map(|h| h[..h.len().saturating_sub(1)].iter().map(to_m).collect())
        .collect();
    if let Some(ground) = m.ground.filter(|_| m.area) {
        for t in ear_clip(&bridged(&points[..points.len() - 1], &holes)) {
            mesh.push_fill(t.map(|p| to_tile(&p)), surfaces::plain(ground));
        }
    }
    // (a surface at every zoom; a pattern's stripes from zoom 18)
    if m.area && (detail || m.fill == Fill::Solid) {
        let ring = &points[..points.len() - 1];
        match m.fill {
            Fill::None => {}
            Fill::Solid if holes.is_empty() => {
                for t in ear_clip(ring) {
                    triangle(mesh, t);
                }
            }
            Fill::Solid => {
                for t in ear_clip(&bridged(ring, &holes)) {
                    triangle(mesh, t);
                }
            }
            Fill::Chessboard => {
                for t in chessboard(ring, &holes) {
                    triangle(mesh, t);
                }
            }
            Fill::Chevron => {
                for t in chevrons(ring, &holes, m.faces) {
                    triangle(mesh, t);
                }
            }
            fill => {
                let (width, spacing, mut angle) = m.hatch;
                if let Some(faces) = m.faces {
                    // (the angle is to the area's long side)
                    let long = long_side(ring);
                    angle = 90.0 - faces - long[1].atan2(long[0]).to_degrees();
                }
                let stroke = Stroke {
                    offset: 0.0,
                    dash: Dash {
                        width,
                        mark: 0.0,
                        gap: 0.0,
                    },
                    colour: m.colour,
                };
                for mut segment in hatch(ring, &holes, fill, spacing, angle) {
                    // (its ends, half its width in, stay inside the outline)
                    if let [a, b] = segment[..]
                        && len(sub(b, a)) > 2.0 * width
                    {
                        let inset = scale(sub(b, a), width / 2.0 / len(sub(b, a)));
                        segment = vec![add(a, inset), sub(b, inset)];
                    }
                    push_stroke(mesh, &segment, &to_tile, &stroke, per_radian);
                }
            }
        }
    }
    let outlines = std::iter::once(points.clone()).chain(m.holes.iter().map(|h| h.iter().map(to_m).collect()));
    for (outline, (stroke, pattern)) in outlines.flat_map(|o| m.lines.iter().map(move |l| (o.clone(), l))) {
        let line = if stroke.offset == 0.0 {
            outline
        } else {
            offset_line(&outline, stroke.offset)
        };
        match pattern {
            Pattern::Line => push_stroke(mesh, &line, &to_tile, stroke, per_radian),
            Pattern::Zigzag => push_stroke(mesh, &zigzag(&line), &to_tile, stroke, per_radian),
            Pattern::Teeth if detail => {
                for t in teeth(&line) {
                    triangle(mesh, t);
                }
            }
            Pattern::Teeth => push_stroke(mesh, &line, &to_tile, stroke, per_radian),
        }
    }
    if detail && !m.words.is_empty() {
        // at the middle of its ring
        let ring = &points[..points.len().saturating_sub(1).max(1)];
        let n = ring.len() as f64;
        let middle = ring.iter().fold([0.0, 0.0], |a, p| [a[0] + p[0] / n, a[1] + p[1] / n]);
        // (words under a picture painted there)
        let mut at = middle;
        for word in &m.words {
            if let Some(sign) = crate::signs::from_word(word) {
                // (what is painted there as soon as it is big enough to see, a badge with the lanes' words)
                let from = if sign.face == crate::signs::Face::Ground {
                    MARKING_DETAIL_ZOOM
                } else {
                    LANE_LABEL_ZOOM
                };
                mesh.push_sign(to_tile(&middle), &sign, from, 6.0);
                at[1] -= 1.2;
            } else {
                mesh.push_label(to_tile(&at), 0.0, 0.0, LANE_LABEL_ZOOM + 1, 6.0, word);
            }
        }
    }
    if detail && !m.arrows.is_empty() {
        let (foot, tip) = (points[0], points[points.len() - 1]);
        let along = sub(tip, foot);
        let length = len(along);
        if length > 0.1 {
            let forward = [along[0] / length, along[1] / length];
            // (a long arrow is no wider than one six metres long)
            let slim = (6.0 / length).min(1.0);
            let right = [forward[1] * slim, -forward[0] * slim];
            for value in &m.arrows {
                // (an arrow's box is a little longer than the arrow in it)
                for t in arrows::turn_arrow(value, length * 1.1, false) {
                    triangle(
                        mesh,
                        t.map(|p| {
                            let y = p[1] + length * 0.47;
                            [
                                foot[0] + right[0] * p[0] + forward[0] * y,
                                foot[1] + right[1] * p[0] + forward[1] * y,
                            ]
                        }),
                    );
                }
            }
        }
    }
}

/// Rounds a path's ends: a half circle past each, so a path stops cleanly and the wedge between two paths meeting at an
/// angle is filled
fn mesh_ends(m: &Marking, tile: (f64, f64), zoom: u32, mesh: &mut TileMesh) {
    if !m.round || m.points.len() < 2 || zoom < MARKING_DETAIL_ZOOM {
        return;
    }
    let north = EARTH_RADIUS_M.to_radians();
    let look = Look {
        colour: m.colour,
        texture: m.texture,
    };
    let n = m.points.len();
    for (end, next) in [(m.points[0], m.points[1]), (m.points[n - 1], m.points[n - 2])] {
        let east = north * end.1.to_radians().cos();
        let away = [(end.0 - next.0) * east, (end.1 - next.1) * north];
        let start = away[1].atan2(away[0]) - PI / 2.0;
        let at = |a: f64| -> [f64; 2] {
            let (s, c) = a.sin_cos();
            let (x, y) = mercator(end.0 + m.band / 2.0 * c / east, end.1 + m.band / 2.0 * s / north);
            [x - tile.0, y - tile.1]
        };
        let (x, y) = mercator(end.0, end.1);
        for k in 0..END_STEPS {
            let a = |k: u32| start + PI * f64::from(k) / f64::from(END_STEPS);
            mesh.push_fill([[x - tile.0, y - tile.1], at(a(k)), at(a(k + 1))], look);
        }
    }
}
/// how many triangles a path's rounded end has
const END_STEPS: u32 = 8;

/// Points every `step` metres along a line, with the way forward there
pub(crate) fn along_line(line: &[Point], step: f64) -> Vec<(Point, Point)> {
    let mut out = vec![];
    if step < 1e-6 {
        return out;
    }
    let mut next = 0.0;
    let mut walked = 0.0;
    for w in line.windows(2) {
        let d = sub(w[1], w[0]);
        let l = len(d);
        if l < 1e-9 {
            continue;
        }
        let u = [d[0] / l, d[1] / l];
        while next <= walked + l {
            let t = next - walked;
            out.push(([w[0][0] + u[0] * t, w[0][1] + u[1] * t], u));
            next += step;
        }
        walked += l;
    }
    out
}

/// A line drawn as a zigzag about itself ([`ZIGZAG_M`])
fn zigzag(line: &[Point]) -> Vec<Point> {
    let (half, step) = ZIGZAG_M;
    along_line(line, step / 2.0)
        .into_iter()
        .enumerate()
        .map(|(i, (p, u))| {
            let side = if i % 2 == 0 { half } else { -half };
            [p[0] + u[1] * side, p[1] - u[0] * side]
        })
        .collect()
}

/// Sharks' teeth along a line, pointing to its right ([`TOOTH_M`], a tooth's base apart)
fn teeth(line: &[Point]) -> Vec<[Point; 3]> {
    teeth_sized(line, (TOOTH_M.0, TOOTH_M.1, TOOTH_M.0))
}

/// Teeth along a line, pointing to its right: `(base, height, gap)` in metres, the row centred on the line
fn teeth_sized(line: &[Point], (base, height, gap): (f64, f64, f64)) -> Vec<[Point; 3]> {
    let total: f64 = line.windows(2).map(|w| len(sub(w[1], w[0]))).sum();
    if base <= 0.0 || total < base {
        return vec![];
    }
    let count = ((total + gap) / (base + gap)).floor() as usize;
    let spare = total - (count as f64 * (base + gap) - gap);
    let start = along_line(line, spare / 2.0).get(1).map(|&(p, _)| p);
    let mut shifted = line.to_vec();
    if let Some(p) = start.filter(|_| spare > 1e-9) {
        // walk on from the first point a half of the room left over, so the row is centred
        let mut walked = 0.0;
        let mut k = 0;
        while k + 1 < line.len() && walked + len(sub(line[k + 1], line[k])) < spare / 2.0 {
            walked += len(sub(line[k + 1], line[k]));
            k += 1;
        }
        shifted = std::iter::once(p).chain(line[k + 1..].iter().copied()).collect();
    }
    along_line(&shifted, base + gap)
        .into_iter()
        .take(count)
        .map(|(p, u)| {
            let b = [p[0] + u[0] * base, p[1] + u[1] * base];
            let m = [p[0] + u[0] * base / 2.0, p[1] + u[1] * base / 2.0];
            [p, [m[0] + u[1] * height, m[1] - u[0] * height], b]
        })
        .collect()
}

/// The stripes filling an area: lines `spacing` metres apart at `angle` degrees to its longest side (both ways for
/// cross-hatching), the two diagonals of its box for an X, or one zigzag from end to end, each cut to the area
fn hatch(ring: &[Point], holes: &[Vec<Point>], fill: Fill, spacing: f64, angle: f64) -> Vec<Vec<Point>> {
    if ring.len() < 3 || spacing <= 0.0 {
        return vec![];
    }
    // the long side's direction, and the area's middle
    let long = long_side(ring);
    let n = ring.len() as f64;
    let middle = ring.iter().fold([0.0, 0.0], |m, p| [m[0] + p[0] / n, m[1] + p[1] / n]);
    let across = [-long[1], long[0]];
    let rotate = |a: f64| {
        let (s, c) = a.to_radians().sin_cos();
        [long[0] * c - long[1] * s, long[0] * s + long[1] * c]
    };
    let reach = ring.iter().map(|p| len(sub(*p, middle))).fold(0.0, f64::max);
    // stripes running along `d`, cut to the ring
    let stripes = |d: Point| -> Vec<Vec<Point>> {
        let normal = [-d[1], d[0]];
        let steps = (reach / spacing).ceil() as i64;
        (-steps..=steps)
            .flat_map(|k| {
                let origin = [
                    middle[0] + normal[0] * k as f64 * spacing,
                    middle[1] + normal[1] * k as f64 * spacing,
                ];
                let mut rings: Vec<&[Point]> = vec![ring];
                rings.extend(holes.iter().map(|h| h.as_slice()));
                clip_all(&rings, origin, d)
            })
            .map(|(a, b)| vec![a, b])
            .collect()
    };
    match fill {
        Fill::Stripes => stripes(rotate(angle)),
        Fill::Crosshatch => {
            let mut out = stripes(rotate(angle));
            out.extend(stripes(rotate(-angle)));
            out
        }
        Fill::Grid => {
            let mut out = stripes(rotate(angle));
            out.extend(stripes(rotate(angle + 90.0)));
            out
        }
        Fill::X | Fill::Zigzag => {
            // the diagonals of the box along the long side
            let (mut lo, mut hi) = ([f64::INFINITY; 2], [f64::NEG_INFINITY; 2]);
            for p in ring {
                let q = sub(*p, middle);
                let (u, v) = (dot(q, long), dot(q, across));
                lo = [lo[0].min(u), lo[1].min(v)];
                hi = [hi[0].max(u), hi[1].max(v)];
            }
            let at = |u: f64, v: f64| {
                [
                    middle[0] + long[0] * u + across[0] * v,
                    middle[1] + long[1] * u + across[1] * v,
                ]
            };
            let ends = if fill == Fill::X {
                vec![
                    (at(lo[0], lo[1]), at(hi[0], hi[1])),
                    (at(lo[0], hi[1]), at(hi[0], lo[1])),
                ]
            } else {
                // each stroke runs about as far along as the zigzag is wide, so it leans at about 45 degrees
                let half = ((hi[1] - lo[1]) / 2.0 - 0.2).max(0.2);
                let v = (lo[1] + hi[1]) / 2.0;
                let long = hi[0] - lo[0];
                let count = ((long / (half * 2.0).max(1.0)).round() as usize).max(1);
                let turn = |i: usize| {
                    let side = if i % 2 == 1 { half } else { -half };
                    at(lo[0] + long * i as f64 / count as f64, v + side)
                };
                (0..count).map(|i| (turn(i), turn(i + 1))).collect()
            };
            let mut rings: Vec<&[Point]> = vec![ring];
            rings.extend(holes.iter().map(|h| h.as_slice()));
            ends.into_iter()
                .flat_map(|(a, b)| {
                    let d = sub(b, a);
                    let l = len(d).max(1e-9);
                    let d = [d[0] / l, d[1] / l];
                    let along = move |p: Point| dot(sub(p, a), d).clamp(0.0, l);
                    clip_all(&rings, a, d)
                        .into_iter()
                        .map(move |(p, q)| (along(p), along(q)))
                        .filter(|(s, t)| t - s > 1e-6)
                        .map(move |(s, t)| vec![add(a, scale(d, s)), add(a, scale(d, t))])
                })
                .collect()
        }
        Fill::None | Fill::Solid | Fill::Chessboard | Fill::Chevron => vec![],
    }
}

/// The way an area's longest side runs
fn long_side(ring: &[Point]) -> Point {
    let mut long = [1.0, 0.0];
    let mut best = 0.0;
    for k in 0..ring.len() {
        let d = sub(ring[(k + 1) % ring.len()], ring[k]);
        if len(d) > best {
            best = len(d);
            long = [d[0] / best, d[1] / best];
        }
    }
    long
}

/// how thick a chevron's arms are, and how far from one to the next
const CHEVRON_M: (f64, f64) = (0.6, 5.0);

/// Chevrons painted in an area, as triangles (as today's `chevronStripes`): each a V with its point on the middle of the
/// area, pointing the way `faces` (a bearing in degrees), else along the area's long side, its arms sweeping back at 45
/// degrees
fn chevrons(ring: &[Point], holes: &[Vec<Point>], faces: Option<f64>) -> Vec<[Point; 3]> {
    if ring.len() < 3 {
        return vec![];
    }
    let along = faces.map_or_else(
        || long_side(ring),
        |f| {
            let (s, c) = f.to_radians().sin_cos();
            [s, c]
        },
    );
    let across = [along[1], -along[0]];
    let n = ring.len() as f64;
    let centre = ring.iter().fold([0.0, 0.0], |m, p| [m[0] + p[0] / n, m[1] + p[1] / n]);
    let reach = ring.iter().map(|p| len(sub(*p, centre))).fold(0.0, f64::max) + 1.0;
    let area = bridged(ring, holes);
    let (thick, spacing) = CHEVRON_M;
    let back = scale(along, -thick * std::f64::consts::SQRT_2);
    let mut out = vec![];
    for k in 0..(2.0 * reach / spacing).ceil() as usize {
        let origin = add(centre, scale(along, k as f64 * spacing - reach));
        // the middle of the area straight across it there
        let mut ts = vec![];
        crossings_along(ring, origin, across, &mut ts);
        let (lo, hi) = ts
            .iter()
            .fold((f64::INFINITY, f64::NEG_INFINITY), |(l, h), t| (l.min(*t), h.max(*t)));
        if hi <= lo {
            continue;
        }
        let apex = add(origin, scale(across, (lo + hi) / 2.0));
        for side in [-1.0, 1.0] {
            let end = add(apex, scale(sub(scale(across, side), along), reach * 2.0));
            out.extend(ear_clip(&cut_to(&area, &[apex, end, add(end, back), add(apex, back)])));
        }
    }
    out
}

/// The part of a ring inside a convex shape (Sutherland and Hodgman)
fn cut_to(ring: &[Point], shape: &[Point]) -> Vec<Point> {
    let turn = |a: Point, b: Point, p: Point| (b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]);
    let way = turn(shape[0], shape[1], shape[2]).signum();
    let mut out = ring.to_vec();
    for k in 0..shape.len() {
        let (a, b) = (shape[k], shape[(k + 1) % shape.len()]);
        let from = std::mem::take(&mut out);
        for i in 0..from.len() {
            let (p, q) = (from[i], from[(i + 1) % from.len()]);
            let (dp, dq) = (turn(a, b, p) * way, turn(a, b, q) * way);
            if dp >= 0.0 {
                out.push(p);
            }
            if (dp >= 0.0) != (dq >= 0.0) {
                let t = dp / (dp - dq);
                out.push([p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t]);
            }
        }
    }
    out.dedup_by(|a, b| len(sub(*a, *b)) < 1e-6);
    out
}

/// The pieces of the line through `origin` along `d` inside an area of several rings (even-odd: holes left out)
fn clip_all(rings: &[&[Point]], origin: Point, d: Point) -> Vec<(Point, Point)> {
    let mut ts: Vec<f64> = vec![];
    for ring in rings {
        crossings_along(ring, origin, d, &mut ts);
    }
    ts.sort_by(f64::total_cmp);
    let at = |t: f64| [origin[0] + d[0] * t, origin[1] + d[1] * t];
    ts.as_chunks::<2>().0.iter().map(|p| (at(p[0]), at(p[1]))).collect()
}

/// Where the line through `origin` along `d` crosses a ring's edges, as distances along it
fn crossings_along(ring: &[Point], origin: Point, d: Point, ts: &mut Vec<f64>) {
    for k in 0..ring.len() {
        let (a, b) = (ring[k], ring[(k + 1) % ring.len()]);
        let e = sub(b, a);
        let denom = d[0] * e[1] - d[1] * e[0];
        if denom.abs() < 1e-12 {
            continue;
        }
        let w = sub(a, origin);
        let t = (w[0] * e[1] - w[1] * e[0]) / denom;
        let s = (w[0] * d[1] - w[1] * d[0]) / denom;
        if (0.0..1.0).contains(&s) {
            ts.push(t);
        }
    }
}

/// One ring holding an outer ring and its holes, each hole joined to the outer ring by a bridge there and back (from
/// the hole's point nearest the outer ring), so [`ear_clip`] fills the area around the holes
fn bridged(ring: &[Point], holes: &[Vec<Point>]) -> Vec<Point> {
    let mut out = ring.to_vec();
    for hole in holes.iter().filter(|h| h.len() >= 3) {
        let (mut best, mut at, mut from) = (f64::INFINITY, 0, 0);
        for (i, p) in out.iter().enumerate() {
            for (j, q) in hole.iter().enumerate() {
                let d = len(sub(*p, *q));
                if d < best {
                    (best, at, from) = (d, i, j);
                }
            }
        }
        // the hole runs the other way round from the outer ring
        let outer_turn: f64 = signed_area(&out);
        let mut h: Vec<Point> = hole[from..].iter().chain(hole[..from].iter()).copied().collect();
        if signed_area(&h).signum() == outer_turn.signum() {
            h[1..].reverse();
        }
        let mut joined = out[..=at].to_vec();
        joined.extend(h.iter().copied());
        joined.push(h[0]);
        joined.extend(out[at..].iter().copied());
        out = joined;
    }
    out
}

/// Twice a ring's area, positive when it runs anticlockwise
fn signed_area(ring: &[Point]) -> f64 {
    (0..ring.len())
        .map(|k| {
            let (a, b) = (ring[k], ring[(k + 1) % ring.len()]);
            a[0] * b[1] - b[0] * a[1]
        })
        .sum()
}

/// The filled squares of a chessboard over an area ([`CHESS_M`] a side, along its long side), each kept where its
/// middle is inside the area and outside its holes
fn chessboard(ring: &[Point], holes: &[Vec<Point>]) -> Vec<[Point; 3]> {
    if ring.len() < 3 {
        return vec![];
    }
    let mut long = [1.0, 0.0];
    let mut best = 0.0;
    for k in 0..ring.len() {
        let d = sub(ring[(k + 1) % ring.len()], ring[k]);
        if len(d) > best {
            best = len(d);
            long = [d[0] / best, d[1] / best];
        }
    }
    let across = [-long[1], long[0]];
    let (mut lo, mut hi) = ([f64::INFINITY; 2], [f64::NEG_INFINITY; 2]);
    for p in ring {
        let (u, v) = (dot(*p, long), dot(*p, across));
        lo = [lo[0].min(u), lo[1].min(v)];
        hi = [hi[0].max(u), hi[1].max(v)];
    }
    let at = |u: f64, v: f64| [long[0] * u + across[0] * v, long[1] * u + across[1] * v];
    // (the rings here are open: their first point is not repeated)
    let within = |p: Point, r: &[Point]| {
        let closed: Vec<Point> = r.iter().chain(r.first()).copied().collect();
        crate::fit::inside(p, &closed)
    };
    let inside = |p: Point| within(p, ring) && !holes.iter().any(|h| within(p, h));
    let mut out = vec![];
    let (cols, rows) = (
        ((hi[0] - lo[0]) / CHESS_M).ceil() as i64,
        ((hi[1] - lo[1]) / CHESS_M).ceil() as i64,
    );
    for i in 0..cols.min(400) {
        for j in 0..rows.min(400) {
            if (i + j) % 2 != 0 {
                continue;
            }
            let (u, v) = (lo[0] + i as f64 * CHESS_M, lo[1] + j as f64 * CHESS_M);
            if !inside(at(u + CHESS_M / 2.0, v + CHESS_M / 2.0)) {
                continue;
            }
            let (a, b, c, d) = (
                at(u, v),
                at(u + CHESS_M, v),
                at(u + CHESS_M, v + CHESS_M),
                at(u, v + CHESS_M),
            );
            out.push([a, b, c]);
            out.push([a, c, d]);
        }
    }
    out
}

/// A chessboard's square, in metres (the wiki gives no size: drawn as a symbol)
const CHESS_M: f64 = 1.0;

/// Triangles filling a simple ring, by cutting off its ears. A ring that touches itself (a hole's bridge, a corner on
/// another edge) may run out of clear ears: then a corner lying on an ear's edge no longer blocks it, and last any
/// corner is cut, so the ring is always filled whole
fn ear_clip(ring: &[Point]) -> Vec<[Point; 3]> {
    let mut idx: Vec<usize> = (0..ring.len()).collect();
    let area: f64 = (0..ring.len())
        .map(|k| {
            let (a, b) = (ring[k], ring[(k + 1) % ring.len()]);
            a[0] * b[1] - b[0] * a[1]
        })
        .sum();
    if area < 0.0 {
        idx.reverse();
    }
    let cross = |a: Point, b: Point, c: Point| (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
    // only a corner that isn't convex can lie inside an ear (and a corner only turns convex as ears are cut), so those
    // are all an ear is tested against: a lake's thousands of nodes clip in a moment
    let turn = |idx: &[usize], k: usize| {
        let n = idx.len();
        cross(ring[idx[(k + n - 1) % n]], ring[idx[k]], ring[idx[(k + 1) % n]])
    };
    let mut blocking: Vec<usize> = (0..idx.len())
        .filter(|&k| turn(&idx, k) <= 0.0)
        .map(|k| idx[k])
        .collect();
    let mut out = vec![];
    let (mut k, mut misses, mut strict) = (0, 0, 0);
    while idx.len() > 3 && strict < 3 {
        let n = idx.len();
        if misses >= n {
            strict += 1;
            misses = 0;
            continue;
        }
        k %= n;
        let (a, b, c) = (ring[idx[(k + n - 1) % n]], ring[idx[k]], ring[idx[(k + 1) % n]]);
        let turned = cross(a, b, c);
        let inside = |p: Point| {
            let (u, v, w) = (cross(a, b, p), cross(b, c, p), cross(c, a, p));
            p != a
                && p != b
                && p != c
                && if strict == 0 {
                    u >= 0.0 && v >= 0.0 && w >= 0.0
                } else {
                    u > 0.0 && v > 0.0 && w > 0.0
                }
        };
        // (a corner that is no corner, straight on or straight back, is cut once nothing better is left)
        let ear = match strict {
            0 => turned > 0.0 && !blocking.iter().any(|&j| inside(ring[j])),
            1 => turned >= 0.0 && !blocking.iter().any(|&j| inside(ring[j])),
            _ => turned >= 0.0,
        };
        if !ear {
            k += 1;
            misses += 1;
            continue;
        }
        out.push([a, b, c]);
        let cut = idx.remove(k);
        // the corners either side may have turned convex
        let n = idx.len();
        let (before, after) = ((k + n - 1) % n, k % n);
        let convex: Vec<usize> = [before, after]
            .into_iter()
            .filter(|&q| turn(&idx, q) > 0.0)
            .map(|q| idx[q])
            .collect();
        blocking.retain(|&j| j != cut && !convex.contains(&j));
        k = before;
        misses = 0;
        strict = 0;
    }
    if idx.len() == 3 {
        out.push([ring[idx[0]], ring[idx[1]], ring[idx[2]]]);
    }
    out
}

/// Turn arrows are drawn from this zoom (the plan: arrows from 18)
const ARROW_ZOOM: u32 = 18;

/// A point `d` metres back along a line from its end (`from_end`) or from its start, and the way forward there
pub(crate) fn back_along(line: &[Point], from_end: bool, d: f64) -> Option<Point> {
    let points: Vec<Point> = if from_end {
        line.iter().rev().copied().collect()
    } else {
        line.to_vec()
    };
    let mut left = d;
    for w in points.windows(2) {
        let step = len(sub(w[1], w[0]));
        if step >= left && step > 0.0 {
            let t = left / step;
            return Some([w[0][0] + (w[1][0] - w[0][0]) * t, w[0][1] + (w[1][1] - w[0][1]) * t]);
        }
        left -= step;
    }
    None
}

/// a cycle lane's direction arrows: this long, the first this far in, then one every `CYCLE_ARROW_EVERY_M`
const CYCLE_ARROW_M: f64 = 3.0;
const CYCLE_ARROW_FIRST_M: f64 = 8.0;
const CYCLE_ARROW_EVERY_M: f64 = 40.0;

/// Adds arrows down a cycle lane or track's middle the way cyclists ride it (`cycleway:<side>:oneway`, or the
/// traffic beside it), none where it is two-way; `inner` and `outer` run along the road, which runs against its way
/// where `reversed`
fn mesh_cycle_arrows(
    travel: crate::roadside::Travel,
    reversed: bool,
    inner: &[Point],
    outer: &[Point],
    to_tile: &dyn Fn(&Point) -> [f64; 2],
    mesh: &mut TileMesh,
) {
    use crate::roadside::Travel;
    let from_end = match travel {
        Travel::Both => return,
        Travel::Forward => reversed,
        Travel::Backward => !reversed,
    };
    let length: f64 = inner.windows(2).map(|w| len(sub(w[1], w[0]))).sum();
    let middle = |d: f64| {
        let (a, b) = (back_along(inner, from_end, d)?, back_along(outer, from_end, d)?);
        Some([(a[0] + b[0]) / 2.0, (a[1] + b[1]) / 2.0])
    };
    let mut d = CYCLE_ARROW_FIRST_M;
    while d + CYCLE_ARROW_M + CYCLE_ARROW_FIRST_M <= length {
        if let (Some(foot), Some(tip)) = (middle(d), middle(d + CYCLE_ARROW_M)) {
            let along = sub(tip, foot);
            let n = len(along);
            if n > 1e-6 {
                let forward = [along[0] / n, along[1] / n];
                let right_hand = [forward[1], -forward[0]];
                for triangle in arrows::travel_arrow(CYCLE_ARROW_M) {
                    let placed = triangle.map(|p| {
                        let y = p[1] + CYCLE_ARROW_M / 2.0;
                        to_tile(&[
                            foot[0] + right_hand[0] * p[0] + forward[0] * y,
                            foot[1] + right_hand[1] * p[0] + forward[1] * y,
                        ])
                    });
                    mesh.push_fill(placed, paint([255, 255, 255, 220]));
                }
            }
        }
        d += CYCLE_ARROW_EVERY_M;
    }
}

/// Adds each lane's turn arrows (its `turn:lanes` values, or what stands for them: [`crate::roads::lane_turn`]) on the
/// approach it leads to, and a one-way road's small arrows; `stop` is how far back from the section's first and last
/// point its traffic stops, where a line says so
fn mesh_arrows(
    shape: &RoadShape,
    s: usize,
    section: &crate::fit::Section,
    edges: &[Vec<Point>],
    stop: [Option<f64>; 2],
    to_tile: &dyn Fn(&Point) -> [f64; 2],
    mesh: &mut TileMesh,
) {
    let colour = shape.arrows.get(s).copied().unwrap_or([255, 255, 255, 255]);
    let [r, g, b, _] = colour;
    let keep_left = shape.keep_left.get(s) == Some(&true);
    // (the way's last piece the way each lane goes: its arrows are for the junction at the way's end)
    let approach = |with: bool| {
        let (next, way) = (if with { s + 1 } else { s.wrapping_sub(1) }, section.way);
        shape.sections.get(next).is_none_or(|n| n.way != way)
    };
    for k in 0..section.refs().len() {
        let (Some(left), Some(right)) = (edges.get(k), edges.get(k + 1)) else {
            continue;
        };
        let with = section.with_road(k);
        let length = left.windows(2).map(|w| len(sub(w[1], w[0]))).sum::<f64>();
        // the lane's middle `d` metres back from the end it goes to, and the way it goes there
        let at = |d: f64, with: bool| -> Option<(Point, Point, f64)> {
            let middle = |d: f64| {
                let (a, b) = (back_along(left, with, d)?, back_along(right, with, d)?);
                Some(([(a[0] + b[0]) / 2.0, (a[1] + b[1]) / 2.0], len(sub(a, b))))
            };
            let (here, width) = middle(d)?;
            let (from, to) = (middle((d + 0.5).min(length * 0.999))?.0, middle((d - 0.5).max(0.0))?.0);
            let along = sub(to, from);
            let n = len(along);
            (n > 1e-6).then(|| (here, [along[0] / n, along[1] / n], width))
        };
        let mut draw = |triangles: Vec<[Point; 3]>, here: Point, forward: Point, colour: [u8; 4]| {
            for triangle in triangles {
                let placed = triangle.map(|p| {
                    to_tile(&[
                        here[0] + forward[1] * p[0] + forward[0] * p[1],
                        here[1] - forward[0] * p[0] + forward[1] * p[1],
                    ])
                });
                mesh.push_fill(placed, paint(colour));
            }
        };
        let value = shape.turns.get(s).and_then(|t| t.get(k)).cloned().flatten();
        let turns = value.as_deref().map(crate::tags::lists::split_list).unwrap_or_default();
        let shown = |v: &&str| !arrows::turn_arrow(v.trim(), 1.0, false).is_empty();
        let mut places = vec![];
        if turns.iter().any(|v| shown(&v.trim())) {
            // (a centre lane is used from both sides)
            let wanted: Vec<(f64, bool)> = match with {
                None if length > 12.0 => vec![(length * 0.7, false), (length * 0.3, true)],
                None => vec![(length * 0.5, true)],
                Some(with) if approach(with) => {
                    let width = at(length.min(8.0) / 2.0, with).map_or(3.0, |(_, _, w)| w);
                    let size = arrows::turn_size(width);
                    let back = arrows::turn_places(length, size, stop[usize::from(with)]);
                    back.into_iter().map(|d| (d, with)).collect()
                }
                Some(_) => vec![],
            };
            for (d, with) in wanted {
                let Some((here, forward, width)) = at(d, with) else {
                    continue;
                };
                for v in &turns {
                    let triangles = arrows::turn_arrow(v.trim(), arrows::turn_size(width), keep_left);
                    draw(triangles, here, forward, colour);
                }
                places.push(d);
            }
        }
        if let Some(with) = with
            && section.layout.model.oneway.is_some()
        {
            for d in arrows::travel_places(length, &places) {
                let Some((here, forward, width)) = at(d, with) else {
                    continue;
                };
                draw(
                    arrows::travel_arrow(arrows::travel_size(width)),
                    here,
                    forward,
                    [r, g, b, 140],
                );
            }
        }
    }
}

/// Triangles filling the band between two lines running the same way: each step moves along whichever line is
/// further behind, measured as a share of its length, so lines with different numbers of points still zip together
fn strip_triangles(left: &[[f64; 2]], right: &[[f64; 2]]) -> Vec<[[f64; 2]; 3]> {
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
pub fn simplify(line: &[Point], tolerance: f64) -> Vec<Point> {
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
        let triangles = strip_triangles(&left, &right);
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
    fn draws_a_junctions_surface_and_kerbs_in_its_tile_and_no_connectors() {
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
        let tiles = junctions.update(&store, &roads, &Weights::default(), None);
        assert_eq!(tiles, vec![tile_of(0.1, 51.5)]);
        // nothing changed: no tile to redraw
        assert!(junctions.update(&store, &roads, &Weights::default(), None).is_empty());
        let mut mesh = TileMesh::default();
        let (_, _, _, g, drawn) = junctions.in_tile(tiles[0])[0];
        mesh_junction(
            g,
            drawn,
            surfaces::plain(JUNCTION_COLOUR),
            tile_origin(tiles[0]),
            18,
            &mut mesh,
        );
        assert!(mesh.fills.len() >= 3 * FILL_WORDS * 8, "{}", mesh.fills.len());
        // the four corners' kerbs, each at least one segment, and the centre lines that carry on across; but no lines
        // joining its lanes to each other, which are Connect's to show
        assert_eq!(drawn.kerbs.len(), 4);
        assert!(
            mesh.lines.len() / PAINT_WORDS >= 4 + drawn.guides.len(),
            "{}",
            mesh.lines.len()
        );
        let faint = |g: &crate::dressing::Guide| g.strokes.iter().all(|s| s.colour[3] < 150);
        assert!(drawn.guides.iter().filter(|g| !faint(g)).count() <= 2);
        assert_eq!(mesh.lines.len() % PAINT_WORDS, 0);
    }

    #[test]
    fn a_junctions_ground_is_what_its_biggest_roads_are_made_of() {
        use crate::store::Way;
        let ground = |roads: &[(&str, &str, &[Id])]| {
            let mut store = Store::new();
            for (i, (highway, surface, nodes)) in roads.iter().enumerate() {
                let tags = [("highway", *highway), ("surface", *surface)];
                store.set_way(
                    i as Id + 1,
                    Way {
                        nodes: nodes.to_vec(),
                        tags: tags.map(|(k, v)| (k.to_owned(), v.to_owned())).to_vec(),
                    },
                );
            }
            let ways: Vec<Id> = (1..=roads.len() as Id).collect();
            junction_ground(&store, &[1], &ways)
        };
        let tarmac = surfaces::plain(JUNCTION_COLOUR);
        let sett = surfaces::of(surfaces::Material::Sett);
        // a gravel drive off a tarmac street, and a tarmac drive off a cobbled one
        assert_eq!(
            ground(&[("residential", "asphalt", &[2, 1, 3]), ("service", "gravel", &[1, 4])]),
            tarmac
        );
        assert_eq!(
            ground(&[("service", "asphalt", &[1, 4]), ("residential", "sett", &[2, 1, 3])]),
            sett
        );
        // alike, the one running through
        assert_eq!(
            ground(&[("service", "asphalt", &[1, 4]), ("service", "sett", &[2, 1, 3])]),
            sett
        );
    }

    #[test]
    fn italys_give_way_line_is_a_row_of_teeth_from_zoom_18() {
        use crate::store::{Node, Way};
        const M: f64 = 1.0 / 111_195.0;
        let draw = |country: &str, zoom: u32| {
            let mut store = Store::new();
            for (id, x, y, tags) in [
                (1, 0.0, 0.0, vec![]),
                (2, -100.0, 0.0, vec![]),
                (6, -20.0, 0.0, vec![("highway".to_owned(), "give_way".to_owned())]),
                (3, 0.0, 100.0, vec![]),
                (4, 100.0, 0.0, vec![]),
            ] {
                store.set_node(
                    id,
                    Node {
                        lon: 12.5 + x * M,
                        lat: 41.9 + y * M,
                        tags,
                    },
                );
            }
            let tags = |highway: &str| {
                vec![
                    ("highway".to_owned(), highway.to_owned()),
                    ("lanes".to_owned(), "2".to_owned()),
                ]
            };
            store.set_way(
                10,
                Way {
                    nodes: vec![2, 6, 1],
                    tags: tags("residential"),
                },
            );
            store.set_way(
                11,
                Way {
                    nodes: vec![3, 1, 4],
                    tags: tags("primary"),
                },
            );
            for way in [10, 11] {
                store.set_country(way, country);
            }
            let mut roads = Roads::new();
            let dirty = store.take_dirty();
            roads.update(&store, &dirty);
            let mut junctions = JunctionTiles::new();
            let tiles = junctions.update(&store, &roads, &Weights::default(), None);
            let (_, _, _, g, drawn) = junctions.in_tile(tiles[0])[0];
            assert!(g.controls.contains(&Control::GiveWay), "{:?}", g.controls);
            let mut mesh = TileMesh::default();
            mesh_junction(
                g,
                drawn,
                surfaces::plain(JUNCTION_COLOUR),
                tile_origin(tiles[0]),
                zoom,
                &mut mesh,
            );
            mesh.fills.extend(std::mem::take(&mut mesh.teeth));
            mesh
        };
        let (france, italy, far) = (draw("FR", 18), draw("IT", 18), draw("IT", 17));
        // teeth are filled triangles in place of the dashed line
        assert_eq!(italy.fills.len(), france.fills.len() + 3 * FILL_WORDS * 4);
        assert!(italy.lines.len() < france.lines.len());
        assert_eq!(far.fills.len(), france.fills.len());
        // the approach comes from the west: each tooth's tip is west of its base
        let teeth = &italy.fills[france.fills.len()..];
        for tooth in teeth.chunks(3 * FILL_WORDS) {
            assert!(
                tooth[FILL_WORDS] < tooth[0] && tooth[FILL_WORDS] < tooth[2 * FILL_WORDS],
                "{tooth:?}"
            );
        }
    }

    #[test]
    fn turn_arrows_are_painted_in_their_lanes_from_zoom_18() {
        use crate::store::{Node, Way};
        const M: f64 = 1.0 / 111_195.0;
        let mut store = Store::new();
        store.set_node(
            1,
            Node {
                lon: 0.1,
                lat: 51.5,
                tags: vec![],
            },
        );
        store.set_node(
            2,
            Node {
                lon: 0.1,
                lat: 51.5 + 200.0 * M,
                tags: vec![],
            },
        );
        let tags = [
            ("highway", "primary"),
            ("oneway", "yes"),
            ("lanes", "2"),
            ("turn:lanes", "left|through;right"),
        ];
        store.set_way(
            10,
            Way {
                nodes: vec![1, 2],
                tags: tags.iter().map(|(k, v)| ((*k).to_owned(), (*v).to_owned())).collect(),
            },
        );
        let mut roads = Roads::new();
        let dirty = store.take_dirty();
        roads.update(&store, &dirty);
        let id = roads.ids()[0];
        let shape = roads.shape(id).unwrap();
        let tile = tile_origin(tile_of(0.1, 51.5));
        let fills = |zoom| {
            let mut mesh = TileMesh::default();
            mesh_road(id, shape, [None, None], &LaneColours::default(), tile, zoom, &mut mesh);
            mesh.fills
        };
        let (low, high) = (fills(16), fills(18));
        assert!(high.len() > low.len());
        // the nearest to the junction are near the way's far end, and they repeat along the way back
        let north = |share: f64| mercator(0.1, 51.5 + 200.0 * share * M).1 - tile.1;
        let arrows: Vec<f64> = high[low.len()..].chunks(FILL_WORDS).map(|v| f64::from(v[1])).collect();
        assert!(arrows.iter().any(|y| *y > north(0.9)));
        assert!(arrows.iter().any(|y| *y < north(0.6)));
        assert!(arrows.iter().all(|y| *y > north(0.0) && *y < north(1.0)));
    }

    #[test]
    fn a_cycle_lane_has_arrows_the_way_cyclists_ride_it() {
        use crate::store::{Node, Way};
        const M: f64 = 1.0 / 111_195.0;
        let fills = |oneway: &str| {
            let mut store = Store::new();
            for (id, lat) in [(1, 51.5), (2, 51.5 + 200.0 * M)] {
                store.set_node(
                    id,
                    Node {
                        lon: 0.1,
                        lat,
                        tags: vec![],
                    },
                );
            }
            let tags = [
                ("highway", "residential"),
                ("cycleway:right", "lane"),
                ("cycleway:right:oneway", oneway),
            ];
            store.set_way(
                10,
                Way {
                    nodes: vec![1, 2],
                    tags: tags.iter().map(|(k, v)| ((*k).to_owned(), (*v).to_owned())).collect(),
                },
            );
            let mut roads = Roads::new();
            let dirty = store.take_dirty();
            roads.update(&store, &dirty);
            let shape = roads.shape(roads.ids()[0]).unwrap();
            let mut mesh = TileMesh::default();
            mesh_road(
                roads.ids()[0],
                shape,
                [None, None],
                &LaneColours::default(),
                tile_origin(tile_of(0.1, 51.5)),
                18,
                &mut mesh,
            );
            mesh.fills
        };
        let (both, against) = (fills("no"), fills("-1"));
        // five arrows of three triangles (three corners each) in 200 m (8 m in, then every 40 m, 3 m long), none on a two-way
        // cycle lane
        assert_eq!((against.len() - both.len()) / FILL_WORDS, 5 * 3 * 3);
        assert_eq!(both.len(), fills("yes").len() - 5 * 3 * 3 * FILL_WORDS);
    }

    #[test]
    fn a_hatched_area_is_striped_inside_its_outline() {
        // 30 m by 6 m, along x
        let ring = vec![[0.0, 0.0], [30.0, 0.0], [30.0, 6.0], [0.0, 6.0]];
        let stripes = hatch(&ring, &[], Fill::Stripes, 3.0, 45.0);
        // every stripe inside the area, at 45 degrees, about 3 m apart: 30 m / (3 m / sin 45) = 7, give or take ends
        assert!((7..=10).contains(&stripes.len()), "{}", stripes.len());
        for s in &stripes {
            for p in s {
                assert!(
                    p[0] > -1e-6 && p[0] < 30.0 + 1e-6 && p[1] > -1e-6 && p[1] < 6.0 + 1e-6,
                    "{p:?}"
                );
            }
            let d = sub(s[1], s[0]);
            assert!((d[0].abs() - d[1].abs()).abs() < 1e-6, "{d:?}");
        }
        assert_eq!(hatch(&ring, &[], Fill::Crosshatch, 3.0, 45.0).len(), 2 * stripes.len());
        // chevrons: one every 5 m, all inside the area, each a V about the middle pointing along it
        let inside = |p: &Point| (-1e-6..=30.0 + 1e-6).contains(&p[0]) && (-1e-6..=6.0 + 1e-6).contains(&p[1]);
        let area = |faces: Option<f64>| -> f64 {
            let drawn = chevrons(&ring, &[], faces);
            assert!(drawn.iter().flatten().all(inside));
            let areas = drawn.iter().map(|[a, b, c]| {
                let (u, v) = (sub(*b, *a), sub(*c, *a));
                (u[0] * v[1] - u[1] * v[0]).abs() / 2.0
            });
            areas.sum()
        };
        // each is 0.6 m thick, with two arms from the middle to the sides: 5.1 m² each, about six of them
        assert!((25.0..=36.0).contains(&area(None)), "{}", area(None));
        assert!((area(Some(90.0)) - area(None)).abs() < 1e-6);
        // one zigzag line from end to end
        let zigzag = hatch(&ring, &[], Fill::Zigzag, 1.0, 0.0);
        assert_eq!(zigzag.len(), 5);
        assert!(zigzag.windows(2).all(|w| len(sub(w[0][1], w[1][0])) < 1e-6));
        assert_eq!(hatch(&ring, &[], Fill::X, 3.0, 45.0).len(), 2);
    }

    #[test]
    fn a_multipolygons_hole_is_left_unpainted() {
        // 20 m square with a 10 m hole in the middle
        let ring = vec![[0.0, 0.0], [20.0, 0.0], [20.0, 20.0], [0.0, 20.0]];
        let hole = vec![[5.0, 5.0], [15.0, 5.0], [15.0, 15.0], [5.0, 15.0]];
        let in_hole = |p: Point| p[0] > 5.0 + 1e-6 && p[0] < 15.0 - 1e-6 && p[1] > 5.0 + 1e-6 && p[1] < 15.0 - 1e-6;
        let stripes = hatch(&ring, std::slice::from_ref(&hole), Fill::Stripes, 2.0, 45.0);
        assert!(
            stripes
                .iter()
                .all(|s| !in_hole([(s[0][0] + s[1][0]) / 2.0, (s[0][1] + s[1][1]) / 2.0]))
        );
        // filled solid: 400 m² less the hole's 100
        let area: f64 = ear_clip(&bridged(&ring, std::slice::from_ref(&hole)))
            .iter()
            .map(|[a, b, c]| ((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])).abs() / 2.0)
            .sum();
        assert!((area - 300.0).abs() < 1e-6, "{area}");
        // a chessboard fills half its squares, none in the hole
        let squares = chessboard(&ring, std::slice::from_ref(&hole));
        let filled: f64 = squares.len() as f64 / 2.0 * CHESS_M * CHESS_M;
        assert!((filled - 150.0).abs() < 10.0, "{filled}");
        assert!(
            squares
                .iter()
                .all(|t| !in_hole([(t[0][0] + t[2][0]) / 2.0, (t[0][1] + t[2][1]) / 2.0]))
        );
    }

    #[test]
    fn a_solid_area_is_filled_whole() {
        // an L shape, 3 squares of 1 m
        let ring = vec![[0.0, 0.0], [2.0, 0.0], [2.0, 1.0], [1.0, 1.0], [1.0, 2.0], [0.0, 2.0]];
        let triangles = ear_clip(&ring);
        assert_eq!(triangles.len(), 4);
        let area: f64 = triangles
            .iter()
            .map(|[a, b, c]| ((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])).abs() / 2.0)
            .sum();
        assert!((area - 3.0).abs() < 1e-9, "{area}");
    }

    #[test]
    fn a_lake_of_thousands_of_nodes_is_filled_whole_and_quickly() {
        // a star of 4000 corners, every other one dented in (half of them not convex)
        let n = 4000;
        let ring: Vec<Point> = (0..n)
            .map(|k| {
                let a = k as f64 / n as f64 * std::f64::consts::TAU;
                let r = if k % 2 == 0 { 1000.0 } else { 990.0 };
                [r * a.cos(), r * a.sin()]
            })
            .collect();
        let shoelace: f64 = (0..n)
            .map(|k| {
                let (a, b) = (ring[k], ring[(k + 1) % n]);
                a[0] * b[1] - b[0] * a[1]
            })
            .sum::<f64>()
            / 2.0;
        let start = std::time::Instant::now();
        let triangles = ear_clip(&ring);
        assert_eq!(triangles.len(), n - 2);
        let area: f64 = triangles
            .iter()
            .map(|[a, b, c]| ((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])).abs() / 2.0)
            .sum();
        assert!((area - shoelace).abs() < 1e-6 * shoelace, "{area} {shoelace}");
        assert!(start.elapsed().as_secs_f64() < 2.0, "{:?}", start.elapsed());
    }

    #[test]
    fn sharks_teeth_point_to_the_right_of_their_way() {
        let line = vec![[0.0, 0.0], [0.0, 10.0]];
        let t = teeth(&line);
        assert_eq!(t.len(), 10);
        // going north, right is east
        assert!(t.iter().all(|[_, tip, _]| tip[0] > 0.5));
        assert!(zigzag(&line).len() > 10);
        // Italy's give-way row: 0.5 m bases 0.25 m apart, centred, 0.6 m high, to the line's right (east)
        let row = teeth_sized(&[[0.0, 0.0], [0.0, 3.0]], (0.5, 0.6, 0.25));
        assert_eq!(row.len(), 4);
        let (first, last) = (row[0][0][1], row[3][2][1]);
        assert!((first - (3.0 - last)).abs() < 1e-9 && (last - first - 2.75).abs() < 1e-9);
        assert!(row.iter().all(|[_, tip, _]| (tip[0] - 0.6).abs() < 1e-9));
        let italy = crate::tags::profile::Profile::of("IT").paint.as_ref().unwrap();
        assert!(italy.give_way_teeth);
        assert!(
            !crate::tags::profile::Profile::of("FR")
                .paint
                .as_ref()
                .unwrap()
                .give_way_teeth
        );
    }

    #[test]
    fn a_road_gets_its_shield_and_its_lanes_their_destinations() {
        use crate::store::{Node, Way};
        const M: f64 = 1.0 / 111_195.0;
        let mut store = Store::new();
        store.set_node(
            1,
            Node {
                lon: 0.1,
                lat: 51.5,
                tags: vec![],
            },
        );
        store.set_node(
            2,
            Node {
                lon: 0.1,
                lat: 51.5 + 200.0 * M,
                tags: vec![],
            },
        );
        let tags = [
            ("highway", "trunk"),
            ("ref", "A1"),
            ("oneway", "yes"),
            ("lanes", "2"),
            ("destination:lanes", "Leeds|York"),
        ];
        store.set_way(
            10,
            Way {
                nodes: vec![1, 2],
                tags: tags.iter().map(|(k, v)| ((*k).to_owned(), (*v).to_owned())).collect(),
            },
        );
        let mut roads = Roads::new();
        let dirty = store.take_dirty();
        roads.update(&store, &dirty);
        let shape = roads.shape(roads.ids()[0]).unwrap();
        let tile = tile_origin(tile_of(0.1, 51.5));
        let mesh = |zoom| {
            let mut mesh = TileMesh::default();
            mesh_road(
                roads.ids()[0],
                shape,
                [None, None],
                &LaneColours::default(),
                tile,
                zoom,
                &mut mesh,
            );
            mesh
        };
        let (low, high) = (mesh(16), mesh(18));
        let number = "A1|box|#00703c|#ffd200|#ffffff";
        assert_eq!(low.label_text, vec![number]);
        // (with the sign over the lanes that says the same)
        let (signs, words): (Vec<_>, Vec<_>) = high.label_text.iter().partition(|text| text.starts_with("lanes|"));
        assert_eq!(words, ["Leeds", "York", number]);
        assert_eq!(signs.len(), 1);
        assert_eq!(high.labels.len(), 4 * LABEL_WORDS);
        // the lanes' labels point the way they go: north
        let angle = high.labels[2];
        assert!((f64::from(angle) - PI / 2.0).abs() < 0.01, "{angle}");
        assert_eq!(high.labels[4], 19.0);
    }

    #[test]
    fn a_plaza_with_a_garden_in_it_is_filled_whole() {
        // Brayford Wharf North, Lincoln (r3256016): the garden's bridge to the plaza's edge left most of it unfilled
        let plaza = vec![
            [69.41, -44.06],
            [50.31, -34.65],
            [40.93, -27.24],
            [36.72, -25.23],
            [33.69, -23.24],
            [31.19, -20.18],
            [27.16, -13.93],
            [18.81, 2.20],
            [17.07, 6.46],
            [13.27, 6.63],
            [12.13, 7.78],
            [10.78, 7.94],
            [8.53, 8.37],
            [0.40, 29.60],
            [-2.90, 28.98],
            [-4.68, 28.36],
            [-6.48, 27.75],
            [-6.12, 26.47],
            [-16.27, 22.27],
            [-18.11, 27.03],
            [-35.26, 19.55],
            [-42.39, 21.59],
            [-42.83, 19.86],
            [-43.23, 18.36],
            [-36.54, 16.42],
            [-32.89, 15.36],
            [-33.33, 14.09],
            [-18.20, 9.10],
            [-0.17, 4.16],
            [-0.69, 2.28],
            [2.17, 1.49],
            [2.57, 2.43],
            [3.13, 2.21],
            [7.10, -7.10],
            [8.84, -10.89],
            [10.08, -12.80],
            [20.57, -28.81],
            [18.12, -33.14],
            [25.14, -36.62],
            [34.76, -43.91],
            [64.28, -54.79],
            [66.62, -49.92],
        ];
        let garden = vec![
            [-13.31, 15.93],
            [-4.16, 19.90],
            [-3.42, 17.50],
            [-11.36, 12.72],
            [-12.18, 13.05],
        ];
        let filled: f64 = ear_clip(&bridged(&plaza, std::slice::from_ref(&garden)))
            .iter()
            .map(|t| signed_area(t).abs())
            .sum();
        let whole = signed_area(&plaza).abs() - signed_area(&garden).abs();
        assert!((filled - whole).abs() < whole * 0.001, "{filled} of {whole}");
    }
}
