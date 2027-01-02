//! Symbols painted on the road: where pictograms, words and limits lie, how many metres across and which way they are
//! read. The label layer draws them (`modules/lanes/engine/pictures.ts`), as big as they are, so they grow with the road
//! as paint does. Drawn as symbols, not to a regulation's working drawings.
//!
//! - **In lanes and strips** ([`lane_symbols`]): a cycle symbol down cycle lanes and tracks, a cycle symbol with chevrons
//!   in a lane shared with cycles (`cycleway:<side>=shared_lane`), a cycle symbol in a bus lane they share
//!   (`share_busway`), and the region's words in bus lanes and bus bays (`[paint] bus_lane_words`, `bus_stop_words`).
//! - **At nodes** ([`node_symbol`]): `road_marking=symbol` with `symbol=bicycle|pedestrian|wheelchair|hov|airport|motorway`.
//! - **Speed limits** ([`speed_marks`]): a roundel in each lane where its limit changes from the stretch before (or the
//!   lane has a limit of its own, `maxspeed:lanes`), a blue one for a minimum speed, and the national limit's or a
//!   motorway's sign where the road starts to have it.

use crate::crossings::{Cross, Mark, cross, line, painted};
use crate::fit::{Section, SectionLines};
use crate::paint::Kind;
use crate::reference::{Point, add, len, scale, sub};
use crate::roadside::{StripKind, Travel};
use crate::signs::on_road;
use crate::store::{Store, Tags};
use crate::tags::lanes::{Direction, DriveSide};
use crate::tags::profile::Profile;
use crate::tags::tag;

const WHITE: [u8; 4] = [255, 255, 255, 230];
const YELLOW: [u8; 4] = [255, 204, 0, 235];

/// A pictogram painted on the road
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Pictogram {
    Cycle,
    /// a cycle with two chevrons ahead of it
    Shared,
    Pedestrian,
    Wheelchair,
    Hov,
    Airport,
    Motorway,
}

impl Pictogram {
    /// its picture, as the label layer knows it (`modules/lanes/engine/pictures.ts`)
    fn picture(self) -> &'static str {
        match self {
            Pictogram::Cycle => "maki-bicycle",
            Pictogram::Shared => "lanes-sharrow",
            Pictogram::Pedestrian => "temaki-pedestrian",
            Pictogram::Wheelchair => "maki-wheelchair",
            Pictogram::Hov => "lanes-hov",
            Pictogram::Airport => "maki-airport",
            Pictogram::Motorway => "lanes-motorway",
        }
    }
}

/// Where a symbol is painted: its middle, and the way it is read (a unit vector)
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Spot {
    pub at: Point,
    pub ahead: Point,
}

impl Spot {
    fn p(&self, x: f64, y: f64) -> Point {
        let right = [self.ahead[1], -self.ahead[0]];
        add(self.at, add(scale(right, x), scale(self.ahead, y)))
    }

    /// The spot `y` metres further on
    fn on(&self, y: f64) -> Spot {
        Spot {
            at: self.p(0.0, y),
            ahead: self.ahead,
        }
    }
}

/// A picture (`modules/lanes/engine/pictures.ts`) painted `size` metres across
fn picture(name: &str, spot: Spot, size: f64, colour: [u8; 4], out: &mut Vec<Mark>) {
    let bearing = spot.ahead[0].atan2(spot.ahead[1]);
    out.push(painted(spot.at, on_road(name, size, colour).facing(Some(bearing))));
}

/// A pictogram `length` metres long
pub fn pictogram(p: Pictogram, spot: Spot, length: f64, colour: [u8; 4], out: &mut Vec<Mark>) {
    picture(p.picture(), spot, length, colour, out);
}

/// Words one over another along the lane and `width` metres across, the first furthest on
fn words(text: &str, spot: Spot, width: f64, colour: [u8; 4], out: &mut Vec<Mark>) {
    picture(&format!("write:{text}"), spot, width, colour, out);
}

