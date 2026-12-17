//! A way's lane model: how many lanes run each way, and each lane's value for every `*:lanes` key. The port of
//! `modules/lanes/model/parse.ts`, kept giving the same answers (`test/spec/lanes/engine/tags.ts` compares the two
//! on every fixture) until the TypeScript model is retired at the switch.
//!
//! Every `*:lanes` key is kept, including ones Lane Studio has no field for, and a key whose values don't fit the
//! lanes is kept read-only, as tagged, with an issue saying why.

use super::keys::parse_lane_tag_key;
use super::lists::split_lanes;
use super::numbers::{js_parse_float, parse_count};
use super::tag;
use crate::json::Json;
use crate::store::Tags;

/// A lane's direction of travel, relative to the way's drawing direction
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub enum Direction {
    Forward,
    Backward,
    BothWays,
}

impl Direction {
    pub const ALL: [Direction; 3] = [Direction::Forward, Direction::Backward, Direction::BothWays];

    pub fn as_str(self) -> &'static str {
        match self {
            Direction::Forward => "forward",
            Direction::Backward => "backward",
            Direction::BothWays => "both_ways",
        }
    }

    pub fn index(self) -> usize {
        self as usize
    }
}

/// Which side of the road traffic keeps to
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum DriveSide {
    Left,
    #[default]
    Right,
}

impl DriveSide {
    pub fn as_str(self) -> &'static str {
        match self {
            DriveSide::Left => "left",
            DriveSide::Right => "right",
        }
    }
}

/// One lane: its slot value for each lane key id, as `turn:lanes` = `left;through`; `` for an empty slot
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Lane {
    pub values: Vec<(String, String)>,
}

impl Lane {
    pub fn value(&self, id: &str) -> Option<&str> {
        self.values.iter().find(|(k, _)| k == id).map(|(_, v)| v.as_str())
    }
}

/// How a lane key is written: plain on a one-way road; `:forward`, `:backward` and `:both_ways` on a two-way road;
/// or plain on a two-way road, listing every lane left to right along the way
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum KeyStyle {
    Oneway,
    Directional,
    Combined,
}

/// A plain key's variant, then one per direction
const VARIANTS: usize = 4;
const ALL: usize = 3;

#[derive(Clone, Debug, PartialEq)]
pub struct LaneKey {
    /// the key without a direction, as `turn:lanes` or `width:lanes:start`
    pub id: String,
    pub style: KeyStyle,
    /// kept exactly as tagged and never rewritten: `:conditional` keys, and keys whose values don't fit the lanes
    pub readonly: bool,
    /// the tag keys it was read from, by direction and then the plain key
    pub tag_keys: [Option<String>; VARIANTS],
}

/// Where the lane count came from: tags, other lane keys, or the wiki's defaults
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum CountSource {
    Tagged,
    Inferred,
    Assumed,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum IssueCode {
    /// a key has a different number of values than there are lanes
    CountMismatch,
    /// `lanes:forward` + `lanes:backward` + `lanes:both_ways` is not `lanes`
    DirectionCountsMismatch,
    /// a two-way road with an odd `lanes` and no `lanes:forward` or `lanes:backward`
    AmbiguousDirectionCounts,
    /// a key is tagged both plain and with a direction on a two-way road
    MixedKeyStyles,
    /// a lane count is not a whole number
    InvalidLaneCount,
}

impl IssueCode {
    pub fn as_str(self) -> &'static str {
        match self {
            IssueCode::CountMismatch => "count_mismatch",
            IssueCode::DirectionCountsMismatch => "direction_counts_mismatch",
            IssueCode::AmbiguousDirectionCounts => "ambiguous_direction_counts",
            IssueCode::MixedKeyStyles => "mixed_key_styles",
            IssueCode::InvalidLaneCount => "invalid_lane_count",
        }
    }
}

#[derive(Clone, Debug, PartialEq)]
pub struct LaneIssue {
    pub code: IssueCode,
    pub key: Option<String>,
    pub direction: Option<Direction>,
    pub expected: Option<u32>,
    pub actual: Option<u32>,
}

