//! Crossings and traffic calming on a road's nodes (plan step 5b), as `modules/lanes/geometry/street.ts` draws them,
//! laid out across the road as the engine draws it:
//!
//! - **Crossings** (`highway=crossing`, `crossing=*`, or where a `footway|cycleway|path=crossing` way meets the road,
//!   whose crossing tags count where the node has none, as the wiki puts them): a darker band across the road, its
//!   marks by `crossing:markings` (zebra, double, paired, bicolour, lines, paired lines, ladder, skewed and paired
//!   ladders, dashes, dots, surface, pictograms; several with `;`) or the older `crossing=*` values, a refuge island
//!   (`crossing:island=yes`) and tactile paving at each kerb (`tactile_paving`, red at signals, buff elsewhere). With
//!   nothing tagged, a crossing with signals has lines, or the region's mark ([`Paint::signal_crossing`], the UK's
//!   studs). In a region with a controlled area ([`Paint::crossing_zigzags`]: the UK's), zigzags along the kerbs and
//!   the centre line on each approach, a give way line before a zebra (a stop line before signals) unless one is
//!   mapped near, and Belisha beacons at a zebra.
//! - **Traffic calming** (`traffic_calming=*`, a `;` list, across the lanes `direction` says or all): humps, tables,
//!   painted tables, bumps, mini bumps, rumble strips, cushions, dips, islands, chokers, chicanes, choked forms, ramps,
//!   painted markings, flexible delineators, and a hatched band for anything else.
//! - **Barriers** (`barrier=*` on a road's node): a cattle grid's bars, a row of posts (bollards, blocks, planters…)
//!   or a bar across the road (gates, chains, booms…); its plate names it (`values.yaml`).
//! - **Lines away from junctions**: a stop, give way or signals line for the traffic a node stops, further from the
//!   road's ends than a junction looks for one of its own, and an advanced stop line (`cycleway=asl`).
//!
//! A crossing is drawn square across the road at its node; a crossing way at an angle is not followed yet.

use crate::fit::{Section, SectionLines};
use crate::junctions::{CONTROL_REACH_M, Control};
use crate::limits;
use crate::paint::{Stroke, before_kerb, control_strokes};
use crate::reference::{Point, add, dot, len, scale, sub};
use crate::regions::tag;
use crate::signs::{self, Sign};
use crate::store::{Id, Store, Tags};
use crate::symbols::{Pictogram, Spot, pictogram};
use crate::tags::profile::{Dash, Paint, Profile};

/// One shape of a crossing or of traffic calming, in the road's metres: filled, outlined, or both
#[derive(Clone, Debug, PartialEq)]
pub struct Mark {
    pub points: Vec<Point>,
    pub fill: Option<[u8; 4]>,
    pub line: Option<Stroke>,
    /// whether its outline closes on itself
    pub closed: bool,
    /// words, a symbol or a limit painted at its first point (the label layer draws them)
    pub sign: Option<crate::signs::Sign>,
}

const WHITE: [u8; 4] = [255, 255, 255, 230];
/// today's colours (css-lanes/25_street.css)
const CROSSING_BAND: [u8; 4] = [30, 32, 36, 90];
const ISLAND: [u8; 4] = [190, 190, 185, 242];
const TACTILE_RED: [u8; 4] = [200, 70, 60, 217];
const TACTILE_BUFF: [u8; 4] = [222, 196, 140, 242];
const AMBER: [u8; 4] = [255, 170, 0, 255];
const GANTRY: [u8; 4] = [120, 124, 132, 230];
const BARRIER_RED: [u8; 4] = [210, 30, 40, 245];
const BARRIER_WHITE: [u8; 4] = [250, 250, 250, 245];
/// a level crossing's barriers stand this far either side of its node, along the road
const BARRIER_M: f64 = 4.0;
/// tracks crossing the road this close together are one crossing: its barriers stand either side of them all
const TRACKS_M: f64 = 12.0;
/// a whistle board stands this far before its crossing
const WHISTLE_M: f64 = 40.0;
/// water across the road at a ford
const FORD: [u8; 4] = [70, 150, 230, 115];
const GATE: [u8; 4] = [250, 250, 250, 245];
const GATE_EDGE: [u8; 4] = [90, 94, 102, 255];

/// The road across one of its nodes: where it is, which way the road runs and its right, the lane edges across it
/// (left to right looking along the road), each lane's way of travel along the road, and the kerbs
#[derive(Clone)]
pub(crate) struct Cross {
    /// how far along the road a point moves for each metre across it: a crossing drawn at the angle its path
    /// crosses the road (0 square across)
    pub(crate) shear: f64,
    pub(crate) at: Point,
    pub(crate) dir: Point,
    pub(crate) normal: Point,
    pub(crate) edges: Vec<f64>,
    /// `Some(true)` a lane carrying traffic along the road, `Some(false)` against it, `None` both ways
    pub(crate) with: Vec<Option<bool>>,
    pub(crate) kerbs: [f64; 2],
    /// the way's direction along the road
    pub(crate) way_forward: bool,
    pub(crate) keep_left: bool,
}

impl Cross {
    fn p(&self, along: f64, across: f64) -> Point {
        add(
            self.at,
            add(scale(self.dir, along + across * self.shear), scale(self.normal, across)),
        )
    }

    fn left(&self) -> f64 {
        self.edges[0]
    }

    fn right(&self) -> f64 {
        self.edges[self.edges.len() - 1]
    }

    /// A rectangle along the road from `a` to `b` and across from `l` to `r`
    fn band(&self, a: f64, b: f64, l: f64, r: f64) -> Vec<Point> {
        vec![self.p(a, l), self.p(b, l), self.p(b, r), self.p(a, r)]
    }

    /// The lane edges of the lanes running one way along the road
    fn range(&self, along: bool) -> Option<(f64, f64)> {
        let lanes: Vec<usize> = (0..self.with.len()).filter(|&k| self.with[k] == Some(along)).collect();
        Some((self.edges[*lanes.first()?], self.edges[*lanes.last()? + 1]))
    }

    /// Between the two directions, or the middle
    fn centre(&self) -> f64 {
        match (self.range(true), self.range(false)) {
            (Some(f), Some(b)) => {
                // keeping left, traffic along the road is on its left
                if self.keep_left {
                    (f.1 + b.0) / 2.0
                } else {
                    (b.1 + f.0) / 2.0
                }
            }
            _ => (self.left() + self.right()) / 2.0,
        }
    }

    /// `direction=forward|backward` on the way as a direction along the road
    fn along(&self, value: Option<&str>) -> Option<bool> {
        match value {
            Some("forward") => Some(self.way_forward),
            Some("backward") => Some(!self.way_forward),
            _ => None,
        }
    }
}

/// The road across node `i` of its nodes, from the section holding it as laid out
pub(crate) fn cross(section: &Section, lines: &SectionLines, node: Point, keep_left: bool) -> Option<Cross> {
    let centre = &lines.centre;
    if centre.len() < 2 {
        return None;
    }
    // the node on the centre line: its segment (every line is sampled at the same indices) and how far along it
    let (j, t) = (0..centre.len() - 1)
        .map(|j| {
            let (a, b) = (centre[j], centre[j + 1]);
            let d = sub(b, a);
            let l2 = dot(d, d);
            let t = if l2 > 1e-12 {
                (dot(sub(node, a), d) / l2).clamp(0.0, 1.0)
            } else {
                0.0
            };
            (j, t, len(sub(add(a, scale(d, t)), node)))
        })
        .min_by(|a, b| a.2.partial_cmp(&b.2).unwrap_or(std::cmp::Ordering::Equal))
        .map(|(j, t, _)| (j, t))?;
    let lerp = |line: &[Point]| -> Option<Point> {
        let (a, b) = (*line.get(j)?, *line.get(j + 1)?);
        Some(add(a, scale(sub(b, a), t)))
    };
    let d = sub(centre[j + 1], centre[j]);
    let l = len(d);
    if l < 1e-9 {
        return None;
    }
    let dir = [d[0] / l, d[1] / l];
    let normal = [dir[1], -dir[0]];
    let at = lerp(centre)?;
    let off = |line: &[Point]| lerp(line).map(|p| dot(sub(p, at), normal));
    let edges: Vec<f64> = lines.edges.iter().filter_map(|e| off(e)).collect();
    if edges.len() < 2 {
        return None;
    }
    let strips = section.road_strips();
    let kerb = |side: usize, edge: f64| {
        let k = strips[side].iter().take_while(|s| before_kerb(s)).count();
        if k == 0 {
            edge
        } else {
            lines.sides[side].get(k - 1).and_then(|l| off(l)).unwrap_or(edge)
        }
    };
    let kerbs = [kerb(0, edges[0]), kerb(1, edges[edges.len() - 1])];
    Some(Cross {
        shear: 0.0,
        at,
        dir,
        normal,
        with: (0..edges.len() - 1).map(|k| section.with_road(k)).collect(),
        edges,
        kerbs,
        way_forward: !section.reversed,
        keep_left,
    })
}

