//! iD's areas on the GPU (plan step 7a): land use, nature, water, buildings and every other area iD draws, in iD's
//! colours, under the streets.
//!
//! Which features are areas, and how each looks, comes from iD itself ([`crate::id_style`]): its area keys and the
//! style rules of its own CSS. Each area is filed under the zoom 14 tile of its first node, like a road. A tile's
//! areas are meshed once for every zoom (iD doesn't simplify them either), largest first as iD draws them, as one
//! list of pieces ([`AREA_WORDS`] each), each area's in this order:
//!
//! - its **fill** triangles, a fan over each of its rings, which mark the area in the stencil: in partial fill by the
//!   nonzero rule, as iD's clip path cuts the band (each triangle counted up or down by its turn), in full fill by
//!   the even-odd rule of iD's `fill-rule: evenodd` (the stencil flipped: holes and overlapping rings left out);
//! - its **edges**, each with its partial fill band (iD's 60 px stroke, which iD clips to the area: here drawn only
//!   where the stencil marks the area, and once per pixel) and its outline;
//! - its band's **joins**, one at each corner of its rings: the wedge of the band's miter join (SVG's default, cut
//!   to a bevel past its limit of 4), which the edges' own round ends leave out;
//! - its **clear** triangles, the fans again, which unmark the area, so the next area starts afresh: in full fill they
//!   paint its colour where they unmark it, once per pixel.
//!
//! So one draw paints every area's band or fill clipped to that area alone, in iD's order, larger areas under smaller
//! ones.
//!
//! What is there rather than what a place is for is drawn as the lane layer's own surfaces are ([`crate::surfaces`]):
//! the ground (parks, grass, woods, pitches) and buildings, filled whole in one colour with a line round them, under the
//! surface opacity setting. A tile's pieces are in [`LAYERS`] runs, so the renderer can draw the buildings over the
//! plazas and car parks they stand on: iD's zones, the ground, then buildings. With iD's map alone
//! ([`AreaTiles::set_plain`]) every area is in iD's look.

use std::collections::{HashMap, HashSet};

use crate::id_style::{
    AreaKeys, FillMode, HideKeys, MapHide, MapStyle, PathStyle, Rgba, feature_rules, has_interesting_tags, tag_classes,
    tag_pattern,
};
use crate::markings;
use crate::reference::Point;
use crate::store::{Id, MemberKind, Relation, Store, Tags};
use crate::surfaces::{self, AreaLook};
use crate::tags::tag;
use crate::tiles::{TileKey, mercator, tile_of, tile_origin};

/// What one piece of an area holds, in 32-bit words: three points x0, y0, x1, y1, x2, y2 (the tile's radians; an
/// edge runs from the first to the second); its kind ([`FILL`], [`EDGE`] or [`CLEAR`]), plus 4 if the lane layer
/// draws the area itself ([`MapArea::street`]), plus 8 × the area's iD feature filter rules ([`feature_rules`] bits:
/// the shader drops an area whose every rule iD hides); the fill's colour (on clear triangles) or band's (on edges)
/// and the outline's, four bytes each; the band's width and the outline's in CSS pixels, how far along its line an
/// edge starts (radians), and the outline's dash mark and gap in CSS pixels (a gap of 0: whole). An area iD fills
/// with a pattern has [`PATTERNED`] added to its kind, and its fill's and band's colour is the pattern's number (in
/// the order the page sent them, [`AreaTiles::set_patterns`]) in the first byte, its opacity in the last
pub const AREA_WORDS: usize = 14;
/// Added to the kind of every piece of an area iD fills with a pattern (above the feature filter rules' bits)
pub const PATTERNED: f32 = 1_048_576.0;
/// A piece that is a fill triangle, flipping the stencil
pub const FILL: f32 = 0.0;
/// A piece that is an edge, with its band and outline
pub const EDGE: f32 = 1.0;
/// A piece that is a fill triangle again, unmarking the area (and painting it, in full fill)
pub const CLEAR: f32 = 2.0;
/// A piece that is the band's join at a corner: the corner, then the points before and after it
pub const JOIN: f32 = 3.0;

/// How many runs a tile's pieces are in ([`AreaTiles::mesh`]): areas in iD's look, the ground, buildings
pub const LAYERS: usize = 3;

/// A ring of longitudes and latitudes
pub type Ring = Vec<(f64, f64)>;
/// An outer ring and its holes
pub type Polygon = (Ring, Vec<Ring>);
/// What draws one edge of an area: its two ends, band colour, outline colour and how far along its line it starts
type EdgeFn<'a> = dyn FnMut(&mut Vec<f32>, Point, Point, Option<Rgba>, Option<Rgba>, f64) + 'a;

/// Whether an area is a way or a multipolygon relation (their ids are counted apart)
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, PartialOrd, Ord)]
pub enum AreaOf {
    Way(Id),
    Relation(Id),
}