/// How wide words painted at a node are, in metres: by their longest word, no wider than a lane
pub fn words_width(text: &str) -> f64 {
    let longest = text.split_whitespace().map(|w| w.chars().count()).max().unwrap_or(1);
    (longest as f64 * 1.1).clamp(1.5, 3.4)
}

/// how wide a speed limit painted at a node is
pub const LIMIT_M: f64 = 2.6;

/// Words mapped as painted on the road (`road_marking=text`, a symbol's name)
pub fn mapped_words(text: &str, spot: Spot, colour: [u8; 4], out: &mut Vec<Mark>) {
    words(text, spot, words_width(text), colour, out);
}

/// A painted speed limit: its number in a red ring
pub fn painted_limit(number: &str, spot: Spot, out: &mut Vec<Mark>) {
    sign(&Limit::Number(number.to_owned()), spot, LIMIT_M, out);
}

/// What is painted in an approach's lane [`APPROACH_M`] before its line (as today): STOP where traffic stops, a
/// triangle pointing at the driver where it gives way. `spot` is the lane's middle at the line, `width` the lane's.
pub fn approach_mark(stop: bool, spot: Spot, width: f64, out: &mut Vec<Mark>) {
    let size = (width * 0.8).min(2.5);
    let spot = spot.on(-APPROACH_M);
    if stop {
        words("STOP", spot, size, WHITE, out);
    } else {
        let k = size / 20.0;
        let ring = [[-7.0, 10.0], [7.0, 10.0], [0.0, -10.0]].map(|[x, y]| spot.p(x * k, y * k));
        out.push(line(ring.to_vec(), 2.0 * k, 0.0, 0.0, WHITE, true));
    }
}

/// how far before its line an approach's painted word or triangle is
const APPROACH_M: f64 = 4.0;

/// `road_marking=symbol`'s pictogram for a `symbol=*`
pub fn pictogram_of(symbol: &str) -> Option<Pictogram> {
    Some(match symbol {
        "bicycle" | "cycle" | "cyclist" | "bicycle_lane" => Pictogram::Cycle,
        "pedestrian" => Pictogram::Pedestrian,
        "wheelchair" => Pictogram::Wheelchair,
        "hov" => Pictogram::Hov,
        "airport" => Pictogram::Airport,
        "motorway" => Pictogram::Motorway,
        _ => return None,
    })
}

/// A pictogram mapped on a road's node: `length` metres long (2 untagged) in its `colour`, read the way its way runs, or
/// against it with `direction=backward`
pub(crate) fn node_symbol(c: &Cross, tags: &Tags, out: &mut Vec<Mark>) {
    if tag(tags, "road_marking") != Some("symbol") {
        return;
    }
    let Some(p) = tag(tags, "symbol").and_then(pictogram_of) else {
        return;
    };
    let backward = tag(tags, "direction") == Some("backward");
    let spot = Spot {
        at: c.at,
        ahead: scale(c.dir, if c.way_forward != backward { 1.0 } else { -1.0 }),
    };
    mapped_pictogram(p, tags, spot, out);
}

/// A pictogram mapped on a node, `length` metres long (2 untagged) in its `colour`
pub fn mapped_pictogram(p: Pictogram, tags: &Tags, spot: Spot, out: &mut Vec<Mark>) {
    let length = crate::features::metres(tags, "length")
        .filter(|l| *l < 10.0)
        .unwrap_or(2.0);
    let colour = crate::markings::read_colour(tag(tags, "colour"), WHITE);
    pictogram(p, spot, length, colour, out);
}

/// A line measured along: how far each of its points is from its start
pub(crate) struct Measured<'a> {
    points: &'a [Point],
    far: Vec<f64>,
}

