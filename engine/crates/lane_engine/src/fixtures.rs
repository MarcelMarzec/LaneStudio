//! What stands on or beside a track, a watercourse or the ground, drawn as shapes in metres (a port of today's
//! `geometry/rail_features.ts` and `water.ts`), and paint mapped on nodes off the roads:
//!
//! - **On tracks** (wiki: Key:railway): buffer stops, points (`railway=switch`), derailers and stop boards; overhead
//!   line masts where mapped (`power=catenary_mast`), else one every 60 m of an electrified line; the white coping and
//!   yellow safety line along a platform's sides that face a track; turntables and traversers.
//! - **In the water** (wiki: Key:waterway), on a node of a watercourse: weirs, waterfalls, rapids, dams, lock gates,
//!   sluice and flood gates, check dams and debris screens, across it from bank to bank, those of the water area it runs
//!   through where one is mapped.
//! - **Along a line**: the trees of a row (`natural=tree_row`), as a tree mapped alone is drawn.
//! - **On the ground**: solar panels mapped as a node (`power=generator`, `generator:source=solar`), and
//!   `road_marking=text|symbol|traffic_sign` on a node that is on no road.

use std::cell::OnceCell;
use std::collections::{HashMap, HashSet};

use crate::crossings::{Mark, fill, line, outlined, painted};
use crate::geo::EARTH_RADIUS_M;
use crate::reference::{Point, add, dot, len, scale, sub};
use crate::store::{Id, Node, Store, Tags, Way};
use crate::symbols::{Spot, mapped_pictogram, mapped_words, painted_limit, pictogram_of};
use crate::tags::tag;
use crate::tiles::{TileKey, tile_of};

const WHITE: [u8; 4] = [255, 255, 255, 235];
const STEEL: [u8; 4] = [70, 74, 80, 255];
const MAST: [u8; 4] = [120, 126, 134, 255];
const ARM: [u8; 4] = [70, 74, 80, 217];
const DARK: [u8; 4] = [30, 30, 30, 255];
const FOAM: [u8; 4] = [120, 190, 225, 217];
const PIT: [u8; 4] = [46, 44, 42, 255];
const PIT_EDGE: [u8; 4] = [150, 146, 140, 255];
/// masts of an overhead line stand this far apart, and this far beside the outer rail
const MAST_EVERY_M: f64 = 60.0;
const MAST_BESIDE_M: f64 = 2.2;
/// a platform's edge faces a track no further from it than this
const FACING_M: f64 = 3.5;

/// A fixture's shapes, in metres east and north of where it is (longitude, latitude)
#[derive(Clone, Debug, PartialEq)]
pub struct Fixture {
    pub at: (f64, f64),
    pub marks: Vec<Mark>,
    /// drawn from this zoom (a tier's)
    pub from: u32,
    /// a picture beside it, from zoom 19: where, and which
    pub badge: Option<(Point, crate::signs::Sign)>,
    /// words where it is: the way they run (radians, anticlockwise from east), the zoom they show from, and what they say
    pub words: Option<(f64, u32, crate::labels::Label)>,
}

impl Fixture {
    pub(crate) fn of(at: (f64, f64), marks: Vec<Mark>) -> Self {
        Self {
            at,
            marks,
            from: crate::mesh::MARKING_DETAIL_ZOOM,
            badge: None,
            words: None,
        }
    }
}

/// Metres round a place: east and north of it
pub(crate) struct Frame {
    at: (f64, f64),
    east: f64,
    north: f64,
}

impl Frame {
    pub(crate) fn new(at: (f64, f64)) -> Frame {
        let north = EARTH_RADIUS_M.to_radians();
        Frame {
            at,
            north,
            east: north * at.1.to_radians().cos(),
        }
    }

    pub(crate) fn metres(&self, p: (f64, f64)) -> Point {
        [(p.0 - self.at.0) * self.east, (p.1 - self.at.1) * self.north]
    }

    pub(crate) fn place(&self, p: Point) -> (f64, f64) {
        (self.at.0 + p[0] / self.east, self.at.1 + p[1] / self.north)
    }
}

fn line_of(store: &Store, way: &Way) -> Vec<(f64, f64)> {
    way.nodes
        .iter()
        .filter_map(|n| store.node(*n))
        .map(|n| (n.lon, n.lat))
        .collect()
}

pub(crate) fn unit(v: Point) -> Option<Point> {
    let l = len(v);
    (l > 1e-6).then(|| scale(v, 1.0 / l))
}

pub(crate) fn right_of(d: Point) -> Point {
    [d[1], -d[0]]
}

/// The way a line runs at one of its nodes, in the frame's metres
fn direction_at(store: &Store, way: &Way, node: Id, frame: &Frame) -> Option<Point> {
    let i = way.nodes.iter().position(|n| *n == node)?;
    let at = |i: usize| store.node(*way.nodes.get(i)?).map(|n| frame.metres((n.lon, n.lat)));
    unit(sub(at((i + 1).min(way.nodes.len() - 1))?, at(i.saturating_sub(1))?))
}

/// A rectangle about `c`: `along` metres long in direction `d`, `across` wide
pub(crate) fn block(c: Point, d: Point, along: f64, across: f64) -> Vec<Point> {
    let n = right_of(d);
    [[-1.0, -1.0], [1.0, -1.0], [1.0, 1.0], [-1.0, 1.0]]
        .map(|[a, b]| add(c, add(scale(d, a * along / 2.0), scale(n, b * across / 2.0))))
        .to_vec()
}