/// One area as iD would draw it, in longitude and latitude
#[derive(Clone, Debug, PartialEq)]
pub struct MapArea {
    pub of: AreaOf,
    /// each outer ring with its holes, closed
    pub polygons: Vec<Polygon>,
    /// the lines its outline is drawn along: a way's own ring, or a multipolygon's untagged member ways
    pub outlines: Vec<Vec<(f64, f64)>>,
    /// iD's tag classes for its paths
    pub classes: Vec<String>,
    /// what the Layers pane's hiding reads of its tags
    pub hide: HideKeys,
    /// a barrier's outline is styled as a line, as iD does
    pub barrier: bool,
    /// whether the lane layer fills the area itself ([`lanes_fill`]): then, as Lane Studio hides
    /// iD's fill of it (`lanes-filled-area`), its fill and band are drawn only with iD's map alone (`mapOnly`, which
    /// the golden screenshots compare with iD)
    pub street: bool,
    /// in square metres
    pub area_m2: f64,
    /// iD's feature filter rules it matches ([`feature_rules`]); none for a new feature, which iD never hides
    pub features: u32,
    /// the pattern iD fills it with ([`tag_pattern`])
    pub pattern: Option<&'static str>,
    /// the ground or a building, drawn as a surface: its place in [`LAYERS`] and its look
    pub look: Option<(usize, AreaLook)>,
}

/// How an area is drawn as a surface, if it is one: a building over the ground
fn surface(tags: &Tags) -> Option<(usize, AreaLook)> {
    match surfaces::building(tags) {
        // (one going up too, under its scaffolding)
        Some(look) => Some((2, look)),
        None if lanes_fill(tags) => None,
        None => surfaces::ground(tags).map(|look| (1, look)),
    }
}

/// Every area iD draws, by tile, with iD's area keys and styles
#[derive(Debug, Default)]
pub struct AreaTiles {
    keys: AreaKeys,
    style: Option<MapStyle>,
    areas: HashMap<AreaOf, (TileKey, MapArea)>,
    by_tile: HashMap<TileKey, HashSet<AreaOf>>,
    /// iD's patterns, by name, in the order the page holds their pictures
    patterns: Vec<String>,
    /// each area's preset icon, as the page numbers it (`map_points::FIRST_ICON` onwards), for its label
    icons: HashMap<AreaOf, u32>,
    /// what the Layers pane hides beyond iD's filters
    hide: MapHide,
    /// every area in iD's look, as iD draws it
    plain: bool,
}

impl AreaTiles {
    pub fn new() -> Self {
        Self::default()
    }

    /// Sets iD's area keys and style rules; every area is read again. Returns the tiles to draw again.
    pub fn set_style(&mut self, store: &Store, keys: AreaKeys, style: MapStyle) -> Vec<TileKey> {
        self.keys = keys;
        self.style = Some(style);
        let mut tiles: Vec<TileKey> = self.by_tile.keys().copied().collect();
        self.areas.clear();
        self.by_tile.clear();
        let ways: Vec<Id> = store.ways().map(|(id, _)| id).collect();
        tiles.extend(self.update(store, &ways, true));
        tiles.sort_unstable();
        tiles.dedup();
        tiles
    }

    /// Sets the names of iD's patterns (`ideditor-pattern-<name>`), in the order the renderer holds their pictures.
    /// Returns the tiles to draw again.
    pub fn set_patterns(&mut self, names: Vec<String>) -> Vec<TileKey> {
        self.patterns = names;
        let mut tiles: Vec<TileKey> = self.by_tile.keys().copied().collect();
        tiles.sort_unstable();
        tiles
    }

    /// What the Layers pane hides
    pub fn hiding(&self) -> MapHide {
        self.hide
    }

    /// Sets what the Layers pane hides. Returns the tiles to draw again.
    pub fn set_hide(&mut self, hide: MapHide) -> Vec<TileKey> {
        if hide == self.hide {
            return vec![];
        }
        self.hide = hide;
        let mut tiles: Vec<TileKey> = self.by_tile.keys().copied().collect();
        tiles.sort_unstable();
        tiles
    }

    /// Draws every area in iD's look (iD's map alone, which the golden screenshots compare with iD), or the ground and
    /// buildings as surfaces. Returns the tiles to draw again.
    pub fn set_plain(&mut self, plain: bool) -> Vec<TileKey> {
        if plain == self.plain {
            return vec![];
        }
        self.plain = plain;
        self.tiles()
    }

    /// Whether iD's styles have arrived
    pub fn styled(&self) -> bool {
        self.style.is_some()
    }

    pub fn clear(&mut self) {
        self.areas.clear();
        self.by_tile.clear();
    }