impl LaneIssue {
    fn new(code: IssueCode, key: &str) -> Self {
        LaneIssue {
            code,
            key: Some(key.to_owned()),
            direction: None,
            expected: None,
            actual: None,
        }
    }
}

#[derive(Clone, Debug, PartialEq)]
pub struct LaneModel {
    /// the direction a one-way road's lanes run, `None` for a two-way road
    pub oneway: Option<Direction>,
    pub drive_side: DriveSide,
    /// lanes by direction; index 0 is the leftmost lane looking the way that direction goes
    pub lanes: [Vec<Lane>; 3],
    /// every lane key on the way, in the order first tagged
    pub keys: Vec<LaneKey>,
    pub count_source: CountSource,
    pub issues: Vec<LaneIssue>,
}

/// A lane by direction and index
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub struct LaneRef {
    pub direction: Direction,
    pub index: usize,
}

// service roads that are one lane shared by both directions: a driveway, an alley, a drive-through, a fuel
// station's forecourt lane, emergency access
const SINGLE_LANE_SERVICES: &[&str] = &["driveway", "alley", "drive-through", "fuel", "emergency_access"];

// `service=*` values sometimes given as the road type of `highway=construction` (as `core/lifecycle.ts`)
const SERVICE_VALUES: &[&str] = &[
    "drive-through",
    "parking_aisle",
    "driveway",
    "alley",
    "emergency_access",
];

/// The `highway=*` type a way is, or will be once built (`highway=construction` + `construction=*`, or the
/// `construction:highway` lifecycle prefix), as `core/roads.ts`'s `builtHighway`
pub fn built_highway(tags: &Tags) -> Option<&str> {
    match tag(tags, "highway") {
        Some("construction") => {
            let value = tag(tags, "construction").filter(|v| !v.is_empty() && *v != "yes")?;
            Some(if SERVICE_VALUES.contains(&value) {
                "service"
            } else {
                match value {
                    "footpath" => "footway",
                    "minor" => "unclassified",
                    other => other,
                }
            })
        }
        Some(highway) => Some(highway),
        None => tag(tags, "construction:highway"),
    }
}

/// Whether a two-way road with no lanes tagged is one lane both directions share: a track, an emergency bay, an
/// escape lane, or a service road that is a driveway, alley, drive-through, fuel station lane or emergency access
/// road, or is tagged `narrow=yes` or narrower than 4.5 m
pub fn shares_one_lane(tags: &Tags) -> bool {
    let highway = built_highway(tags);
    if matches!(highway, Some("track" | "emergency_bay" | "escape")) {
        return true;
    }
    if highway != Some("service") {
        return false;
    }
    let width = js_parse_float(tag(tags, "width").unwrap_or(""));
    SINGLE_LANE_SERVICES.contains(&tag(tags, "service").unwrap_or(""))
        || tag(tags, "narrow") == Some("yes")
        || (width.is_finite() && width < 4.5)
}

/// The direction lanes run in, by iD's oneway rules (`oneway=*`, roundabouts, motorways)
pub fn lane_oneway(tags: &Tags) -> Option<Direction> {
    match tag(tags, "oneway") {
        Some("no") => return None,
        Some("-1" | "reverse") => return Some(Direction::Backward),
        Some("yes" | "true" | "1" | "alternating" | "reversible") => return Some(Direction::Forward),
        _ => {}
    }
    if matches!(tag(tags, "junction"), Some("roundabout" | "circular")) || built_highway(tags) == Some("motorway") {
        return Some(Direction::Forward);
    }
    None
}

/// [`lane_oneway`], unless lanes against the one-way traffic are counted, as a contraflow bus lane is
/// (`lanes:backward=1` beside `oneway:bus=no`, or `lanes:psv:backward`): then the lanes are read as a two-way road's
pub fn lane_model_oneway(tags: &Tags) -> Option<Direction> {
    let oneway = lane_oneway(tags)?;
    let other = if oneway == Direction::Forward {
        "backward"
    } else {
        "forward"
    };
    let counted = ["lanes", "lanes:psv", "lanes:bus"]
        .iter()
        .any(|key| parse_count(tag(tags, &format!("{key}:{other}"))).unwrap_or(0.0) > 0.0);
    if counted { None } else { Some(oneway) }
}