/// A bar from `a` to `b`
pub(crate) fn bar(a: Point, b: Point, thick: f64) -> Vec<Point> {
    let n = unit(sub(b, a)).map_or([0.0, 0.0], |d| scale(right_of(d), thick / 2.0));
    vec![add(a, n), add(b, n), sub(b, n), sub(a, n)]
}

/// What the fixtures of a batch look for around them, read from the store when first asked for
struct Around<'a> {
    store: &'a Store,
    tracks: OnceCell<Vec<Vec<(f64, f64)>>>,
    water: OnceCell<Vec<Vec<(f64, f64)>>>,
    masts: OnceCell<bool>,
}

impl<'a> Around<'a> {
    fn new(store: &'a Store) -> Self {
        Around {
            store,
            tracks: OnceCell::new(),
            water: OnceCell::new(),
            masts: OnceCell::new(),
        }
    }

    fn tracks(&self) -> &[Vec<(f64, f64)>] {
        self.tracks.get_or_init(|| {
            let laid = self.store.ways().filter(|(_, w)| crate::features::is_track(&w.tags));
            laid.map(|(_, w)| line_of(self.store, w)).collect()
        })
    }

    /// Water mapped as areas: each closed ring
    fn water(&self) -> &[Vec<(f64, f64)>] {
        self.water.get_or_init(|| {
            let ways = self
                .store
                .ways()
                .filter(|(_, w)| w.nodes.first() == w.nodes.last() && crate::features::is_water_area(&w.tags));
            let mut out: Vec<Vec<(f64, f64)>> = ways.map(|(_, w)| line_of(self.store, w)).collect();
            for (_, r) in self.store.relations() {
                if tag(&r.tags, "type") == Some("multipolygon") && crate::features::is_water_area(&r.tags) {
                    out.extend(crate::markings::rings(self.store, r).0);
                }
            }
            out
        })
    }

    /// Whether any overhead line mast is mapped: then none is assumed
    fn masts(&self) -> bool {
        *self.masts.get_or_init(|| {
            self.store
                .nodes()
                .any(|(_, n)| tag(&n.tags, "power") == Some("catenary_mast"))
        })
    }
}

/// The watercourse or track a node is on
fn parent(store: &Store, node: Id, is: impl Fn(&Tags) -> bool) -> Option<&Way> {
    let ways = store.ways_of(node).iter().filter_map(|w| store.way(*w));
    ways.filter(|w| w.nodes.len() > 1).find(|w| is(&w.tags))
}

const IN_WATER: [&str; 10] = [
    "weir",
    "waterfall",
    "rapids",
    "dam",
    "lock_gate",
    "sluice_gate",
    "floodgate",
    "security_lock",
    "check_dam",
    "debris_screen",
];

fn is_solar(tags: &Tags) -> bool {
    tag(tags, "power") == Some("generator") && tag(tags, "generator:source") == Some("solar")
}

/// Whether a node is drawn here, or painted on its road, as what it is; `parents` are the tags of the ways it is on
pub fn draws_node(tags: &Tags, parents: &[&Tags]) -> bool {
    let on = |is: fn(&Tags) -> bool| parents.iter().any(|t| is(t));
    if crate::supports::draws(tags) {
        return true;
    }
    if is_solar(tags) || tag(tags, "power") == Some("catenary_mast") {
        return parents.is_empty() || !is_solar(tags);
    }
    match tag(tags, "railway") {
        Some("buffer_stop" | "derail" | "switch" | "stop") if on(crate::features::is_track) => return true,
        _ => {}
    }
    if tag(tags, "waterway").is_some_and(|w| IN_WATER.contains(&w)) && on(crate::features::is_channel) {
        return true;
    }
    paints(tags)
}

/// Whether a node's `road_marking=*` can be painted
fn paints(tags: &Tags) -> bool {
    let mut out = vec![];
    let spot = Spot {
        at: [0.0, 0.0],
        ahead: [0.0, 1.0],
    };
    paint(tags, spot, &mut out);
    !out.is_empty()
}

/// Paints a node's words, pictogram or speed limit (`road_marking=text|symbol|traffic_sign`)
pub fn paint(tags: &Tags, spot: Spot, out: &mut Vec<Mark>) {
    let Some(kind) = tag(tags, "road_marking") else { return };
    if kind == "symbol"
        && let Some(p) = tag(tags, "symbol").and_then(pictogram_of)
    {
        mapped_pictogram(p, tags, spot, out);
        return;
    }
    let Some(text) = crate::roads::node_words(tags) else {
        return;
    };
    let own = tag(tags, "inscription").or_else(|| tag(tags, "road_marking:text"));
    if kind == "traffic_sign" && own.is_none() {
        painted_limit(&text, spot, out);
    } else {
        mapped_words(
            &text,
            spot,
            crate::markings::read_colour(tag(tags, "colour"), WHITE),
            out,
        );
    }
}

