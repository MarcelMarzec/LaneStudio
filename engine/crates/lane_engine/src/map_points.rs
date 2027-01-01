//! iD's points and vertices on the GPU (plan step 7b): the pins of points, the circles of the vertices iD shows
//! without a selection (tagged ones, the ends of ways, and where ways meet), their preset icons and the cones of
//! those with a direction.
//!
//! Each node is filed under the zoom 14 tile it is in. A tile's nodes are two groups of records ([`POINT_WORDS`]
//! each), as iD draws them: its vertices group (each vertex's cones, then its circle and icon), then its points
//! group (each point's pin and icon), each from north to south (iD's `sortY`). What changes with the view is left to
//! the shader (`map_points.wgsl`): which vertices iD shows at a zoom (Lane Studio's `vertexImportance` keeps those of
//! fences and other minor ways for zoom 18 and over), their sizes, icons from zoom 17, cones from 18, and iD's
//! wireframe, where every point is a vertex. So a point carries a record in each group, and the shader shows one.
//!
//! The icons are iD's preset icons, numbered by the page (`setNodeIcons`), which matches presets as iD does and
//! draws each icon from iD's own sprites into the renderer's sprite atlas under its number; the pins and cones are
//! drawn there too, under the first numbers ([`PIN_SPRITE`] onwards).

use std::collections::{HashMap, HashSet};

use crate::id_style::{
    AreaKeys, HideKeys, MapHide, feature_rules, has_interesting_tags, is_address_point, line_feature_rules,
    point_feature_rules,
};
use crate::network::is_lane_road;
use crate::signs::{Face, face, point_face};
use crate::store::{Id, MemberKind, Store, Tags, Way};
use crate::tags::tag;
use crate::tiles::{TileKey, mercator, tile_of, tile_origin};

/// What one record holds, in 32-bit floats: where its node is (x, y, the tile's radians); its kind ([`VERTEX`],
/// [`PIN`] or [`VIEWFIELD`]); its sprite (the node's icon, 0 for none; a cone's sprite); a cone's angle, in degrees
/// clockwise from north; its node's flags ([`TAGGED`] …); the iD feature filter rules that hide it (0: never
/// hidden); and its pin's colour ([`pin_colour`], red × 65536 + green × 256 + blue)
pub const POINT_WORDS: usize = 8;
/// A tile's records are in two groups: its vertices, then its points
pub const POINT_GROUPS: usize = 2;

/// A vertex's circle and icon (or a point drawn as one)
pub const VERTEX: f32 = 0.0;
/// A point's pin and icon
pub const PIN: f32 = 1.0;
/// One of a vertex's direction cones
pub const VIEWFIELD: f32 = 2.0;

/// It has tags iD counts as interesting: always shown, with a dot (or its icon)
pub const TAGGED: u32 = 1;
/// It ends a way that isn't closed
pub const ENDPOINT: u32 = 2;
/// iD's `isConnected`: on a tagged line and another way, or twice on one way
pub const CONNECTED: u32 = 4;
/// Its ways go more than two ways from it: they meet here, not only run along each other (Lane Studio's
/// `vertexImportance`)
pub const MEETS: u32 = 8;
/// Its ways are all minor (no road, railway, waterway or runway): shown from [`MINOR_ZOOM`]
pub const MINOR: u32 = 16;
/// It is on more than one way (iD's `shared` class: a grey circle)
pub const SHARED: u32 = 32;
/// It has a `wikidata` tag (iD's `tag-wikidata` look)
pub const WIKIDATA: u32 = 64;
/// It is a point: its vertex record is shown only in iD's wireframe, or from zoom 18 when it has a direction
pub const POINT: u32 = 128;
/// It has a direction (iD's `osmNode.directions`)
pub const DIRECTIONS: u32 = 256;
/// The lane layer draws it as what it is (a sign): iD's circle, pin, icon and cones are left out there
/// (Lane Studio's `lanes-rendered-node`)
pub const RENDERED: u32 = 512;
/// It is an address point: iD draws it as a house number shield (a label, step 7c), not a pin
pub const ADDRESS: u32 = 1024;
/// a vertex of a road whose lanes the lane layer draws (hidden with "hide iD's own drawing", as `lanes-drawn-feature`)
pub const LANE_ROAD: u32 = 2048;
/// a vertex of a way the lane layer draws from its detail zoom (paths, kerbs, fences): hidden from there
/// with "hide iD's own drawing"
pub const STREET: u32 = 4096;

/// The zoom from which the vertices of minor ways are shown (`minorVertexZoom`)
pub const MINOR_ZOOM: f64 = 18.0;

