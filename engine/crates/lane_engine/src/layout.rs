//! A way's lanes across the road: each lane's width, the lane edges, and where the way line lies on them at each end
//! (wiki: Proposal:Placement). This is `modules/lanes/geometry/layout.ts`'s `laneLayout` in Rust, giving the same
//! answers; the tests compare the two on main's placement cases and on every way in the yardstick's data. A `width`
//! is shared by the lanes once the [roadside](crate::roadside) strips on the carriageway (cycle lanes, parking) take
//! theirs.
//!
//! Offsets are in metres across the way, right positive, looking along it. `edges` are the lane edges from the
//! carriageway's middle; the way line lies `shift` to the left of that middle, so a lane edge is `edge + shift` from
//! the way line.

use crate::json::Json;
use crate::network::is_lane_road;
use crate::paint::lane_kind;
use crate::roadside::{LaneKinds, Roadside, roadside};
use crate::store::{Id, Store, Tags};
use crate::tags::lanes::{
    CountSource, Direction, LaneModel, LaneRef, built_highway, lane_oneway, lane_refs_in_way_order, parse_lanes,
};
use crate::tags::profile::Profile;
use crate::tags::tag;

/// The width of a lane where neither the tags nor the profile give one, in metres (iD's own for a track)
const FALLBACK_LANE_WIDTH: f64 = 3.0;
/// A `width` shared among lanes leaves each at least this, or it is shared as if no lane had a width of its own
const MINIMUM_LANE_WIDTH: f64 = 2.0;

/// Whose lanes a `placement` value counts: every lane (`placement`), or one direction's (`placement:forward`)
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Scope {
    Way,
    Forward,
    Backward,
}

/// One end of a way
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum End {
    Start,
    End,
}

impl End {
    pub fn as_str(self) -> &'static str {
        match self {
            End::Start => "start",
            End::End => "end",
        }
    }
}

/// A strip down the middle of a two-way road that no lane uses, flush with it (`median=*`, Proposal:Flush highway
/// median; a raised one is two ways with an island between)
#[derive(Clone, Debug, PartialEq)]
pub struct Median {
    /// the lane edge it is over, in the way's order: between the lanes of its two directions
    pub at: usize,
    /// metres
    pub width: f64,
    /// what it is made of (`median:surface`, or a surface as its value), or `None` painted on the road
    pub surface: Option<String>,
    /// painted with stripes (`median=stripes`)
    pub stripes: bool,
    /// whether the road's `width` is tagged, kerb to kerb: the lanes beside it are the narrower for it
    pub inside: bool,
}

/// How wide a median is where `median:width` doesn't say, in metres
const MEDIAN_M: f64 = 2.0;

/// A way's median, between the lanes of its two directions where nothing else is
fn median(tags: &Tags, refs: &[LaneRef], inside: bool) -> Option<Median> {
    let value = tag(tags, "median").filter(|v| !matches!(*v, "no" | "none"))?;
    let mut changes = (1..refs.len()).filter(|&k| refs[k - 1].direction != refs[k].direction);
    let (at, None) = (changes.next()?, changes.next()) else {
        return None;
    };
    if refs.iter().any(|r| r.direction == Direction::BothWays) {
        return None;
    }
    let surface = tag(tags, "median:surface").or(match value {
        "yes" | "stripes" => None,
        "surface" | "island" => Some("concrete"),
        v => Some(v),
    });
    Some(Median {
        at,
        width: parse_width(tag(tags, "median:width"))
            .filter(|w| *w > 0.0)
            .unwrap_or(MEDIAN_M),
        surface: surface.map(str::to_owned),
        stripes: value == "stripes",
        inside,
    })
}