impl Measured<'_> {
    pub(crate) fn new(points: &[Point]) -> Measured<'_> {
        let mut far = Vec::with_capacity(points.len());
        let mut total = 0.0;
        for (i, p) in points.iter().enumerate() {
            if i > 0 {
                total += len(sub(*p, points[i - 1]));
            }
            far.push(total);
        }
        Measured { points, far }
    }

    pub(crate) fn length(&self) -> f64 {
        self.far.last().copied().unwrap_or(0.0)
    }

    /// The point `s` metres along it
    pub(crate) fn at(&self, s: f64) -> Option<Point> {
        let k = self.far.partition_point(|f| *f <= s).max(1);
        let (Some(a), Some(b)) = (self.points.get(k - 1), self.points.get(k)) else {
            return self.points.last().copied();
        };
        let l = self.far[k] - self.far[k - 1];
        Some(add(
            *a,
            scale(sub(*b, *a), if l > 0.0 { (s - self.far[k - 1]) / l } else { 0.0 }),
        ))
    }
}

/// The spots down the middle of two lines, the first `first` metres from the end travel starts at, then every
/// `every` (none given: one, in the middle), each with the width there
fn spots(a: &[Point], b: &[Point], with: bool, first: f64, every: Option<f64>) -> Vec<(Spot, f64)> {
    let (a, b) = (Measured::new(a), Measured::new(b));
    let (la, lb) = (a.length(), b.length());
    let total = la.min(lb);
    // (both lines run along the road; the same share of each is near enough opposite)
    let at = |s: f64| -> Option<(Spot, f64)> {
        let share = if with { s / total } else { 1.0 - s / total };
        let near = |share: f64| -> Option<(Point, f64)> {
            let (p, q) = (a.at(share * la)?, b.at(share * lb)?);
            Some((scale(add(p, q), 0.5), len(sub(q, p))))
        };
        let step = 0.5 / total;
        let (here, width) = near(share)?;
        let (before, after) = (near((share - step).max(0.0))?.0, near((share + step).min(1.0))?.0);
        let d = sub(after, before);
        let l = len(d);
        (l > 1e-6).then(|| {
            let ahead = scale(d, if with { 1.0 / l } else { -1.0 / l });
            (Spot { at: here, ahead }, width)
        })
    };
    match every {
        None => at(total / 2.0).filter(|_| total > 6.0).into_iter().collect(),
        Some(every) => (0..)
            .map(|i| first + f64::from(i) * every)
            .take_while(|s| *s <= total - first)
            .filter_map(at)
            .collect(),
    }
}

/// a cycle symbol stands this far past the direction arrow before it ([`crate::mesh`]'s cycle arrows), which come as often
const CYCLE_FIRST_M: f64 = 14.0;
const CYCLE_EVERY_M: f64 = 40.0;