/// The sprite atlas's first layers, drawn by the page: iD's pin, its Wikidata pin, and its direction cones (the
/// cone and the side cone, then both in wireframe at 2 more)
pub const PIN_SPRITE: u32 = 1;
pub const PIN_WIKIDATA_SPRITE: u32 = 2;
pub const VIEWFIELD_SPRITE: u32 = 3;
pub const VIEWFIELD_SIDE_SPRITE: u32 = 4;
/// The first layer of a preset icon
pub const FIRST_ICON: u32 = 7;

/// A node as iD draws it
#[derive(Debug, Clone, PartialEq)]
pub struct MapPoint {
    pub id: Id,
    pub lon: f64,
    pub lat: f64,
    /// [`TAGGED`] and the rest
    pub flags: u32,
    /// the feature filter rules that hide it, as bits (`FEATURE_RULES`): a point's own, a vertex's ways' (hidden
    /// only when every one of its ways is); 0 for one never hidden (new, or on a new way)
    pub rules: u32,
    /// its preset icon's sprite, 0 for none
    pub icon: u32,
    /// its direction cones: their angle (degrees clockwise from north) and whether each is a side cone
    pub directions: Vec<(f64, bool)>,
    /// its tags, for its label (a new name draws its tile again)
    pub tags: Tags,
    /// what the Layers pane's hiding reads: a point's own tags, a vertex's ways' (hidden only when every one is, as
    /// iD's `isHiddenChild`); empty for one never hidden
    pub hide: Vec<HideKeys>,
}

/// Every node iD draws without a selection, by tile
#[derive(Debug, Default)]
pub struct PointTiles {
    keys: Option<AreaKeys>,
    icons: HashMap<Id, u32>,
    /// nodes whose icon changed since they were last read
    pending: Vec<Id>,
    points: HashMap<Id, (TileKey, MapPoint)>,
    by_tile: HashMap<TileKey, HashSet<Id>>,
    /// what the Layers pane hides beyond iD's filters
    hide: MapHide,
}

impl PointTiles {
    pub fn new() -> Self {
        Self::default()
    }

    /// What the Layers pane hides
    pub fn hiding(&self) -> MapHide {
        self.hide
    }