/// A way's lanes across the road
#[derive(Clone, Debug, PartialEq)]
pub struct WayLayout {
    pub model: LaneModel,
    /// the lanes, left to right looking along the way
    pub refs: Vec<LaneRef>,
    /// each lane's width in metres
    pub widths: Vec<f64>,
    /// the carriageway's width in metres
    pub total: f64,
    /// lane edges from the carriageway's middle, left kerb first
    pub edges: Vec<f64>,
    /// where the carriageway's middle is from the way line at the way's first and last node (right positive)
    pub shift_start: f64,
    pub shift_end: f64,
    /// whether a placement tag (or the road joined at that end) put it there, rather than the middle by default
    pub placed: (bool, bool),
    /// lanes changing width along the way: each lane's width at each end
    pub widths_along: Option<(Vec<f64>, Vec<f64>)>,
    /// the ends whose kerbs are the joining road's (`placement=transition`, or an end with no placement of its own)
    pub joined: (bool, bool),
    /// whether the lane count or a width is a default rather than tagged
    pub assumed: bool,
    /// what lies beside the lanes on each side, and the kerb paint for parking restrictions
    pub roadside: Roadside,
    pub median: Option<Median>,
}

/// Reads a width like `3.5`, `3.5 m` or `12'6"` into metres, as `layout.ts`'s `parseWidth` does
pub fn parse_width(value: Option<&str>) -> Option<f64> {
    let v = value?.trim();
    let number = |s: &str| -> Option<f64> {
        let (whole, fraction) = s.split_once('.').unwrap_or((s, ""));
        let digits = |t: &str| !t.is_empty() && t.bytes().all(|b| b.is_ascii_digit());
        (digits(whole) && (fraction.is_empty() && !s.ends_with('.') || digits(fraction)))
            .then(|| s.parse().ok())
            .flatten()
    };
    let metres = v.strip_suffix('m').unwrap_or(v).trim_end();
    if let Some(n) = number(metres)
        && (v.ends_with('m') || metres == v)
    {
        return Some(n);
    }
    let (feet, inches) = v.split_once('\'')?;
    if feet.is_empty() || !feet.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    let feet: f64 = feet.parse().ok()?;
    let inches = inches.trim_start();
    if inches.is_empty() {
        return Some(feet * 0.3048);
    }
    let inches = number(inches.strip_suffix('"')?)?;
    Some(feet * 0.3048 + inches * 0.0254)
}

fn default_lane_width(tags: &Tags, profile: Option<&Profile>) -> f64 {
    built_highway(tags)
        .and_then(|h| profile.and_then(|p| p.lane_width(h)))
        .unwrap_or(FALLBACK_LANE_WIDTH)
}

/// `left_of:3` as its side and lane number
fn placement_value(value: &str) -> Option<(&str, usize)> {
    let (side, n) = value.trim().split_once(':')?;
    if !matches!(side, "left_of" | "right_of" | "middle_of") || n.is_empty() || !n.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    Some((side, n.parse().ok()?))
}

/// The shift that puts the way line on the lane edge or middle a `placement` value names
fn placement_shift(value: Option<&str>, scope: Scope, refs: &[LaneRef], edges: &[f64]) -> Option<f64> {
    let (side, n) = placement_value(value?)?;
    let k = match scope {
        Scope::Way => n.checked_sub(1)?,
        Scope::Forward | Scope::Backward => {
            let direction = if scope == Scope::Forward {
                Direction::Forward
            } else {
                Direction::Backward
            };
            refs.iter().position(|r| r.direction == direction && r.index + 1 == n)?
        }
    };
    if k >= refs.len() {
        return None;
    }
    let (left, right) = (edges[k], edges[k + 1]);
    // backward drivers look the other way, so their left is the way's right
    let (near, far) = if scope == Scope::Backward {
        (right, left)
    } else {
        (left, right)
    };
    let pos = match side {
        "left_of" => near,
        "right_of" => far,
        _ => (left + right) / 2.0,
    };
    Some(-pos)
}

/// The way line's offset from the carriageway's middle at one end, from the tags alone
fn tagged_shift(tags: &Tags, end: End, refs: &[LaneRef], edges: &[f64]) -> Option<f64> {
    placement_in_force(tags, end, refs, edges).map(|(_, shift)| shift)
}