/// Where a sign on the road stands: beyond the kerb on the near side of the traffic it faces (`direction=forward|
/// backward`, or the bearing it faces), or of the traffic along the road where that isn't tagged
fn sign_place(c: &Cross, tags: &Tags) -> Point {
    beside(c, sign_travel(c, tags).unwrap_or(true), 0.0)
}

/// Whether the traffic a sign faces travels along the road, from its `direction=*`
fn sign_travel(c: &Cross, tags: &Tags) -> Option<bool> {
    let facing = tag(tags, "direction").or_else(|| tag(tags, "traffic_sign:direction"));
    c.along(facing).or_else(|| {
        let bearing: f64 = facing?.trim().parse().ok()?;
        // the traffic reading it travels the other way from where it faces (x east, y north)
        let r = bearing.to_radians();
        Some(-(r.sin() * c.dir[0] + r.cos() * c.dir[1]) > 0.0)
    })
}

/// The way a sign for the traffic along the road (`along`) or against it faces, in radians clockwise from north: the
/// way that traffic comes from
fn toward(c: &Cross, along: bool) -> f64 {
    let k = if along { -1.0 } else { 1.0 };
    (c.dir[0] * k).atan2(c.dir[1] * k)
}

/// Beyond the kerb on the near side of the traffic along the road (`along`) or against it, `ahead` metres on
fn beside(c: &Cross, along: bool, ahead: f64) -> Point {
    // keeping left, the traffic along the road is on its left
    let left = along == c.keep_left;
    if left {
        c.p(ahead, c.kerbs[0] - 1.5)
    } else {
        c.p(ahead, c.kerbs[1] + 1.5)
    }
}

/// A sign where each stretch with limits starts (plan step 5d): at a section's start for the traffic along the road,
/// at its end for the traffic against it, when the limits differ from the section before (or after); one sign per
/// limit, a few metres apart, showing the value as tagged
pub fn limit_signs(
    store: &Store,
    points: &[Point],
    sections: &[Section],
    lines: &[SectionLines],
    signs: &mut Vec<(Point, Sign)>,
) {
    let way_tags = |k: usize| store.way(sections[k].way).map(|w| &w.tags);
    // the limits on section k for traffic along the road (or against it), and whether that traffic exists
    let on = |k: usize, along: bool| -> Vec<limits::Limit> {
        let Some(tags) = way_tags(k) else { return vec![] };
        let forward = along != sections[k].reversed;
        let oneway = tag(tags, "oneway");
        if (forward && oneway == Some("-1")) || (!forward && oneway == Some("yes")) {
            return vec![];
        }
        if !limits::has_limits(tags) {
            return vec![];
        }
        // (a lane's own limit is on its lane's label, not a sign at the roadside)
        limits::limits(tags, forward).into_iter().filter(|l| !l.lanes).collect()
    };
    for k in 0..sections.len() {
        let section = &sections[k];
        let keep_left = store.drive_side(section.way) == crate::tags::lanes::DriveSide::Left;
        for along in [true, false] {
            let here = on(k, along);
            let before = if along {
                k.checked_sub(1).map(|j| on(j, along))
            } else {
                (k + 1 < sections.len()).then(|| on(k + 1, along))
            };
            if here.is_empty() || before.as_ref() == Some(&here) {
                continue;
            }
            let i = if along { section.from } else { section.to };
            let Some(c) = points.get(i).and_then(|p| cross(section, &lines[k], *p, keep_left)) else {
                continue;
            };
            for (n, limit) in here.iter().enumerate() {
                let ahead = (n as f64 * 2.5 + 1.0) * if along { 1.0 } else { -1.0 };
                let face = signs::limit_sign(&limit.key(), &limits::sign_text(limit)).facing(Some(toward(&c, along)));
                signs.push((beside(&c, along, ahead), face));
            }
        }
    }
}

pub(crate) fn fill(points: Vec<Point>, colour: [u8; 4]) -> Mark {
    Mark {
        points,
        fill: Some(colour),
        line: None,
        closed: true,
        sign: None,
    }
}

/// A line, its width, marks and gaps in metres, or where negative in pixels ([`Dash::px`])
pub(crate) fn line(points: Vec<Point>, width: f64, mark: f64, gap: f64, colour: [u8; 4], closed: bool) -> Mark {
    Mark {
        points,
        fill: None,
        line: Some(Stroke {
            offset: 0.0,
            dash: Dash { width, mark, gap },
            colour,
        }),
        closed,
        sign: None,
    }
}

/// Words, a symbol or a limit painted on the road
pub(crate) fn painted(at: Point, sign: crate::signs::Sign) -> Mark {
    Mark {
        points: vec![at],
        fill: None,
        line: None,
        closed: false,
        sign: Some(sign),
    }
}

pub(crate) fn outlined(points: Vec<Point>, colour: [u8; 4], edge: [u8; 4]) -> Mark {
    Mark {
        line: Some(Stroke {
            offset: 0.0,
            dash: Dash::px(1.0, 0.0, 0.0),
            colour: edge,
        }),
        ..fill(points, colour)
    }
}

/// A crossing's tags: the node's, else those of a crossing way through it (its crossing keys)
fn crossing_tags(store: &Store, node: Id, own: &Tags) -> Option<Tags> {
    let is_crossing = |t: &Tags| tag(t, "highway") == Some("crossing") || tag(t, "crossing").is_some_and(|c| c != "no");
    let path = store.ways_of(node).iter().filter_map(|w| store.way(*w)).find(|w| {
        ["footway", "cycleway", "path"]
            .iter()
            .any(|k| tag(&w.tags, k) == Some("crossing"))
    });
    // (`crossing=uncontrolled` on a level crossing says how its trains are guarded against)
    let level = tag(own, "railway") == Some("level_crossing") && tag(own, "highway") != Some("crossing");
    if (level || !is_crossing(own)) && path.is_none() {
        return None;
    }
    let mut tags = own.clone();
    if let Some(p) = path {
        for (k, v) in &p.tags {
            let crossing_key = ["crossing", "crossing_ref", "tactile_paving", "segregated"]
                .iter()
                .any(|c| k == c || k.starts_with(&format!("{c}:")));
            if crossing_key && tag(&tags, k).is_none() {
                tags.push((k.clone(), v.clone()));
            }
        }
    }
    Some(tags)
}