/// A bearing from `direction=*`: degrees, or a compass point
pub(crate) fn bearing(value: &str) -> Option<f64> {
    let v = value.trim();
    let point = crate::map_points::CARDINAL
        .iter()
        .find(|(name, _)| name.eq_ignore_ascii_case(v));
    point.map(|(_, d)| *d).or_else(|| v.parse().ok())
}

fn facing(value: &str) -> Option<Point> {
    let (s, c) = bearing(value)?.to_radians().sin_cos();
    Some([s, c])
}

/// White water from `from` to `to` metres downstream, between the banks: waves across a paler patch
fn white_water(p: &dyn Fn(f64, f64) -> Point, banks: [f64; 2], from: f64, to: f64, out: &mut Vec<Mark>) {
    let [l, r] = banks;
    out.push(fill(vec![p(from, l), p(from, r), p(to, r), p(to, l)], FOAM));
    let wide = r - l;
    // (as many waves, and as many crests to each, as keep a wide river's cheap to draw)
    let every = ((to - from) / 12.0).max(0.8);
    let crests = ((wide / 0.8).round() as usize).clamp(2, 24);
    let mut at = from + every / 2.0;
    while at < to {
        let wave = (0..=crests)
            .map(|k| {
                let rise = if k % 2 == 0 { 0.15 } else { -0.15 };
                p(at + rise, l + wide * k as f64 / crests as f64)
            })
            .collect();
        out.push(line(wave, 0.14, 0.0, 0.0, WHITE, false));
        at += every;
    }
}

/// How far the water reaches either side of a node across it: to the edges of the water areas it lies in, or `None`
/// where it lies in none
fn banks_of(around: &Around, frame: &Frame, across: Point) -> Option<[f64; 2]> {
    let mut reach = [f64::INFINITY; 2];
    for ring in around.water() {
        if !crate::markings::inside_lonlat(frame.at, ring) {
            continue;
        }
        for w in ring.windows(2) {
            let a = frame.metres(w[0]);
            let e = sub(frame.metres(w[1]), a);
            let turn = across[0] * e[1] - across[1] * e[0];
            if turn.abs() < 1e-9 {
                continue;
            }
            let t = (a[0] * e[1] - a[1] * e[0]) / turn;
            let u = (a[0] * across[1] - a[1] * across[0]) / turn;
            if !(0.0..=1.0).contains(&u) {
                continue;
            }
            let side = usize::from(t > 0.0);
            reach[side] = reach[side].min(t.abs());
        }
    }
    reach.iter().all(|r| r.is_finite()).then_some(reach)
}

/// A feature in the water on a node of a watercourse (which runs with its flow)
fn in_water(around: &Around, id: Id, node: &Node, kind: &str) -> Option<Vec<Mark>> {
    let store = around.store;
    let way = parent(store, id, crate::features::is_channel)?;
    let frame = Frame::new((node.lon, node.lat));
    let along = direction_at(store, way, id, &frame)?;
    let across = right_of(along);
    let own =
        |tags: &Tags| crate::features::metres(tags, "width").or_else(|| crate::features::metres(tags, "est_width"));
    let half = |w: f64| [w / 2.0; 2];
    let reach = own(&node.tags)
        .map(half)
        .or_else(|| banks_of(around, &frame, across))
        .or_else(|| Some(half(crate::features::channel_across(&way.tags)?)))?;
    let wide = reach[0] + reach[1];
    let p = |a: f64, b: f64| add(scale(along, a), scale(across, b));
    let banks = [-reach[0], reach[1]];
    // (what is built there runs into the banks a little)
    let (l, r) = (banks[0] - 0.3, banks[1] + 0.3);
    let mut out = vec![];
    match kind {
        "weir" => {
            white_water(&p, banks, 0.4, 0.4 + (wide * 0.3).max(1.5), &mut out);
            out.push(outlined(
                bar(p(0.0, l), p(0.0, r), 0.8),
                [206, 206, 200, 255],
                [120, 120, 116, 255],
            ));
        }
        "waterfall" => {
            white_water(&p, banks, 0.0, (wide * 0.5).max(2.0), &mut out);
            out.push(fill(bar(p(0.0, l), p(0.0, r), 0.3), [90, 80, 70, 255]));
        }
        "rapids" => white_water(&p, banks, -wide.max(2.0), wide.max(2.0), &mut out),
        "lock_gate" => {
            // a pair of mitre gates, meeting in a point upstream
            let apex = p(-wide * 0.16, (banks[0] + banks[1]) / 2.0);
            for wall in [l, r] {
                out.push(outlined(
                    bar(p(0.0, wall), apex, 0.5),
                    [60, 64, 70, 255],
                    [200, 204, 210, 255],
                ));
            }
        }
        "dam" => out.push(outlined(
            bar(p(0.0, l), p(0.0, r), 3.0),
            [178, 176, 168, 255],
            [110, 108, 102, 255],
        )),
        "debris_screen" => {
            let ends = vec![p(0.0, l), p(0.0, r)];
            out.push(line(ends.clone(), 0.12, 0.0, 0.0, STEEL, false));
            out.push(line(ends, 0.5, 0.08, 0.17, STEEL, false));
        }
        _ => out.push(outlined(
            bar(p(0.0, l), p(0.0, r), 0.6),
            [60, 64, 70, 255],
            [200, 204, 210, 255],
        )),
    }
    Some(out)
}