    /// Whether the Layers pane hides a point: its own keys, or every one of a vertex's ways
    pub fn hides(&self, p: &MapPoint) -> bool {
        !p.hide.is_empty() && p.hide.iter().all(|k| self.hide.hides(k))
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

    /// Sets iD's area keys (which closed ways are areas); every node is read again. Returns the tiles to draw again.
    pub fn set_keys(&mut self, store: &Store, keys: AreaKeys) -> Vec<TileKey> {
        self.keys = Some(keys);
        let mut tiles: Vec<TileKey> = self.by_tile.keys().copied().collect();
        self.points.clear();
        self.by_tile.clear();
        let nodes: Vec<Id> = store.nodes().map(|(id, _)| id).collect();
        tiles.extend(self.update(store, &nodes));
        tiles.sort_unstable();
        tiles.dedup();
        tiles
    }

    /// Sets nodes' preset icons (sprites from [`FIRST_ICON`]; 0 for none); they are drawn with them at the next
    /// [`PointTiles::update`]
    pub fn set_icons(&mut self, ids: &[Id], icons: &[u32]) {
        for (&id, &icon) in ids.iter().zip(icons) {
            let old = if icon == 0 {
                self.icons.remove(&id)
            } else {
                self.icons.insert(id, icon)
            };
            if old.unwrap_or(0) != icon {
                self.pending.push(id);
            }
        }
    }

    pub fn clear(&mut self) {
        self.points.clear();
        self.by_tile.clear();
        self.icons.clear();
        self.pending.clear();
    }

    fn remove(&mut self, id: Id, tiles: &mut Vec<TileKey>) {
        if let Some((tile, _)) = self.points.remove(&id) {
            tiles.push(tile);
            if let Some(set) = self.by_tile.get_mut(&tile) {
                set.remove(&id);
                if set.is_empty() {
                    self.by_tile.remove(&tile);
                }
            }
        }
    }

    /// Reads these nodes again (a batch's changed nodes and those of its changed ways), and those whose icons
    /// changed; returns the tiles whose nodes changed
    pub fn update(&mut self, store: &Store, nodes: &[Id]) -> Vec<TileKey> {
        let mut tiles = vec![];
        let Some(keys) = self.keys.take() else {
            return tiles;
        };
        let mut ids: Vec<Id> = nodes.to_vec();
        ids.append(&mut self.pending);
        ids.sort_unstable();
        ids.dedup();
        // the relations of the ways these nodes are on, for their feature filter rules
        let ways: HashSet<Id> = ids.iter().flat_map(|&n| store.ways_of(n).iter().copied()).collect();
        let relations = way_relations(store, &ways);
        for id in ids {
            let old = self.points.get(&id).map(|(_, p)| p.clone());
            let new = map_point(store, &keys, &relations, id, self.icons.get(&id).copied().unwrap_or(0));
            if old == new {
                continue;
            }
            self.remove(id, &mut tiles);
            let Some(point) = new else { continue };
            let tile = tile_of(point.lon, point.lat);
            tiles.push(tile);
            self.by_tile.entry(tile).or_default().insert(id);
            self.points.insert(id, (tile, point));
        }
        self.keys = Some(keys);
        tiles.sort_unstable();
        tiles.dedup();
        tiles
    }

    /// Every tile with a node drawn
    pub fn tiles(&self) -> Vec<TileKey> {
        let mut tiles: Vec<TileKey> = self.by_tile.keys().copied().collect();
        tiles.sort_unstable();
        tiles
    }

    /// How many nodes are drawn
    /// The nodes filed under a tile
    pub fn in_tile(&self, key: TileKey) -> impl Iterator<Item = &MapPoint> {
        self.by_tile
            .get(&key)
            .into_iter()
            .flatten()
            .filter_map(|id| self.points.get(id))
            .map(|(_, p)| p)
    }

    pub fn count(&self) -> usize {
        self.points.len()
    }

    /// A tile's records, [`POINT_WORDS`] each, in [`POINT_GROUPS`] groups; and how many records each group has
    pub fn mesh(&self, key: TileKey) -> (Vec<f32>, [u32; POINT_GROUPS]) {
        let (ox, oy) = tile_origin(key);
        let mut here: Vec<&MapPoint> = self
            .by_tile
            .get(&key)
            .into_iter()
            .flatten()
            .filter_map(|id| self.points.get(id))
            .map(|(_, p)| p)
            .filter(|p| !self.hides(p) && !(self.hide.originals && p.flags & (LANE_ROAD | RENDERED) != 0))
            .collect();
        // (iD's sortY: north first, so a node further south is drawn over it)
        here.sort_by(|a, b| b.lat.total_cmp(&a.lat).then(a.id.cmp(&b.id)));
        let record = |mesh: &mut Vec<f32>, p: &MapPoint, kind: f32, sprite: u32, angle: f64| {
            let (x, y) = mercator(p.lon, p.lat);
            mesh.extend_from_slice(&[
                (x - ox) as f32,
                (y - oy) as f32,
                kind,
                sprite as f32,
                angle as f32,
                (if self.hide.originals {
                    p.flags
                } else {
                    p.flags & !STREET
                }) as f32,
                p.rules as f32,
                pin_colour(&p.tags) as f32,
            ]);
        };
        let mut mesh = vec![];
        for p in &here {
            for &(angle, side) in &p.directions {
                let sprite = if side { VIEWFIELD_SIDE_SPRITE } else { VIEWFIELD_SPRITE };
                record(&mut mesh, p, VIEWFIELD, sprite, angle);
            }
            record(&mut mesh, p, VERTEX, p.icon, 0.0);
        }
        let vertices = (mesh.len() / POINT_WORDS) as u32;
        for p in here.iter().filter(|p| p.flags & POINT != 0 && p.flags & ADDRESS == 0) {
            record(&mut mesh, p, PIN, p.icon, 0.0);
        }
        let points = (mesh.len() / POINT_WORDS) as u32 - vertices;
        (mesh, [vertices, points])
    }
}

/// The colour of a pin, by what sort of place its tags make it: the first of these keys it has. iD's pins are all white
/// (and still are where iD's map is drawn alone)
const PIN_COLOURS: &[(&str, u32)] = &[
    ("emergency", 0xc8102e),
    ("healthcare", 0xc2325a),
    ("shop", 0x7a3e9d),
    ("craft", 0x7a3e9d),
    ("office", 0x4d5b9e),
    ("tourism", 0x8a5a2b),
    ("historic", 0x8a5a2b),
    ("leisure", 0x2e8b45),
    ("natural", 0x2e8b45),
    ("public_transport", 0x2f6fb5),
    ("railway", 0x2f6fb5),
    ("aeroway", 0x2f6fb5),
    ("waterway", 0x2f6fb5),
    ("power", 0x8a6d00),
    ("barrier", 0xb85c00),
    ("amenity", 0x5a6270),
    ("highway", 0x5a6270),
    ("man_made", 0x5a6270),
    ("building", 0x5a6270),
    ("entrance", 0x2f6fb5),
];
/// `amenity=*` covers most sorts of place, so its values have colours of their own
const AMENITY_COLOURS: &[(&[&str], u32)] = &[
    (
        &[
            "restaurant",
            "fast_food",
            "cafe",
            "pub",
            "bar",
            "biergarten",
            "food_court",
            "ice_cream",
        ],
        0xb5561c,
    ),
    (
        &[
            "hospital",
            "clinic",
            "doctors",
            "dentist",
            "pharmacy",
            "veterinary",
            "nursing_home",
            "social_facility",
        ],
        0xc2325a,
    ),
    (
        &["bank", "atm", "bureau_de_change", "marketplace", "post_office"],
        0x7a3e9d,
    ),
    (
        &[
            "fuel",
            "parking",
            "taxi",
            "bus_station",
            "car_rental",
            "car_sharing",
            "boat_rental",
            "ferry_terminal",
        ],
        0x2f6fb5,
    ),
    (
        &["charging_station", "bicycle_rental", "bicycle_parking", "recycling"],
        0x1e8c4a,
    ),
    (
        &[
            "theatre",
            "cinema",
            "arts_centre",
            "nightclub",
            "community_centre",
            "library",
            "place_of_worship",
        ],
        0x8a5a2b,
    ),
];

/// (0 for one with none of them: iD's white)
fn pin_colour(tags: &Tags) -> u32 {
    if let Some(amenity) = tag(tags, "amenity")
        && let Some((_, colour)) = AMENITY_COLOURS.iter().find(|(values, _)| values.contains(&amenity))
    {
        return *colour;
    }
    PIN_COLOURS
        .iter()
        .find(|(key, _)| tag(tags, key).is_some_and(|v| v != "no"))
        .map_or(0, |(_, colour)| *colour)
}

/// For each of these ways, its parent relations' tags
fn way_relations<'a>(store: &'a Store, ways: &HashSet<Id>) -> HashMap<Id, Vec<&'a Tags>> {
    let mut parents: HashMap<Id, Vec<&Tags>> = HashMap::new();
    if ways.is_empty() {
        return parents;
    }
    for (_, relation) in store.relations() {
        for m in &relation.members {
            if m.kind == MemberKind::Way && ways.contains(&m.id) {
                parents.entry(m.id).or_default().push(&relation.tags);
            }
        }
    }
    parents
}