/// The placement tag that fixes one end of a way, if any, as `key=value`, and the shift it gives
pub fn placement_in_force(tags: &Tags, end: End, refs: &[LaneRef], edges: &[f64]) -> Option<(String, f64)> {
    let e = end.as_str();
    let keys = [
        (format!("placement:forward:{e}"), Scope::Forward),
        (format!("placement:backward:{e}"), Scope::Backward),
        (format!("placement:{e}"), Scope::Way),
        ("placement:forward".to_owned(), Scope::Forward),
        ("placement:backward".to_owned(), Scope::Backward),
        ("placement".to_owned(), Scope::Way),
    ];
    keys.iter().find_map(|(key, scope)| {
        let value = tag(tags, key)?;
        placement_shift(Some(value), *scope, refs, edges).map(|shift| (format!("{key}={value}"), shift))
    })
}

/// How near a placement must put the way line to where the fit moved it, for the fit to suggest it, in metres
pub const SUGGEST_M: f64 = 0.3;

/// The placement tag (`key`, `value`) that puts the way line where the fit moved it (`shift`, as [`WayLayout`]'s),
/// if one is within [`SUGGEST_M`] and off the carriageway's middle: `placement` on a one-way road, else
/// `placement:forward` or `placement:backward`, counting that direction's lanes, as the wiki tags it
pub fn suggest_placement(refs: &[LaneRef], edges: &[f64], shift: f64) -> Option<(String, String)> {
    if shift.abs() < SUGGEST_M {
        return None;
    }
    let one_way = !refs.iter().any(|r| r.direction == Direction::Backward)
        || !refs.iter().any(|r| r.direction == Direction::Forward);
    let scopes: &[(&str, Scope)] = if one_way {
        &[("placement", Scope::Way)]
    } else {
        &[
            ("placement:forward", Scope::Forward),
            ("placement:backward", Scope::Backward),
        ]
    };
    let mut best: Option<(f64, String, String)> = None;
    for (key, scope) in scopes {
        for n in 1..=refs.len() {
            for side in ["left_of", "middle_of", "right_of"] {
                let value = format!("{side}:{n}");
                if let Some(at) = placement_shift(Some(&value), *scope, refs, edges) {
                    let off = (at - shift).abs();
                    if off <= SUGGEST_M && best.as_ref().is_none_or(|b| off < b.0 - 1e-9) {
                        best = Some((off, (*key).to_owned(), value));
                    }
                }
            }
        }
    }
    best.map(|(_, key, value)| (key, value))
}

fn is_placement_key(key: &str) -> bool {
    key == "placement" || key.starts_with("placement:")
}

/// Whether the way line's place at either end comes from the roads joining it there: `placement=transition`, or a
/// placement given for one end only, as the wiki says the rest can be taken from the roads either side
pub fn placement_joins_neighbours(tags: &Tags) -> bool {
    if !tags.iter().any(|(k, _)| is_placement_key(k)) {
        return false;
    }
    if tags
        .iter()
        .any(|(k, v)| is_placement_key(k) && v.trim() == "transition")
    {
        return true;
    }
    let ended = |end: &str| {
        tags.iter().any(|(k, _)| {
            let rest = k
                .strip_prefix("placement:forward:")
                .or_else(|| k.strip_prefix("placement:backward:"))
                .or_else(|| k.strip_prefix("placement:"));
            rest.is_some() && k.ends_with(&format!(":{end}"))
        })
    };
    let plain = ["placement", "placement:forward", "placement:backward"]
        .iter()
        .any(|k| tag(tags, k).and_then(placement_value).is_some());
    !plain && ended("start") != ended("end")
}