/// A track's equipment at one of its nodes
fn on_track(store: &Store, id: Id, node: &Node, kind: &str) -> Option<Vec<Mark>> {
    let way = parent(store, id, crate::features::is_track)?;
    let frame = Frame::new((node.lon, node.lat));
    let d = direction_at(store, way, id, &frame)?;
    let n = right_of(d);
    let gauge = crate::features::track_gauge(&way.tags);
    let mut out = vec![];
    match kind {
        "buffer_stop" => {
            // across the track, just past the end of its rails
            let outward = if way.nodes.first() == Some(&id) {
                scale(d, -1.0)
            } else {
                d
            };
            let ring = block(scale(outward, 0.4), outward, 0.8, gauge + 1.0);
            out.push(outlined(ring, [208, 28, 28, 255], [255, 255, 255, 255]));
        }
        "derail" => out.push(outlined(
            block(scale(n, gauge / 2.0), d, 0.6, 0.35),
            [245, 196, 0, 255],
            DARK,
        )),
        "switch" => {
            // the tie bar across the rails, and the motor beside them
            let bar = vec![scale(n, -gauge / 2.0), scale(n, gauge / 2.0 + 0.7)];
            out.push(line(bar, 0.12, 0.0, 0.0, [200, 204, 210, 255], false));
            out.push(outlined(
                block(scale(n, gauge / 2.0 + 1.0), d, 1.4, 0.6),
                STEEL,
                [221, 221, 221, 255],
            ));
        }
        _ => {
            // a stop board beside the track, facing the trains
            let against = tag(&node.tags, "railway:signal:direction").or_else(|| tag(&node.tags, "direction"));
            let travel = if against == Some("backward") { scale(d, -1.0) } else { d };
            let right = tag(&node.tags, "railway:signal:position") == Some("right");
            let side = scale(right_of(travel), if right { 1.0 } else { -1.0 });
            let at = scale(side, gauge / 2.0 + 1.6);
            out.push(outlined(block(at, travel, 0.4, 1.2), WHITE, DARK));
        }
    }
    Some(out)
}

/// Solar panels on a node: a rectangle of their modules (`generator:solar:modules`, 2 m² each), else 4 by 2 m, its
/// rows across the way they face
fn solar(tags: &Tags) -> Vec<Mark> {
    let modules = tag(tags, "generator:solar:modules")
        .and_then(|v| v.parse::<f64>().ok())
        .filter(|n| *n >= 1.0);
    let area = modules.map_or(8.0, |n| n.min(400.0) * 2.0);
    let deep = (area / 2.0).sqrt().min(4.0);
    let long = area / deep;
    let faces = tag(tags, "direction").or_else(|| tag(tags, "generator:orientation"));
    let along = faces.and_then(facing).map_or([1.0, 0.0], right_of);
    let across = right_of(along);
    let (face, edge) = if tag(tags, "generator:method") == Some("thermal") {
        ([30, 32, 38, 235], [150, 156, 166, 255])
    } else {
        ([28, 48, 92, 235], [170, 186, 210, 255])
    };
    let mut out = vec![outlined(block([0.0, 0.0], along, long, deep), face, edge)];
    let p = |a: f64, b: f64| add(scale(along, a), scale(across, b));
    let mut cells = |count: usize, at: &dyn Fn(f64) -> Vec<Point>| {
        for k in 1..count {
            out.push(line(
                at(k as f64 / count as f64 - 0.5),
                0.05,
                0.0,
                0.0,
                [190, 205, 230, 140],
                false,
            ));
        }
    };
    cells((long.round() as usize).clamp(1, 80), &|f| {
        vec![p(f * long, -deep / 2.0), p(f * long, deep / 2.0)]
    });
    cells(((deep / 1.7).round() as usize).max(1), &|f| {
        vec![p(-long / 2.0, f * deep), p(long / 2.0, f * deep)]
    });
    out
}

fn mast(d: Point) -> Mark {
    outlined(block([0.0, 0.0], d, 0.7, 0.7), MAST, DARK)
}

/// A node's shapes, or `None` for a node drawn as something else
fn of_node(around: &Around, id: Id) -> Option<Fixture> {
    let store = around.store;
    let node = store.node(id)?;
    let tags = &node.tags;
    if let Some(support) = crate::supports::of_node(store, id, node) {
        return Some(support);
    }
    let marks = if let Some(kind) = tag(tags, "waterway").filter(|w| IN_WATER.contains(w)) {
        in_water(around, id, node, kind)?
    } else if let Some(kind @ ("buffer_stop" | "derail" | "switch" | "stop")) = tag(tags, "railway") {
        on_track(store, id, node, kind)?
    } else if tag(tags, "power") == Some("catenary_mast") {
        vec![mast([0.0, 1.0])]
    } else if is_solar(tags) && store.ways_of(id).is_empty() {
        solar(tags)
    } else if tag(tags, "road_marking").is_some() {
        // (on a road, it is painted with the road)
        let roads = store.ways_of(id).iter().filter_map(|w| store.way(*w));
        if roads.into_iter().any(crate::network::is_lane_road) {
            return None;
        }
        let ahead = tag(tags, "direction").and_then(facing).unwrap_or([0.0, 1.0]);
        let mut out = vec![];
        paint(tags, Spot { at: [0.0, 0.0], ahead }, &mut out);
        out
    } else {
        return None;
    };
    (!marks.is_empty()).then(|| Fixture::of((node.lon, node.lat), marks))
}

