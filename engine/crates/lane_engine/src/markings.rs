//! Mapped road markings (plan step 4a): ways and areas tagged
//! [`road_marking=*`](https://wiki.openstreetmap.org/wiki/Key:road_marking), drawn as tagged with the region's sizes
//! where the tags say none.
//!
//! - Lines: `lane_divider`, `edge_line`, `stop_line` and `crossing_edge` ways, by `stroke=solid|dashed|double_solid|
//!   double_dashed|sharks_teeth|zigzag` (or `stroke:left` and `stroke:right`, seen along the way), `width` and
//!   `colour`. With no `stroke`, a lane divider is the region's lane line and the rest are continuous.
//! - Areas: `restriction` and `crossing` closed ways, outlined by `stroke` (continuous where untagged, as the wiki's
//!   example assumes) and filled by `pattern=stripes|crosshatch|x|chevron|solid` (a restriction area with none:
//!   stripes). `pattern=zigzag|chessboard` is not drawn yet.
//! - Arrows: `arrow` ways from the arrow's base along its direction, one arrow per `arrow=*` value, as long as the way.
//!
//! Sharks' teeth point to the right of the way, as the wiki says. Zigzags and teeth are drawn as symbols, not to a
//! diagram's drawing.

use std::collections::HashMap;

use crate::paint::Stroke;
use crate::regions::tag;
use crate::store::{Id, Store, Tags};
use crate::tags::lists::split_list;
use crate::tags::profile::{Dash, Profile};
use crate::tags::units;
use crate::tiles::{TileKey, tile_of};

/// How a line marking runs along its way
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Pattern {
    Line,
    Zigzag,
    /// triangles pointing to the way's right
    Teeth,
}

/// What fills an area marking
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Fill {
    None,
    Stripes,
    Crosshatch,
    X,
    Chevron,
    Solid,
}

/// A mapped marking, ready to mesh
#[derive(Clone, Debug, PartialEq)]
pub struct Marking {
    /// its nodes, longitude and latitude; an area's ring is closed (first point repeated)
    pub points: Vec<(f64, f64)>,
    pub area: bool,
    /// the lines along it, each offset to its right in metres
    pub lines: Vec<(Stroke, Pattern)>,
    pub fill: Fill,
    /// a fill's stripes: their width, the space from one to the next and their angle to the area's long side
    pub hatch: (f64, f64, f64),
    pub colour: [u8; 4],
    /// an arrow way's `arrow=*` values
    pub arrows: Vec<String>,
}

/// A colour from `colour=*`: a few names and `#rrggbb`; white is the region's paint
pub fn read_colour(value: Option<&str>, white: [u8; 4]) -> [u8; 4] {
    let named: [u8; 3] = match value.map(str::trim) {
        None | Some("white") => return white,
        Some("yellow") => [255, 204, 0],
        Some("red") => [214, 40, 40],
        Some("blue") => [40, 90, 214],
        Some("green") => [40, 160, 80],
        Some("orange") => [255, 140, 0],
        Some("black") => [20, 20, 20],
        Some(hex) => match hex.strip_prefix('#').filter(|h| h.len() == 6) {
            Some(h) => {
                let byte = |i: usize| u8::from_str_radix(&h[i..i + 2], 16).unwrap_or(255);
                [byte(0), byte(2), byte(4)]
            }
            None => return white,
        },
    };
    [named[0], named[1], named[2], white[3]]
}

/// A marking's tags with the wiki's legacy values read as today's (never written): `solid_stop_line`, `dash`,
/// `solid_lane_divider`, `solid_road_edge`, `solid_crossing_edge`, `gore_chevron`, `box_junction` and
/// `left|right|through` arrows
fn read_legacy(tags: &Tags) -> Tags {
    let (kind, extra): (&str, (&str, &str)) = match tag(tags, "road_marking") {
        Some("solid_stop_line") => ("stop_line", ("stroke", "solid")),
        Some("dash") => ("lane_divider", ("stroke", "dashed")),
        Some("solid_lane_divider") => ("lane_divider", ("stroke", "solid")),
        Some("solid_road_edge") => ("edge_line", ("stroke", "solid")),
        Some("solid_crossing_edge") => ("crossing_edge", ("stroke", "solid")),
        Some("gore_chevron") => ("restriction", ("pattern", "chevron")),
        Some("box_junction") => ("restriction", ("pattern", "crosshatch")),
        Some(v @ ("left" | "right" | "through")) => ("arrow", ("arrow", v)),
        _ => return tags.clone(),
    };
    let mut out: Tags = tags.iter().filter(|(k, _)| k != "road_marking").cloned().collect();
    out.push(("road_marking".to_owned(), kind.to_owned()));
    if tag(tags, extra.0).is_none() {
        out.push((extra.0.to_owned(), extra.1.to_owned()));
    }
    out
}

