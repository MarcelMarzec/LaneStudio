//! iD's lines on the GPU (plan step 7b): roads, paths, railways, waterways, barriers, power lines and every other
//! line iD draws, in iD's colours, widths and dashes.
//!
//! As for areas ([`crate::areas`]), how each looks comes from iD's own style sheets ([`crate::id_style`]): a line's
//! casing and stroke are paths with iD's classes (`way line casing tag-highway tag-highway-primary …`), resolved for
//! iD's map and for its low zoom. Each line is filed under the zoom 14 tile of its first node. A tile's lines are one
//! list of segments ([`LINE_WORDS`] each) in iD's drawing order, by group: for each `layer` from -10 to 10 (iD's
//! `layergroup`), its casings, then its strokes, each sorted as iD sorts them (minor roads under major ones). The
//! page draws each group of every tile in turn, so a road's stroke is never under another tile's casing; the groups
//! under 0 go under the areas (iD's `covered` lines), the rest over them.

use std::collections::{HashMap, HashSet};

use crate::id_style::{AreaKeys, Cap, FillMode, MapStyle, Rgba, has_interesting_tags, line_feature_rules, tag_classes};
use crate::network::is_lane_road;
use crate::reference::Point;
use crate::store::{Id, MemberKind, Store, Tags, Way};
use crate::tags::tag;
use crate::tiles::{TileKey, mercator, tile_of, tile_origin};

/// What one segment of a line holds, in 32-bit words: its ends x0, y0, x1, y1 (the tile's radians); how far along
/// its line it starts (radians); its ends' caps (0 butt, 1 round, 2 square; plus 4 if it starts the line, 8 if it
/// ends it); its code (1 drawn only with iD's map alone, 2 drawn only with the lane layer, plus 4 for a casing, plus 8
/// × the line's iD feature filter rules); its colour, four bytes; its width in CSS pixels, then at iD's low zoom; its
/// dash mark and gap in CSS pixels (a gap of 0: whole), then at iD's low zoom; and at its start and end, where it meets
/// the line's segment before or after it, the way the join's bisector faces ([`NO_JOIN`] at the line's own ends):
/// the shader cuts each segment there, so one line's translucent segments don't paint their joins twice, as iD's
/// single path doesn't
pub const LINE_WORDS: usize = 16;
/// The join angle of a segment's end that meets no other segment (radians are within ±π)
pub const NO_JOIN: f32 = 10.0;

/// How many groups a tile's segments come in: iD's 21 layers, casings then strokes
pub const LINE_GROUPS: usize = 42;

/// iD's `highway_stack`: a road's place when lines of one layer are sorted, the first on top
const HIGHWAY_STACK: [&str; 13] = [
    "motorway",
    "motorway_link",
    "trunk",
    "trunk_link",
    "primary",
    "primary_link",
    "secondary",
    "tertiary",
    "unclassified",
    "residential",
    "service",
    "busway",
    "footway",
];

/// One line as iD would draw it
#[derive(Clone, Debug, PartialEq)]
pub struct MapLine {
    pub id: Id,
    pub points: Vec<(f64, f64)>,
    /// iD's tag classes for its paths, with its boundary relations' tags (`svgRelationMemberTags`)
    pub classes: Vec<String>,
    /// iD's layer (`osmWay.layer`, truncated), -10 to 10
    pub layer: i32,
    /// iD's sort score: lower is drawn first
    pub stack: i32,
    /// iD's feature filter rules it matches; none for a new line
    pub features: u32,
    /// a road the lane layer draws: thinned to a centre line over the lanes, as Lane Studio does (`lanes-drawn`)
    pub lanes_drawn: bool,
}

/// Every line iD draws, by tile
#[derive(Debug, Default)]
pub struct LineTiles {
    keys: AreaKeys,
    style: Option<MapStyle>,
    lines: HashMap<Id, (TileKey, MapLine)>,
    by_tile: HashMap<TileKey, HashSet<Id>>,
}