/// The masts assumed along an electrified line, with an arm from each out over the track
fn masts(way: &Way, points: &[(f64, f64)]) -> Vec<Fixture> {
    let frame = Frame::new(points[0]);
    let line_m: Vec<Point> = points.iter().map(|p| frame.metres(*p)).collect();
    let beside = crate::features::track_reach(&way.tags) + MAST_BESIDE_M;
    let mut out = vec![];
    let mut next = MAST_EVERY_M / 2.0;
    let mut walked = 0.0;
    for w in line_m.windows(2) {
        let v = sub(w[1], w[0]);
        let l = len(v);
        let Some(d) = unit(v) else { continue };
        while next <= walked + l {
            let foot = add(w[0], scale(d, next - walked));
            let out_by = scale(right_of(d), -beside);
            let arm = vec![[0.0, 0.0], scale(out_by, -1.0)];
            out.push(Fixture::of(
                frame.place(add(foot, out_by)),
                vec![line(arm, 0.12, 0.0, 0.0, ARM, false), mast(d)],
            ));
            next += MAST_EVERY_M;
        }
        walked += l;
    }
    out
}

/// trees mapped one by one in a row stand no further apart than this: nothing is added between them
const MAPPED_APART_M: f64 = 25.0;
/// the most trees drawn in a row, further apart where it is longer
const ROW_TREES: f64 = 2000.0;

/// The pictures along a way that is a row of them (`natural=tree_row`): one at each end and each node between, as the
/// wiki has the way run through the trunks, and as many more as stand crown to crown between those. A node mapped as a
/// tree is drawn as itself
fn row(store: &Store, id: Id, way: &Way) -> Vec<Fixture> {
    let Some((picture, metres)) = crate::values::row(&way.tags) else {
        return vec![];
    };
    let (picture, across) = crate::signs::growing(&way.tags, picture, metres);
    let nodes: Vec<&Node> = way.nodes.iter().filter_map(|n| store.node(*n)).collect();
    let Some(first) = nodes.first() else { return vec![] };
    let frame = Frame::new((first.lon, first.lat));
    let line_m: Vec<Point> = nodes.iter().map(|n| frame.metres((n.lon, n.lat))).collect();
    let mut along = vec![0.0];
    for w in line_m.windows(2) {
        along.push(along[along.len() - 1] + len(sub(w[1], w[0])));
    }
    let total = along[along.len() - 1];
    let apart = across.max(total / ROW_TREES);
    // where a tree stands for sure, how far along, and whether it is mapped itself: nodes closer than trees stand (round
    // a bend) are one tree
    let mut stands: Vec<(f64, bool)> = vec![];
    for (i, (node, at)) in nodes.iter().zip(&along).enumerate() {
        let mapped = crate::values::point(&node.tags).is_some_and(|p| p.ground.is_some() && p.picture == "tree");
        if let Some((last, last_mapped)) = stands.last().copied()
            && at - last < apart * 0.75
        {
            let keeps = mapped || (i == nodes.len() - 1 && !last_mapped);
            if !keeps {
                continue;
            }
            if !last_mapped && stands.len() > 1 {
                stands.pop();
            }
        }
        stands.push((*at, mapped));
    }
    let mut trees: Vec<f64> = stands.iter().filter(|s| !s.1).map(|s| s.0).collect();
    for w in stands.windows(2) {
        let gap = w[1].0 - w[0].0;
        if w[0].1 && w[1].1 && gap <= MAPPED_APART_M {
            continue;
        }
        let spaces = (gap / apart).round();
        let between = (1..spaces as usize).map(|k| w[0].0 + gap * k as f64 / spaces);
        trees.extend(between);
    }
    // (a closed row's last tree is its first)
    if way.nodes.len() > 2 && way.nodes.first() == way.nodes.last() {
        trees.retain(|at| *at < total);
    }
    trees.sort_by(f64::total_cmp);
    let mut segment = 0;
    trees
        .into_iter()
        .map(|at| {
            while segment + 2 < along.len() && along[segment + 1] < at {
                segment += 1;
            }
            let place = match line_m.get(segment + 1) {
                Some(end) => {
                    let (start, long) = (line_m[segment], along[segment + 1] - along[segment]);
                    let part = ((at - along[segment]) / long.max(1e-9)).clamp(0.0, 1.0);
                    add(start, scale(sub(*end, start), part))
                }
                None => line_m[0],
            };
            Fixture::of(
                frame.place(place),
                vec![painted([0.0, 0.0], crate::signs::in_row(picture, across, id))],
            )
        })
        .collect()
}