fn is_closed(way: &Way) -> bool {
    way.nodes.len() > 2 && way.nodes.first() == way.nodes.last()
}

/// iD's geometry `line` for a way: not an area
fn is_line(keys: &AreaKeys, way: &Way) -> bool {
    !keys.is_area_way(&way.tags, is_closed(way))
}

/// The feature filter rules a way matches as iD reads it (`features.getMatches`): an area's or a line's, and a
/// way with nothing else that belongs only to one multipolygon or to boundaries takes theirs
fn way_rules(keys: &AreaKeys, way: &Way, relations: &[&Tags]) -> u32 {
    let is_type = |t: &&Tags, ty: &str| tag(t, "type") == Some(ty);
    let own = if is_line(keys, way) {
        line_feature_rules(&way.tags, false)
    } else {
        feature_rules(&way.tags)
    };
    if own != 1 << 16 || relations.is_empty() {
        return own;
    }
    if relations.len() == 1 && is_type(&relations[0], "multipolygon") {
        feature_rules(relations[0])
    } else if relations.iter().all(|t| is_type(t, "boundary")) {
        1 << 9
    } else {
        own
    }
}

/// Keys of the ways whose vertices are shown from further out (`majorKeys`)
const MAJOR_KEYS: &[&str] = &["highway", "railway", "waterway", "aeroway"];