struct KeyGroup {
    conditional: bool,
    /// per variant (directions, then the plain key): the tag key and its slots
    variants: [Option<(String, Vec<String>)>; VARIANTS],
}

fn variant_index(direction: Option<Direction>) -> usize {
    direction.map_or(ALL, Direction::index)
}

fn group_lane_keys(tags: &Tags) -> Vec<(String, KeyGroup)> {
    let mut groups: Vec<(String, KeyGroup)> = Vec::new();
    for (key, value) in tags {
        let Some(parsed) = parse_lane_tag_key(key) else {
            continue;
        };
        let at = match groups.iter().position(|(id, _)| *id == parsed.id) {
            Some(at) => at,
            None => {
                let group = KeyGroup {
                    conditional: parsed.conditional,
                    variants: Default::default(),
                };
                groups.push((parsed.id.clone(), group));
                groups.len() - 1
            }
        };
        groups[at].1.variants[variant_index(parsed.direction)] = Some((key.clone(), split_lanes(value)));
    }
    groups
}

fn max_slots(groups: &[(String, KeyGroup)], variant: usize) -> Option<f64> {
    groups
        .iter()
        .filter(|(_, g)| !g.conditional)
        .filter_map(|(_, g)| g.variants[variant].as_ref().map(|(_, slots)| slots.len()))
        .max()
        .map(|n| n as f64)
}

/// A `*:lanes` value's slots for the lanes `lanes` counts, where it has a slot for each cycle lane too
/// (`cycleway:lanes=lane` marks them; wiki: Lanes): the slots with the cycle lanes left out, or `None` where they
/// don't account for the difference
fn without_cycle_lanes(
    groups: &[(String, KeyGroup)],
    variant: usize,
    slots: &[String],
    count: usize,
) -> Option<Vec<String>> {
    let cycle = groups.iter().find(|(id, _)| id == "cycleway:lanes")?.1.variants[variant].as_ref()?;
    if cycle.1.len() != slots.len() {
        return None;
    }
    let motor: Vec<String> = slots
        .iter()
        .zip(&cycle.1)
        .filter(|(_, c)| c.as_str() != "lane")
        .map(|(s, _)| s.clone())
        .collect();
    (motor.len() == count && motor.len() < slots.len()).then_some(motor)
}

fn not_nan(n: Option<f64>) -> Option<f64> {
    n.filter(|n| !n.is_nan())
}