/// A level crossing's equipment (wiki: Tag:railway=level_crossing), as today's `levelCrossingOf` reads it
#[derive(Clone, Copy, Debug, PartialEq)]
struct LevelCrossing {
    barrier: Barrier,
    lights: bool,
    /// worked by its users: gates they open, and miniature red and green lights
    user: bool,
    saltire: bool,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Barrier {
    None,
    Half,
    Full,
    Gates,
}

fn level_crossing_of(tags: &Tags) -> LevelCrossing {
    let informal = tag(tags, "crossing") == Some("informal");
    let open = tag(tags, "crossing") == Some("uncontrolled");
    let barrier = match tag(tags, "crossing:barrier") {
        _ if informal || open => Barrier::None,
        Some("half") => Barrier::Half,
        Some("full" | "double_half" | "yes") => Barrier::Full,
        Some("gate" | "gates") => Barrier::Gates,
        _ => Barrier::None,
    };
    let user = tag(tags, "crossing:activation") == Some("user");
    // lights where tagged, at signals, and with barriers that lower themselves (not at a user worked crossing)
    let light = tag(tags, "crossing:light");
    let automatic = !user && matches!(barrier, Barrier::Half | Barrier::Full);
    let signals = tag(tags, "crossing") == Some("traffic_signals");
    let lights = !informal && light != Some("no") && (light == Some("yes") || signals || automatic);
    let saltire = tag(tags, "crossing:saltire");
    LevelCrossing {
        barrier,
        lights,
        user,
        saltire: !informal
            && saltire != Some("no")
            && (saltire == Some("yes") || (barrier == Barrier::None && !user && (lights || open))),
    }
}

/// The colour of a level crossing's panels, by `crossing:surface` (wiki: Key:crossing:surface), dark rubber untagged
fn deck_colour(surface: Option<&str>) -> [u8; 4] {
    let [r, g, b] = match surface {
        Some("wood") => [122, 90, 58],
        Some("concrete" | "concrete:plates" | "concrete:lanes") => [163, 166, 168],
        Some("asphalt" | "paved") => [60, 63, 68],
        Some("sett" | "paving_stones" | "cobblestone" | "unhewn_cobblestone") => [130, 126, 120],
        Some("unpaved" | "gravel" | "fine_gravel" | "compacted" | "ground" | "dirt" | "grass") => [156, 143, 120],
        Some("metal") => [111, 119, 128],
        _ => [70, 72, 76],
    };
    [r, g, b, 255]
}

/// The track through a level crossing's node (not one in a street), and how much further along it the road's middle is
/// for each metre across: `None` where the two nearly run together
fn track_at(store: &Store, node: Id, c: &Cross) -> Option<(Id, f64)> {
    let track = store.ways_of(node).iter().copied().find(|w| {
        store.way(*w).is_some_and(|w| {
            let kind = tag(&w.tags, "railway");
            matches!(
                kind,
                Some("rail" | "light_rail" | "subway" | "narrow_gauge" | "preserved" | "miniature")
            )
        })
    })?;
    let shear = way_shear(store, node, c, &store.way(track)?.nodes)?;
    (shear.abs() < 2.5).then_some((track, shear))
}

/// A level crossing: its panels with the rails over them, its barriers or gates [`BARRIER_M`] either side of the track,
/// the line traffic stops (or gives way) at, and the lights or saltire at the kerb beside it. `outer` says on which
/// sides (before and after along the road) no other track crosses close by: the equipment stands beyond the last one.
fn level_crossing(
    store: &Store,
    node: Id,
    c: &Cross,
    outer: [bool; 2],
    paint: Option<&Paint>,
    out: &mut Vec<Mark>,
    signs: &mut Vec<(Point, Sign)>,
) {
    let Some(tags) = store.node(node).map(|n| &n.tags) else {
        return;
    };
    let kerbs = c.kerbs;
    if let Some((track, shear)) = track_at(store, node, c) {
        let gauge = store
            .way(track)
            .and_then(|w| tag(&w.tags, "gauge")?.parse::<f64>().ok())
            .filter(|g| (200.0..=3000.0).contains(g))
            .map_or(1.435, |g| g / 1000.0);
        let on = Cross { shear, ..c.clone() };
        // (along the road, a metre across the track is this much)
        let k = (1.0 + shear * shear).sqrt();
        if tag(tags, "crossing") != Some("informal") {
            let half = (gauge / 2.0 + 0.6) * k;
            out.push(fill(
                on.band(-half, half, kerbs[0], kerbs[1]),
                deck_colour(tag(tags, "crossing:surface")),
            ));
        }
        for side in [-1.0, 1.0] {
            let at = side * gauge / 2.0 * k;
            let ends = vec![on.p(at, kerbs[0]), on.p(at, kerbs[1])];
            out.push(line(ends, 0.08, 0.0, 0.0, [205, 210, 218, 255], false));
        }
        if matches!(tag(tags, "crossing:whistle"), Some("yes" | "optional" | "wayside")) {
            whistle_boards(store, node, track, c, gauge, signs);
        }
    }
    let crossing = level_crossing_of(tags);
    for (along, _) in [(true, outer[0]), (false, outer[1])].into_iter().filter(|(_, o)| *o) {
        // the traffic along the road meets the track from behind it
        let back = if along { -1.0 } else { 1.0 };
        let at = back * BARRIER_M;
        let coming = c.range(along);
        // a boom in metre lengths of red and white
        let mut boom = |l: f64, r: f64| {
            let steps = ((r - l).abs().ceil() as usize).max(1);
            let each = (r - l) / steps as f64;
            for k in 0..steps {
                let from = l + k as f64 * each;
                let colour = if k % 2 == 0 { BARRIER_RED } else { BARRIER_WHITE };
                out.push(fill(c.band(at - 0.15, at + 0.15, from, from + each), colour));
            }
        };
        match crossing.barrier {
            Barrier::None => {}
            Barrier::Full => boom(kerbs[0], kerbs[1]),
            Barrier::Half => {
                let (l, r) = coming.unwrap_or((c.left(), c.right()));
                boom(l, r);
            }
            Barrier::Gates if crossing.user => {
                // one gate, hung at the near kerb, braced corner to corner, and the quarter circle it swings through
                let near = along == c.keep_left;
                let (hung, shut) = if near {
                    (kerbs[0], kerbs[1])
                } else {
                    (kerbs[1], kerbs[0])
                };
                out.push(outlined(
                    c.band(at - 0.15, at + 0.15, kerbs[0], kerbs[1]),
                    GATE,
                    GATE_EDGE,
                ));
                let brace = vec![c.p(at - back * 0.15, hung), c.p(at + back * 0.15, shut)];
                out.push(line(brace, 0.08, 0.0, 0.0, GATE_EDGE, false));
                let swing = (0..=12)
                    .map(|k| {
                        let a = f64::from(k) * 7.5_f64.to_radians();
                        let across = shut - hung;
                        c.p(at + back * a.sin() * across.abs(), hung + a.cos() * across)
                    })
                    .collect();
                out.push(line(swing, 0.08, 0.4, 0.4, [235, 235, 235, 170], false));
            }
            Barrier::Gates => {
                // a pair meeting in the middle, each with its red target
                let middle = (kerbs[0] + kerbs[1]) / 2.0;
                for (l, r) in [(kerbs[0], middle - 0.1), (middle + 0.1, kerbs[1])] {
                    out.push(outlined(c.band(at - 0.13, at + 0.13, l, r), GATE, GATE_EDGE));
                    let m = c.p(at, (l + r) / 2.0);
                    let disc = (0..12)
                        .map(|k| {
                            let (s, c) = (f64::from(k) * 30.0).to_radians().sin_cos();
                            [m[0] + 0.35 * c, m[1] + 0.35 * s]
                        })
                        .collect();
                    out.push(fill(disc, BARRIER_RED));
                }
            }
        }
        // the line before it: a stop line at barriers and lights, give way at an open crossing with its saltire
        if let Some((l, r)) = coming {
            let at = at + back * 1.8;
            if crossing.barrier != Barrier::None || crossing.lights {
                let width = paint.map(|p| p.stop.width).filter(|w| *w > 0.0).unwrap_or(0.3);
                out.push(line(vec![c.p(at, l), c.p(at, r)], width, 0.0, 0.0, WHITE, false));
            } else if crossing.saltire
                && let Some(p) = paint.filter(|p| p.give_way.width > 0.0)
            {
                let Dash { width, mark, gap } = p.give_way;
                for i in 0..p.give_way_lines {
                    let at = at + back * f64::from(i) * (width + p.give_way_spacing);
                    out.push(line(vec![c.p(at, l), c.p(at, r)], width, mark, gap, WHITE, false));
                }
            }
        }
        let place = beside(c, along, at + back * 1.5);
        let facing = Some(toward(c, along));
        if crossing.lights && crossing.user {
            signs.push((place, signs::miniature_lights().facing(facing)));
        } else if crossing.lights {
            signs.push((place, signs::level_crossing_lights().facing(facing)));
        } else if crossing.saltire {
            signs.push((place, signs::saltire().facing(facing)));
        }
    }
}

/// Whistle boards 40 m before a crossing where trains sound their horn (`crossing:whistle`), each way along the track
/// on the side the region drives on, as signs beside its road
fn whistle_boards(store: &Store, node: Id, track: Id, c: &Cross, gauge: f64, signs: &mut Vec<(Point, Sign)>) {
    let (Some(at), Some(way)) = (store.node(node), store.way(track)) else {
        return;
    };
    let Some(i) = way.nodes.iter().position(|n| *n == node) else {
        return;
    };
    let north = crate::geo::EARTH_RADIUS_M.to_radians();
    let east = north * at.lat.to_radians().cos();
    let points: Vec<Point> = way
        .nodes
        .iter()
        .filter_map(|n| store.node(*n))
        .map(|n| [(n.lon - at.lon) * east, (n.lat - at.lat) * north])
        .collect();
    if points.len() != way.nodes.len() {
        return;
    }
    let before: Vec<Point> = points[..=i].iter().rev().copied().collect();
    for line in [&before[..], &points[i..]] {
        let mut left = WHISTLE_M;
        for w in line.windows(2) {
            let d = sub(w[1], w[0]);
            let l = len(d);
            if l > 0.0 && left <= l {
                // (a train comes from further out: its left is the right of the way away from the crossing)
                let out = scale(d, 1.0 / l);
                let side = if c.keep_left { 1.0 } else { -1.0 } * (gauge / 2.0 + 1.6);
                let p = add(add(w[0], scale(d, left / l)), scale([out[1], -out[0]], side));
                signs.push((add(c.at, p), signs::whistle_board()));
                break;
            }
            left -= l;
        }
    }
}

/// The crossing's shear (see [`Cross::shear`]) from the path that crosses the road at the node (`footway=crossing`
/// and the like): the way its path runs across, square where it runs within 5 degrees of square, and no more than 60
/// degrees off square
fn path_shear(store: &Store, node: Id, c: &Cross) -> f64 {
    let path = store.ways_of(node).iter().filter_map(|w| store.way(*w)).find(|w| {
        ["footway", "cycleway", "path"]
            .iter()
            .any(|k| tag(&w.tags, k) == Some("crossing"))
    });
    let Some(shear) = path.and_then(|p| way_shear(store, node, c, &p.nodes)) else {
        return 0.0;
    };
    if shear.abs() < 5f64.to_radians().tan() {
        0.0
    } else {
        shear.clamp(-3f64.sqrt(), 3f64.sqrt())
    }
}

/// Whether a crossing where roads meet is drawn on this way: once, on the road its path runs across most squarely
/// (where no path is mapped, on the first)
fn crossed_here(store: &Store, node: Id, way: Id) -> bool {
    let ways = || store.ways_of(node).iter().filter_map(|&w| Some((w, store.way(w)?)));
    let path = ways()
        .find(|(_, w)| {
            ["footway", "cycleway", "path"]
                .iter()
                .any(|k| tag(&w.tags, k) == Some("crossing"))
        })
        .and_then(|(_, w)| heading(store, node, &w.nodes));
    // (in hundredths, so that a road mapped as two ways has one answer)
    let off = |nodes: &[Id]| match (path, heading(store, node, nodes)) {
        (Some(p), Some(r)) => (dot(p, r).abs() * 100.0).round() as i64,
        _ => 0,
    };
    ways()
        .filter(|(_, w)| crate::network::is_lane_road(w))
        .min_by_key(|(id, w)| (off(&w.nodes), *id))
        .is_none_or(|(id, _)| id == way)
}

/// The way a way runs at one of its nodes, from the nodes either side (a unit vector, east and north)
fn heading(store: &Store, node: Id, way: &[Id]) -> Option<Point> {
    let i = way.iter().position(|n| *n == node)?;
    let (a, b) = (
        store.node(way[i.saturating_sub(1)])?,
        store.node(way[(i + 1).min(way.len() - 1)])?,
    );
    let v = [(b.lon - a.lon) * a.lat.to_radians().cos(), b.lat - a.lat];
    let l = len(v);
    (l > 0.0).then(|| scale(v, 1.0 / l))
}

/// How far along the road a way through one of its nodes moves for each metre across it (0 square across)
fn way_shear(store: &Store, node: Id, c: &Cross, way: &[Id]) -> Option<f64> {
    let at = store.node(node)?;
    let i = way.iter().position(|n| *n == node)?;
    // the path's direction at the node, from the nodes either side (degrees are near enough metres for a direction
    // once longitude is scaled)
    let east = at.lat.to_radians().cos();
    let to = |id: Option<&Id>| {
        id.and_then(|n| store.node(*n))
            .map(|n| [(n.lon - at.lon) * east, n.lat - at.lat])
    };
    let (before, after) = (i.checked_sub(1).and_then(|k| to(way.get(k))), to(way.get(i + 1)));
    let v = match (before, after) {
        (Some(b), Some(a)) => sub(a, b),
        (Some(b), None) => scale(b, -1.0),
        (None, Some(a)) => a,
        (None, None) => return None,
    };
    let (along, across) = (dot(v, c.dir), dot(v, c.normal));
    (across.abs() > 1e-12).then_some(along / across)
}

/// Whether a crossing has signals
fn has_signals(tags: &Tags) -> bool {
    tag(tags, "crossing") == Some("traffic_signals")
        || tag(tags, "crossing:signals") == Some("yes")
        || matches!(
            tag(tags, "crossing_ref"),
            Some("pelican" | "puffin" | "toucan" | "pegasus" | "equestrian")
        )
}

/// How a crossing is painted (today's `crossingMarkingList`), each mark named as `crossing:markings` names it
fn marking_list(tags: &Tags, paint: Option<&Paint>) -> Vec<String> {
    let tiger = tag(tags, "crossing_ref") == Some("tiger");
    if let Some(m) = tag(tags, "crossing:markings") {
        let mut list: Vec<String> = Vec::new();
        for v in m.split(';').map(str::trim).filter(|v| !v.is_empty()) {
            let v = if KNOWN.contains(&v) { v } else { "zebra" };
            if v == "no" {
                return vec![];
            }
            if !list.iter().any(|x| x == v) {
                list.push(v.to_owned());
            }
        }
        if tiger && list.first().is_some_and(|f| f == "zebra") {
            list[0] = "tiger".to_owned();
        }
        return list;
    }
    let crossing = tag(tags, "crossing");
    if tiger {
        return vec!["tiger".to_owned()];
    }
    if matches!(crossing, Some("zebra" | "marked")) || tag(tags, "crossing_ref") == Some("zebra") {
        return vec!["zebra".to_owned()];
    }
    if matches!(crossing, Some("unmarked" | "no" | "informal")) {
        return vec![];
    }
    if has_signals(tags) {
        return vec![paint.map_or("lines", |p| p.signal_crossing.as_str()).to_owned()];
    }
    if crossing == Some("uncontrolled") {
        return vec!["zebra".to_owned()];
    }
    vec![]
}

const KNOWN: [&str; 15] = [
    "no",
    "zebra",
    "zebra:double",
    "zebra:paired",
    "zebra:bicolour",
    "lines",
    "lines:paired",
    "ladder",
    "ladder:skewed",
    "ladder:paired",
    "dashes",
    "dots",
    "surface",
    "pictograms",
    "tiger",
];

/// A `colour=*`-style name as paint, for `crossing:markings:colour`
fn painted_colour(value: Option<&str>) -> Option<[u8; 4]> {
    Some(match value? {
        "yellow" => [246, 199, 0, 235],
        "red" => [214, 52, 44, 235],
        "blue" => [47, 111, 214, 235],
        "green" => [58, 154, 74, 235],
        "orange" => [240, 138, 36, 235],
        _ => return None,
    })
}

/// A crossing's marks, in its own terms: `t` across the road from the left kerb (0 to `length`), `u` along the road
/// (±`width`/2), as today's `crossingMarks`
fn crossing_marks(markings: &str, length: f64, width: f64, out: &mut Vec<(Vec<[f64; 2]>, Kind)>) {
    let h = width / 2.0;
    let bar = |out: &mut Vec<_>, t: f64, w: f64, u0: f64, u1: f64, alt: bool| {
        out.push((vec![[t, u0], [t + w, u0], [t + w, u1], [t, u1]], Kind::Bar(alt)));
    };
    let bars = |out: &mut Vec<_>, u0: f64, u1: f64, step: f64, w: f64, bicolour: bool| {
        let (mut t, mut k) = (0.25, 0);
        while t + w <= length {
            bar(out, t, w, u0, u1, bicolour && k % 2 == 1);
            t += step;
            k += 1;
        }
    };
    let line = |out: &mut Vec<_>, u: f64, style: Kind| out.push((vec![[0.0, u], [length, u]], style));
    match markings {
        "zebra" | "yes" => bars(out, -h, h, 1.0, 0.5, false),
        "zebra:bicolour" => bars(out, -h, h, 1.0, 0.5, true),
        "zebra:double" => {
            bars(out, -h, -0.15, 1.0, 0.5, false);
            bars(out, 0.15, h, 1.0, 0.5, false);
        }
        "zebra:paired" => {
            let mut t = 0.25;
            while t + 0.6 <= length {
                out.push((vec![[t, -h], [t + 0.25, -h], [t + 0.25, h], [t, h]], Kind::Bar(false)));
                out.push((
                    vec![[t + 0.4, -h], [t + 0.65, -h], [t + 0.65, h], [t + 0.4, h]],
                    Kind::Bar(false),
                ));
                t += 1.4;
            }
        }
        "lines" => {
            line(out, -h, Kind::Line);
            line(out, h, Kind::Line);
        }
        "lines:paired" => {
            for u in [-h, -h + 0.3, h - 0.3, h] {
                line(out, u, Kind::Line);
            }
        }
        "ladder" => {
            line(out, -h, Kind::Line);
            line(out, h, Kind::Line);
            bars(out, -h, h, 1.0, 0.4, false);
        }
        "ladder:paired" => {
            for u in [-h, -h + 0.3, h - 0.3, h] {
                line(out, u, Kind::Line);
            }
            bars(out, -h + 0.3, h - 0.3, 1.0, 0.4, false);
        }
        "ladder:skewed" => {
            line(out, -h, Kind::Line);
            line(out, h, Kind::Line);
            let mut t = 0.25;
            while t + 0.9 <= length {
                out.push((
                    vec![[t, -h], [t + 0.4, -h], [t + 0.9, h], [t + 0.5, h]],
                    Kind::Bar(false),
                ));
                t += 1.0;
            }
        }
        "dashes" => {
            line(out, -h, Kind::Dashes);
            line(out, h, Kind::Dashes);
        }
        "dots" => {
            line(out, -h, Kind::Dots);
            line(out, h, Kind::Dots);
        }
        "tiger" => {
            // a zebra for people walking, and beside it a cycle crossing edged with large squares
            bars(out, -h, h * 0.15, 1.0, 0.5, false);
            line(out, h, Kind::Squares);
            line(out, h * 0.15 + 0.1, Kind::Squares);
        }
        "surface" => out.push((vec![[0.0, -h], [length, -h], [length, h], [0.0, h]], Kind::Surface)),
        "pictograms" => {
            let mut t = 1.0;
            while t + 0.8 <= length {
                out.push((
                    vec![[t, 0.0], [t + 0.4, -0.4], [t + 0.8, 0.0], [t + 0.4, 0.4]],
                    Kind::Bar(false),
                ));
                t += 3.0;
            }
        }
        _ => {}
    }
}

/// How a crossing's mark is drawn
#[derive(Clone, Copy, Debug, PartialEq)]
enum Kind {
    /// a bar (the other colour on a bicolour zebra)
    Bar(bool),
    Line,
    Dashes,
    Dots,
    Squares,
    Surface,
}

/// The marks of a crossing on node `index` of the road
fn crossing(c: &Cross, tags: &Tags, paint: Option<&Paint>, out: &mut Vec<Mark>) {
    let list = marking_list(tags, paint);
    let half = if list.first().is_some_and(|m| m == "tiger") {
        2.5
    } else {
        1.5
    };
    let (left, right) = (c.left(), c.right());
    let band = c.band(-half, half, left, right);
    if list.is_empty() {
        out.push(line(band, -1.0, -3.0, -3.0, [255, 255, 255, 140], true));
    } else {
        out.push(fill(band, CROSSING_BAND));
    }
    let colour = painted_colour(tag(tags, "crossing:markings:colour"));
    let mut marks = Vec::new();
    for m in &list {
        crossing_marks(m, right - left, half * 2.0, &mut marks);
    }
    for (points, kind) in marks {
        let at: Vec<Point> = points.iter().map(|[t, u]| c.p(*u, left + t)).collect();
        out.push(match kind {
            Kind::Bar(alt) => fill(
                at,
                if alt {
                    colour.unwrap_or([214, 52, 44, 235])
                } else if list.iter().any(|m| m == "zebra:bicolour") {
                    WHITE
                } else {
                    colour.unwrap_or(WHITE)
                },
            ),
            Kind::Line => line(at, -2.0, 0.0, 0.0, colour.unwrap_or(WHITE), false),
            Kind::Dashes => line(at, -2.0, -6.0, -4.0, colour.unwrap_or(WHITE), false),
            Kind::Dots => line(at, -2.0, -2.0, -4.0, colour.unwrap_or(WHITE), false),
            Kind::Squares => line(at, -4.0, -5.0, -5.0, colour.unwrap_or(WHITE), false),
            Kind::Surface => fill(at, colour.map_or([200, 70, 60, 153], |c| [c[0], c[1], c[2], 153])),
        });
    }
    if tag(tags, "crossing:island") == Some("yes") {
        let m = c.centre();
        out.push(outlined(
            c.band(-2.5, 2.5, m - 0.75, m + 0.75),
            ISLAND,
            [242, 242, 242, 230],
        ));
    }
    // tactile paving at each kerb, on the pavement (one end where `partial` or `incorrect`)
    if let Some(v) = tag(tags, "tactile_paving").filter(|v| *v != "no") {
        let colour = if has_signals(tags) { TACTILE_RED } else { TACTILE_BUFF };
        let ends: &[usize] = if matches!(v, "partial" | "incorrect") {
            &[0]
        } else {
            &[0, 1]
        };
        for &side in ends {
            let kerb = c.kerbs[side];
            let outward = if side == 0 { -1.2 } else { 1.2 };
            out.push(fill(
                c.band(-half, half, kerb.min(kerb + outward), kerb.max(kerb + outward)),
                colour,
            ));
        }
    }
}

/// A UK-style controlled area round a crossing: zigzags along the kerbs and the centre line on each approach, the
/// line traffic waits at unless one is mapped near, and Belisha beacons at a zebra. `room` is how far the road runs
/// on from the node each way, and `mapped` whether a line is mapped within a distance each way
fn controlled_area(c: &Cross, tags: &Tags, zigzags: u32, room: [f64; 2], mapped: [bool; 2], out: &mut Vec<Mark>) {
    if matches!(tag(tags, "crossing"), Some("no" | "unmarked" | "informal")) {
        return;
    }
    let signals = has_signals(tags);
    let list = marking_list(tags, None);
    let zebra = !signals && list.iter().any(|m| m == "zebra" || m == "tiger" || m == "zebra:double");
    if !signals && !zebra {
        return;
    }
    let half = if list.first().is_some_and(|m| m == "tiger") {
        2.5
    } else {
        1.5
    };
    let start = half + if zebra { 1.1 } else { 1.7 };
    let (left, right) = (c.left(), c.right());
    let mut across = vec![left + 0.3, right - 0.3];
    if c.range(true).is_some() && c.range(false).is_some() {
        across.push(c.centre());
    }
    for (k, sign) in [(0usize, -1.0), (1, 1.0)] {
        // `sign` 1: the approach further along the road, its traffic coming back towards the node
        let end = (start + f64::from(zigzags) * 2.0).min(room[k] - 3.0);
        let marks = ((end - start) / 2.0).floor();
        if marks >= 2.0 {
            for &u in &across {
                let zig: Vec<Point> = (0..=marks as usize)
                    .map(|n| {
                        c.p(
                            sign * (start + n as f64 * 2.0),
                            u + if n % 2 == 1 { 0.15 } else { -0.15 },
                        )
                    })
                    .collect();
                out.push(line(zig, -1.6, 0.0, 0.0, WHITE, false));
            }
        }
        let approach = c.range(sign < 0.0);
        if let Some((a, b)) = approach
            && !mapped[k]
        {
            let (w, m, g) = if zebra { (-3.0, -6.0, -4.0) } else { (-3.0, 0.0, 0.0) };
            let at = vec![c.p(sign * start, a), c.p(sign * start, b)];
            out.push(line(at, w, m, g, WHITE, false));
        }
    }
    if zebra {
        for (side, x) in [(-1.0, left - 0.9), (1.0, right + 0.9)] {
            let centre = c.p(side * (half + 0.4), x);
            let ring: Vec<Point> = (0..12)
                .map(|k| {
                    let a = f64::from(k) * std::f64::consts::PI / 6.0;
                    add(centre, [0.3 * a.cos(), 0.3 * a.sin()])
                })
                .collect();
            out.push(Mark {
                line: Some(Stroke {
                    offset: 0.0,
                    dash: Dash {
                        width: 0.08,
                        mark: 0.0,
                        gap: 0.0,
                    },
                    colour: [20, 20, 20, 255],
                }),
                ..fill(ring, AMBER)
            });
        }
    }
}

/// Traffic calming on a node, each value of its list, as today's `calmingShapes`
fn calming(c: &Cross, tags: &Tags, out: &mut Vec<Mark>) {
    let Some(list) = tag(tags, "traffic_calming").filter(|v| *v != "no") else {
        return;
    };
    let (left, right) = (c.left(), c.right());
    let direction = c.along(tag(tags, "direction"));
    let (from, to) = direction.and_then(|d| c.range(d)).unwrap_or((left, right));
    let hump = [70, 74, 82, 230];
    let table = [170, 95, 70, 217];
    let white_edge = [255, 255, 255, 153];
    // a white triangle on each lane's approach ramp, pointing the way its traffic goes
    let teeth = |out: &mut Vec<Mark>, a: f64, b: f64| {
        for k in 0..c.with.len() {
            let (l, r) = (c.edges[k], c.edges[k + 1]);
            let Some(along) = c.with[k] else { continue };
            if r <= from || l >= to {
                continue;
            }
            let edge = if along { a } else { b };
            let tip = edge + if along { 1.0 } else { -1.0 } * 0.9_f64.min((b - a) / 2.0);
            let mid = (l + r) / 2.0;
            out.push(fill(
                vec![c.p(edge, mid - 0.5), c.p(tip, mid), c.p(edge, mid + 0.5)],
                WHITE,
            ));
        }
    };
    let build_out = |out: &mut Vec<Mark>, along: f64, side: f64| {
        let edge = if side < 0.0 { left } else { right };
        let inward = -side;
        out.push(outlined(
            vec![
                c.p(along - 3.0, edge),
                c.p(along - 1.5, edge + inward * 1.5),
                c.p(along + 1.5, edge + inward * 1.5),
                c.p(along + 3.0, edge),
            ],
            [236, 205, 150, 242],
            [221, 221, 221, 230],
        ));
    };
    let island = |out: &mut Vec<Mark>, centre: f64, l: f64, w: f64, paint: bool| {
        let points = vec![
            c.p(-l, centre),
            c.p(-l * 0.375, centre - w),
            c.p(l * 0.375, centre - w),
            c.p(l, centre),
            c.p(l * 0.375, centre + w),
            c.p(-l * 0.375, centre + w),
        ];
        out.push(if paint {
            outlined(points, [255, 255, 255, 51], WHITE)
        } else {
            outlined(points, ISLAND, WHITE)
        });
    };
    for value in list.split(';').map(str::trim) {
        match value {
            "hump" | "dynamic_bump" | "speed_hump" => {
                out.push(outlined(c.band(-1.85, 1.85, from, to), hump, white_edge));
                teeth(out, -1.85, 1.85);
            }
            "table" | "choked_table" => {
                out.push(outlined(c.band(-3.0, 3.0, from, to), table, white_edge));
                teeth(out, -3.0, 3.0);
            }
            "painted_table" => out.push(fill(c.band(-3.0, 3.0, from, to), [170, 70, 60, 153])),
            "bump" | "speed_bump" => {
                out.push(outlined(
                    c.band(-0.45, 0.45, from, to),
                    [40, 40, 40, 230],
                    [242, 196, 0, 255],
                ));
            }
            "mini_bumps" => {
                let mut across = from + 0.6;
                while across < to - 0.3 {
                    let centre = c.p(0.0, across);
                    let dome: Vec<Point> = (0..10)
                        .map(|j| {
                            let a = f64::from(j) * std::f64::consts::PI / 5.0;
                            add(centre, [0.35 * a.cos(), 0.35 * a.sin()])
                        })
                        .collect();
                    out.push(fill(dome, [240, 240, 240, 230]));
                    across += 1.2;
                }
            }
            "rumble_strip" => {
                for k in 0..6 {
                    let a = -2.0 + f64::from(k) * 0.8;
                    out.push(fill(c.band(a, a + 0.15, from, to), [255, 255, 255, 217]));
                }
            }
            "cushion" | "choked_cushion" => {
                for k in 0..c.with.len() {
                    let mid = (c.edges[k] + c.edges[k + 1]) / 2.0;
                    if mid <= from || mid >= to || c.with[k].is_none() {
                        continue;
                    }
                    out.push(outlined(
                        c.band(-1.5, 1.5, mid - 0.9, mid + 0.9),
                        table,
                        [255, 255, 255, 179],
                    ));
                }
                teeth(out, -1.5, 1.5);
            }
            "dip" | "double_dip" => {
                out.push(line(c.band(-2.0, 2.0, from, to), 0.12, 0.4, 0.3, WHITE, true));
                if value == "double_dip" {
                    out.push(line(c.band(3.0, 7.0, from, to), 0.12, 0.4, 0.3, WHITE, true));
                }
            }
            "island" => island(out, (from + to) / 2.0, 4.0, 0.8, false),
            "choked_island" => island(out, (left + right) / 2.0, 4.0, 0.8, false),
            "painted_island" => island(out, (from + to) / 2.0, 5.0, 0.9, true),
            "choker" => {
                if direction.is_none() || from <= left + 0.01 {
                    build_out(out, 0.0, -1.0);
                }
                if direction.is_none() || to >= right - 0.01 {
                    build_out(out, 0.0, 1.0);
                }
            }
            "chicane" => {
                build_out(out, -5.0, -1.0);
                build_out(out, 5.0, 1.0);
            }
            "ramp" => {
                out.push(outlined(c.band(-1.0, 1.0, from, to), table, white_edge));
                teeth(out, -1.0, 1.0);
            }
            "markings" => {
                for k in 0..3 {
                    let a = -2.2 + f64::from(k) * 2.0;
                    out.push(fill(c.band(a, a + 0.4, from, to), WHITE));
                }
            }
            "flexible_delineator" => {
                let centre = c.p(0.0, (left + right) / 2.0);
                let post: Vec<Point> = (0..10)
                    .map(|j| {
                        let a = f64::from(j) * std::f64::consts::PI / 5.0;
                        add(centre, [0.2 * a.cos(), 0.2 * a.sin()])
                    })
                    .collect();
                out.push(outlined(post, [255, 216, 77, 255], [34, 34, 34, 255]));
            }
            _ => out.push(outlined(
                c.band(-1.5, 1.5, from, to),
                [255, 210, 60, 90],
                [255, 210, 60, 204],
            )),
        }
        if matches!(value, "choked_table" | "choked_island" | "choked_cushion") {
            build_out(out, 0.0, -1.0);
            build_out(out, 0.0, 1.0);
        }
    }
}

/// a barrier across a road, and the dark edge of its posts
const BARRIER: [u8; 4] = [200, 90, 30, 255];
const POST_EDGE: [u8; 4] = [51, 51, 51, 255];

/// A row of posts across a road: how far apart, and how big each is, in metres (sizes the wiki's pages give or show)
const POSTS: [(&str, f64, f64); 13] = [
    ("bollard", 1.5, 0.35),
    ("block", 2.0, 0.8),
    ("planter", 2.2, 1.0),
    ("jersey_barrier", 1.3, 0.6),
    ("sump_buster", 2.5, 0.4),
    ("bus_trap", 2.5, 0.5),
    ("delineators", 1.0, 0.2),
    ("armadillo", 1.2, 0.3),
    ("parking_lock", 2.5, 0.4),
    ("tyres", 1.2, 0.7),
    ("dug-in_tyres", 1.2, 0.5),
    ("tank_trap", 2.0, 1.0),
    ("czech_hedgehog", 2.0, 1.0),
];

/// Barriers that don't cross the carriageway: a kerb, and the way through a wall or fence
const NOT_ACROSS: [&str; 4] = ["no", "kerb", "entrance", "sally_port"];

/// Whether a node's barrier is drawn across the road it is on
pub(crate) fn is_barred(tags: &Tags) -> bool {
    tag(tags, "barrier").is_some_and(|b| !NOT_ACROSS.contains(&b))
}

/// A barrier on a road's node: a cattle grid's bars, a row of posts, or a bar across it
fn barrier(c: &Cross, tags: &Tags, out: &mut Vec<Mark>) {
    let Some(kind) = tag(tags, "barrier").filter(|b| !NOT_ACROSS.contains(b)) else {
        return;
    };
    let (left, right) = (c.left(), c.right());
    if kind == "cattle_grid" {
        out.push(outlined(
            c.band(-1.25, 1.25, left, right),
            [40, 42, 46, 230],
            [200, 200, 200, 230],
        ));
        for k in 0..6 {
            let a = -1.1 + f64::from(k) * 0.4;
            out.push(fill(c.band(a, a + 0.18, left, right), [190, 192, 196, 240]));
        }
    } else if let Some((_, spacing, size)) = POSTS.iter().find(|(name, ..)| *name == kind) {
        let count = (((right - left) / spacing).round() as usize).max(2);
        let (body, edge) = match kind {
            "bollard" | "delineators" | "armadillo" => ([255, 216, 77, 255], POST_EDGE),
            "tyres" | "dug-in_tyres" => (POST_EDGE, [153, 153, 153, 255]),
            _ => ([242, 242, 242, 255], POST_EDGE),
        };
        for k in 0..count {
            let x = left + (right - left) * (k as f64 + 0.5) / count as f64;
            let half = size / 2.0;
            let ring = if matches!(kind, "bollard" | "delineators" | "tyres" | "dug-in_tyres") {
                (0..12)
                    .map(|k| {
                        let (s, cos) = (f64::from(k) * 30.0).to_radians().sin_cos();
                        c.p(half * cos, x + half * s)
                    })
                    .collect()
            } else {
                c.band(-half, half, x - half, x + half)
            };
            out.push(outlined(ring, body, edge));
        }
    } else {
        let across = || vec![c.p(0.0, left), c.p(0.0, right)];
        match kind {
            // a boom, red and white
            "lift_gate" | "height_restrictor" => {
                out.push(line(across(), 0.35, 0.0, 0.0, WHITE, false));
                out.push(line(across(), 0.35, 0.5, 0.5, [238, 51, 51, 255], false));
            }
            "chain" | "rope" => out.push(line(across(), 0.18, 0.2, 0.3, BARRIER, false)),
            _ => out.push(line(across(), 0.35, 0.0, 0.0, BARRIER, false)),
        }
    }
}

/// how far before a cycles' stop line the other traffic's is
const ASL_M: f64 = 5.0;

/// Which ways along the road the traffic a node's stop, give way or signals stop runs: as its direction key says, the
/// way of a one-way road, both for signals, else towards the nearer end of the road (`room`: how far each end is)
fn stopped(c: &Cross, tags: &Tags, room: [f64; 2]) -> Vec<bool> {
    let highway = tag(tags, "highway").unwrap_or("");
    let direction = tag(tags, &format!("{highway}:direction"))
        .or_else(|| tag(tags, "direction"))
        .or_else(|| tag(tags, "traffic_signals:direction"));
    if let Some(along) = c.along(direction) {
        return vec![along];
    }
    match (c.range(true).is_some(), c.range(false).is_some()) {
        (true, false) => vec![true],
        (false, true) => vec![false],
        _ if highway == "traffic_signals" || matches!(direction, Some("both" | "all")) => vec![true, false],
        _ => vec![room[1] <= room[0]],
    }
}

/// How far each end of the road is from a node, for the ends a junction paints its own lines at; infinitely far for a
/// dead end, or where the road only carries on as another
fn junction_room(store: &Store, nodes: &[Id], room: [f64; 2]) -> [f64; 2] {
    let junction = |id: Option<&Id>| id.is_some_and(|id| crate::heads::arms_at(store, *id) > 2);
    let far = |is: bool, room: f64| if is { room } else { f64::INFINITY };
    [
        far(junction(nodes.first()), room[0]),
        far(junction(nodes.last()), room[1]),
    ]
}

/// The line traffic stops or gives way at on a node that no junction close by paints one for, with STOP or a give-way
/// triangle painted in each lane before it, and the signals' heads at the kerb; before a crossing on the same node,
/// unless the region paints the crossing's own (`crossing_zigzags`). `road_marking=stop_line` on a road's node is the
/// line alone.
#[allow(clippy::too_many_arguments)]
fn stop_marks(
    c: &Cross,
    tags: &Tags,
    crossed: bool,
    (room, nearer): ([f64; 2], [f64; 2]),
    profile: Option<&Profile>,
    out: &mut Vec<Mark>,
    signs: &mut Vec<(Point, Sign)>,
) {
    let painted = matches!(tag(tags, "road_marking"), Some("stop_line" | "solid_stop_line"));
    let control = match tag(tags, "highway") {
        Some("stop") => Control::Stop,
        Some("give_way") => Control::GiveWay,
        Some("traffic_signals") => Control::Signals,
        _ if painted => Control::Stop,
        _ => return,
    };
    let own = profile
        .and_then(|p| p.paint.as_ref())
        .is_some_and(|p| p.crossing_zigzags.is_some());
    // flashing amber and lane control signals have no line, only their heads (wiki: Key:traffic_signals)
    let headed = control == Control::Signals;
    let lined = !(headed && matches!(tag(tags, "traffic_signals"), Some("blinker" | "lane_control")));
    for along in stopped(c, tags, nearer) {
        if room[usize::from(along)] <= CONTROL_REACH_M {
            continue;
        }
        let way = if along { 1.0 } else { -1.0 };
        let Some((a, b)) = c.range(along) else { continue };
        if headed && !(crossed && has_signals(tags)) {
            let head = signs::signal_head_for(tags).facing(Some(toward(c, along)));
            signs.push((beside(c, along, 0.0), head));
        }
        if !lined || (crossed && own) || tag(tags, "cycleway") == Some("asl") {
            continue;
        }
        let back = if crossed { -3.0 * way } else { 0.0 };
        let at = vec![c.p(back, a), c.p(back, b)];
        for stroke in control_strokes(control, profile) {
            out.push(Mark {
                points: at.clone(),
                sign: None,
                fill: None,
                line: Some(stroke),
                closed: false,
            });
        }
        if headed || (painted && !matches!(tag(tags, "highway"), Some("stop" | "give_way"))) {
            continue;
        }
        for k in (0..c.with.len()).filter(|&k| c.with[k] == Some(along)) {
            let (l, r) = (c.edges[k], c.edges[k + 1]);
            let spot = Spot {
                at: c.p(back, (l + r) / 2.0),
                ahead: scale(c.dir, way),
            };
            crate::symbols::approach_mark(control == Control::Stop, spot, r - l, out);
        }
    }
}

/// A mini-roundabout's disc: translucent, as it is driven over, with a white edge
pub(crate) const MINI_DISC: [u8; 4] = [255, 255, 255, 140];

pub(crate) fn mini_edge() -> Stroke {
    let dash = Dash {
        width: 0.2,
        mark: 0.0,
        gap: 0.0,
    };
    Stroke {
        offset: 0.0,
        dash,
        colour: [255, 255, 255, 255],
    }
}

/// A mini-roundabout on a road that meets no other there: its white disc, and give way where each way joins its circle
/// (at a junction the junction draws it: [`crate::junctions::Mini`])
fn mini_roundabout(c: &Cross, radius: f64, profile: Option<&Profile>, out: &mut Vec<Mark>) {
    let r = (radius * 0.35).clamp(1.0, 4.0);
    let disc = (0..24)
        .map(|k| {
            let (s, cos) = (f64::from(k) * 15.0).to_radians().sin_cos();
            c.p(r * cos, r * s)
        })
        .collect();
    out.push(Mark {
        line: Some(mini_edge()),
        ..fill(disc, MINI_DISC)
    });
    for along in [true, false] {
        let Some((a, b)) = c.range(along) else { continue };
        let at = if along { -radius } else { radius };
        for stroke in control_strokes(Control::GiveWay, profile) {
            out.push(Mark {
                points: vec![c.p(at, a), c.p(at, b)],
                sign: None,
                fill: None,
                line: Some(stroke),
                closed: false,
            });
        }
    }
}

/// An advanced stop line (`cycleway=asl` on the cycles' stop line, wiki: Tag:cycleway=asl): the cycles' line at the
/// node, the other traffic's [`ASL_M`] before it, and the coloured box between them
fn advanced_stop_line(c: &Cross, tags: &Tags, room: [f64; 2], out: &mut Vec<Mark>) {
    if tag(tags, "cycleway") != Some("asl") {
        return;
    }
    for along in stopped(c, tags, room) {
        let Some((a, b)) = c.range(along) else { continue };
        let back = if along { -ASL_M } else { ASL_M };
        out.push(fill(c.band(back, 0.0, a, b), [45, 150, 90, 150]));
        for at in [0.0, back] {
            out.push(line(vec![c.p(at, a), c.p(at, b)], -4.0, 0.0, 0.0, WHITE, false));
        }
        let spot = Spot {
            at: c.p(back / 2.0, (a + b) / 2.0),
            ahead: scale(c.dir, if along { 1.0 } else { -1.0 }),
        };
        pictogram(Pictogram::Cycle, spot, 2.4, WHITE, out);
    }
}

/// The crossings and traffic calming on a road's nodes: `nodes` are its node ids with their points in the road's
/// metres, `sections` and `lines` as laid out
pub fn road_marks(
    store: &Store,
    nodes: &[Id],
    points: &[Point],
    sections: &[Section],
    lines: &[SectionLines],
    signs: &mut Vec<(Point, Sign)>,
) -> Vec<Mark> {
    let mut out = Vec::new();
    // how far along the road each node is, and where lines are mapped on it
    let mut s = vec![0.0];
    for w in points.windows(2) {
        s.push(s[s.len() - 1] + len(sub(w[1], w[0])));
    }
    let total = *s.last().unwrap_or(&0.0);
    let line_node = |i: usize| {
        store
            .node(nodes[i])
            .is_some_and(|n| matches!(tag(&n.tags, "highway"), Some("give_way" | "stop" | "traffic_signals")))
    };
    for (i, &id) in nodes.iter().enumerate() {
        let Some(node) = store.node(id) else { continue };
        let calmed = tag(&node.tags, "traffic_calming").is_some();
        let crossed = crossing_tags(store, id, &node.tags);
        let face = signs::camera_face(store, id, &node.tags).or_else(|| signs::face(&node.tags));
        let toll = tag(&node.tags, "highway") == Some("toll_gantry");
        let level = matches!(
            tag(&node.tags, "railway"),
            Some("level_crossing" | "tram_level_crossing")
        );
        // (a node two roads share is a junction's, whose own lines and surface are there)
        let alone = i > 0 && i + 1 < nodes.len();
        let blocked = alone && tag(&node.tags, "barrier").is_some();
        let symbol = tag(&node.tags, "road_marking") == Some("symbol");
        let painted = matches!(tag(&node.tags, "road_marking"), Some("stop_line" | "solid_stop_line"));
        let stops = alone && (line_node(i) || painted || tag(&node.tags, "cycleway") == Some("asl"));
        let ford = tag(&node.tags, "ford").is_some_and(|v| v != "no");
        let mini = alone && tag(&node.tags, "highway") == Some("mini_roundabout");
        let plain = !calmed && crossed.is_none() && !toll && !level && !blocked;
        if plain && face.is_none() && !stops && !symbol && !ford && !mini {
            continue;
        }
        // (a node shared by two sections is drawn with the first)
        let Some((section, laid)) = sections.iter().zip(lines).find(|(sec, _)| sec.from <= i && i <= sec.to) else {
            continue;
        };
        let profile = store.profile(section.way);
        let keep_left = store.drive_side(section.way) == crate::tags::lanes::DriveSide::Left;
        let Some(c) = cross(section, laid, points[i], keep_left) else {
            continue;
        };
        let paint = profile.and_then(|p| p.paint.as_ref());
        if let Some(tags) = crossed
            .as_ref()
            .filter(|_| alone || crossed_here(store, id, section.way))
        {
            crossing(
                &Cross {
                    shear: path_shear(store, id, &c),
                    ..c.clone()
                },
                tags,
                paint,
                &mut out,
            );
            // its signals' heads at the kerb before it, for the traffic each way
            if has_signals(tags) {
                for along in [true, false] {
                    let head = signs::signal_head().facing(Some(toward(&c, along)));
                    signs.push((beside(&c, along, if along { -2.5 } else { 2.5 }), head));
                }
            }
            if let Some(z) = paint.and_then(|p| p.crossing_zigzags) {
                let mapped = |sign: i64| {
                    let mut k = i as i64 + sign;
                    while k >= 0 && (k as usize) < nodes.len() {
                        let ku = k as usize;
                        if (s[ku] - s[i]).abs() > 1.5 + 1.7 + 6.0 {
                            break;
                        }
                        if line_node(ku) {
                            return true;
                        }
                        k += sign;
                    }
                    false
                };
                controlled_area(&c, tags, z, [s[i], total - s[i]], [mapped(-1), mapped(1)], &mut out);
            }
        }
        if calmed {
            calming(&c, &node.tags, &mut out);
        }
        if symbol {
            crate::symbols::node_symbol(&c, &node.tags, &mut out);
        }
        if blocked {
            barrier(&c, &node.tags, &mut out);
        }
        if ford {
            // water across the road
            out.push(outlined(
                c.band(-2.5, 2.5, c.kerbs[0], c.kerbs[1]),
                FORD,
                [70, 150, 230, 230],
            ));
        }
        if mini
            && crate::heads::arms_at(store, id) <= 2
            && let Some(radius) = crate::junctions::mini_radius(store, id)
        {
            mini_roundabout(&c, radius, profile, &mut out);
        }
        if stops {
            let room = [s[i], total - s[i]];
            let ends = junction_room(store, nodes, room);
            // (which way it faces, untagged: towards the nearer junction, or with none the nearer end)
            let room = if ends.iter().any(|r| r.is_finite()) { ends } else { room };
            advanced_stop_line(&c, &node.tags, room, &mut out);
            stop_marks(
                &c,
                &node.tags,
                crossed.is_some(),
                (ends, room),
                profile,
                &mut out,
                signs,
            );
        }
        // (a level crossing's own lights, barriers and saltire stand in for its warning sign)
        if let Some(face) = face.filter(|_| !level) {
            let facing = sign_travel(&c, &node.tags).map(|along| toward(&c, along));
            signs.push((sign_place(&c, &node.tags), face.facing(facing).of(id)));
        }
        if level {
            // (another track across the road close by: the barriers stand beyond it)
            let close = |j: usize| {
                (s[j] - s[i]).abs() < TRACKS_M
                    && store
                        .node(nodes[j])
                        .is_some_and(|n| tag(&n.tags, "railway") == Some("level_crossing"))
            };
            let outer = [!(0..i).any(close), !(i + 1..nodes.len()).any(close)];
            level_crossing(store, id, &c, outer, paint, &mut out, signs);
        }
        if toll {
            // a gantry across the road, a little past each kerb
            out.push(fill(c.band(-0.6, 0.6, c.kerbs[0] - 1.0, c.kerbs[1] + 1.0), GANTRY));
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tags(pairs: &[(&str, &str)]) -> Tags {
        pairs.iter().map(|(k, v)| ((*k).to_owned(), (*v).to_owned())).collect()
    }

    #[test]
    fn a_crossing_is_painted_as_tagged() {
        let list = |t: &[(&str, &str)]| marking_list(&tags(t), None);
        assert_eq!(list(&[("crossing:markings", "zebra;dots")]), ["zebra", "dots"]);
        assert_eq!(list(&[("crossing:markings", "yes")]), ["zebra"]);
        assert!(list(&[("crossing:markings", "no")]).is_empty());
        assert_eq!(list(&[("crossing", "uncontrolled")]), ["zebra"]);
        assert_eq!(list(&[("crossing", "traffic_signals")]), ["lines"]);
        assert_eq!(list(&[("crossing_ref", "tiger")]), ["tiger"]);
        assert!(list(&[("crossing", "unmarked")]).is_empty());
        let mut marks = Vec::new();
        crossing_marks("zebra", 7.0, 3.0, &mut marks);
        assert_eq!(marks.len(), 7);
        assert!(marks.iter().all(|(_, k)| *k == Kind::Bar(false)));
    }

    fn two_way() -> Cross {
        Cross {
            shear: 0.0,
            at: [0.0, 0.0],
            dir: [1.0, 0.0],
            normal: [0.0, -1.0],
            edges: vec![-3.0, 0.0, 3.0],
            with: vec![Some(false), Some(true)],
            kerbs: [-3.0, 3.0],
            way_forward: true,
            keep_left: true,
        }
    }

    #[test]
    fn a_crossing_is_drawn_at_the_angle_its_path_crosses() {
        use crate::store::{Node, Way};
        // a road east along the equator-ish line, and a path through its node 2 at a slant (east by `x` for each
        // metre north)
        let shear_for = |x: f64| {
            let mut store = Store::new();
            let east = 51f64.to_radians().cos();
            let node = |lon: f64, lat: f64| Node { lon, lat, tags: vec![] };
            store.set_node(2, node(0.0, 51.0));
            store.set_node(10, node(-x * 1e-4 / east, 51.0 - 1e-4));
            store.set_node(11, node(x * 1e-4 / east, 51.0 + 1e-4));
            store.set_way(
                20,
                Way {
                    nodes: vec![10, 2, 11],
                    tags: tags(&[("highway", "footway"), ("footway", "crossing")]),
                },
            );
            path_shear(&store, 2, &two_way())
        };
        // (across the road runs south, so a path leaning east as it goes north leans back along the road)
        assert!((shear_for(1.0) + 1.0).abs() < 1e-6, "{}", shear_for(1.0));
        assert_eq!(shear_for(0.0), 0.0);
        assert_eq!(shear_for(0.05), 0.0);
        assert!((shear_for(-6.0) - 3f64.sqrt()).abs() < 1e-9);
    }

    #[test]
    fn a_level_crossings_equipment_is_read_from_its_tags() {
        let of = |t: &[(&str, &str)]| {
            let c = level_crossing_of(&tags(t));
            (c.barrier, c.lights, c.saltire)
        };
        assert_eq!(of(&[("crossing:barrier", "full")]), (Barrier::Full, true, false));
        assert_eq!(
            of(&[("crossing:barrier", "half"), ("crossing:light", "no")]),
            (Barrier::Half, false, false)
        );
        // worked by its users: no lights unless tagged
        assert_eq!(
            of(&[("crossing:barrier", "gate"), ("crossing:activation", "user")]),
            (Barrier::Gates, false, false)
        );
        assert_eq!(
            of(&[("crossing:barrier", "no"), ("crossing:light", "yes")]),
            (Barrier::None, true, true)
        );
        assert_eq!(of(&[("crossing", "uncontrolled")]), (Barrier::None, false, true));
        assert_eq!(
            of(&[("crossing", "informal"), ("crossing:light", "yes")]),
            (Barrier::None, false, false)
        );
        assert_eq!(of(&[]), (Barrier::None, false, false));
    }

    #[test]
    fn traffic_calming_is_drawn_across_the_lanes_it_covers() {
        let c = two_way();
        let count = |t: &[(&str, &str)]| {
            let mut out = Vec::new();
            calming(&c, &tags(t), &mut out);
            out.len()
        };
        assert_eq!(count(&[("traffic_calming", "no")]), 0);
        assert_eq!(count(&[]), 0);
        let table = count(&[("traffic_calming", "table")]);
        assert!(table >= 3, "a table and a tooth per lane, got {table}");
        // a cushion with direction=forward only covers the lane running along the way
        let one = count(&[("traffic_calming", "hump"), ("direction", "forward")]);
        let both = count(&[("traffic_calming", "hump")]);
        assert!(one < both, "{one} < {both}");
        assert!(count(&[("traffic_calming", "choker")]) >= 2);
    }

    #[test]
    fn a_barrier_is_drawn_across_the_road() {
        let c = two_way();
        let count = |kind: &str| {
            let mut out = Vec::new();
            barrier(&c, &tags(&[("barrier", kind)]), &mut out);
            out.len()
        };
        assert_eq!(count("bollard"), 4);
        assert_eq!(count("gate"), 1);
        assert_eq!(count("lift_gate"), 2);
        assert_eq!(count("cattle_grid"), 7);
        assert_eq!(count("kerb"), 0);
    }

    #[test]
    fn a_line_away_from_junctions_is_across_the_lanes_it_stops() {
        let c = two_way();
        let count = |t: &[(&str, &str)], crossed: bool, room: [f64; 2]| {
            let mut out = Vec::new();
            let mut heads = Vec::new();
            stop_marks(&c, &tags(t), crossed, (room, room), None, &mut out, &mut heads);
            [out.len(), heads.len()]
        };
        let far = [100.0, 100.0];
        // signals stop both ways, with a head each; at a signalled crossing the crossing has the heads
        assert_eq!(count(&[("highway", "traffic_signals")], false, far), [2, 2]);
        let forward = [("highway", "traffic_signals"), ("traffic_signals:direction", "forward")];
        assert_eq!(count(&forward, false, far), [1, 1]);
        // a junction near the end the traffic heads for paints the line itself
        assert_eq!(count(&forward, false, [100.0, 20.0]), [0, 0]);
        // flashing amber has no line, and STOP is painted before a stop line
        assert_eq!(
            count(
                &[("highway", "traffic_signals"), ("traffic_signals", "blinker")],
                false,
                far
            ),
            [0, 2]
        );
        assert!(count(&[("highway", "stop")], false, far)[0] > 1);
        assert_eq!(count(&[("road_marking", "stop_line")], false, far), [1, 0]);
        assert_eq!(count(&[("highway", "crossing")], false, far), [0, 0]);
        let mut out = Vec::new();
        advanced_stop_line(
            &c,
            &tags(&[("cycleway", "asl"), ("direction", "forward")]),
            far,
            &mut out,
        );
        // the box, its two lines, and the cycle symbol in it
        assert_eq!(out.len(), 3 + 1);
    }
}