/// The symbols and words painted in a road's lanes and the strips beside them
pub fn lane_symbols(store: &Store, sections: &[Section], lines: &[SectionLines], looks: &[Vec<Kind>]) -> Vec<Mark> {
    let mut out = vec![];
    for ((section, laid), kinds) in sections.iter().zip(lines).zip(looks) {
        // (none where the junctions at a road's ends cover it)
        let (Some(way), Some(_)) = (store.way(section.way), laid.paint_cut) else {
            continue;
        };
        let paint = store.profile(section.way).and_then(|p| p.paint.as_ref());
        // in the lanes
        let lanes = laid.edges.len().saturating_sub(1);
        let lane = |k: usize| (&laid.edges[k][..], &laid.edges[k + 1][..]);
        if let Some(text) = paint.and_then(|p| p.bus_lane_words.as_deref())
            && !matches!(tag(&way.tags, "highway"), Some("busway" | "bus_guideway"))
        {
            for k in (0..lanes).filter(|&k| matches!(kinds.get(k), Some(Kind::Bus | Kind::Psv))) {
                let (a, b) = lane(k);
                for (spot, width) in spots(a, b, section.with_road(k).unwrap_or(true), 15.0, Some(60.0)) {
                    words(text, spot, (width * 0.7).min(2.4), WHITE, &mut out);
                }
            }
        }
        // cycles sharing a lane, by the way's own sides
        for side in [Direction::Backward, Direction::Forward] {
            let name = if side == Direction::Backward { "left" } else { "right" };
            let value = [
                format!("cycleway:{name}"),
                "cycleway:both".to_owned(),
                "cycleway".to_owned(),
            ]
            .iter()
            .find_map(|k| tag(&way.tags, k));
            let (Some(value @ ("shared_lane" | "share_busway")), true) = (value, lanes > 0) else {
                continue;
            };
            // the road's left is the way's, unless the way runs against it
            let left = (name == "left") != section.reversed;
            let from_kerb: Vec<usize> = if left {
                (0..lanes).collect()
            } else {
                (0..lanes).rev().collect()
            };
            let bus = |k: &&usize| matches!(kinds.get(**k), Some(Kind::Bus | Kind::Psv));
            let shared = value == "shared_lane";
            let Some(&k) = from_kerb.iter().find(|k| !shared && bus(k)).or(from_kerb.first()) else {
                continue;
            };
            let (a, b) = lane(k);
            // (past a limit painted where the road starts)
            let first = if shared { 16.0 } else { 25.0 };
            for (spot, width) in spots(a, b, section.with_road(k).unwrap_or(true), first, Some(CYCLE_EVERY_M)) {
                let symbol = if shared { Pictogram::Shared } else { Pictogram::Cycle };
                pictogram(symbol, spot, (width * 0.6).min(2.4), WHITE, &mut out);
            }
        }
        // and beside them
        for (side, strips) in section.road_strips().into_iter().enumerate() {
            for (i, strip) in strips.iter().enumerate() {
                let edge = if side == 0 {
                    laid.edges.first()
                } else {
                    laid.edges.last()
                };
                let inner = if i == 0 { edge } else { laid.sides[side].get(i - 1) };
                let (Some(inner), Some(outer)) = (inner, laid.sides[side].get(i)) else {
                    continue;
                };
                match strip.kind {
                    StripKind::CycleLane | StripKind::CycleTrack => {
                        let Some(cycle) = &strip.cycle else { continue };
                        let ways = match cycle.travel {
                            Travel::Both => vec![(true, CYCLE_FIRST_M - 4.0), (false, CYCLE_FIRST_M - 4.0)],
                            Travel::Forward => vec![(!section.reversed, CYCLE_FIRST_M)],
                            Travel::Backward => vec![(section.reversed, CYCLE_FIRST_M)],
                        };
                        for (with, first) in ways {
                            for (spot, width) in spots(inner, outer, with, first, Some(CYCLE_EVERY_M)) {
                                pictogram(Pictogram::Cycle, spot, (width * 1.4).min(1.8), WHITE, &mut out);
                            }
                        }
                    }
                    StripKind::BusBay => {
                        let Some(text) = paint.and_then(|p| p.bus_stop_words.as_deref()) else {
                            continue;
                        };
                        let nearest = if side == 0 { 0 } else { lanes.saturating_sub(1) };
                        let with = section.with_road(nearest).unwrap_or(true);
                        for (spot, width) in spots(inner, outer, with, 0.0, None) {
                            words(text, spot, (width * 0.7).min(2.4), YELLOW, &mut out);
                        }
                        // the box round it, set in from the strip's edges
                        let inset = |from: &[Point], to: &[Point]| -> Vec<Point> {
                            let pairs = from.iter().zip(to);
                            pairs.map(|(p, q)| add(*p, scale(sub(*q, *p), 0.12))).collect()
                        };
                        if inner.len() == outer.len() {
                            let mut ring = inset(inner, outer);
                            ring.extend(inset(outer, inner).into_iter().rev());
                            out.push(line(ring, 0.15, 1.0, 0.5, YELLOW, true));
                        }
                    }
                    _ => {}
                }
            }
        }
    }
    out
}