/// The road a way carries on from at one of its ends: the only other road there, or the one ending there that is the
/// same road (by name, else by class)
fn joined_road(store: &Store, way_id: Id, node: Id) -> Option<Id> {
    let way = store.way(way_id)?;
    let others: Vec<Id> = store
        .ways_of(node)
        .iter()
        .copied()
        .filter(|&w| w != way_id && store.way(w).is_some_and(is_lane_road))
        .collect();
    let ending: Vec<Id> = others
        .iter()
        .copied()
        .filter(|&w| {
            store
                .way(w)
                .is_some_and(|o| o.nodes.first() == Some(&node) || o.nodes.last() == Some(&node))
        })
        .collect();
    if others.len() == 1 {
        return ending.first().copied();
    }
    let name = tag(&way.tags, "name").filter(|n| !n.is_empty());
    let highway = tag(&way.tags, "highway");
    let score = |w: Id| -> u32 {
        let tags = &store.way(w).map_or(&[][..], |o| o.tags.as_slice()).to_vec();
        let named = name.is_some() && tag(tags, "name") == name;
        u32::from(named) * 2 + u32::from(tag(tags, "highway") == highway)
    };
    let mut ranked: Vec<(Id, u32)> = ending.iter().map(|&w| (w, score(w))).filter(|(_, s)| *s > 0).collect();
    ranked.sort_by_key(|r| std::cmp::Reverse(r.1));
    match ranked.as_slice() {
        [only] => Some(only.0),
        [first, second, ..] if first.1 > second.1 => Some(first.0),
        _ => None,
    }
}

impl WayLayout {
    /// How much its median takes beyond its lanes, metres
    fn median_width(&self) -> f64 {
        self.median.as_ref().filter(|m| !m.inside).map_or(0.0, |m| m.width)
    }

    /// Its lanes' widths as they are drawn, in the way's order: those either side of a median reach its middle
    pub fn with_median(&self, mut widths: Vec<f64>) -> Vec<f64> {
        if let Some(m) = &self.median {
            for k in [m.at - 1, m.at] {
                widths[k] += self.median_width() / 2.0;
            }
        }
        widths
    }

    /// Lane widths and kerbs at the way's first or last node, as offsets from the way line
    pub fn kerbs_at(&self, at_start: bool) -> (Vec<f64>, [f64; 2]) {
        let widths = match &self.widths_along {
            Some((start, end)) => {
                if at_start {
                    start.clone()
                } else {
                    end.clone()
                }
            }
            None => self.widths.clone(),
        };
        let total = widths.iter().sum::<f64>() + self.median_width();
        let shift = if at_start { self.shift_start } else { self.shift_end };
        (widths, [shift - total / 2.0, shift + total / 2.0])
    }

    pub fn to_json(&self) -> Json {
        let nums = |v: &[f64]| Json::Arr(v.iter().map(|x| Json::Num(*x)).collect());
        Json::obj([
            (
                "lanes",
                Some(Json::Arr(
                    self.refs
                        .iter()
                        .map(|r| Json::from(format!("{}:{}", r.direction.as_str(), r.index)))
                        .collect(),
                )),
            ),
            ("widths", Some(nums(&self.widths))),
            ("total", Some(Json::Num(self.total))),
            ("edges", Some(nums(&self.edges))),
            ("shiftStart", Some(Json::Num(self.shift_start))),
            ("shiftEnd", Some(Json::Num(self.shift_end))),
            (
                "widthsAlong",
                self.widths_along
                    .as_ref()
                    .map(|(s, e)| Json::obj([("start", Some(nums(s))), ("end", Some(nums(e)))])),
            ),
            (
                "joined",
                (self.joined.0 || self.joined.1).then(|| {
                    Json::obj([
                        ("start", Some(self.joined.0.into())),
                        ("end", Some(self.joined.1.into())),
                    ])
                }),
            ),
            ("assumed", Some(self.assumed.into())),
            ("roadside", Some(self.roadside.to_json())),
        ])
    }
}