    fn remove(&mut self, of: AreaOf, tiles: &mut Vec<TileKey>) {
        if let Some((tile, _)) = self.areas.remove(&of) {
            tiles.push(tile);
            if let Some(set) = self.by_tile.get_mut(&tile) {
                set.remove(&of);
                if set.is_empty() {
                    self.by_tile.remove(&tile);
                }
            }
        }
    }

    fn insert(&mut self, area: MapArea, tiles: &mut Vec<TileKey>) {
        let Some(&(lon, lat)) = area.polygons.first().and_then(|(outer, _)| outer.first()) else {
            return;
        };
        let tile = tile_of(lon, lat);
        tiles.push(tile);
        self.by_tile.entry(tile).or_default().insert(area.of);
        self.areas.insert(area.of, (tile, area));
    }

    /// Reads the ways a batch changed again, and the multipolygons they belong to (`all`: every relation); returns
    /// the tiles whose areas changed
    pub fn update(&mut self, store: &Store, ways: &[Id], all: bool) -> Vec<TileKey> {
        let mut tiles = vec![];
        if self.style.is_none() {
            return tiles;
        }
        for &id in ways {
            self.remove(AreaOf::Way(id), &mut tiles);
            if let Some(area) = store
                .way(id)
                .and_then(|way| way_area(store, &self.keys, id, &way.nodes, &way.tags))
            {
                self.insert(area, &mut tiles);
            }
        }
        // multipolygons: those with a changed member (a relation's own change marks its members), and those gone
        let changed: HashSet<Id> = ways.iter().copied().collect();
        let mut again: Vec<Id> = self
            .areas
            .keys()
            .filter_map(|of| match of {
                AreaOf::Relation(id) if store.relation(*id).is_none_or(|r| !is_multipolygon(r)) => Some(*id),
                _ => None,
            })
            .collect();
        again.extend(
            store
                .relations()
                .filter(|(_, r)| is_multipolygon(r))
                .filter(|(_, r)| {
                    all || r
                        .members
                        .iter()
                        .any(|m| m.kind == MemberKind::Way && changed.contains(&m.id))
                })
                .map(|(id, _)| id),
        );
        again.sort_unstable();
        again.dedup();
        for id in again {
            self.remove(AreaOf::Relation(id), &mut tiles);
            if let Some(area) = store.relation(id).and_then(|r| relation_area(store, id, r)) {
                self.insert(area, &mut tiles);
            }
        }
        tiles.sort_unstable();
        tiles.dedup();
        tiles
    }

    /// Every tile with an area
    pub fn tiles(&self) -> Vec<TileKey> {
        let mut tiles: Vec<TileKey> = self.by_tile.keys().copied().collect();
        tiles.sort_unstable();
        tiles
    }

    /// How many areas there are
    /// Sets areas' preset icons (sprites in the renderer's atlas; 0 for none), for their labels; returns the tiles
    /// whose areas' icons changed
    pub fn set_icons(&mut self, icons: &[(AreaOf, u32)]) -> Vec<TileKey> {
        let mut tiles = vec![];
        for &(of, icon) in icons {
            let old = if icon == 0 {
                self.icons.remove(&of)
            } else {
                self.icons.insert(of, icon)
            };
            if old.unwrap_or(0) != icon
                && let Some((tile, _)) = self.areas.get(&of)
            {
                tiles.push(*tile);
            }
        }
        tiles.sort_unstable();
        tiles.dedup();
        tiles
    }

    /// An area's preset icon (0 for none)
    pub fn icon(&self, of: AreaOf) -> u32 {
        self.icons.get(&of).copied().unwrap_or(0)
    }

    pub fn count(&self) -> usize {
        self.areas.len()
    }

    /// The areas filed under a tile, largest first (iD draws larger areas under smaller ones), then by id
    pub fn in_tile(&self, key: TileKey) -> Vec<&MapArea> {
        let mut here: Vec<&MapArea> = self
            .by_tile
            .get(&key)
            .into_iter()
            .flatten()
            .filter_map(|of| self.areas.get(of))
            .map(|(_, a)| a)
            .collect();
        here.sort_by(|a, b| b.area_m2.total_cmp(&a.area_m2).then(a.of.cmp(&b.of)));
        here
    }

    /// A tile's areas as pieces, [`AREA_WORDS`] each, and how many pieces each of the [`LAYERS`] has
    pub fn mesh(&self, key: TileKey) -> (Vec<f32>, [usize; LAYERS]) {
        let mut layers: [Vec<f32>; LAYERS] = Default::default();
        let Some(style) = &self.style else {
            return (vec![], [0; LAYERS]);
        };
        let (ox, oy) = tile_origin(key);
        for area in self.in_tile(key) {
            if self.hide.hides(&area.hide) || (self.hide.originals && area.street) {
                continue;
            }
            let pattern = area
                .pattern
                .and_then(|name| self.patterns.iter().position(|p| p == name));
            let (layer, look) = area
                .look
                .filter(|_| !self.plain)
                .map_or((0, None), |(layer, look)| (layer, Some(look)));
            mesh_area(area, style, look, pattern, (ox, oy), &mut layers[layer]);
        }
        let counts = [0, 1, 2].map(|k: usize| layers[k].len() / AREA_WORDS);
        (layers.concat(), counts)
    }
}