/// A way's marking, or `None` when it is not one Lane Studio draws
pub fn marking(tags: &Tags, points: Vec<(f64, f64)>, profile: Option<&Profile>) -> Option<Marking> {
    let tags = &read_legacy(tags);
    let kind = tag(tags, "road_marking")?;
    let paint = profile.and_then(|p| p.paint.as_ref());
    let white = paint.map_or([235, 235, 235, 235], |p| p.colour);
    let colour = read_colour(tag(tags, "colour"), white);
    let closed = points.len() > 3 && points.first() == points.last();
    let (base, area) = match kind {
        "lane_divider" => (paint.map_or(Dash::PLAIN, |p| p.lane), false),
        "edge_line" => (paint.map_or(Dash::PLAIN, |p| p.edge), false),
        "stop_line" => (paint.map_or(Dash::PLAIN, |p| p.stop), false),
        "crossing_edge" => (paint.map_or(Dash::PLAIN, |p| p.solid), false),
        "restriction" | "crossing" if closed => (paint.map_or(Dash::PLAIN, |p| p.solid), true),
        "arrow" if points.len() >= 2 => {
            let arrows: Vec<String> = tag(tags, "arrow")
                .map(|v| split_list(v).iter().map(|s| s.trim().to_owned()).collect())
                .unwrap_or_default();
            return Some(Marking {
                points,
                area: false,
                lines: vec![],
                fill: Fill::None,
                hatch: (0.0, 0.0, 0.0),
                colour,
                arrows,
            });
        }
        _ => return None,
    };
    let width = tag(tags, "width")
        .and_then(|v| units::parse_value("width", v))
        .and_then(|v| v.number())
        .filter(|w| *w > 0.0 && *w <= 2.0);
    let dash = Dash {
        width: width.unwrap_or(base.width),
        ..base
    };
    // continuous unless the tags (or, for a lane divider, the region's lane line) say otherwise
    let continuous = Dash { gap: 0.0, ..dash };
    let dashed = if dash.gap > 0.0 {
        dash
    } else {
        Dash {
            mark: paint.map_or(1.0, |p| p.lane.mark),
            gap: paint.map_or(5.0, |p| p.lane.gap),
            ..dash
        }
    };
    let spacing = paint.map_or(0.15, |p| p.double_spacing);
    let apart = (dash.width + spacing) / 2.0;
    let stroke = |d: Dash, offset: f64| Stroke {
        offset,
        dash: d,
        colour,
    };
    let one = |value: &str, offset: f64| -> Option<(Stroke, Pattern)> {
        Some(match value {
            "solid" => (stroke(continuous, offset), Pattern::Line),
            "dashed" => (stroke(dashed, offset), Pattern::Line),
            "zigzag" => (stroke(continuous, offset), Pattern::Zigzag),
            "sharks_teeth" => (stroke(continuous, offset), Pattern::Teeth),
            _ => return None,
        })
    };
    let lines: Vec<(Stroke, Pattern)> = match (tag(tags, "stroke:left"), tag(tags, "stroke:right")) {
        (Some(l), Some(r)) => [one(l, -apart), one(r, apart)].into_iter().flatten().collect(),
        _ => match tag(tags, "stroke") {
            Some("double_solid") => vec![one("solid", -apart), one("solid", apart)]
                .into_iter()
                .flatten()
                .collect(),
            Some("double_dashed") => vec![one("dashed", -apart), one("dashed", apart)]
                .into_iter()
                .flatten()
                .collect(),
            Some(v) => one(v, 0.0).into_iter().collect(),
            None => vec![(stroke(dash, 0.0), Pattern::Line)],
        },
    };
    let fill = match (area, tag(tags, "pattern")) {
        (false, _) => Fill::None,
        (true, Some("stripes")) => Fill::Stripes,
        (true, Some("crosshatch")) => Fill::Crosshatch,
        (true, Some("x")) => Fill::X,
        (true, Some("chevron")) => Fill::Chevron,
        (true, Some("solid")) => Fill::Solid,
        (true, None) if kind == "restriction" => Fill::Stripes,
        (true, _) => Fill::None,
    };
    let hatch = paint.map_or((0.2, 3.0, 45.0), |p| (p.hatch.width, p.hatch_spacing, p.hatch_angle));
    Some(Marking {
        points,
        area,
        lines,
        fill,
        hatch,
        colour,
        arrows: vec![],
    })
}