/// iD's layer of a way (`osmWay.layer`)
pub fn way_layer(tags: &Tags) -> f64 {
    let get = |k: &str| tag(tags, k);
    if let Some(layer) = get("layer")
        .and_then(|l| l.trim().parse::<f64>().ok())
        .filter(|l| l.is_finite())
    {
        return layer.clamp(-10.0, 10.0);
    }
    let has = |k: &str| get(k).is_some_and(|v| !v.is_empty());
    if get("covered") == Some("yes") {
        -1.0
    } else if get("location") == Some("overground") {
        1.0
    } else if get("location") == Some("underground") {
        -1.0
    } else if get("location") == Some("underwater") {
        -10.0
    } else if matches!(get("power"), Some("line" | "minor_line")) || has("aerialway") {
        10.0
    } else if has("bridge") {
        1.0
    } else if has("cutting") || has("tunnel") {
        -1.0
    } else if get("waterway") == Some("dam") {
        0.0
    } else if has("waterway") {
        -1.0
    } else if get("man_made") == Some("pipeline") || has("boundary") {
        -10.0
    } else {
        0.0
    }
}

impl LineTiles {
    pub fn new() -> Self {
        Self::default()
    }

    /// Sets iD's area keys and style rules; every line is read again. Returns the tiles to draw again.
    pub fn set_style(&mut self, store: &Store, keys: AreaKeys, style: MapStyle) -> Vec<TileKey> {
        self.keys = keys;
        self.style = Some(style);
        let mut tiles: Vec<TileKey> = self.by_tile.keys().copied().collect();
        self.lines.clear();
        self.by_tile.clear();
        let ways: Vec<Id> = store.ways().map(|(id, _)| id).collect();
        tiles.extend(self.update(store, &ways));
        tiles.sort_unstable();
        tiles.dedup();
        tiles
    }

    pub fn clear(&mut self) {
        self.lines.clear();
        self.by_tile.clear();
    }

    fn remove(&mut self, id: Id, tiles: &mut Vec<TileKey>) {
        if let Some((tile, _)) = self.lines.remove(&id) {
            tiles.push(tile);
            if let Some(set) = self.by_tile.get_mut(&tile) {
                set.remove(&id);
                if set.is_empty() {
                    self.by_tile.remove(&tile);
                }
            }
        }
    }

    /// Reads the ways a batch changed again (a relation's change marks its member ways); returns the tiles whose
    /// lines changed
    pub fn update(&mut self, store: &Store, ways: &[Id]) -> Vec<TileKey> {
        let mut tiles = vec![];
        if self.style.is_none() {
            return tiles;
        }
        let parents = parent_relations(store, ways);
        for &id in ways {
            self.remove(id, &mut tiles);
            let Some(way) = store.way(id) else { continue };
            let Some(line) = map_line(
                store,
                &self.keys,
                id,
                way,
                parents.get(&id).map_or(&[][..], Vec::as_slice),
            ) else {
                continue;
            };
            let Some(&(lon, lat)) = line.points.first() else {
                continue;
            };
            let tile = tile_of(lon, lat);
            tiles.push(tile);
            self.by_tile.entry(tile).or_default().insert(id);
            self.lines.insert(id, (tile, line));
        }
        tiles.sort_unstable();
        tiles.dedup();
        tiles
    }

    /// Every tile with a line
    pub fn tiles(&self) -> Vec<TileKey> {
        let mut tiles: Vec<TileKey> = self.by_tile.keys().copied().collect();
        tiles.sort_unstable();
        tiles
    }

    /// How many lines there are
    pub fn count(&self) -> usize {
        self.lines.len()
    }

    /// A tile's lines as segments, [`LINE_WORDS`] each, in [`LINE_GROUPS`] groups; and how many segments each group
    /// has
    pub fn mesh(&self, key: TileKey) -> (Vec<f32>, Vec<u32>) {
        let mut mesh = vec![];
        let mut groups = vec![0u32; LINE_GROUPS];
        let Some(style) = &self.style else {
            return (mesh, groups);
        };
        let (ox, oy) = tile_origin(key);
        let mut here: Vec<&MapLine> = self
            .by_tile
            .get(&key)
            .into_iter()
            .flatten()
            .filter_map(|id| self.lines.get(id))
            .map(|(_, l)| l)
            .collect();
        here.sort_by(|a, b| a.layer.cmp(&b.layer).then(a.stack.cmp(&b.stack)).then(a.id.cmp(&b.id)));
        for (k, group) in groups.iter_mut().enumerate() {
            let layer = (k / 2) as i32 - 10;
            let casing = k % 2 == 0;
            let before = mesh.len();
            for line in here.iter().filter(|l| l.layer == layer) {
                mesh_line(line, style, casing, (ox, oy), &mut mesh);
            }
            *group = ((mesh.len() - before) / LINE_WORDS) as u32;
        }
        (mesh, groups)
    }
}