/// The coping and safety line along a platform's sides that face a track
fn platform_edges(around: &Around, way: &Way, points: &[(f64, f64)]) -> Option<Fixture> {
    let frame = Frame::new(points[0]);
    let line_m: Vec<Point> = points.iter().map(|p| frame.metres(*p)).collect();
    let closed = way.nodes.len() > 3 && way.nodes.first() == way.nodes.last();
    let ring = if closed {
        line_m[..line_m.len() - 1].to_vec()
    } else {
        let half = crate::features::platform_width(&way.tags) / 2.0;
        let mut side = crate::mesh::offset_line(&line_m, -half);
        side.extend(crate::mesh::offset_line(&line_m, half).into_iter().rev());
        side
    };
    // the tracks near enough to matter
    let reach = line_m.iter().map(|p| len(*p)).fold(0.0, f64::max) + 20.0;
    let tracks: Vec<[Point; 2]> = around
        .tracks()
        .iter()
        .flat_map(|t| t.windows(2))
        .map(|w| [frame.metres(w[0]), frame.metres(w[1])])
        .filter(|[a, b]| distance([0.0, 0.0], *a, *b) < reach)
        .collect();
    let area: f64 = (0..ring.len())
        .map(|i| {
            let (a, b) = (ring[i], ring[(i + 1) % ring.len()]);
            a[0] * b[1] - b[0] * a[1]
        })
        .sum();
    let inward = if area > 0.0 { -1.0 } else { 1.0 };
    let mut marks = vec![];
    for i in 0..ring.len() {
        let (a, b) = (ring[i], ring[(i + 1) % ring.len()]);
        let edge = sub(b, a);
        let middle = scale(add(a, b), 0.5);
        let Some(d) = unit(edge).filter(|_| len(edge) >= 1.0) else {
            continue;
        };
        // (along it, not across its end)
        let faces = |t: &[Point; 2]| {
            distance(middle, t[0], t[1]) < FACING_M && unit(sub(t[1], t[0])).is_some_and(|v| dot(v, d).abs() > 0.7)
        };
        if !tracks.iter().any(faces) {
            continue;
        }
        let n = scale(right_of(d), inward);
        let at = |by: f64| vec![add(a, scale(n, by)), add(b, scale(n, by))];
        marks.push(line(at(0.15), 0.3, 0.0, 0.0, [244, 244, 240, 255], false));
        marks.push(line(at(0.9), 0.15, 0.0, 0.0, [245, 196, 0, 255], false));
    }
    (!marks.is_empty()).then(|| Fixture::of(points[0], marks))
}

/// How far a point is from a segment
fn distance(p: Point, a: Point, b: Point) -> f64 {
    let ab = sub(b, a);
    let t = (dot(sub(p, a), ab) / dot(ab, ab).max(1e-9)).clamp(0.0, 1.0);
    len(sub(p, add(a, scale(ab, t))))
}

/// A turntable's pit with its bridge and rails, or a traverser's pit
fn pit(kind: &str, points: &[(f64, f64)]) -> Option<Fixture> {
    if points.len() < 4 || points.first() != points.last() {
        return None;
    }
    let frame = Frame::new(points[0]);
    let ring: Vec<Point> = points[..points.len() - 1].iter().map(|p| frame.metres(*p)).collect();
    let mut marks = vec![outlined(ring.clone(), PIT, PIT_EDGE)];
    if kind == "turntable" {
        let middle = scale(ring.iter().fold([0.0, 0.0], |m, p| add(m, *p)), 1.0 / ring.len() as f64);
        let radius = ring.iter().map(|p| len(sub(*p, middle))).fold(0.0, f64::max);
        let d = unit(sub(ring[0], middle))?;
        marks.push(fill(block(middle, d, radius * 2.0, 3.0), [96, 92, 88, 255]));
        for side in [-0.72, 0.72] {
            let o = add(middle, scale(right_of(d), side));
            let rail = vec![add(o, scale(d, radius)), sub(o, scale(d, radius))];
            marks.push(line(rail, 0.1, 0.0, 0.0, [214, 219, 226, 255], false));
        }
    }
    Some(Fixture::of(points[0], marks))
}

fn of_way(around: &Around, id: Id) -> Vec<Fixture> {
    let Some(way) = around.store.way(id) else {
        return vec![];
    };
    let tags = &way.tags;
    let trees = row(around.store, id, way);
    if !trees.is_empty() {
        return trees;
    }
    let wired = crate::features::has_wire(tags);
    let pit_kind = tag(tags, "railway").filter(|r| matches!(*r, "turntable" | "traverser"));
    let platform = crate::features::is_platform(tags);
    let network = crate::supports::is_way(tags);
    if !wired && pit_kind.is_none() && !platform && !network {
        return vec![];
    }
    let points = line_of(around.store, way);
    if points.len() < 2 {
        return vec![];
    }
    if network {
        return crate::supports::of_way(tags, &points);
    }
    if wired {
        return if around.masts() { vec![] } else { masts(way, &points) };
    }
    match pit_kind {
        Some(kind) => pit(kind, &points),
        None => platform_edges(around, way, &points),
    }
    .into_iter()
    .collect()
}

/// Whose fixtures: a node's or a way's (their ids overlap)
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
enum Owner {
    Node(Id),
    Way(Id),
}

/// Every fixture, by the node or way it is drawn from, filed under its own tile
#[derive(Debug, Default)]
pub struct FixtureTiles {
    of: HashMap<Owner, Vec<(TileKey, Fixture)>>,
    by_tile: HashMap<TileKey, HashSet<Owner>>,
    /// whether overhead line masts were mapped at the last update
    masts: bool,
    /// the networks the Layers pane hides
    pub hidden: crate::utilities::Hidden,
}