fn is_multipolygon(r: &Relation) -> bool {
    tag(&r.tags, "type") == Some("multipolygon")
}

/// The points of these nodes that the store has, in order
fn points(store: &Store, nodes: &[Id]) -> Vec<(f64, f64)> {
    nodes
        .iter()
        .filter_map(|n| store.node(*n))
        .map(|n| (n.lon, n.lat))
        .collect()
}

/// A way as iD draws it, if it is an area (`osmWay.isArea`)
fn way_area(store: &Store, keys: &AreaKeys, id: Id, nodes: &[Id], tags: &Tags) -> Option<MapArea> {
    let closed = nodes.len() > 2 && nodes.first() == nodes.last();
    if !keys.is_area_way(tags, closed) {
        return None;
    }
    let mut ring = points(store, nodes);
    if ring.len() < 3 {
        return None;
    }
    // (an area=yes way that isn't closed is drawn closed, as iD's path does)
    if ring.first() != ring.last() {
        ring.push(ring[0]);
    }
    Some(MapArea {
        of: AreaOf::Way(id),
        area_m2: ring_area_m2(&ring),
        outlines: vec![ring.clone()],
        polygons: vec![(ring, vec![])],
        classes: tag_classes(tags),
        hide: HideKeys::of(tags, id),
        barrier: tag(tags, "barrier").is_some_and(|b| b != "no"),
        street: lanes_fill(tags),
        features: if id < 0 { 0 } else { feature_rules(tags) },
        pattern: tag_pattern(tags),
        look: surface(tags),
    })
}

/// A multipolygon as iD draws it (`osmRelation.multipolygon`): its member ways joined into rings, any left open
/// closed, each inner ring under the outer ring it lies in; its outline along its untagged member ways
fn relation_area(store: &Store, id: Id, relation: &Relation) -> Option<MapArea> {
    let join = |inner: bool| -> Vec<Vec<(f64, f64)>> {
        let mut pieces: Vec<Vec<Id>> = relation
            .members
            .iter()
            .filter(|m| m.kind == MemberKind::Way)
            .filter(|m| {
                if inner {
                    m.role == "inner"
                } else {
                    m.role == "outer" || m.role.is_empty()
                }
            })
            .filter_map(|m| store.way(m.id))
            .map(|w| {
                w.nodes
                    .iter()
                    .copied()
                    .filter(|n| store.node(*n).is_some())
                    .collect::<Vec<Id>>()
            })
            .filter(|nodes| nodes.len() >= 2)
            .collect();
        let mut out = vec![];
        while let Some(mut ring) = pieces.pop() {
            while ring.first() != ring.last() {
                let end = *ring.last().unwrap_or(&0);
                let Some(k) = pieces
                    .iter()
                    .position(|p| p.first() == Some(&end) || p.last() == Some(&end))
                else {
                    break;
                };
                let mut next = pieces.swap_remove(k);
                if next.first() != Some(&end) {
                    next.reverse();
                }
                ring.extend(next.into_iter().skip(1));
            }
            let mut ring = points(store, &ring);
            if ring.len() > 2 {
                if ring.first() != ring.last() {
                    ring.push(ring[0]);
                }
                out.push(ring);
            }
        }
        out
    };
    let outers = join(false);
    if outers.is_empty() {
        return None;
    }
    let mut polygons: Vec<Polygon> = outers.into_iter().map(|o| (o, vec![])).collect();
    for inner in join(true) {
        let at = polygons
            .iter()
            .position(|(outer, _)| inner.first().is_some_and(|p| inside(*p, outer)))
            .unwrap_or(0);
        polygons[at].1.push(inner);
    }
    let area_m2: f64 = polygons
        .iter()
        .map(|(o, holes)| ring_area_m2(o) - holes.iter().map(|h| ring_area_m2(h)).sum::<f64>())
        .sum::<f64>()
        .max(0.0);
    let outlines = relation
        .members
        .iter()
        .filter(|m| m.kind == MemberKind::Way)
        .filter_map(|m| store.way(m.id))
        .filter(|w| !has_interesting_tags(&w.tags))
        .map(|w| points(store, &w.nodes))
        .filter(|line| line.len() >= 2)
        .collect();
    Some(MapArea {
        of: AreaOf::Relation(id),
        polygons,
        outlines,
        classes: tag_classes(&relation.tags),
        hide: HideKeys::of(&relation.tags, id),
        barrier: false,
        street: lanes_fill(&relation.tags),
        area_m2,
        features: if id < 0 { 0 } else { feature_rules(&relation.tags) },
        pattern: tag_pattern(&relation.tags),
        look: surface(&relation.tags),
    })
}

