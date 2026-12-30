//! iD's labels on the GPU (plan step 7c): which features iD labels, with what words, at what priority and size
//! (iD's `svgLabels` label stack), in the language the reader chose (`name:<lang>`, falling back as the plan says).
//!
//! The labels of a tile are made when it is meshed, from the areas, lines and nodes filed under it
//! ([`crate::areas`], [`crate::map_lines`], [`crate::map_points`]): a record each ([`LABEL_WORDS`]), a line's points,
//! and its words. Where each goes depends on the view and on the labels placed before it, so the page places them
//! every frame as iD does (`id_labels.ts`): by priority, each kept only where its boxes overlap nothing kept before.

use crate::areas::{AreaOf, AreaTiles};
use crate::map_lines::LineTiles;
use crate::map_points::{POINT, PointTiles};
use crate::roads::Roads;
use crate::store::{Store, Tags};
use crate::tags::tag;
use crate::tiles::{TileKey, mercator, tile_origin};

/// What one label holds, in 32-bit floats: its kind ([`LINE`], [`AREA`], [`POINT_LABEL`] or [`VERTEX_LABEL`]); its
/// place in iD's label stack (lower first); its text size in CSS pixels; where it is (a node; an area's centroid),
/// the tile's radians; an area's width (radians), or a node's flags (`map_points`); an area's icon sprite (0 for
/// none); the feature filter rules that hide it (0: never hidden); a line's first point and how many (pairs in the
/// tile's points); its flags ([`LANES_SKIP`]); and one spare
pub const LABEL_WORDS: usize = 12;

pub const LINE: f32 = 0.0;
pub const AREA: f32 = 1.0;
pub const POINT_LABEL: f32 = 2.0;
pub const VERTEX_LABEL: f32 = 3.0;

/// Left out with the lane layer, which shows it its own way: a road known only by its number (its shields), a
/// motorway junction's name (beside its number), a parking space's icon
pub const LANES_SKIP: u32 = 1;

/// iD's label stack, highest priority first: the geometry (`*` any), the key, the value (`*` any) and the text size
const LABEL_STACK: &[(&str, &str, &str, f32)] = &[
    ("line", "aeroway", "*", 12.0),
    ("line", "highway", "motorway", 12.0),
    ("line", "highway", "trunk", 12.0),
    ("line", "highway", "primary", 12.0),
    ("line", "highway", "secondary", 12.0),
    ("line", "highway", "tertiary", 12.0),
    ("line", "highway", "*", 12.0),
    ("line", "railway", "*", 12.0),
    ("line", "waterway", "*", 12.0),
    ("area", "aeroway", "*", 12.0),
    ("area", "amenity", "*", 12.0),
    ("area", "building", "*", 12.0),
    ("area", "historic", "*", 12.0),
    ("area", "leisure", "*", 12.0),
    ("area", "man_made", "*", 12.0),
    ("area", "natural", "*", 12.0),
    ("area", "shop", "*", 12.0),
    ("area", "craft", "*", 12.0),
    ("area", "tourism", "*", 12.0),
    ("area", "camp_site", "*", 12.0),
    ("area", "animal", "horse_walker", 12.0),
    ("area", "playground", "*", 12.0),
    ("point", "aeroway", "*", 10.0),
    ("point", "amenity", "*", 10.0),
    ("point", "building", "*", 10.0),
    ("point", "historic", "*", 10.0),
    ("point", "leisure", "*", 10.0),
    ("point", "man_made", "*", 10.0),
    ("point", "natural", "*", 10.0),
    ("point", "shop", "*", 10.0),
    ("point", "tourism", "*", 10.0),
    ("point", "camp_site", "*", 10.0),
    ("*", "alt_name", "*", 12.0),
    ("*", "official_name", "*", 12.0),
    ("*", "loc_name", "*", 12.0),
    ("*", "loc_ref", "*", 12.0),
    ("*", "unsigned_ref", "*", 12.0),
    ("*", "seamark:name", "*", 12.0),
    ("*", "sector:name", "*", 12.0),
    ("*", "lock_name", "*", 12.0),
    ("*", "distance", "*", 12.0),
    ("*", "railway:position", "*", 12.0),
    ("line", "ref", "*", 12.0),
    ("area", "ref", "*", 12.0),
    ("point", "ref", "*", 10.0),
    ("line", "name", "*", 12.0),
    ("area", "name", "*", 12.0),
    ("point", "name", "*", 10.0),
    ("point", "addr:housenumber", "*", 10.0),
    ("point", "addr:housename", "*", 10.0),
];