impl FixtureTiles {
    /// Reads the nodes and ways a batch changed again (`nodes` with those of the ways); returns the tiles that changed
    pub fn update(&mut self, store: &Store, ways: &[Id], nodes: &[Id]) -> Vec<TileKey> {
        let around = Around::new(store);
        let mut changed = vec![];
        let hidden = self.hidden;
        for id in nodes {
            let shown = store.node(*id).is_some_and(|n| !hidden.hides(&n.tags, *id));
            let made = if shown { of_node(&around, *id) } else { None };
            self.file(Owner::Node(*id), made.into_iter().collect(), &mut changed);
        }
        let mut again: Vec<Id> = ways.to_vec();
        // a mast mapped, or the last one gone, says whether the electrified lines' are assumed; a track changed, which
        // sides of the platforms face one
        let mast = nodes.iter().any(|n| {
            let mapped = store
                .node(*n)
                .is_some_and(|n| tag(&n.tags, "power") == Some("catenary_mast"));
            mapped != self.masts
        }) && around.masts() != self.masts;
        if mast {
            self.masts = around.masts();
        }
        let track = ways
            .iter()
            .any(|w| store.way(*w).is_none_or(|w| crate::features::is_track(&w.tags)));
        if mast || track {
            again.extend(store.ways().filter_map(|(id, w)| {
                let wanted =
                    (mast && crate::features::has_wire(&w.tags)) || (track && crate::features::is_platform(&w.tags));
                wanted.then_some(id)
            }));
            again.sort_unstable();
            again.dedup();
        }
        for id in again {
            let shown = store.way(id).is_some_and(|w| !hidden.hides(&w.tags, id));
            let made = if shown { of_way(&around, id) } else { vec![] };
            self.file(Owner::Way(id), made, &mut changed);
        }
        changed.sort_unstable();
        changed.dedup();
        changed
    }

    fn file(&mut self, owner: Owner, fixtures: Vec<Fixture>, changed: &mut Vec<TileKey>) {
        if fixtures.is_empty() && !self.of.contains_key(&owner) {
            return;
        }
        let filed: Vec<(TileKey, Fixture)> = fixtures.into_iter().map(|f| (tile_of(f.at.0, f.at.1), f)).collect();
        if self.of.get(&owner) == Some(&filed) {
            return;
        }
        for (tile, _) in self.of.remove(&owner).unwrap_or_default() {
            changed.push(tile);
            if let Some(owners) = self.by_tile.get_mut(&tile) {
                owners.remove(&owner);
                if owners.is_empty() {
                    self.by_tile.remove(&tile);
                }
            }
        }
        for (tile, _) in &filed {
            changed.push(*tile);
            self.by_tile.entry(*tile).or_default().insert(owner);
        }
        if !filed.is_empty() {
            self.of.insert(owner, filed);
        }
    }

    pub fn clear(&mut self) {
        *self = Self {
            hidden: self.hidden,
            ..Self::default()
        };
    }

    /// Every tile with a fixture
    pub fn tiles(&self) -> Vec<TileKey> {
        self.by_tile.keys().copied().collect()
    }