/// Whether the lane layer fills an area as a surface of its own, so Lane Studio hides iD's fill of it (as
/// `lanes-filled-area` does): car parks and parking spaces, areas being built, mapped road areas, water
fn lanes_fill(tags: &Tags) -> bool {
    // (a car park that is a building is drawn as one)
    let parking = match tag(tags, "amenity") {
        Some("parking_space") => true,
        Some("parking") => surfaces::building(tags).is_none(),
        _ => false,
    };
    parking
        || crate::works::is_area(tags)
        || markings::area_kind(tags).is_some()
        || crate::features::is_water_area(tags)
}

/// Twice a ring's area, positive when it turns anticlockwise (x east, y north)
fn signed_area(ring: &[Point]) -> f64 {
    (0..ring.len())
        .map(|k| {
            let (a, b) = (ring[k], ring[(k + 1) % ring.len()]);
            a[0] * b[1] - b[0] * a[1]
        })
        .sum()
}

/// Whether a point is inside a closed ring (even-odd)
fn inside(p: (f64, f64), ring: &[(f64, f64)]) -> bool {
    let mut odd = false;
    for w in ring.windows(2) {
        let (a, b) = (w[0], w[1]);
        if (a.1 > p.1) != (b.1 > p.1) && p.0 < a.0 + (p.1 - a.1) / (b.1 - a.1) * (b.0 - a.0) {
            odd = !odd;
        }
    }
    odd
}

/// A ring's area in square metres, near enough to order areas by size
fn ring_area_m2(ring: &[(f64, f64)]) -> f64 {
    let Some(&(_, lat0)) = ring.first() else { return 0.0 };
    let m_per_deg = crate::geo::EARTH_RADIUS_M.to_radians();
    let k = lat0.to_radians().cos();
    let twice: f64 = ring
        .windows(2)
        .map(|w| (w[0].0 * k) * w[1].1 - (w[1].0 * k) * w[0].1)
        .sum();
    (twice / 2.0).abs() * m_per_deg * m_per_deg
}

fn colour_bits(c: Option<Rgba>) -> f32 {
    f32::from_bits(u32::from_le_bytes(c.unwrap_or([0; 4])))
}

/// The styles of an area's three paths: its fill in full and partial fill, and its outline
fn styles(area: &MapArea, style: &MapStyle) -> (PathStyle, PathStyle, PathStyle) {
    let kind = match area.of {
        AreaOf::Way(_) => "way",
        AreaOf::Relation(_) => "relation",
    };
    let path = |layer: &'static str, geometry: &'static str| -> Vec<&str> {
        let mut c: Vec<&str> = vec![kind, geometry, layer];
        c.extend(area.classes.iter().map(String::as_str));
        c
    };
    let fill = path("fill", "area");
    let stroke = path("stroke", if area.barrier { "line" } else { "area" });
    (
        style.resolve(&fill, FillMode::Full),
        style.resolve(&fill, FillMode::Partial),
        style.resolve(&stroke, FillMode::Partial),
    )
}