/// Every mapped marking, by its way, filed under the tile of its first node
#[derive(Debug, Default)]
pub struct MarkingTiles {
    markings: HashMap<Id, (TileKey, Marking)>,
    by_tile: HashMap<TileKey, Vec<Id>>,
}

impl MarkingTiles {
    pub fn new() -> Self {
        Self::default()
    }

    /// Reads the ways a batch changed again; returns the tiles whose markings changed
    pub fn update(&mut self, store: &Store, ways: &[Id], profile: Option<&Profile>) -> Vec<TileKey> {
        let mut tiles = vec![];
        for id in ways {
            if let Some((tile, _)) = self.markings.remove(id) {
                tiles.push(tile);
                if let Some(ids) = self.by_tile.get_mut(&tile) {
                    ids.retain(|i| i != id);
                    if ids.is_empty() {
                        self.by_tile.remove(&tile);
                    }
                }
            }
            let Some(way) = store.way(*id) else {
                continue;
            };
            if tag(&way.tags, "road_marking").is_none() {
                continue;
            }
            let points: Vec<(f64, f64)> = way
                .nodes
                .iter()
                .filter_map(|n| store.node(*n))
                .map(|n| (n.lon, n.lat))
                .collect();
            let Some(&(lon, lat)) = points.first() else {
                continue;
            };
            if let Some(m) = marking(&way.tags, points, profile) {
                let tile = tile_of(lon, lat);
                tiles.push(tile);
                self.markings.insert(*id, (tile, m));
                let ids = self.by_tile.entry(tile).or_default();
                ids.push(*id);
                ids.sort_unstable();
            }
        }
        tiles.sort_unstable();
        tiles.dedup();
        tiles
    }

    pub fn clear(&mut self) {
        self.markings.clear();
        self.by_tile.clear();
    }

    /// Every tile with a marking
    pub fn tiles(&self) -> Vec<TileKey> {
        let mut tiles: Vec<TileKey> = self.by_tile.keys().copied().collect();
        tiles.sort_unstable();
        tiles
    }