/// For each of these ways, its parent relations' tags
fn parent_relations<'a>(store: &'a Store, ways: &[Id]) -> HashMap<Id, Vec<&'a Tags>> {
    let wanted: HashSet<Id> = ways.iter().copied().collect();
    let mut parents: HashMap<Id, Vec<&Tags>> = HashMap::new();
    for (_, relation) in store.relations() {
        for m in &relation.members {
            if m.kind == MemberKind::Way && wanted.contains(&m.id) {
                parents.entry(m.id).or_default().push(&relation.tags);
            }
        }
    }
    parents
}

/// A way as iD draws it, if it is a line (not an area, and not an untagged member of multipolygons only, which iD
/// styles as its area's edge: [`crate::areas`] draws those)
fn map_line(store: &Store, keys: &AreaKeys, id: Id, way: &Way, parents: &[&Tags]) -> Option<MapLine> {
    let closed = way.nodes.len() > 2 && way.nodes.first() == way.nodes.last();
    if keys.is_area_way(&way.tags, closed) {
        return None;
    }
    let interesting = has_interesting_tags(&way.tags);
    let multipolygon = |t: &&Tags| tag(t, "type") == Some("multipolygon");
    if !interesting && !parents.is_empty() && parents.iter().all(multipolygon) {
        return None;
    }
    let points: Vec<(f64, f64)> = way
        .nodes
        .iter()
        .filter_map(|n| store.node(*n))
        .map(|n| (n.lon, n.lat))
        .collect();
    if points.len() < 2 {
        return None;
    }
    // (svgRelationMemberTags: a boundary relation's tags, and an untagged way's multipolygon's, under its own)
    let mut tags: Tags = way.tags.clone();
    for parent in parents {
        let ty = tag(parent, "type");
        if ty == Some("boundary") || (ty == Some("multipolygon") && !interesting) {
            for (k, v) in parent.iter() {
                if tag(&tags, k).is_none() {
                    tags.push((k.clone(), v.clone()));
                }
            }
        }
    }
    let boundary_member = !parents.is_empty() && parents.iter().all(|t| tag(t, "type") == Some("boundary"));
    let highway = tag(&way.tags, "highway").unwrap_or("");
    let stack = HIGHWAY_STACK
        .iter()
        .position(|h| *h == highway)
        .map_or(0, |k| -(k as i32));
    Some(MapLine {
        id,
        points,
        classes: tag_classes(&tags),
        layer: way_layer(&way.tags).trunc() as i32,
        stack,
        features: if id < 0 {
            0
        } else {
            line_feature_rules(&way.tags, boundary_member)
        },
        lanes_drawn: is_lane_road(way),
    })
}

fn colour_bits(c: Option<Rgba>) -> f32 {
    f32::from_bits(u32::from_le_bytes(c.unwrap_or([0; 4])))
}

fn cap_code(cap: Cap) -> f32 {
    match cap {
        Cap::Butt => 0.0,
        Cap::Round => 1.0,
        Cap::Square => 2.0,
    }
}