/// A node as iD draws it without a selection: every point, and a vertex that is tagged, ends a way or is connected
/// (iD's `drawVertices`); none for another vertex
fn map_point(
    store: &Store,
    keys: &AreaKeys,
    relations: &HashMap<Id, Vec<&Tags>>,
    id: Id,
    icon: u32,
) -> Option<MapPoint> {
    let node = store.node(id)?;
    let mut parents: Vec<(Id, &Way)> = store
        .ways_of(id)
        .iter()
        .filter_map(|&w| store.way(w).map(|way| (w, way)))
        .collect();
    parents.sort_unstable_by_key(|(w, _)| *w);
    parents.dedup_by_key(|(w, _)| *w);
    let tagged = has_interesting_tags(&node.tags);
    let mut flags = if tagged { TAGGED } else { 0 };
    if tag(&node.tags, "wikidata").is_some() {
        flags |= WIKIDATA;
    }
    if drawn_by_lanes(&node.tags, &parents) {
        flags |= RENDERED;
    }
    let no_relations: Vec<&Tags> = vec![];
    let rules = if parents.is_empty() {
        flags |= POINT;
        if is_address_point(&node.tags) {
            flags |= ADDRESS;
        }
        if id < 0 { 0 } else { point_feature_rules(&node.tags) }
    } else {
        let endpoint = parents
            .iter()
            .any(|(_, w)| !is_closed(w) && (w.nodes.first() == Some(&id) || w.nodes.last() == Some(&id)));
        let connected = if parents.len() > 1 {
            parents
                .iter()
                .any(|(_, w)| is_line(keys, w) && has_interesting_tags(&w.tags))
        } else {
            let way = parents[0].1;
            let nodes = if is_closed(way) {
                &way.nodes[..way.nodes.len() - 1]
            } else {
                &way.nodes[..]
            };
            nodes.iter().filter(|n| **n == id).count() > 1
        };
        if !tagged && !endpoint && !connected {
            return None;
        }
        let mut neighbours: HashSet<Id> = HashSet::new();
        for (_, way) in &parents {
            for (i, n) in way.nodes.iter().enumerate() {
                if *n != id {
                    continue;
                }
                if i > 0 {
                    neighbours.insert(way.nodes[i - 1]);
                }
                if i + 1 < way.nodes.len() {
                    neighbours.insert(way.nodes[i + 1]);
                }
            }
        }
        let minor = parents
            .iter()
            .all(|(_, w)| !MAJOR_KEYS.iter().any(|k| tag(&w.tags, k).is_some()));
        for (on, flag) in [
            (endpoint, ENDPOINT),
            (connected, CONNECTED),
            (neighbours.len() > 2, MEETS),
            (minor, MINOR),
            (parents.len() > 1, SHARED),
            (parents.iter().any(|(_, w)| is_lane_road(w)), LANE_ROAD),
            (
                parents.iter().any(|(_, w)| crate::map_lines::drawn_as_street(store, w)),
                STREET,
            ),
        ] {
            if on {
                flags |= flag;
            }
        }
        if id < 0 || parents.iter().any(|(w, _)| *w < 0) {
            0
        } else {
            parents.iter().fold(0, |bits, (w, way)| {
                bits | way_rules(keys, way, relations.get(w).unwrap_or(&no_relations))
            })
        }
    };
    let directions = directions(store, keys, id, &node.tags, &parents);
    if !directions.is_empty() {
        flags |= DIRECTIONS;
    }
    let mut hide: Vec<HideKeys> = if parents.is_empty() {
        vec![HideKeys::of(&node.tags, id)]
    } else {
        parents.iter().map(|(w, way)| HideKeys::of(&way.tags, *w)).collect()
    };
    if hide.iter().any(|k| *k == HideKeys::default()) {
        hide.clear();
    }
    Some(MapPoint {
        id,
        lon: node.lon,
        lat: node.lat,
        flags,
        rules,
        icon: if tagged { icon } else { 0 },
        directions,
        tags: node.tags.clone(),
        hide,
    })
}

/// Whether the lane layer draws a node as what it is: a sign or a point in the street (`signs`), or on a road whose
/// lanes it draws, a stop or give way line, signals, a crossing, traffic calming, a ford, a mini-roundabout, a bay, a toll gantry or a level crossing
/// (`crossings`)
fn drawn_by_lanes(tags: &Tags, parents: &[(Id, &Way)]) -> bool {
    if face(tags).is_some() || point_face(tags).is_some_and(|f| f.face != Face::Note) {
        return true;
    }
    let ways: Vec<&Tags> = parents.iter().map(|(_, w)| &w.tags).collect();
    if crate::fixtures::draws_node(tags, &ways) {
        return true;
    }
    if !parents.iter().any(|(_, w)| is_lane_road(w)) {
        return false;
    }
    matches!(
        tag(tags, "highway"),
        Some(
            "crossing"
                | "give_way"
                | "stop"
                | "traffic_signals"
                | "toll_gantry"
                | "mini_roundabout"
                | "passing_place"
                | "emergency_bay"
        )
    ) || tag(tags, "crossing").is_some_and(|c| c != "no")
        || tag(tags, "traffic_calming").is_some_and(|c| c != "no")
        || crate::barriers::is_barred(tags)
        || tag(tags, "ford").is_some_and(|f| f != "no")
        || matches!(tag(tags, "railway"), Some("level_crossing" | "tram_level_crossing"))
}

/* ---------- iD's directions: osmNode.directions ---------- */