    /// The markings filed under a tile
    pub fn in_tile(&self, key: TileKey) -> Vec<&Marking> {
        self.by_tile
            .get(&key)
            .into_iter()
            .flatten()
            .filter_map(|id| self.markings.get(id).map(|(_, m)| m))
            .collect()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tags(pairs: &[(&str, &str)]) -> Tags {
        pairs.iter().map(|(k, v)| ((*k).to_owned(), (*v).to_owned())).collect()
    }

    const LINE: [(f64, f64); 2] = [(0.0, 0.0), (0.0, 0.001)];
    const SQUARE: [(f64, f64); 5] = [(0.0, 0.0), (0.0001, 0.0), (0.0001, 0.0001), (0.0, 0.0001), (0.0, 0.0)];

    #[test]
    fn a_marking_way_is_drawn_as_its_stroke_says() {
        let gb = Profile::for_country("GB");
        let m = |t: &[(&str, &str)]| marking(&tags(t), LINE.to_vec(), gb.as_ref()).unwrap();
        // a lane divider with no stroke is the region's lane line
        let divider = m(&[("road_marking", "lane_divider")]);
        assert_eq!(divider.lines.len(), 1);
        assert!(divider.lines[0].0.dash.gap > 0.0);
        let solid = m(&[("road_marking", "lane_divider"), ("stroke", "solid")]);
        assert_eq!(solid.lines[0].0.dash.gap, 0.0);
        let double = m(&[("road_marking", "lane_divider"), ("stroke", "double_solid")]);
        assert_eq!(double.lines.len(), 2);
        assert!(double.lines[0].0.offset < 0.0 && double.lines[1].0.offset > 0.0);
        // each side as seen along the way
        let sides = m(&[
            ("road_marking", "lane_divider"),
            ("stroke:left", "solid"),
            ("stroke:right", "dashed"),
        ]);
        assert_eq!(sides.lines[0].0.dash.gap, 0.0);
        assert!(sides.lines[1].0.dash.gap > 0.0);
        let teeth = m(&[("road_marking", "stop_line"), ("stroke", "sharks_teeth")]);
        assert_eq!(teeth.lines[0].1, Pattern::Teeth);
        // width and colour as tagged
        let yellow = m(&[("road_marking", "edge_line"), ("width", "0.3"), ("colour", "yellow")]);
        assert!((yellow.lines[0].0.dash.width - 0.3).abs() < 1e-9);
        assert_eq!(&yellow.colour[..3], &[255, 204, 0]);
        // unknown markings and nodes' values are left to others
        assert!(marking(&tags(&[("road_marking", "text")]), LINE.to_vec(), gb.as_ref()).is_none());
    }

    #[test]
    fn a_restriction_area_is_outlined_and_hatched() {
        let gb = Profile::for_country("GB");
        let area = marking(&tags(&[("road_marking", "restriction")]), SQUARE.to_vec(), gb.as_ref()).unwrap();
        assert!(area.area);
        assert_eq!(area.fill, Fill::Stripes);
        assert_eq!(area.lines[0].0.dash.gap, 0.0);
        let chevrons = marking(
            &tags(&[("road_marking", "restriction"), ("pattern", "chevron")]),
            SQUARE.to_vec(),
            gb.as_ref(),
        )
        .unwrap();
        assert_eq!(chevrons.fill, Fill::Chevron);
        // an open way can't be an area
        assert!(marking(&tags(&[("road_marking", "restriction")]), LINE.to_vec(), gb.as_ref()).is_none());
        let arrow = marking(
            &tags(&[("road_marking", "arrow"), ("arrow", "through;right")]),
            LINE.to_vec(),
            gb.as_ref(),
        )
        .unwrap();
        assert_eq!(arrow.arrows, vec!["through", "right"]);
        // legacy values are read as today's
        let gore = marking(&tags(&[("road_marking", "gore_chevron")]), SQUARE.to_vec(), gb.as_ref()).unwrap();
        assert_eq!(gore.fill, Fill::Chevron);
        let left = marking(&tags(&[("road_marking", "left")]), LINE.to_vec(), gb.as_ref()).unwrap();
        assert_eq!(left.arrows, vec!["left"]);
    }

    #[test]
    fn markings_are_filed_under_their_tile_and_refiled_when_changed() {
        use crate::store::{Node, Way};
        let mut store = Store::new();
        for (id, (lon, lat)) in LINE.iter().enumerate() {
            store.set_node(
                id as Id + 1,
                Node {
                    lon: *lon,
                    lat: *lat,
                    tags: vec![],
                },
            );
        }
        store.set_way(
            10,
            Way {
                nodes: vec![1, 2],
                tags: tags(&[("road_marking", "lane_divider")]),
            },
        );
        let mut tiles = MarkingTiles::new();
        let dirty = store.take_dirty();
        let changed = tiles.update(&store, &dirty, None);
        assert_eq!(changed, vec![tile_of(0.0, 0.0)]);
        assert_eq!(tiles.in_tile(changed[0]).len(), 1);
        store.delete_way(10);
        let dirty = store.take_dirty();
        assert_eq!(tiles.update(&store, &dirty, None), changed);
        assert!(tiles.tiles().is_empty());
    }
}