/// A line's casing or stroke as segments: as iD draws it, and for a road the lane layer draws, also as Lane Studio
/// thins it over the lanes
fn mesh_line(line: &MapLine, style: &MapStyle, casing: bool, (ox, oy): (f64, f64), mesh: &mut Vec<f32>) {
    let pass = if casing { "casing" } else { "stroke" };
    let mut classes: Vec<&str> = vec!["way", "line", pass];
    classes.extend(line.classes.iter().map(String::as_str));
    let mut variants = vec![(classes.clone(), if line.lanes_drawn { 1.0 } else { 0.0 })];
    if line.lanes_drawn {
        let mut thin = classes.clone();
        thin.extend(["lanes-drawn"]);
        variants.push((thin, 2.0));
    }
    let mut pts: Vec<Point> = line
        .points
        .iter()
        .map(|&(lon, lat)| {
            let (x, y) = mercator(lon, lat);
            [x - ox, y - oy]
        })
        .collect();
    pts.dedup();
    if pts.len() < 2 {
        return;
    }
    // a closed line has no ends: its last segment joins its first
    let closed = pts.len() > 2 && pts.first() == pts.last();
    let direction = |a: Point, b: Point| {
        let (dx, dy) = (b[0] - a[0], b[1] - a[1]);
        let d = dx.hypot(dy);
        [dx / d, dy / d]
    };
    let dirs: Vec<Point> = pts.windows(2).map(|w| direction(w[0], w[1])).collect();
    // the way the bisector of the join of segments k and k + 1 faces, as an angle (none for a turn back on itself)
    let join = |k: usize, next: usize| {
        let (u, v) = (dirs[k], dirs[next]);
        let n = [u[0] + v[0], u[1] + v[1]];
        if n[0].hypot(n[1]) < 1e-6 {
            NO_JOIN
        } else {
            n[1].atan2(n[0]) as f32
        }
    };
    let n = dirs.len();
    let joins: Vec<(f32, f32)> = (0..n)
        .map(|k| {
            let start = if k > 0 {
                join(k - 1, k)
            } else if closed {
                join(n - 1, 0)
            } else {
                NO_JOIN
            };
            let end = if k + 1 < n {
                join(k, k + 1)
            } else if closed {
                join(n - 1, 0)
            } else {
                NO_JOIN
            };
            (start, end)
        })
        .collect();
    for (classes, only) in variants {
        let normal = style.resolve_at(&classes, FillMode::Partial, false);
        let low = style.resolve_at(&classes, FillMode::Partial, true);
        let width = |s: &crate::id_style::PathStyle| {
            if s.hidden || s.stroke.is_none() {
                0.0
            } else {
                s.stroke_width
            }
        };
        let (w, w_low) = (width(&normal), width(&low));
        if w <= 0.0 && w_low <= 0.0 {
            continue;
        }
        let colour = normal.stroke.or(low.stroke);
        let dash = normal.dash.unwrap_or((0.0, 0.0));
        let dash_low = low.dash.unwrap_or((0.0, 0.0));
        let code = only + if casing { 4.0 } else { 0.0 } + 8.0 * line.features as f32;
        let cap = cap_code(normal.cap);
        let mut along = 0.0;
        let last = pts.len() - 2;
        for (k, w2) in pts.windows(2).enumerate() {
            let (a, b) = (w2[0], w2[1]);
            let ends = cap + if k == 0 && !closed { 4.0 } else { 0.0 } + if k == last && !closed { 8.0 } else { 0.0 };
            mesh.extend([
                a[0] as f32,
                a[1] as f32,
                b[0] as f32,
                b[1] as f32,
                along as f32,
                ends,
                code,
                colour_bits(colour),
                w,
                w_low,
                dash.0,
                dash.1,
                dash_low.0,
                dash_low.1,
                joins[k].0,
                joins[k].1,
            ]);
            along += (b[0] - a[0]).hypot(b[1] - a[1]);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::id_style::id_css;
    use crate::store::{Member, Node, Relation};

    fn tags(pairs: &[(&str, &str)]) -> Tags {
        pairs.iter().map(|(k, v)| (k.to_string(), v.to_string())).collect()
    }

    fn keys() -> AreaKeys {
        AreaKeys::parse("building\nlanduse\nnatural\tcoastline\tcliff\tridge\tarete\ttree_row\ttree\n")
    }

    fn line(store: &mut Store, id: Id, first: Id, t: &[(&str, &str)]) {
        for k in 0..3 {
            store.set_node(
                first + k,
                Node {
                    lon: -0.1 + 0.0005 * k as f64,
                    lat: 51.5,
                    tags: vec![],
                },
            );
        }
        store.set_way(
            id,
            Way {
                nodes: (first..first + 3).collect(),
                tags: tags(t),
            },
        );
    }

    #[test]
    fn layers_as_id_reads_them() {
        assert_eq!(way_layer(&tags(&[("layer", "2.5")])), 2.5);
        assert_eq!(way_layer(&tags(&[("layer", "-30")])), -10.0);
        assert_eq!(way_layer(&tags(&[("bridge", "yes")])), 1.0);
        assert_eq!(way_layer(&tags(&[("tunnel", "yes")])), -1.0);
        assert_eq!(way_layer(&tags(&[("waterway", "river")])), -1.0);
        assert_eq!(way_layer(&tags(&[("power", "line")])), 10.0);
        assert_eq!(way_layer(&tags(&[("highway", "primary")])), 0.0);
    }

    #[test]
    fn casings_then_strokes_by_layer_minor_roads_first() {
        let mut store = Store::new();
        line(&mut store, 1, 10, &[("highway", "primary")]);
        line(&mut store, 2, 20, &[("highway", "residential")]);
        line(&mut store, 3, 30, &[("waterway", "stream")]);
        // an area isn't a line
        line(&mut store, 4, 40, &[("building", "yes"), ("area", "yes")]);
        let mut tiles = LineTiles::new();
        tiles.set_style(&store, keys(), MapStyle::parse(&id_css()));
        assert_eq!(tiles.count(), 3);
        let (mesh, groups) = tiles.mesh(tile_of(-0.1, 51.5));
        assert_eq!(mesh.len() % LINE_WORDS, 0);
        // the stream (layer -1): a stroke but no casing in iD; the roads (layer 0): casings, then strokes, each as iD
        // draws it (with iD's map alone) and thinned over the lanes
        let at = |layer: i32, casing: bool| groups[((layer + 10) * 2) as usize + usize::from(!casing)];
        assert_eq!(at(-1, false), 2);
        assert_eq!((at(0, true), at(0, false)), (8, 8));
        let segments: Vec<&[f32]> = mesh.chunks(LINE_WORDS).collect();
        let first_casing = groups[..20].iter().sum::<u32>() as usize;
        // the residential road's casing before the primary's; its end segments flagged
        let bytes = |w: f32| w.to_bits().to_le_bytes();
        let primary_stroke = segments[first_casing + 12];
        assert_eq!(primary_stroke[6] as u32 & 7, 1);
        assert_eq!(bytes(primary_stroke[7]), [249, 152, 6, 255]);
        assert!(primary_stroke[8] > 5.0);
        let thinned = segments[first_casing + 14];
        assert_eq!((thinned[6] as u32 & 7, thinned[8]), (2, 2.0));
        assert_eq!(segments[first_casing][5] as u32 & 4, 4);
        assert_eq!(segments[first_casing + 1][5] as u32 & 8, 8);
    }

    #[test]
    fn untagged_multipolygon_members_are_left_to_the_areas() {
        let mut store = Store::new();
        line(&mut store, 1, 10, &[]);
        line(&mut store, 2, 20, &[]);
        store.set_relation(
            5,
            Relation {
                members: vec![Member {
                    kind: MemberKind::Way,
                    id: 1,
                    role: "outer".to_owned(),
                }],
                tags: tags(&[("type", "multipolygon"), ("landuse", "grass")]),
            },
        );
        store.set_relation(
            6,
            Relation {
                members: vec![Member {
                    kind: MemberKind::Way,
                    id: 2,
                    role: "outer".to_owned(),
                }],
                tags: tags(&[
                    ("type", "boundary"),
                    ("boundary", "administrative"),
                    ("admin_level", "8"),
                ]),
            },
        );
        let mut tiles = LineTiles::new();
        tiles.set_style(&store, keys(), MapStyle::parse(&id_css()));
        assert_eq!(tiles.count(), 1);
        let line = &tiles.lines[&2].1;
        assert!(line.classes.iter().any(|c| c == "tag-boundary-administrative"));
        assert_eq!(line.features, 1 << 9);
    }

    #[test]
    fn a_boundary_member_of_a_multipolygon_too_is_drawn() {
        let mut store = Store::new();
        line(&mut store, 1, 10, &[]);
        let member = |id| Member {
            kind: MemberKind::Way,
            id,
            role: "outer".to_owned(),
        };
        store.set_relation(
            5,
            Relation {
                members: vec![member(1)],
                tags: tags(&[("type", "multipolygon"), ("natural", "water")]),
            },
        );
        store.set_relation(
            6,
            Relation {
                members: vec![member(1)],
                tags: tags(&[
                    ("type", "boundary"),
                    ("boundary", "administrative"),
                    ("admin_level", "8"),
                ]),
            },
        );
        let mut tiles = LineTiles::new();
        tiles.set_style(&store, keys(), MapStyle::parse(&id_css()));
        assert_eq!(tiles.count(), 1);
        let (mesh, _) = tiles.mesh(tile_of(-0.1, 51.5));
        let casing = mesh.chunks(LINE_WORDS).find(|p| p[6] as u32 & 4 == 4);
        assert_eq!(
            casing.map(|p| p[7].to_bits().to_le_bytes()),
            Some([0x82, 0xb5, 0xfe, 255])
        );
    }
}