    /// The fixtures filed under a tile, always in the same order
    pub fn in_tile(&self, key: TileKey) -> Vec<&Fixture> {
        let mut owners: Vec<&Owner> = self.by_tile.get(&key).into_iter().flatten().collect();
        owners.sort_unstable_by_key(|o| match o {
            Owner::Way(id) => (0, *id),
            Owner::Node(id) => (1, *id),
        });
        owners
            .into_iter()
            .filter_map(|o| self.of.get(o))
            .flatten()
            .filter(|(tile, _)| *tile == key)
            .map(|(_, f)| f)
            .collect()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const M: f64 = 1.0 / 111_319.49;

    fn tags(pairs: &[(&str, &str)]) -> Tags {
        pairs.iter().map(|(k, v)| ((*k).to_owned(), (*v).to_owned())).collect()
    }

    /// A line 200 m north from the equator with a node half way
    fn line_with(way: &[(&str, &str)], node: &[(&str, &str)]) -> Store {
        let mut store = Store::new();
        for (id, y) in [(1, 0.0), (2, 100.0), (3, 200.0)] {
            store.set_node(
                id,
                Node {
                    lon: 0.0,
                    lat: y * M,
                    tags: if id == 2 { tags(node) } else { tags(&[]) },
                },
            );
        }
        store.set_way(
            1,
            Way {
                nodes: vec![1, 2, 3],
                tags: tags(way),
            },
        );
        store
    }

    fn drawn(store: &Store) -> Vec<Fixture> {
        let mut tiles = FixtureTiles::default();
        let changed = tiles.update(store, &[1], &[1, 2, 3]);
        changed.iter().flat_map(|t| tiles.in_tile(*t)).cloned().collect()
    }

    #[test]
    fn a_weir_reaches_the_banks_with_white_water_below_it() {
        let river = [("waterway", "river"), ("width", "20")];
        let f = drawn(&line_with(&river, &[("waterway", "weir")]));
        assert_eq!(f.len(), 1);
        // the sill, last, 0.3 m into each bank; the white water downstream (north) of it
        let across = |m: &Mark| m.points.iter().map(|p| p[0]).fold(0.0, f64::max);
        assert!((across(f[0].marks.last().unwrap()) - 10.3).abs() < 0.01);
        assert!(f[0].marks[0].points.iter().all(|p| p[1] > 0.0));
        // on no watercourse there is nothing to lay it across
        assert!(drawn(&line_with(&[("highway", "path")], &[("waterway", "weir")])).is_empty());
    }

    /// how far north each of a line's trees stands, and the words of the first
    fn trees(store: &Store) -> (Vec<i64>, String) {
        let found = drawn(store);
        let words = |f: &Fixture| f.marks[0].sign.as_ref().unwrap().label.text.clone();
        let mut at: Vec<i64> = found.iter().map(|f| (f.at.1 / M).round() as i64).collect();
        at.sort_unstable();
        (at, found.first().map(words).unwrap_or_default())
    }

    #[test]
    fn a_row_of_trees_is_the_tree_drawn_alone_again_and_again() {
        let row = [("natural", "tree_row"), ("diameter_crown", "20")];
        let (at, words) = trees(&line_with(&row, &[]));
        assert_eq!(at, [0, 20, 40, 60, 80, 100, 120, 140, 160, 180, 200]);
        assert_eq!(words, "tree|20|\u{1f}w1");
        // six metres across where the crown isn't measured, its leaves as tagged
        let (at, words) = trees(&line_with(
            &[("natural", "tree_row"), ("leaf_type", "needleleaved")],
            &[],
        ));
        assert_eq!((at.len(), words.as_str()), (35, "conifer|6|\u{1f}w1"));
        // a node mapped as a tree is drawn as itself, and no tree of the row stands on it
        let (at, _) = trees(&line_with(&row, &[("natural", "tree")]));
        assert_eq!(at, [0, 20, 40, 60, 80, 120, 140, 160, 180, 200]);
    }

    #[test]
    fn trees_mapped_one_by_one_in_a_row_are_left_as_they_are() {
        let mut store = line_with(&[("natural", "tree_row")], &[("natural", "tree")]);
        for (id, y) in [(1, 80.0), (3, 120.0)] {
            let tree = tags(&[("natural", "tree")]);
            store.set_node(
                id,
                Node {
                    lon: 0.0,
                    lat: y * M,
                    tags: tree,
                },
            );
        }
        assert!(drawn(&store).is_empty());
    }

    #[test]
    fn a_row_of_trees_round_a_field_closes_without_doubling_a_tree() {
        let mut store = line_with(&[], &[]);
        store.set_node(
            4,
            Node {
                lon: 100.0 * M,
                lat: 100.0 * M,
                tags: tags(&[]),
            },
        );
        store.set_way(
            1,
            Way {
                nodes: vec![1, 2, 4, 1],
                tags: tags(&[("natural", "tree_row"), ("diameter_crown", "20")]),
            },
        );
        // 100 m, 100 m and 141 m round
        assert_eq!(trees(&store).0.len(), 17);
    }

    #[test]
    fn masts_are_assumed_until_one_is_mapped() {
        let wired = [("railway", "rail"), ("electrified", "contact_line")];
        let mut store = line_with(&wired, &[]);
        assert_eq!(drawn(&store).len(), 3);
        let mut tiles = FixtureTiles::default();
        tiles.update(&store, &[1], &[1, 2, 3]);
        store.set_node(
            9,
            Node {
                lon: 5.0 * M,
                lat: 50.0 * M,
                tags: tags(&[("power", "catenary_mast")]),
            },
        );
        tiles.update(&store, &[], &[9]);
        let left: usize = tiles.tiles().iter().map(|t| tiles.in_tile(*t).len()).sum();
        assert_eq!(left, 1);
    }

    #[test]
    fn a_platform_has_an_edge_only_beside_its_track() {
        let mut store = line_with(&[("railway", "rail")], &[]);
        for (id, x) in [(11, 3.5), (12, 3.5)] {
            store.set_node(
                id,
                Node {
                    lon: x * M,
                    lat: if id == 11 { 50.0 * M } else { 150.0 * M },
                    tags: tags(&[]),
                },
            );
        }
        let platform = Way {
            nodes: vec![11, 12],
            tags: tags(&[("railway", "platform")]),
        };
        store.set_way(2, platform);
        let mut tiles = FixtureTiles::default();
        tiles.update(&store, &[1, 2], &[]);
        let all: Vec<Fixture> = tiles.tiles().iter().flat_map(|t| tiles.in_tile(*t)).cloned().collect();
        // its coping and safety line, on the west side alone
        assert_eq!(all.len(), 1);
        assert_eq!(all[0].marks.len(), 2);
        assert!(all[0].marks[0].points.iter().all(|p| p[0] < 0.0));
    }

    #[test]
    fn words_off_the_road_are_painted_the_way_they_face() {
        let mut store = Store::new();
        let text = tags(&[("road_marking", "text"), ("inscription", "Slow"), ("direction", "E")]);
        store.set_node(
            1,
            Node {
                lon: 0.0,
                lat: 0.0,
                tags: text.clone(),
            },
        );
        let f = drawn(&store);
        assert_eq!(f.len(), 1);
        let word = f[0].marks[0].sign.as_ref().unwrap();
        assert!(word.label.text.starts_with("write:Slow"), "{}", word.label.text);
        assert!((word.facing.unwrap().to_degrees() - 90.0).abs() < 1e-6);
        assert!(draws_node(&text, &[]));
    }
}