fn mesh_area(
    area: &MapArea,
    style: &MapStyle,
    look: Option<AreaLook>,
    pattern: Option<usize>,
    (ox, oy): (f64, f64),
    mesh: &mut Vec<f32>,
) {
    let pattern = pattern.filter(|_| look.is_none());
    let (full, partial, outline) = styles(area, style);
    // iD sets a patterned area's fill and stroke to the pattern (over its style sheet's colours), so only their
    // opacities are left of them
    let patterned = |opacity: f32| -> Option<Rgba> {
        let alpha = (opacity * 255.0).round() as u8;
        pattern.filter(|_| alpha > 0).map(|p| [p.min(255) as u8, 0, 0, alpha])
    };
    let at = |(lon, lat): (f64, f64)| -> Point {
        let (x, y) = mercator(lon, lat);
        [x - ox, y - oy]
    };
    let fill = match (full.hidden, pattern) {
        (true, _) => None,
        (false, Some(_)) => patterned(full.fill_opacity),
        (false, None) => full.fill,
    };
    let band = match (partial.hidden || partial.stroke_width <= 0.0, pattern) {
        (true, _) => None,
        (false, Some(_)) => patterned(partial.stroke_opacity),
        (false, None) => partial.stroke,
    };
    let band_px = if band.is_some() { partial.stroke_width } else { 0.0 };
    let line = if outline.hidden || outline.stroke_width <= 0.0 {
        None
    } else {
        outline.stroke
    };
    let line_px = if line.is_some() { outline.stroke_width } else { 0.0 };
    let dash = outline.dash.unwrap_or((0.0, 0.0));
    // (a surface is filled whole, with no band, in its own colours; where iD shows none of it, neither is it)
    let (fill, band, band_px, line, line_px, dash) = match look {
        Some(look) if !full.hidden => (Some(look.fill), None, 0.0, Some(look.line), look.line_px, (0.0, 0.0)),
        _ => (fill, band, band_px, line, line_px, dash),
    };

    let rings: Vec<(Vec<Point>, Vec<Vec<Point>>)> = area
        .polygons
        .iter()
        .map(|(outer, holes)| {
            // open, and wound as iD winds a multipolygon's rings: every outer ring one way, every inner the other
            let open = |r: &Vec<(f64, f64)>, outer: bool| -> Vec<Point> {
                let mut pts: Vec<Point> = r.iter().map(|p| at(*p)).collect();
                if pts.len() > 1 && pts.first() == pts.last() {
                    pts.pop();
                }
                if (signed_area(&pts) > 0.0) != outer {
                    pts.reverse();
                }
                pts
            };
            (open(outer, true), holes.iter().map(|h| open(h, false)).collect())
        })
        .collect();
    // a fan of triangles from each ring's first point, over every ring. Counted with their turn (the stencil goes up
    // for one, down for the other), what they cover is the area by the nonzero rule, as iD's clip path cuts partial
    // fill's band; counted alike (the stencil flipped), what they cover an odd number of times is the area as iD's
    // `fill-rule: evenodd` fills it (holes, and the overlaps of a multipolygon's rings, left out)
    let triangles: Vec<[Point; 3]> = if fill.is_some() || band.is_some() {
        rings
            .iter()
            .flat_map(|(outer, holes)| std::iter::once(outer).chain(holes))
            .flat_map(|ring| (1..ring.len().saturating_sub(1)).map(|k| [ring[0], ring[k], ring[k + 1]]))
            .collect()
    } else {
        vec![]
    };
    let piece = |mesh: &mut Vec<f32>,
                 kind: f32,
                 p: [Point; 3],
                 colour: Option<Rgba>,
                 line: Option<Rgba>,
                 widths: (f32, f32),
                 along: f64| {
        mesh.extend([
            p[0][0] as f32,
            p[0][1] as f32,
            p[1][0] as f32,
            p[1][1] as f32,
            p[2][0] as f32,
            p[2][1] as f32,
            kind + if area.street && look.is_none() { 4.0 } else { 0.0 }
                + 8.0 * area.features as f32
                + if pattern.is_some() { PATTERNED } else { 0.0 },
            colour_bits(colour),
            colour_bits(line),
            widths.0,
            widths.1,
            along as f32,
            dash.0,
            dash.1,
        ]);
    };
    for t in &triangles {
        piece(mesh, FILL, *t, None, None, (0.0, 0.0), 0.0);
    }
    let mut edge = |mesh: &mut Vec<f32>, a: Point, b: Point, band: Option<Rgba>, line: Option<Rgba>, along: f64| {
        let widths = (
            if band.is_some() { band_px } else { 0.0 },
            if line.is_some() { line_px } else { 0.0 },
        );
        if widths.0 > 0.0 || widths.1 > 0.0 {
            piece(mesh, EDGE, [a, b, b], band, line, widths, along);
        }
    };
    let stroke = |mesh: &mut Vec<f32>, edge: &mut EdgeFn, band: Option<Rgba>, line: Option<Rgba>| {
        for line_points in &area.outlines {
            let pts: Vec<Point> = line_points.iter().map(|p| at(*p)).collect();
            let mut along = 0.0;
            for w in pts.windows(2) {
                edge(mesh, w[0], w[1], band, line, along);
                along += crate::hypot(w[1][0] - w[0][0], w[1][1] - w[0][1]);
            }
        }
    };
    match area.of {
        // a way's band and outline go along the same ring
        AreaOf::Way(_) => stroke(mesh, &mut edge, band, line),
        // a multipolygon's band along its rings, its outline along its untagged members
        AreaOf::Relation(_) => {
            if band.is_some() {
                for (outer, holes) in &rings {
                    for ring in std::iter::once(outer).chain(holes) {
                        for k in 0..ring.len() {
                            edge(mesh, ring[k], ring[(k + 1) % ring.len()], band, None, 0.0);
                        }
                    }
                }
            }
            stroke(mesh, &mut edge, None, line);
        }
    }
    // the band's joins, at each corner of every ring (open, as wound above)
    if band.is_some() && band_px > 0.0 {
        for (outer, holes) in &rings {
            for ring in std::iter::once(outer).chain(holes) {
                let n = ring.len();
                if n < 3 {
                    continue;
                }
                for k in 0..n {
                    let corner = [ring[k], ring[(k + n - 1) % n], ring[(k + 1) % n]];
                    piece(mesh, JOIN, corner, band, None, (band_px, 0.0), 0.0);
                }
            }
        }
    }
    for t in &triangles {
        piece(mesh, CLEAR, *t, fill, None, (0.0, 0.0), 0.0);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::id_style::id_css;
    use crate::store::{Member, Node, Way};

    fn tags(pairs: &[(&str, &str)]) -> Tags {
        pairs.iter().map(|(k, v)| ((*k).to_owned(), (*v).to_owned())).collect()
    }

    fn square(store: &mut Store, first: Id, lon: f64, lat: f64, side: f64) -> Vec<Id> {
        let corners = [(0.0, 0.0), (side, 0.0), (side, side), (0.0, side)];
        let mut ids = vec![];
        for (k, (dx, dy)) in corners.iter().enumerate() {
            let id = first + k as Id;
            store.set_node(
                id,
                Node {
                    lon: lon + dx,
                    lat: lat + dy,
                    tags: vec![],
                },
            );
            ids.push(id);
        }
        ids.push(first);
        ids
    }

    fn styled(store: &Store) -> AreaTiles {
        let mut tiles = AreaTiles::new();
        tiles.set_style(
            store,
            AreaKeys::parse("building\nlanduse\nnatural\tcoastline\n"),
            MapStyle::parse(&id_css()),
        );
        // (in iD's look)
        tiles.set_plain(true);
        tiles
    }

    #[test]
    fn buildings_and_land_use_meshed_in_ids_colours() {
        let mut store = Store::new();
        let wood = square(&mut store, 1, -0.1, 51.5, 0.002);
        store.set_way(
            10,
            Way {
                nodes: wood,
                tags: tags(&[("landuse", "forest")]),
            },
        );
        let house = square(&mut store, 5, -0.0995, 51.5005, 0.0001);
        store.set_way(
            11,
            Way {
                nodes: house,
                tags: tags(&[("building", "house")]),
            },
        );
        // a road isn't an area
        let road = square(&mut store, 20, -0.098, 51.5, 0.0002);
        store.set_way(
            12,
            Way {
                nodes: road,
                tags: tags(&[("highway", "residential")]),
            },
        );
        let tiles = styled(&store);
        assert_eq!(tiles.count(), 2);
        let key = tile_of(-0.1, 51.5);
        let order: Vec<AreaOf> = tiles.in_tile(key).iter().map(|a| a.of).collect();
        assert_eq!(order, [AreaOf::Way(10), AreaOf::Way(11)]);
        let mesh = tiles.mesh(key).0;
        let pieces: Vec<&[f32]> = mesh.chunks(AREA_WORDS).collect();
        let kinds: Vec<f32> = pieces.iter().map(|p| p[6] % 4.0).collect();
        // each square: a fan of two triangles, four edges, the band's four corners, the fan again to clear (and
        // paint); the wood first
        let one = [FILL, FILL, EDGE, EDGE, EDGE, EDGE, JOIN, JOIN, JOIN, JOIN, CLEAR, CLEAR];
        assert_eq!(kinds, [one, one].concat());
        let bytes = |w: f32| w.to_bits().to_le_bytes();
        assert_eq!(bytes(pieces[10][7]), [140, 208, 95, 77]);
        let house_edge = pieces[14];
        assert_eq!(bytes(house_edge[7]), [224, 110, 95, 77]);
        assert_eq!(bytes(house_edge[8]), [224, 110, 95, 255]);
        assert_eq!((house_edge[9], house_edge[10]), (60.0, 1.0));
    }

    #[test]
    fn multipolygons_with_holes() {
        let mut store = Store::new();
        let outer = square(&mut store, 1, 0.0, 0.0, 0.01);
        let inner = square(&mut store, 5, 0.004, 0.004, 0.002);
        store.set_way(
            1,
            Way {
                nodes: outer,
                tags: vec![],
            },
        );
        store.set_way(
            2,
            Way {
                nodes: inner,
                tags: vec![],
            },
        );
        store.set_relation(
            7,
            Relation {
                members: vec![
                    Member {
                        kind: MemberKind::Way,
                        id: 1,
                        role: "outer".to_owned(),
                    },
                    Member {
                        kind: MemberKind::Way,
                        id: 2,
                        role: "inner".to_owned(),
                    },
                ],
                tags: tags(&[("type", "multipolygon"), ("natural", "wood")]),
            },
        );
        let tiles = styled(&store);
        let key = tile_of(0.0, 0.0);
        let mesh = tiles.mesh(key).0;
        let count = |kind: f32| mesh.chunks(AREA_WORDS).filter(|p| p[6] % 4.0 == kind).count();
        // a square with a square hole: a fan of two triangles over each ring, filled and cleared
        assert_eq!((count(FILL), count(CLEAR)), (4, 4));
        // bands along both rings, outlines along both untagged members
        assert_eq!(count(EDGE), 16);
        // the band's joins at the corners of both rings
        assert_eq!(count(JOIN), 8);
        // an edit to a member reads the relation again
        let mut tiles = tiles;
        assert_eq!(tiles.update(&store, &[2], false), vec![key]);
    }

    #[test]
    fn areas_the_lane_layer_draws_are_marked() {
        let mut store = Store::new();
        let ring = square(&mut store, 1, 0.0, 0.0, 0.001);
        store.set_way(
            1,
            Way {
                nodes: ring,
                tags: tags(&[("amenity", "parking")]),
            },
        );
        let mut tiles = AreaTiles::new();
        tiles.set_style(&store, AreaKeys::parse("amenity\n"), MapStyle::parse(&id_css()));
        let mesh = tiles.mesh(tile_of(0.0, 0.0));
        // every piece marked as the lane layer's (4): the shader draws its fill and band only with iD's map alone
        assert_eq!(mesh.0.len(), 12 * AREA_WORDS);
        assert!(mesh.0.chunks(AREA_WORDS).all(|p| p[6] as u32 & 4 == 4));
    }

    #[test]
    fn patterned_areas_carry_their_pattern() {
        let mut store = Store::new();
        let ring = square(&mut store, 1, 0.0, 0.0, 0.001);
        store.set_way(
            1,
            Way {
                nodes: ring,
                tags: tags(&[("landuse", "forest"), ("leaf_type", "needleleaved")]),
            },
        );
        let mut tiles = AreaTiles::new();
        tiles.set_style(&store, AreaKeys::parse("landuse\n"), MapStyle::parse(&id_css()));
        tiles.set_plain(true);
        let key = tile_of(0.0, 0.0);
        // no pattern of that name on the page: iD's colours
        assert!(tiles.mesh(key).0.chunks(AREA_WORDS).all(|p| p[6] < PATTERNED));
        assert_eq!(
            tiles.set_patterns(vec!["grass".into(), "forest_needleleaved".into()]),
            vec![key]
        );
        let mesh = tiles.mesh(key).0;
        assert!(mesh.chunks(AREA_WORDS).all(|p| p[6] >= PATTERNED));
        // the full fill (on the clear triangles) is pattern 1 at its fill opacity; the band pattern 1 at full strength
        let colour = |p: &[f32], word: usize| p[word].to_bits().to_le_bytes();
        let clear = mesh.chunks(AREA_WORDS).find(|p| p[6] % 4.0 == CLEAR).unwrap();
        assert_eq!(colour(clear, 7)[0], 1);
        let edge = mesh.chunks(AREA_WORDS).find(|p| p[6] % 4.0 == EDGE).unwrap();
        assert_eq!(colour(edge, 7), [1, 0, 0, 255]);
    }

    #[test]
    fn patterns_follow_id() {
        assert_eq!(
            tag_pattern(&tags(&[("natural", "water"), ("water", "pond")])),
            Some("pond")
        );
        assert_eq!(tag_pattern(&tags(&[("natural", "water")])), Some("waves"));
        assert_eq!(
            tag_pattern(&tags(&[("landuse", "cemetery"), ("religion", "jewish")])),
            Some("cemetery_jewish")
        );
        // an earlier key wins; a value iD has no pattern for leaves the next key to decide
        assert_eq!(
            tag_pattern(&tags(&[("landuse", "grass"), ("natural", "scrub")])),
            Some("grass")
        );
        assert_eq!(
            tag_pattern(&tags(&[("landuse", "retail"), ("surface", "sand")])),
            Some("beach")
        );
        assert_eq!(tag_pattern(&tags(&[("landuse", "grass"), ("building", "yes")])), None);
    }

    #[test]
    fn the_ground_and_buildings_as_surfaces() {
        let mut store = Store::new();
        for (id, first, side, t) in [
            (10, 1, 0.002, ("landuse", "forest")),
            (11, 5, 0.0001, ("building", "house")),
            (12, 20, 0.003, ("landuse", "residential")),
        ] {
            let nodes = square(&mut store, first, -0.1, 51.5, side);
            store.set_way(
                id,
                Way {
                    nodes,
                    tags: tags(&[t]),
                },
            );
        }
        let mut tiles = styled(&store);
        let key = tile_of(-0.1, 51.5);
        assert_eq!(tiles.set_plain(false), [key]);
        let (mesh, runs) = tiles.mesh(key);
        // the zone as iD draws it, bands and all; then the wood and the house, each filled twice over (to mark it, then
        // to paint it) with four edges and no band
        assert_eq!(runs, [12, 8, 8]);
        let house: Vec<&[f32]> = mesh.chunks(AREA_WORDS).skip(20).collect();
        assert!(house.iter().all(|p| p[6] % 4.0 != JOIN && p[9] == 0.0));
        let brick = surfaces::building(&tags(&[("building", "house")])).unwrap();
        assert_eq!(house[7][7].to_bits().to_le_bytes(), brick.fill);
        assert!(tiles.set_plain(false).is_empty());
    }
}