/// Where the road joining a way at one end has its kerbs there, as offsets from this way's line
fn joined_kerbs(store: &Store, way_id: Id, at_start: bool) -> Option<(Vec<f64>, [f64; 2])> {
    let way = store.way(way_id)?;
    let node = if at_start {
        *way.nodes.first()?
    } else {
        *way.nodes.last()?
    };
    let other_id = joined_road(store, way_id, node)?;
    let other = store.way(other_id)?;
    let layout = way_layout(store, other_id, 1)?;
    let other_at_start = other.nodes.first() == Some(&node);
    let (widths, [left, right]) = layout.kerbs_at(other_at_start);
    // the other road runs on from this one, or against it
    Some(if other_at_start != at_start {
        (widths, [left, right])
    } else {
        (widths.into_iter().rev().collect(), [-right, -left])
    })
}

/// The edges of lanes this wide side by side, from the middle of them all
fn edges_of(widths: &[f64]) -> Vec<f64> {
    let mut edges = vec![-widths.iter().sum::<f64>() / 2.0];
    for w in widths {
        edges.push(edges[edges.len() - 1] + w);
    }
    edges
}

/// A way's lanes across the road, as `laneLayout` gives them (`depth` 1 for a road joining another, whose own joins
/// are not followed)
pub fn way_layout(store: &Store, way_id: Id, depth: u32) -> Option<WayLayout> {
    let way = store.way(way_id)?;
    let tags = &way.tags;
    let drive_side = store.drive_side(way_id);
    let model = parse_lanes(tags, drive_side);
    let refs = lane_refs_in_way_order(&model);
    let count = refs.len();
    let value = |r: &LaneRef, id: &str| model.lanes[r.direction.index()][r.index].value(id).map(str::to_owned);
    let kinds: Vec<_> = refs
        .iter()
        .map(|r| lane_kind(&model.lanes[r.direction.index()][r.index], tags, r.direction))
        .collect();
    let roadside = roadside(tags, drive_side, lane_oneway(tags), LaneKinds::of(&kinds));

    // `width` is the carriageway kerb to kerb, cycle lanes and parking on the road included (wiki: Key:width), so the
    // lanes have what those leave; lanes with no `width:lanes` share what the others leave
    // (a road whose two ends are given, `width:start` and `width:end`, is as wide as both on average between them)
    let end_kerbs = |end: &str| {
        ["width", "width:carriageway", "est_width"]
            .iter()
            .find_map(|key| parse_width(tag(tags, &format!("{key}:{end}"))))
    };
    let kerbs_along = (end_kerbs("start"), end_kerbs("end"));
    let kerb_to_kerb = parse_width(tag(tags, "width"))
        .or_else(|| parse_width(tag(tags, "width:carriageway")))
        .or_else(|| parse_width(tag(tags, "est_width")))
        .or_else(|| Some((kerbs_along.0? + kerbs_along.1?) / 2.0));
    let tagged: Vec<Option<f64>> = refs
        .iter()
        .map(|r| parse_width(value(r, "width:lanes").as_deref()))
        .collect();
    let mut per_lane = default_lane_width(tags, store.profile(way_id));
    if let Some(kerbs) = kerb_to_kerb {
        let untagged = tagged.iter().filter(|w| w.is_none()).count();
        let left = kerbs - roadside.on_carriageway() - tagged.iter().flatten().sum::<f64>();
        // (a width too narrow for its lanes and strips is shared out as tagged)
        per_lane = if untagged > 0 && left / untagged as f64 >= MINIMUM_LANE_WIDTH {
            left / untagged as f64
        } else {
            kerbs / count as f64
        };
    }
    let mut assumed = model.count_source != CountSource::Tagged;
    // the Lane width setting draws every lane wider or narrower, tagged or not
    let scale = store.width_scale();
    let widths: Vec<f64> = tagged
        .iter()
        .map(|t| {
            if t.is_none() && kerb_to_kerb.is_none() {
                assumed = true;
            }
            t.unwrap_or(per_lane) * scale
        })
        .collect();

    // lanes changing width along the way: at each end a lane's own `width:lanes:start` (or `:end`), and the other lanes
    // sharing what those leave of the road's `width:start` as they share the rest of the way, else as wide as there
    let along = |id: &str, kerbs: Option<f64>| -> Vec<f64> {
        let own: Vec<Option<f64>> = refs.iter().map(|r| parse_width(value(r, id).as_deref())).collect();
        let shared: f64 = own
            .iter()
            .zip(&widths)
            .filter(|(o, _)| o.is_none())
            .map(|(_, w)| w)
            .sum();
        let left = kerbs.map(|k| k - roadside.on_carriageway() - own.iter().flatten().sum::<f64>());
        let share = match left {
            Some(left) if left >= 0.0 && shared > 0.0 => left * scale / shared,
            _ => 1.0,
        };
        own.iter()
            .zip(&widths)
            .map(|(o, w)| o.map_or(w * share, |t| t * scale))
            .collect()
    };
    let start_widths = along("width:lanes:start", kerbs_along.0);
    let end_widths = along("width:lanes:end", kerbs_along.1);
    let changing = widths
        .iter()
        .enumerate()
        .any(|(i, w)| (start_widths[i] - w).abs() > 0.01 || (end_widths[i] - w).abs() > 0.01);

    let total: f64 = widths.iter().sum();
    let edges = edges_of(&widths);

    // (placement counts the lanes as wide as they are at that end)
    let mut shift_start = tagged_shift(tags, End::Start, &refs, &edges_of(&start_widths));
    let mut shift_end = tagged_shift(tags, End::End, &refs, &edges_of(&end_widths));
    let mut placed = (shift_start.is_some(), shift_end.is_some());
    let mut widths_along = changing.then(|| (start_widths.clone(), end_widths.clone()));
    let mut joined = (false, false);
    if depth == 0 && placement_joins_neighbours(tags) {
        // an end with no placement of its own meets the road joining there kerb to kerb
        let sum = |w: &[f64]| w.iter().sum::<f64>();
        let own = |shift: f64, w: &[f64]| [shift - sum(w) / 2.0, shift + sum(w) / 2.0];
        let others = [
            shift_start
                .is_none()
                .then(|| joined_kerbs(store, way_id, true))
                .flatten(),
            shift_end
                .is_none()
                .then(|| joined_kerbs(store, way_id, false))
                .flatten(),
        ];
        let kerbs = [
            others[0]
                .as_ref()
                .map_or_else(|| own(shift_start.unwrap_or(0.0), &start_widths), |o| o.1),
            others[1]
                .as_ref()
                .map_or_else(|| own(shift_end.unwrap_or(0.0), &end_widths), |o| o.1),
        ];
        for end in 0..2 {
            let Some(other) = &others[end] else { continue };
            // (NaN too)
            if (kerbs[end][1] - kerbs[end][0]).partial_cmp(&0.0) != Some(std::cmp::Ordering::Greater) {
                continue;
            }
            let own_widths = if end == 0 { &start_widths } else { &end_widths };
            let far = kerbs[1 - end];
            // how far each kerb moves out going from this end to the other
            let out_left = kerbs[end][0] - far[0];
            let out_right = far[1] - kerbs[end][1];
            let extra = own_widths.len() as isize - other.0.len() as isize;
            let new_widths: Vec<f64> = if extra == 0 {
                other.0.clone()
            } else if extra > 0 {
                // lanes added along the way open from nothing beside the kerb that moves out
                let zeros = vec![0.0; extra as usize];
                if out_right >= out_left {
                    [other.0.clone(), zeros].concat()
                } else {
                    [zeros, other.0.clone()].concat()
                }
            } else {
                // lanes dropped: the lane beside the kerb that moves in takes the other road's lanes it loses
                let kept = own_widths.len();
                let right_in = -out_right >= -out_left;
                let mut keep: Vec<f64> = if right_in {
                    other.0[..kept].to_vec()
                } else {
                    other.0[other.0.len() - kept..].to_vec()
                };
                let lost = sum(&other.0) - sum(&keep);
                if right_in {
                    keep[kept - 1] += lost;
                } else {
                    keep[0] += lost;
                }
                keep
            };
            let along = widths_along.get_or_insert_with(|| (start_widths.clone(), end_widths.clone()));
            let middle = (kerbs[end][0] + kerbs[end][1]) / 2.0;
            if end == 0 {
                joined.0 = true;
                along.0 = new_widths;
                shift_start = Some(middle);
                placed.0 = true;
            } else {
                joined.1 = true;
                along.1 = new_widths;
                shift_end = Some(middle);
                placed.1 = true;
            }
        }
    }

    Some(WayLayout {
        median: median(tags, &refs, kerb_to_kerb.is_some()),
        model,
        refs,
        widths,
        total,
        edges,
        shift_start: shift_start.unwrap_or(0.0),
        shift_end: shift_end.unwrap_or(0.0),
        placed,
        widths_along,
        joined,
        assumed,
        roadside,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn widths_read_as_layout_ts_reads_them() {
        let w = |s: &str| parse_width(Some(s));
        assert_eq!(w("3.5"), Some(3.5));
        assert_eq!(w("3.5 m"), Some(3.5));
        assert_eq!(w("3.5m"), Some(3.5));
        assert_eq!(w("12'"), Some(12.0 * 0.3048));
        assert!((w("12'6\"").unwrap() - (12.0 * 0.3048 + 6.0 * 0.0254)).abs() < 1e-12);
        assert_eq!(w("wide"), None);
        assert_eq!(w("3,5"), None);
        assert_eq!(w(".5"), None);
        assert_eq!(w("3."), None);
    }

    #[test]
    fn placement_values_and_neighbours() {
        let tags =
            |pairs: &[(&str, &str)]| -> Tags { pairs.iter().map(|(k, v)| (k.to_string(), v.to_string())).collect() };
        assert!(placement_joins_neighbours(&tags(&[("placement", "transition")])));
        assert!(placement_joins_neighbours(&tags(&[("placement:start", "right_of:1")])));
        assert!(!placement_joins_neighbours(&tags(&[
            ("placement:start", "right_of:1"),
            ("placement:end", "left_of:1")
        ])));
        assert!(!placement_joins_neighbours(&tags(&[
            ("placement", "right_of:1"),
            ("placement:start", "left_of:1")
        ])));
        assert_eq!(placement_value("middle_of:2"), Some(("middle_of", 2)));
        assert_eq!(placement_value("middle"), None);
    }

    #[test]
    fn a_placement_is_suggested_only_where_one_puts_the_line_where_the_fit_did() {
        let fwd = |index| LaneRef {
            direction: Direction::Forward,
            index,
        };
        let bwd = |index| LaneRef {
            direction: Direction::Backward,
            index,
        };
        // a one-way road of two 3 m lanes: its left kerb is 3 m left of the middle
        let (refs, edges) = (vec![fwd(0), fwd(1)], vec![-3.0, 0.0, 3.0]);
        let shift_for = |value: &str, scope| placement_shift(Some(value), scope, &refs, &edges).unwrap();
        let left = shift_for("left_of:1", Scope::Way);
        assert_eq!(
            suggest_placement(&refs, &edges, left + 0.1),
            Some(("placement".into(), "left_of:1".into()))
        );
        assert_eq!(suggest_placement(&refs, &edges, 0.05), None);
        assert_eq!(suggest_placement(&refs, &edges, left / 2.0 + 0.7), None);
        // a two-way road counts the forward lanes, as the wiki does
        let (refs, edges) = (vec![bwd(0), fwd(0)], vec![-3.0, 0.0, 3.0]);
        let mid = placement_shift(Some("middle_of:1"), Scope::Forward, &refs, &edges).unwrap();
        assert_eq!(
            suggest_placement(&refs, &edges, mid),
            Some(("placement:forward".into(), "middle_of:1".into()))
        );
    }
}