/// How many lanes each direction has, and how sure that is
fn lane_counts(
    tags: &Tags,
    oneway: Option<Direction>,
    groups: &[(String, KeyGroup)],
    issues: &mut Vec<LaneIssue>,
) -> ([usize; 3], CountSource) {
    let mut counts = [0usize; 3];
    let mut source = CountSource::Tagged;

    let mut total = parse_count(tag(tags, "lanes"));
    // lanes=0 is not a lane count: roads without markings use lane_markings=no instead
    if total == Some(0.0) {
        total = Some(f64::NAN);
    }
    if total.is_some_and(f64::is_nan) {
        issues.push(LaneIssue::new(IssueCode::InvalidLaneCount, "lanes"));
        total = None;
    }

    if let Some(oneway) = oneway {
        let mut n = total;
        if n.is_none() {
            n = max_slots(groups, ALL).or_else(|| max_slots(groups, oneway.index()));
            source = if n.is_none() {
                CountSource::Assumed
            } else {
                CountSource::Inferred
            };
        }
        counts[oneway.index()] = n.unwrap_or(1.0) as usize;
        return (counts, source);
    }

    let mut forward = parse_count(tag(tags, "lanes:forward"));
    let mut backward = parse_count(tag(tags, "lanes:backward"));
    let mut both = parse_count(tag(tags, "lanes:both_ways"));
    for (key, n) in [
        ("lanes:forward", forward),
        ("lanes:backward", backward),
        ("lanes:both_ways", both),
    ] {
        if n.is_some_and(f64::is_nan) {
            issues.push(LaneIssue::new(IssueCode::InvalidLaneCount, key));
        }
    }
    forward = not_nan(forward);
    backward = not_nan(backward);
    both = not_nan(both);

    // fall back to the value counts of directional keys
    if forward.is_none() && backward.is_none() && both.is_none() && total.is_none() {
        let f = max_slots(groups, Direction::Forward.index());
        let b = max_slots(groups, Direction::Backward.index());
        let bw = max_slots(groups, Direction::BothWays.index());
        let all = max_slots(groups, ALL);
        if f.is_some() || b.is_some() {
            forward = Some(f.unwrap_or(0.0));
            backward = Some(b.unwrap_or(0.0));
            both = Some(bw.unwrap_or(0.0));
            source = CountSource::Inferred;
        } else if all.is_some() {
            total = all;
            source = CountSource::Inferred;
        }
    }
    let mut both = both.unwrap_or(0.0);

    if forward.is_none() || backward.is_none() {
        if let Some(total) = total {
            let known = forward.unwrap_or(0.0) + backward.unwrap_or(0.0) + both;
            if forward.is_some() || backward.is_some() {
                // one direction is tagged: the other gets the rest
                let rest = (total - known).max(0.0);
                if forward.is_none() {
                    forward = Some(rest);
                } else {
                    backward = Some(rest);
                }
            } else {
                let f = max_slots(groups, Direction::Forward.index());
                let b = max_slots(groups, Direction::Backward.index());
                let rest = (total - both).max(0.0);
                if let Some(f) = f.filter(|f| *f <= rest) {
                    forward = Some(f);
                    backward = Some(rest - f);
                } else if let Some(b) = b.filter(|b| *b <= rest) {
                    backward = Some(b);
                    forward = Some(rest - b);
                } else if total == 1.0 && both == 0.0 {
                    // a single lane shared by both directions
                    forward = Some(0.0);
                    backward = Some(0.0);
                    both = 1.0;
                } else {
                    forward = Some((rest / 2.0).ceil());
                    backward = Some((rest / 2.0).floor());
                    if rest % 2.0 == 1.0 {
                        issues.push(LaneIssue::new(IssueCode::AmbiguousDirectionCounts, "lanes"));
                    }
                }
                if source == CountSource::Tagged {
                    source = CountSource::Inferred;
                }
            }
        } else {
            // nothing tagged at all: the wiki's defaults, for display only
            source = CountSource::Assumed;
            if forward.is_none() && backward.is_none() && shares_one_lane(tags) {
                forward = Some(0.0);
                backward = Some(0.0);
                both = 1.0;
            } else {
                forward = Some(forward.unwrap_or(1.0));
                backward = Some(backward.unwrap_or(1.0));
            }
        }
    }

    let forward = forward.unwrap_or(0.0);
    let backward = backward.unwrap_or(0.0);
    if let Some(total) = total
        && total != forward + backward + both
    {
        issues.push(LaneIssue {
            expected: Some(total as u32),
            actual: Some((forward + backward + both) as u32),
            ..LaneIssue::new(IssueCode::DirectionCountsMismatch, "lanes")
        });
    }
    counts[Direction::Forward.index()] = forward as usize;
    counts[Direction::Backward.index()] = backward as usize;
    counts[Direction::BothWays.index()] = both as usize;
    (counts, source)
}

/// The lanes left to right along the way's drawing direction
pub fn lane_refs_in_way_order(model: &LaneModel) -> Vec<LaneRef> {
    let refs =
        |direction: Direction| (0..model.lanes[direction.index()].len()).map(move |index| LaneRef { direction, index });
    let forward = refs(Direction::Forward);
    let backward = refs(Direction::Backward).rev();
    let both = refs(Direction::BothWays);
    match model.oneway {
        Some(Direction::Forward) => forward.collect(),
        Some(Direction::Backward) => backward.collect(),
        _ if model.drive_side == DriveSide::Left => forward.chain(both).chain(backward).collect(),
        _ => backward.chain(both).chain(forward).collect(),
    }
}

fn set_readonly(model: &mut LaneModel) {
    if let Some(key) = model.keys.last_mut() {
        key.readonly = true;
    }
}

fn set_slots(lanes: &mut [Lane], id: &str, slots: &[String]) {
    for (lane, slot) in lanes.iter_mut().zip(slots) {
        lane.values.push((id.to_owned(), slot.clone()));
    }
}