/// An address interpolation line's range ("2–24") comes after everything iD labels
const INTERPOLATION_STACK: usize = LABEL_STACK.len();

/// How names are read: the `name:<lang>` keys to try first, in order (none: the local `name` alone), and iD's words
/// for a feature known only by its network and number (`inspector.display_name.*`, with `{network}` and `{ref}`)
#[derive(Clone, Debug, PartialEq)]
pub struct NameRules {
    pub languages: Vec<String>,
    pub network_ref: String,
    pub reference: String,
    pub network: String,
}

impl Default for NameRules {
    fn default() -> Self {
        Self {
            languages: vec!["en".into()],
            network_ref: "{network} {ref}".into(),
            reference: "{ref}".into(),
            network: "{network}".into(),
        }
    }
}

/// The words iD labels a feature with on the map (`utilDisplayName` with `isMapLabel`), its name in the chosen
/// language
pub fn display_name(tags: &Tags, rules: &NameRules) -> String {
    let get = |k: &str| tag(tags, k).filter(|v| !v.is_empty());
    let name = rules
        .languages
        .iter()
        .find_map(|code| get(&format!("name:{code}")))
        .or_else(|| get("name"))
        .unwrap_or("");
    let route = get("route").is_some();
    if route
        && let Some(n) = get("name")
        && (n.contains(['→', '⇒', '↔', '⇔']) || n.contains("->") || n.contains("=>"))
    {
        return n.to_owned();
    }
    if !route && !name.is_empty() {
        return name.to_owned();
    }
    let network = get("cycle_network").or_else(|| get("network"));
    let reference = get("ref");
    if route && !name.is_empty() {
        // (a route's name with its network and number: iD's longer forms aren't needed for the map's areas, lines
        // and points, which are never routes)
        return name.to_owned();
    }
    let template = match (network, reference) {
        (Some(_), Some(_)) => Some(&rules.network_ref),
        (None, Some(_)) => Some(&rules.reference),
        (Some(_), None) => Some(&rules.network),
        (None, None) => None,
    };
    if let Some(template) = template {
        return template
            .replace("{network}", network.unwrap_or(""))
            .replace("{ref}", reference.unwrap_or(""));
    }
    let mut alternatives = vec![
        "addr:housename",
        "alt_name",
        "official_name",
        "loc_name",
        "loc_ref",
        "unsigned_ref",
        "seamark:name",
        "sector:name",
        "lock_name",
    ];
    if get("highway") == Some("milestone") || get("railway") == Some("milestone") {
        alternatives.extend(["distance", "railway:position"]);
    }
    for key in alternatives {
        if let Some(v) = tag(tags, key) {
            return v.to_owned();
        }
    }
    get("addr:housenumber").unwrap_or("").to_owned()
}

/// A feature's place in iD's label stack, for its geometry (`point` for nodes)
fn stack_place(tags: &Tags, geometry: &str) -> Option<usize> {
    LABEL_STACK.iter().position(|(g, k, v, _)| {
        (*g == "*" || *g == geometry) && tag(tags, k).is_some_and(|t| !t.is_empty() && (*v == "*" || *v == t))
    })
}

/// The centroid of an area's polygons in Web Mercator, as iD's path centroid finds it (by area, holes taken off)
fn centroid(polygons: &[crate::areas::Polygon]) -> Option<(f64, f64)> {
    let (mut cx, mut cy, mut total) = (0.0, 0.0, 0.0);
    for (outer, holes) in polygons {
        for ring in std::iter::once(outer).chain(holes) {
            let pts: Vec<(f64, f64)> = ring.iter().map(|&(lon, lat)| mercator(lon, lat)).collect();
            for w in pts.windows(2) {
                let ((x0, y0), (x1, y1)) = (w[0], w[1]);
                let cross = x0 * y1 - x1 * y0;
                // (iD's projected y grows downwards, so its rings turn the other way; the sum is the same)
                total += cross;
                cx += (x0 + x1) * cross;
                cy += (y0 + y1) * cross;
            }
        }
    }
    if total.abs() < 1e-30 {
        return None;
    }
    Some((cx / (3.0 * total), cy / (3.0 * total)))
}