/// A road's limit as signs show it
#[derive(Clone, Debug, PartialEq, Eq)]
enum Limit {
    /// a number, as tagged (without its unit)
    Number(String),
    National,
    Motorway,
    None,
}

/// `30 mph` as `30`; `None` for what isn't a plain number
fn plain(value: &str) -> Option<String> {
    let v = value.trim();
    let digits: String = v.chars().take_while(char::is_ascii_digit).collect();
    let unit = v[digits.len()..].trim().to_ascii_lowercase();
    (!digits.is_empty() && matches!(unit.as_str(), "" | "mph" | "km/h" | "kmh" | "kph" | "knots")).then_some(digits)
}

/// The limit for traffic one way along a way: `maxspeed:<direction>`, else `maxspeed`, or what its type sets
fn limit(tags: &Tags, forward: bool, profile: Option<&Profile>) -> Limit {
    let own = tag(
        tags,
        if forward {
            "maxspeed:forward"
        } else {
            "maxspeed:backward"
        },
    );
    if let Some(n) = own.and_then(plain) {
        return Limit::Number(n);
    }
    let kind = ["maxspeed:type", "source:maxspeed", "maxspeed"]
        .iter()
        .filter_map(|k| tag(tags, k))
        .find(|v| v.len() > 3 && v.is_char_boundary(2) && v.as_bytes()[2] == b':');
    let posted = tag(tags, "maxspeed");
    match (kind, posted) {
        (Some("GB:motorway"), _) => Limit::Motorway,
        (Some("GB:nsl_single" | "GB:nsl_dual"), _) | (_, Some("national" | "none")) => Limit::National,
        (_, Some(v)) if plain(v).is_some() => plain(v).map_or(Limit::None, Limit::Number),
        (Some(kind), _) => profile
            .and_then(|p| p.speed_type(kind))
            .and_then(plain)
            .map_or(Limit::None, Limit::Number),
        _ => Limit::None,
    }
}

/// how far in from where a limit starts it is painted
const ROUNDEL_IN_M: f64 = 10.0;

/// The speed limits painted in the lanes where they change along the road, and where a lane has its own
pub fn speed_marks(store: &Store, sections: &[Section], lines: &[SectionLines]) -> Vec<Mark> {
    let mut out = vec![];
    let tags_of = |k: usize| store.way(sections[k].way).map(|w| &w.tags);
    for (k, (section, laid)) in sections.iter().zip(lines).enumerate() {
        let Some(tags) = tags_of(k) else { continue };
        let own_lanes = tags
            .iter()
            .any(|(key, _)| key.starts_with("maxspeed:lanes") || key.starts_with("minspeed"));
        let centre = Measured::new(&laid.centre);
        let total = centre.length();
        if total < 2.0 * ROUNDEL_IN_M {
            continue;
        }
        let profile = store.profile(section.way);
        for with in [true, false] {
            let before = if with {
                k.checked_sub(1)
            } else {
                Some(k + 1).filter(|j| *j < sections.len())
            };
            let forward = with != section.reversed;
            let here = limit(tags, forward, profile);
            let was = before.and_then(|j| Some(limit(tags_of(j)?, with != sections[j].reversed, profile)));
            let changed = was.as_ref().is_some_and(|w| *w != Limit::None && *w != here);
            if !changed && !own_lanes {
                continue;
            }
            let place = centre.at(if with { ROUNDEL_IN_M } else { total - ROUNDEL_IN_M });
            let keep_left = store.drive_side(section.way) == DriveSide::Left;
            let Some(c) = place.and_then(|p| cross(section, laid, p, keep_left)) else {
                continue;
            };
            for (i, r) in section.refs().iter().enumerate() {
                if section.with_road(i) != Some(with) {
                    continue;
                }
                let lane = &section.layout.model.lanes[r.direction.index()][r.index];
                let own = |key: &str| lane.value(key).and_then(plain);
                let (Some(&l), Some(&r)) = (c.edges.get(i), c.edges.get(i + 1)) else {
                    continue;
                };
                let ahead = scale(c.dir, if with { 1.0 } else { -1.0 });
                let spot = Spot {
                    at: add(c.at, scale(c.normal, (l + r) / 2.0)),
                    ahead,
                };
                let size = ((r - l).abs() * 0.85).min(3.0);
                let shown = match own("maxspeed:lanes") {
                    Some(n) => Some(Limit::Number(n)).filter(|n| changed || *n != here),
                    None => changed.then(|| here.clone()),
                };
                let mut on = 0.0;
                if let Some(l) = shown.filter(|l| *l != Limit::None) {
                    sign(&l, spot, size, &mut out);
                    on = size + 1.5;
                }
                let least = own("minspeed:lanes").or_else(|| tag(tags, "minspeed").and_then(plain));
                let least_was = before.and_then(|j| tag(tags_of(j)?, "minspeed").and_then(plain));
                if let Some(n) = least
                    && Some(&n) != least_was.as_ref()
                {
                    picture(&format!("roundel:min:{n}"), spot.on(on), size, WHITE, &mut out);
                }
            }
        }
    }
    out
}