/// Reads a way's tags into a lane model
pub fn parse_lanes(tags: &Tags, drive_side: DriveSide) -> LaneModel {
    let oneway = lane_model_oneway(tags);
    let mut issues = Vec::new();
    let groups = group_lane_keys(tags);
    let (counts, count_source) = lane_counts(tags, oneway, &groups, &mut issues);

    let mut model = LaneModel {
        oneway,
        drive_side,
        lanes: counts.map(|n| vec![Lane::default(); n]),
        keys: Vec::new(),
        count_source,
        issues,
    };

    for (id, group) in &groups {
        let variants = &group.variants;
        let has_directional = Direction::ALL.iter().any(|d| variants[d.index()].is_some());
        let style = if oneway.is_some() {
            KeyStyle::Oneway
        } else if has_directional {
            KeyStyle::Directional
        } else {
            KeyStyle::Combined
        };
        let tag_keys = std::array::from_fn(|i| variants[i].as_ref().map(|(k, _)| k.clone()));
        model.keys.push(LaneKey {
            id: id.clone(),
            style,
            readonly: group.conditional,
            tag_keys,
        });
        if group.conditional {
            continue;
        }

        if let Some(oneway) = oneway {
            let o = oneway.index();
            let v = variants[ALL].as_ref().or(variants[o].as_ref());
            let others = Direction::ALL
                .iter()
                .any(|d| *d != oneway && variants[d.index()].is_some());
            let Some((_, slots)) = v.filter(|_| !(variants[ALL].is_some() && variants[o].is_some()) && !others) else {
                model.issues.push(LaneIssue::new(IssueCode::MixedKeyStyles, id));
                set_readonly(&mut model);
                continue;
            };
            if slots.len() != counts[o] {
                let variant = if variants[ALL].is_some() { ALL } else { o };
                match without_cycle_lanes(&groups, variant, slots, counts[o]) {
                    Some(motor) => set_slots(&mut model.lanes[o], id, &motor),
                    None => model.issues.push(LaneIssue {
                        direction: Some(oneway),
                        expected: Some(counts[o] as u32),
                        actual: Some(slots.len() as u32),
                        ..LaneIssue::new(IssueCode::CountMismatch, id)
                    }),
                }
                set_readonly(&mut model);
                continue;
            }
            set_slots(&mut model.lanes[o], id, slots);
        } else if has_directional {
            if variants[ALL].is_some() {
                model.issues.push(LaneIssue::new(IssueCode::MixedKeyStyles, id));
                set_readonly(&mut model);
                continue;
            }
            let mismatched: Vec<Direction> = Direction::ALL
                .into_iter()
                .filter(|d| {
                    variants[d.index()]
                        .as_ref()
                        .is_some_and(|(_, s)| s.len() != counts[d.index()])
                })
                .collect();
            if !mismatched.is_empty() {
                let motor: Vec<(Direction, Option<Vec<String>>)> = mismatched
                    .iter()
                    .map(|d| {
                        let slots = &variants[d.index()].as_ref().expect("mismatched").1;
                        (*d, without_cycle_lanes(&groups, d.index(), slots, counts[d.index()]))
                    })
                    .collect();
                for (d, m) in &motor {
                    if m.is_none() {
                        let slots = &variants[d.index()].as_ref().expect("mismatched").1;
                        model.issues.push(LaneIssue {
                            direction: Some(*d),
                            expected: Some(counts[d.index()] as u32),
                            actual: Some(slots.len() as u32),
                            ..LaneIssue::new(IssueCode::CountMismatch, id)
                        });
                    }
                }
                // values counting cycle lanes the lane count leaves out are read onto the motor lanes, kept as tagged
                if motor.iter().all(|(_, m)| m.is_some()) {
                    for d in Direction::ALL {
                        let own = motor.iter().find(|(m, _)| *m == d).and_then(|(_, m)| m.as_ref());
                        if let Some(slots) = own.or(variants[d.index()].as_ref().map(|(_, s)| s)) {
                            set_slots(&mut model.lanes[d.index()], id, slots);
                        }
                    }
                }
                set_readonly(&mut model);
                continue;
            }
            for d in Direction::ALL {
                if let Some((_, slots)) = &variants[d.index()] {
                    set_slots(&mut model.lanes[d.index()], id, slots);
                }
            }
        } else {
            let slots = &variants[ALL].as_ref().expect("a plain key").1;
            let refs = lane_refs_in_way_order(&model);
            if slots.len() != refs.len() {
                model.issues.push(LaneIssue {
                    expected: Some(refs.len() as u32),
                    actual: Some(slots.len() as u32),
                    ..LaneIssue::new(IssueCode::CountMismatch, id)
                });
                set_readonly(&mut model);
                continue;
            }
            for (r, slot) in refs.iter().zip(slots) {
                model.lanes[r.direction.index()][r.index]
                    .values
                    .push((id.clone(), slot.clone()));
            }
        }
    }
    model
}