pub(crate) const CARDINAL: &[(&str, f64)] = &[
    ("north", 0.0),
    ("n", 0.0),
    ("northnortheast", 22.0),
    ("nne", 22.0),
    ("northeast", 45.0),
    ("ne", 45.0),
    ("eastnortheast", 67.0),
    ("ene", 67.0),
    ("east", 90.0),
    ("e", 90.0),
    ("eastsoutheast", 112.0),
    ("ese", 112.0),
    ("southeast", 135.0),
    ("se", 135.0),
    ("southsoutheast", 157.0),
    ("sse", 157.0),
    ("south", 180.0),
    ("s", 180.0),
    ("southsouthwest", 202.0),
    ("ssw", 202.0),
    ("southwest", 225.0),
    ("sw", 225.0),
    ("westsouthwest", 247.0),
    ("wsw", 247.0),
    ("west", 270.0),
    ("w", 270.0),
    ("westnorthwest", 292.0),
    ("wnw", 292.0),
    ("northwest", 315.0),
    ("nw", 315.0),
    ("northnorthwest", 337.0),
    ("nnw", 337.0),
];

const SIDE_TAGS: &[&str] = &["side", "railway:signal:position"];
const SIDES: &[&str] = &["left", "right", "both"];

/// Whether a vertex's direction is drawn along a way (`osmShouldRenderDirection`)
fn should_render_direction(vertex: &Tags, way: &Tags) -> bool {
    let has = |t: &Tags, k: &str| tag(t, k).is_some_and(|v| !v.is_empty());
    if has(vertex, "highway") || has(vertex, "traffic_sign") || has(vertex, "traffic_calming") || has(vertex, "barrier")
    {
        return has(way, "highway") || has(way, "railway");
    }
    if has(vertex, "railway") {
        return has(way, "railway");
    }
    if has(vertex, "waterway") {
        return has(way, "waterway");
    }
    if tag(vertex, "cycleway") == Some("asl") {
        return has(way, "highway");
    }
    true
}

/// The angle on screen from one point to another, in degrees from the x axis, clockwise (`geoAngle`)
fn screen_angle(from: (f64, f64), to: (f64, f64)) -> f64 {
    let (a, b) = (mercator(from.0, from.1), mercator(to.0, to.1));
    // (y grows northwards in Web Mercator and downwards on screen)
    (a.1 - b.1).atan2(b.0 - a.0).to_degrees()
}