/// The iD id of an area (`w…` a way, `r…` a relation)
fn area_id(of: AreaOf) -> String {
    match of {
        AreaOf::Way(id) => format!("w{id}"),
        AreaOf::Relation(id) => format!("r{id}"),
    }
}

/// A tile's labels: records ([`LABEL_WORDS`] each), lines' points (x, y pairs, the tile's radians), each label's
/// words and the iD id of its feature
pub fn mesh(
    store: &Store,
    areas: &AreaTiles,
    lines: &LineTiles,
    roads: &Roads,
    points: &PointTiles,
    names: &NameRules,
    key: TileKey,
) -> (Vec<f32>, Vec<f32>, Vec<String>, Vec<String>) {
    let (ox, oy) = tile_origin(key);
    let mut records = vec![];
    let mut coords = vec![];
    let mut words = vec![];
    let mut ids = vec![];
    let mut push = |record: [f32; LABEL_WORDS], text: String, id: String, records: &mut Vec<f32>| {
        records.extend_from_slice(&record);
        words.push(text);
        ids.push(id);
    };
    // areas
    let mut here = areas.in_tile(key);
    here.sort_by_key(|a| a.of);
    for area in here {
        if areas.hiding().hides(&area.hide) {
            continue;
        }
        let tags = match area.of {
            AreaOf::Way(id) => store.way(id).map(|w| &w.tags),
            AreaOf::Relation(id) => store.relation(id).map(|r| &r.tags),
        };
        let Some(tags) = tags else { continue };
        let icon = areas.icon(area.of);
        let name = display_name(tags, names);
        if icon == 0 && name.is_empty() {
            continue;
        }
        let Some(k) = stack_place(tags, "area") else { continue };
        let Some((cx, cy)) = centroid(&area.polygons) else {
            continue;
        };
        let (mut min_x, mut max_x) = (f64::INFINITY, f64::NEG_INFINITY);
        for (outer, _) in &area.polygons {
            for &(lon, lat) in outer {
                let x = mercator(lon, lat).0;
                min_x = min_x.min(x);
                max_x = max_x.max(x);
            }
        }
        push(
            [
                AREA,
                k as f32,
                LABEL_STACK[k].3,
                (cx - ox) as f32,
                (cy - oy) as f32,
                (max_x - min_x) as f32,
                icon as f32,
                area.features as f32,
                0.0,
                0.0,
                // a parking space the lane layer fills shows its kind there, so its icon goes (as `lanes-redundant`)
                if area.street && tag(tags, "amenity") == Some("parking_space") {
                    LANES_SKIP as f32
                } else {
                    0.0
                },
                0.0,
            ],
            name,
            area_id(area.of),
            &mut records,
        );
    }
    // lines
    let mut here: Vec<_> = lines.in_tile(key).collect();
    here.sort_by_key(|l| l.id);
    for line in here {
        if lines.hiding().hides(&line.hide) {
            continue;
        }
        let Some(way) = store.way(line.id) else { continue };
        let tags = &way.tags;
        let mut name = display_name(tags, names);
        let mut k = stack_place(tags, "line");
        if name.is_empty() && tag(tags, "addr:interpolation").is_some() {
            // an interpolation line's range, from the house numbers at its ends
            let number = |n: Option<&i64>| {
                n.and_then(|n| store.node(*n))
                    .and_then(|n| tag(&n.tags, "addr:housenumber"))
            };
            if let (Some(a), Some(b)) = (number(way.nodes.first()), number(way.nodes.last())) {
                name = format!("{a}–{b}");
                k = Some(INTERPOLATION_STACK);
            }
        }
        let Some(k) = k else { continue };
        if name.is_empty() {
            continue;
        }
        let skip = line.lanes_drawn
            && tag(tags, "name").is_none()
            && names
                .languages
                .iter()
                .all(|c| tag(tags, &format!("name:{c}")).is_none());
        let first = coords.len() / 2;
        let on_lanes = if line.lanes_drawn {
            roads.name_line(line.id)
        } else {
            None
        };
        for &(lon, lat) in on_lanes.as_ref().unwrap_or(&line.points) {
            let (x, y) = mercator(lon, lat);
            coords.push((x - ox) as f32);
            coords.push((y - oy) as f32);
        }
        let size = LABEL_STACK.get(k).map_or(12.0, |s| s.3);
        push(
            [
                LINE,
                k as f32,
                size,
                0.0,
                0.0,
                0.0,
                0.0,
                line.features as f32,
                first as f32,
                (coords.len() / 2 - first) as f32,
                if skip { LANES_SKIP as f32 } else { 0.0 },
                0.0,
            ],
            name,
            format!("w{}", line.id),
            &mut records,
        );
    }
    // nodes
    let mut here: Vec<_> = points.in_tile(key).collect();
    here.sort_by_key(|p| p.id);
    for p in here {
        if points.hides(p) {
            continue;
        }
        let name = display_name(&p.tags, names);
        if name.is_empty() {
            continue;
        }
        let Some(k) = stack_place(&p.tags, "point") else {
            continue;
        };
        let (x, y) = mercator(p.lon, p.lat);
        let skip = tag(&p.tags, "highway") == Some("motorway_junction");
        push(
            [
                if p.flags & POINT != 0 {
                    POINT_LABEL
                } else {
                    VERTEX_LABEL
                },
                k as f32,
                LABEL_STACK[k].3,
                (x - ox) as f32,
                (y - oy) as f32,
                p.flags as f32,
                0.0,
                p.rules as f32,
                0.0,
                0.0,
                if skip { LANES_SKIP as f32 } else { 0.0 },
                0.0,
            ],
            name,
            format!("n{}", p.id),
            &mut records,
        );
    }
    (records, coords, words, ids)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tags(pairs: &[(&str, &str)]) -> Tags {
        pairs.iter().map(|(k, v)| (k.to_string(), v.to_string())).collect()
    }

    #[test]
    fn names_in_the_language_chosen() {
        let t = tags(&[("name", "Caerdydd"), ("name:en", "Cardiff"), ("name:cy", "Caerdydd")]);
        let mut rules = NameRules::default();
        assert_eq!(display_name(&t, &rules), "Cardiff");
        rules.languages = vec![];
        assert_eq!(display_name(&t, &rules), "Caerdydd");
        rules.languages = vec!["de".into(), "en".into()];
        assert_eq!(display_name(&t, &rules), "Cardiff");
        assert_eq!(
            display_name(&tags(&[("ref", "A40"), ("highway", "trunk")]), &rules),
            "A40"
        );
        assert_eq!(
            display_name(&tags(&[("ref", "7"), ("network", "NCN")]), &rules),
            "NCN 7"
        );
        assert_eq!(display_name(&tags(&[("addr:housenumber", "12")]), &rules), "12");
        assert_eq!(display_name(&tags(&[("building", "yes")]), &rules), "");
    }

    #[test]
    fn the_label_stack_as_id_has_it() {
        assert_eq!(
            stack_place(&tags(&[("highway", "primary"), ("name", "x")]), "line"),
            Some(3)
        );
        assert_eq!(
            stack_place(&tags(&[("highway", "service"), ("name", "x")]), "line"),
            Some(6)
        );
        assert_eq!(
            stack_place(&tags(&[("amenity", "cafe"), ("name", "x")]), "point"),
            Some(23)
        );
        assert_eq!(stack_place(&tags(&[("name", "x")]), "area"), Some(46));
        assert_eq!(stack_place(&tags(&[("barrier", "wall")]), "line"), None);
    }

    #[test]
    fn centroid_of_a_square() {
        let ring = vec![(0.0, 0.0), (0.001, 0.0), (0.001, 0.001), (0.0, 0.001), (0.0, 0.0)];
        let (x, y) = centroid(&[(ring, vec![])]).unwrap();
        let (mx, my) = mercator(0.0005, 0.0005);
        assert!((x - mx).abs() < 1e-9 && (y - my).abs() < 1e-8);
    }
}