impl LaneModel {
    /// The model as `parse.ts`'s `LaneModel` writes it in JSON, editing state included (nothing touched yet)
    pub fn to_json(&self) -> Json {
        let lanes = |d: Direction| {
            Json::Arr(
                self.lanes[d.index()]
                    .iter()
                    .map(|lane| {
                        let values = lane
                            .values
                            .iter()
                            .map(|(k, v)| (k.clone(), Json::from(v.as_str())))
                            .collect();
                        Json::obj([("values", Some(Json::Obj(values)))])
                    })
                    .collect(),
            )
        };
        let keys = self
            .keys
            .iter()
            .map(|key| {
                let tag_keys = ["forward", "backward", "both_ways", "all"]
                    .iter()
                    .zip(&key.tag_keys)
                    .filter_map(|(name, k)| k.as_ref().map(|k| ((*name).to_owned(), Json::from(k.as_str()))))
                    .collect();
                let style = match key.style {
                    KeyStyle::Oneway => "oneway",
                    KeyStyle::Directional => "directional",
                    KeyStyle::Combined => "combined",
                };
                let json = Json::obj([
                    ("id", Some(key.id.as_str().into())),
                    ("style", Some(style.into())),
                    ("readonly", Some(key.readonly.into())),
                    ("tagKeys", Some(Json::Obj(tag_keys))),
                ]);
                (key.id.clone(), json)
            })
            .collect();
        let issues = self
            .issues
            .iter()
            .map(|issue| {
                Json::obj([
                    ("code", Some(issue.code.as_str().into())),
                    ("key", issue.key.as_deref().map(Json::from)),
                    ("direction", issue.direction.map(|d| d.as_str().into())),
                    ("expected", issue.expected.map(Json::from)),
                    ("actual", issue.actual.map(Json::from)),
                ])
            })
            .collect();
        let count_source = match self.count_source {
            CountSource::Tagged => "tagged",
            CountSource::Inferred => "inferred",
            CountSource::Assumed => "assumed",
        };
        Json::obj([
            (
                "oneway",
                Some(self.oneway.map_or(Json::Bool(false), |d| d.as_str().into())),
            ),
            ("driveSide", Some(self.drive_side.as_str().into())),
            (
                "lanes",
                Some(Json::obj([
                    ("forward", Some(lanes(Direction::Forward))),
                    ("backward", Some(lanes(Direction::Backward))),
                    ("both_ways", Some(lanes(Direction::BothWays))),
                ])),
            ),
            ("keys", Some(Json::Obj(keys))),
            ("countSource", Some(count_source.into())),
            ("issues", Some(Json::Arr(issues))),
            ("touchedKeys", Some(Json::Arr(vec![]))),
            ("countsTouched", Some(false.into())),
        ])
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tags(pairs: &[(&str, &str)]) -> Tags {
        pairs.iter().map(|(k, v)| ((*k).to_owned(), (*v).to_owned())).collect()
    }

    fn counts(model: &LaneModel) -> [usize; 3] {
        model.lanes.each_ref().map(Vec::len)
    }

    #[test]
    fn a_one_way_road_reads_its_lanes_left_to_right() {
        let model = parse_lanes(
            &tags(&[
                ("highway", "motorway"),
                ("lanes", "3"),
                ("turn:lanes", "none|none|slight_left"),
            ]),
            DriveSide::Left,
        );
        assert_eq!(model.oneway, Some(Direction::Forward));
        assert_eq!(counts(&model), [3, 0, 0]);
        assert_eq!(model.lanes[0][2].value("turn:lanes"), Some("slight_left"));
        assert!(model.issues.is_empty());
    }

    #[test]
    fn a_two_way_road_splits_an_odd_count_and_says_so() {
        let model = parse_lanes(&tags(&[("highway", "primary"), ("lanes", "3")]), DriveSide::Right);
        assert_eq!(counts(&model), [2, 1, 0]);
        assert_eq!(model.issues[0].code, IssueCode::AmbiguousDirectionCounts);
        assert_eq!(model.count_source, CountSource::Inferred);
    }

    #[test]
    fn a_driveway_is_one_shared_lane() {
        let model = parse_lanes(
            &tags(&[("highway", "service"), ("service", "driveway")]),
            DriveSide::Left,
        );
        assert_eq!(counts(&model), [0, 0, 1]);
        assert_eq!(model.count_source, CountSource::Assumed);
    }

    #[test]
    fn a_contraflow_bus_lane_makes_a_one_way_road_two_way() {
        let model = parse_lanes(
            &tags(&[
                ("highway", "tertiary"),
                ("oneway", "yes"),
                ("oneway:bus", "no"),
                ("lanes", "2"),
                ("lanes:forward", "1"),
                ("lanes:backward", "1"),
                ("bus:lanes:backward", "designated"),
            ]),
            DriveSide::Left,
        );
        assert_eq!(model.oneway, None);
        assert_eq!(model.lanes[1][0].value("bus:lanes"), Some("designated"));
    }

    #[test]
    fn values_that_do_not_fit_are_kept_read_only() {
        let model = parse_lanes(
            &tags(&[
                ("highway", "primary"),
                ("oneway", "yes"),
                ("lanes", "3"),
                ("turn:lanes", "left|through"),
            ]),
            DriveSide::Right,
        );
        assert!(model.keys[0].readonly);
        assert_eq!(model.issues[0].code, IssueCode::CountMismatch);
        assert_eq!((model.issues[0].expected, model.issues[0].actual), (Some(3), Some(2)));
    }

    #[test]
    fn cycle_lane_slots_are_left_out_where_they_explain_the_count() {
        let model = parse_lanes(
            &tags(&[
                ("highway", "primary"),
                ("oneway", "yes"),
                ("lanes", "2"),
                ("turn:lanes", "left|none|right"),
                ("cycleway:lanes", "no|lane|no"),
            ]),
            DriveSide::Right,
        );
        assert_eq!(model.lanes[0][1].value("turn:lanes"), Some("right"));
        assert!(model.keys[0].readonly);
    }

    #[test]
    fn a_road_being_built_is_read_as_the_road_it_will_be() {
        let t = tags(&[("highway", "construction"), ("construction", "motorway")]);
        assert_eq!(built_highway(&t), Some("motorway"));
        assert_eq!(lane_oneway(&t), Some(Direction::Forward));
        assert_eq!(
            built_highway(&tags(&[("highway", "construction"), ("construction", "drive-through")])),
            Some("service")
        );
    }

    /// The corpus `model/parse.ts` and the engine both read (`test/spec/lanes/fixtures/tags/lanes.json`)
    #[test]
    fn gives_the_corpus_lane_models() {
        let path = concat!(
            env!("CARGO_MANIFEST_DIR"),
            "/../../../test/spec/lanes/fixtures/tags/lanes.json"
        );
        let corpus: serde_json::Value = serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap();
        let cases = corpus["cases"].as_array().unwrap();
        assert!(cases.len() > 40);
        for case in cases {
            let tags: Tags = case["tags"]
                .as_object()
                .unwrap()
                .iter()
                .map(|(k, v)| (k.clone(), v.as_str().unwrap().to_owned()))
                .collect();
            let side = if case["driveSide"] == "left" {
                DriveSide::Left
            } else {
                DriveSide::Right
            };
            let model: serde_json::Value =
                serde_json::from_str(&parse_lanes(&tags, side).to_json().to_string()).unwrap();
            assert_eq!(model, case["model"], "{}", case["name"]);
        }
    }
}