/// The directions iD draws a node's cones in (`osmNode.directions`): degrees clockwise from north, and whether each
/// is a side cone
fn directions(store: &Store, keys: &AreaKeys, id: Id, tags: &Tags, parents: &[(Id, &Way)]) -> Vec<(f64, bool)> {
    let get = |k: &str| tag(tags, k).unwrap_or("");
    let Some(here) = store.node(id).map(|n| (n.lon, n.lat)) else {
        return vec![];
    };
    let at = |n: Id| store.node(n).map(|n| (n.lon, n.lat));
    // (type: 0 direction, 1 side, 2 turnout side)
    let mut raw: Vec<(u8, String)> = vec![];
    let highway_intersection = parents
        .iter()
        .filter(|(_, w)| tag(&w.tags, "highway").is_some() && is_line(keys, w))
        .count()
        > 1;
    if highway_intersection && get("stop").to_lowercase() == "all" {
        raw.push((0, "all".into()));
    } else if !get("railway:turnout_side").is_empty() && parents.len() > 1 {
        raw.push((2, get("railway:turnout_side").to_lowercase()));
    } else {
        let ambiguous = get("highway") == "cyclist_waiting_aid"
            && get("side") != "both"
            && get("direction") != "forward"
            && get("direction") != "backward";
        let side = SIDE_TAGS.iter().map(|k| get(k)).find(|v| !v.is_empty());
        if let Some(side) = side
            && SIDES.contains(&side.to_lowercase().as_str())
            && !ambiguous
        {
            raw.push((1, side.to_lowercase()));
        }
        let mut value = get("direction").to_lowercase();
        if let Some((_, v)) = tags.iter().find(|(k, _)| k.to_lowercase().ends_with(":direction")) {
            value = v.to_lowercase();
        }
        for v in value.split(';') {
            raw.push((0, v.to_owned()));
        }
    }
    let mut results: Vec<(f64, bool)> = vec![];
    for (kind, value) in raw {
        let v = CARDINAL
            .iter()
            .find(|(name, _)| *name == value)
            .map_or(value.clone(), |(_, deg)| deg.to_string());
        if let Some(angle) = js_number(&v) {
            results.push((angle, false));
            continue;
        }
        if kind == 2 {
            let offset = match v.as_str() {
                "left" => 180.0,
                "right" => 0.0,
                _ => continue,
            };
            let mut ids: Vec<Id> = vec![];
            for (_, way) in parents
                .iter()
                .filter(|(_, w)| tag(&w.tags, "railway").is_some() && is_line(keys, w))
            {
                neighbours(&way.nodes, id, true, true, &mut ids);
            }
            if ids.len() != 3 {
                continue;
            }
            let Some(points) = ids.iter().map(|&n| at(n)).collect::<Option<Vec<_>>>() else {
                continue;
            };
            let vectors: Vec<(f64, f64)> = points
                .iter()
                .map(|&p| {
                    let (a, b) = (mercator(here.0, here.1), mercator(p.0, p.1));
                    let (x, y) = (b.0 - a.0, a.1 - b.1);
                    let l = crate::hypot(x, y);
                    if l > 0.0 { (x / l, y / l) } else { (0.0, 0.0) }
                })
                .collect();
            let mut aligned: Vec<(usize, f64)> = (0..3)
                .map(|i| {
                    let (x, y) = (0..3)
                        .filter(|j| *j != i)
                        .fold((0.0, 0.0), |s, j| (s.0 + vectors[j].0, s.1 + vectors[j].1));
                    (i, crate::hypot(x, y))
                })
                .collect();
            aligned.sort_by(|a, b| b.1.total_cmp(&a.1));
            if aligned[0].1 < 2.0 * aligned[1].1 {
                continue;
            }
            results.push((screen_angle(here, points[aligned[0].0]) + offset, true));
            continue;
        }
        let is_side = kind == 1 && SIDES.contains(&v.as_str());
        let flipped = is_side && get("highway") == "cyclist_waiting_aid" && get("direction") == "backward";
        let both = v == "both" || v == "all";
        let look_backward =
            !get("traffic_sign:backward").is_empty() || v == if is_side { "left" } else { "backward" } || both;
        let look_forward =
            !get("traffic_sign:forward").is_empty() || v == if is_side { "right" } else { "forward" } || both;
        if !look_forward && !look_backward {
            continue;
        }
        let mut ids: Vec<Id> = vec![];
        for (_, way) in parents.iter().filter(|(_, w)| should_render_direction(tags, &w.tags)) {
            neighbours(&way.nodes, id, look_forward, look_backward, &mut ids);
        }
        for n in ids {
            let Some(p) = at(n) else { continue };
            let turn = if is_side {
                if flipped { 180.0 } else { 0.0 }
            } else {
                90.0
            };
            results.push((screen_angle(here, p) + turn, is_side));
        }
    }
    let mut seen: Vec<(f64, bool)> = vec![];
    for r in results {
        if !seen.iter().any(|s| s.1 == r.1 && s.0 == r.0) {
            seen.push(r);
        }
    }
    seen
}

/// The nodes before (looking forward) and after (looking backward) a node along a way, once each, in the order
/// found (iD's `neighborNodeReducer`)
fn neighbours(nodes: &[Id], id: Id, forward: bool, backward: bool, ids: &mut Vec<Id>) {
    for (i, n) in nodes.iter().enumerate() {
        if *n != id {
            continue;
        }
        if forward && i > 0 && !ids.contains(&nodes[i - 1]) {
            ids.push(nodes[i - 1]);
        }
        if backward && i + 1 < nodes.len() && !ids.contains(&nodes[i + 1]) {
            ids.push(nodes[i + 1]);
        }
    }
}