/// A limit's sign painted `size` metres across: a number in a red ring, the national limit's band, a motorway's bridge
fn sign(limit: &Limit, spot: Spot, size: f64, out: &mut Vec<Mark>) {
    let name = match limit {
        Limit::Number(n) => format!("roundel:{n}"),
        Limit::National => "roundel:national".to_owned(),
        Limit::Motorway => "roundel:motorway".to_owned(),
        Limit::None => return,
    };
    picture(&name, spot, size, WHITE, out);
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_symbol_lies_the_way_its_lane_runs() {
        let mut out = vec![];
        let east = Spot {
            at: [3.0, 4.0],
            ahead: [1.0, 0.0],
        };
        words("BUS LANE", east, 2.4, WHITE, &mut out);
        sign(&Limit::Number("30".to_owned()), east, 2.0, &mut out);
        sign(&Limit::None, east, 2.0, &mut out);
        assert_eq!(out.len(), 2);
        assert_eq!(out[0].points, [[3.0, 4.0]]);
        let sign = out[0].sign.as_ref().unwrap();
        assert_eq!(sign.label.text, "write:BUS LANE|2.4|");
        assert!((sign.facing.unwrap() - std::f64::consts::FRAC_PI_2).abs() < 1e-9);
        assert_eq!(out[1].sign.as_ref().unwrap().label.text, "roundel:30|2|");
    }

    #[test]
    fn a_limit_is_read_for_each_direction() {
        let gb = Profile::of("GB");
        let of = |pairs: &[(&str, &str)], forward| {
            let tags: Tags = pairs.iter().map(|(k, v)| ((*k).to_owned(), (*v).to_owned())).collect();
            limit(&tags, forward, Some(gb))
        };
        let n = |v: &str| Limit::Number(v.to_owned());
        assert_eq!(of(&[("maxspeed", "30 mph")], true), n("30"));
        let split = [("maxspeed", "40 mph"), ("maxspeed:backward", "30 mph")];
        assert_eq!((of(&split, true), of(&split, false)), (n("40"), n("30")));
        // the national limit is a sign, never a number
        assert_eq!(
            of(&[("maxspeed", "60 mph"), ("maxspeed:type", "GB:nsl_single")], true),
            Limit::National
        );
        assert_eq!(
            of(&[("maxspeed", "70 mph"), ("source:maxspeed", "GB:motorway")], true),
            Limit::Motorway
        );
        assert_eq!(of(&[("maxspeed", "signals")], true), Limit::None);
        assert_eq!(of(&[], true), Limit::None);
    }
}