/// A value as JavaScript's `!isNaN(+v)` reads a number (not empty)
fn js_number(v: &str) -> Option<f64> {
    let t = v.trim();
    if t.is_empty() {
        return None;
    }
    t.parse::<f64>().ok().filter(|n| n.is_finite())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::store::Node;

    fn tags(pairs: &[(&str, &str)]) -> Tags {
        pairs.iter().map(|(k, v)| (k.to_string(), v.to_string())).collect()
    }

    fn store() -> Store {
        let mut store = Store::new();
        let node = |lon: f64, lat: f64, t: &[(&str, &str)]| Node {
            lon,
            lat,
            tags: tags(t),
        };
        store.set_node(1, node(0.0, 0.0, &[]));
        store.set_node(2, node(0.001, 0.0, &[("highway", "stop"), ("direction", "forward")]));
        store.set_node(3, node(0.002, 0.0, &[]));
        store.set_node(4, node(0.002, 0.001, &[("amenity", "bench"), ("wikidata", "Q1")]));
        store.set_node(5, node(0.003, 0.0, &[]));
        store.set_node(6, node(0.003, 0.001, &[]));
        store.set_way(
            10,
            Way {
                nodes: vec![1, 2, 3],
                tags: tags(&[("highway", "residential")]),
            },
        );
        store.set_way(
            11,
            Way {
                nodes: vec![3, 5],
                tags: tags(&[("highway", "service")]),
            },
        );
        store.set_way(
            12,
            Way {
                nodes: vec![5, 6],
                tags: tags(&[("barrier", "fence")]),
            },
        );
        store
    }

    #[test]
    fn nodes_drawn_as_id_draws_them() {
        let store = store();
        let mut tiles = PointTiles::new();
        tiles.set_keys(&store, AreaKeys::default());
        tiles.set_icons(&[2, 4], &[FIRST_ICON, FIRST_ICON + 1]);
        tiles.update(&store, &[]);
        let get = |id: Id| tiles.points.get(&id).map(|(_, p)| p.clone());
        // a way's end, alone on it: drawn, bigger
        let end = get(1).unwrap();
        assert_eq!(end.flags & (ENDPOINT | CONNECTED | POINT), ENDPOINT);
        // a tagged vertex with its icon and a direction cone facing the traffic it is for (forward: from the west)
        let stop = get(2).unwrap();
        assert_eq!(stop.icon, FIRST_ICON);
        assert!(stop.flags & TAGGED != 0 && stop.flags & DIRECTIONS != 0);
        assert_eq!(stop.directions.len(), 1);
        assert!((stop.directions[0].0 - 270.0).abs() < 1e-6, "{:?}", stop.directions);
        // where two roads meet: shared and connected; their traffic road and service road rules
        let join = get(3).unwrap();
        assert_eq!(
            join.flags & (SHARED | CONNECTED | ENDPOINT),
            SHARED | CONNECTED | ENDPOINT
        );
        assert_eq!(join.rules, (1 << 2) | (1 << 3));
        // a point: its own rules, its icon and the Wikidata look
        let bench = get(4).unwrap();
        assert_eq!(bench.flags & (POINT | WIKIDATA | TAGGED), POINT | WIKIDATA | TAGGED);
        assert_eq!(bench.rules, 1 << 1);
        // the fence's far end: on a minor way only
        assert!(get(6).unwrap().flags & MINOR != 0);
        assert!(get(5).unwrap().flags & MINOR == 0);
        // a point has a record in both groups; a vertex with a cone has two
        let (mut records, mut groups) = (0, [0, 0]);
        for key in tiles.tiles() {
            let (mesh, counts) = tiles.mesh(key);
            records += mesh.len() / POINT_WORDS;
            groups = [groups[0] + counts[0], groups[1] + counts[1]];
        }
        assert_eq!(records, (groups[0] + groups[1]) as usize);
        assert_eq!(groups, [6 + 1, 1]);
    }

    #[test]
    fn a_way_taken_away_leaves_a_point() {
        let mut store = store();
        let mut tiles = PointTiles::new();
        tiles.set_keys(&store, AreaKeys::default());
        store.delete_way(12);
        tiles.update(&store, &[5, 6]);
        let six = tiles.points.get(&6).map(|(_, p)| p.flags).unwrap();
        assert!(six & POINT != 0);
    }

    #[test]
    fn untagged_middle_vertices_are_left_out() {
        let mut store = store();
        store.set_node(
            7,
            Node {
                lon: 0.0005,
                lat: 0.0,
                tags: vec![],
            },
        );
        store.set_way(
            10,
            Way {
                nodes: vec![1, 7, 2, 3],
                tags: tags(&[("highway", "residential")]),
            },
        );
        let mut tiles = PointTiles::new();
        tiles.set_keys(&store, AreaKeys::default());
        assert!(!tiles.points.contains_key(&7));
    }

    #[test]
    fn address_points_are_told_apart() {
        assert_eq!(point_feature_rules(&tags(&[("addr:housenumber", "1")])), 1);
        assert_eq!(
            point_feature_rules(&tags(&[("addr:housenumber", "1"), ("shop", "bakery")])),
            2
        );
        assert_eq!(point_feature_rules(&tags(&[("building", "yes")])), 2 | 1 << 5);
        let mut store = Store::new();
        store.set_node(
            1,
            Node {
                lon: 0.01,
                lat: 0.01,
                tags: tags(&[("addr:housenumber", "1")]),
            },
        );
        let mut tiles = PointTiles::new();
        tiles.set_keys(&store, AreaKeys::default());
        let (_, groups) = tiles.mesh(tile_of(0.01, 0.01));
        assert_eq!(groups, [1, 0], "a vertex in wireframe, no pin");
    }
}
