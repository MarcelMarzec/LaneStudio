//! The lines painted between lanes, by the region's rules (plan step 4a, the plan's Paint and Lines between lanes).
//!
//! Which line a boundary gets comes from the tags, as the wiki documents them, and its colour from the region profile's
//! `[paint]`, which cites the country's regulations. Its width and dashes are Lane Studio's own, in pixels
//! ([`LANE_LINE`] and the rest), so lines read alike at every zoom and in every country; the sizes the regulations give
//! are listed in the Why pane's Region rules, not drawn. Only what a tag says is
//! painted: `lane_markings=no` paints nothing, and an edge line only where the profile's rules say a road of that
//! class has one.
//!
//! - Between the two directions: the centre line; with overtaking banned one way (`overtaking=no`,
//!   `overtaking:forward|backward=no`, `overtaking=forward|backward`), a double line, continuous beside the traffic
//!   that may not cross it and broken beside the traffic that may.
//! - Between lanes going one way: the lane line; where `change:lanes` bars crossing from both lanes, a continuous
//!   line; from one only, a double line continuous on that lane's side.
//! - Between a bus lane (`bus:lanes` or `psv:lanes` `designated`) and the lane beside it: the bus lane line.
//! - At the kerbs: an edge line on the roads the profile names.
//!
//! Lanes whose count the tags don't give (the region's default) get no lines between them, unless `lane_markings=yes`
//! says they are marked. A region without a profile gets plain thin lines: no rules are guessed.

use crate::fit::Section;
use crate::junctions::Control;
use crate::layout::Median;
use crate::regions::tag;
use crate::roadside::{CycleLine, KerbMark, Strip, StripKind};
use crate::store::Tags;
use crate::surfaces::{Material, material};
use crate::tags::lanes::{Direction, Lane, built_highway, lane_oneway};
use crate::tags::profile::{Dash, Profile};

/// A line between lanes, and between the two directions
pub const LANE_LINE: Dash = Dash::px(1.5, 8.0, 8.0);
/// a line warning of a hazard, or beside an advisory cycle lane: longer marks than gaps
const WARNING_LINE: Dash = Dash::px(1.5, 12.0, 6.0);
/// a line that may not be crossed, and an edge line
pub const SOLID_LINE: Dash = Dash::px(1.5, 0.0, 0.0);
const EDGE_LINE: Dash = Dash::px(2.0, 0.0, 0.0);
/// each line of a double line where it is broken (continuous with no gap), and how far each is from the middle, in metres
const DOUBLE_LINE: Dash = Dash::px(1.25, 6.0, 6.0);
const DOUBLE_APART_M: f64 = 0.12;
const BUS_LINE: Dash = Dash::px(3.0, 0.0, 0.0);
/// the kerb
pub const KERB_LINE: Dash = Dash::px(1.5, 0.0, 0.0);
pub const KERB_COLOUR: [u8; 4] = [230, 230, 230, 205];
/// the lines across an approach at a stop sign, at signals and to give way (one line, or two thinner ones)
pub const STOP_LINE: Dash = Dash::px(4.0, 0.0, 0.0);
const SIGNAL_LINE: Dash = Dash::px(3.0, 0.0, 0.0);
const GIVE_WAY_LINE: Dash = Dash::px(3.0, 6.0, 4.0);
const GIVE_WAY_LINES: Dash = Dash::px(2.0, 6.0, 4.0);
const PARKING_EDGE: Stroke = Stroke {
    offset: 0.0,
    dash: Dash::px(1.5, 6.0, 3.0),
    colour: [242, 242, 242, 200],
};
/// how strong white paint is drawn, out of 255
const PAINT_ALPHA: u8 = 230;

/// A region's paint colour as its lines are drawn
fn drawn([r, g, b, a]: [u8; 4]) -> [u8; 4] {
    [r, g, b, a.min(PAINT_ALPHA)]
}

/// One line painted along a boundary: how far across from it (metres, right positive looking along the road), and
/// its look
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Stroke {
    pub offset: f64,
    pub dash: Dash,
    /// red, green, blue and alpha
    pub colour: [u8; 4],
}

/// What a boundary between lanes is painted as, by the rules above
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Line {
    None,
    Lane,
    Centre,
    /// a centre line warning of a hazard, where overtaking needs caution (`overtaking=caution`)
    Warning,
    /// continuous: neither side may cross
    Solid,
    /// a double line: continuous on the left side (looking along the road) when `true`, and on the right when its
    /// second is `true`; broken on a side that may cross
    Double(bool, bool),
    /// the warning, solid and double lines between the two directions (as `Warning`, `Solid` and `Double`), in the centre line's
    /// colour where the region paints it apart from lane lines (yellow in the United States)
    CentreWarning,
    CentreSolid,
    CentreDouble(bool, bool),
    Bus,
    Edge,
}

/// Whether a lane may change lanes to its left (`to_left`) or right, by its `change:lanes` value (the wiki's `yes`,
/// `no`, `not_left`, `not_right`, `only_left`, `only_right`)
fn may_cross(value: Option<&str>, to_left: bool) -> bool {
    match value {
        Some("no") => false,
        Some("not_left") | Some("only_right") => !to_left,
        Some("not_right") | Some("only_left") => to_left,
        _ => true,
    }
}

/// Whether traffic going `direction` along the way may not overtake across the centre line, as the wiki's
/// Key:overtaking has it
pub fn overtaking_banned(tags: &Tags, direction: Direction) -> bool {
    let overtaking = tag(tags, "overtaking");
    match direction {
        Direction::BothWays => overtaking == Some("no"),
        d => {
            if let Some(own) = tag(tags, &format!("overtaking:{}", d.as_str())) {
                return own == "no";
            }
            let other = if d == Direction::Forward { "backward" } else { "forward" };
            overtaking == Some("no") || overtaking == Some(other)
        }
    }
}

fn is_bus(section: &Section, k: usize) -> bool {
    let r = section.refs()[k];
    let lane = &section.layout.model.lanes[r.direction.index()][r.index];
    ["bus:lanes", "psv:lanes"]
        .iter()
        .any(|key| lane.value(key) == Some("designated"))
}

fn change(section: &Section, k: usize) -> Option<String> {
    let r = section.refs()[k];
    section.layout.model.lanes[r.direction.index()][r.index]
        .value("change:lanes")
        .map(str::to_owned)
}

/// The line between lane `k - 1` and lane `k` of a section (looking along the road), or at its kerbs (`k` 0 or the
/// lane count)
pub fn line_at(section: &Section, tags: &Tags, k: usize, edge_line: bool) -> Line {
    let n = section.refs().len();
    if tag(tags, "lane_markings") == Some("no") || n == 0 {
        return Line::None;
    }
    if k == 0 || k >= n {
        return if edge_line { Line::Edge } else { Line::None };
    }
    let (left, right) = (section.with_road(k - 1), section.with_road(k));
    if left != right {
        // the two directions: each side's traffic, as the way sees it
        let way_direction = |with: Option<bool>| match with {
            None => Direction::BothWays,
            Some(w) if w != section.reversed => Direction::Forward,
            Some(_) => Direction::Backward,
        };
        // what is painted there, where the tags say (wiki: Key:divider)
        match tag(tags, "divider") {
            Some("no") => return Line::None,
            Some("dashed_line") => return Line::Centre,
            Some("solid_line") => return Line::CentreSolid,
            Some("double_solid_line") => return Line::CentreDouble(true, true),
            _ => {}
        }
        let banned_left = overtaking_banned(tags, way_direction(left));
        let banned_right = overtaking_banned(tags, way_direction(right));
        return match (banned_left, banned_right) {
            (false, false) if tag(tags, "overtaking") == Some("caution") => Line::CentreWarning,
            (false, false) => Line::Centre,
            (l, r) => Line::CentreDouble(l, r),
        };
    }
    if is_bus(section, k - 1) != is_bus(section, k) {
        return Line::Bus;
    }
    // looking the way each lane goes: a lane against the road has its left on the road's right
    let with = left.unwrap_or(true);
    let left_crosses = may_cross(change(section, k - 1).as_deref(), !with);
    let right_crosses = may_cross(change(section, k).as_deref(), with);
    match (left_crosses, right_crosses) {
        (true, true) => Line::Lane,
        (false, false) => Line::Solid,
        // the continuous line on the side of the lane that may not cross
        (l, r) => Line::Double(!l, !r),
    }
}

/// The lines either side of a median, that far apart, in place of the line down the middle
pub fn median_strokes(median: &Median, profile: Option<&Profile>) -> Vec<Stroke> {
    let side = |offset: f64| {
        let line = strokes(Line::CentreSolid, profile);
        line.into_iter().map(move |stroke| Stroke { offset, ..stroke })
    };
    side(-median.width / 2.0).chain(side(median.width / 2.0)).collect()
}

/// The strokes of a line, in the region's colours (white with no profile)
pub fn strokes(line: Line, profile: Option<&Profile>) -> Vec<Stroke> {
    let paint = profile.and_then(|p| p.paint.as_ref());
    let white = [255, 255, 255, PAINT_ALPHA];
    let colour = paint.map_or(white, |p| drawn(p.colour));
    let centre = paint.map_or(white, |p| drawn(p.centre_colour));
    let one = |dash: Dash, colour: [u8; 4]| {
        vec![Stroke {
            offset: 0.0,
            dash,
            colour,
        }]
    };
    let double = |left: bool, right: bool, colour: [u8; 4]| {
        let side = |continuous: bool, offset: f64| Stroke {
            offset,
            dash: if continuous {
                Dash {
                    gap: 0.0,
                    ..DOUBLE_LINE
                }
            } else {
                DOUBLE_LINE
            },
            colour,
        };
        vec![side(left, -DOUBLE_APART_M), side(right, DOUBLE_APART_M)]
    };
    match line {
        Line::None => vec![],
        Line::Lane => one(LANE_LINE, colour),
        Line::Centre => one(LANE_LINE, centre),
        Line::Warning => one(WARNING_LINE, colour),
        Line::CentreWarning => one(WARNING_LINE, centre),
        Line::Solid => one(SOLID_LINE, colour),
        Line::CentreSolid => one(SOLID_LINE, centre),
        Line::Bus => one(BUS_LINE, colour),
        Line::Edge => one(EDGE_LINE, paint.map_or(white, |p| drawn(p.edge_colour))),
        Line::Double(left, right) => double(left, right, colour),
        Line::CentreDouble(left, right) => double(left, right, centre),
    }
}

/// Whether a strip is on the road side of the kerb: the shoulder, lanes painted on the carriageway, parking on the
/// road or in a layby, and a bus bay
pub fn before_kerb(strip: &Strip) -> bool {
    match strip.kind {
        StripKind::Verge | StripKind::Sidewalk | StripKind::SidewalkUnknown | StripKind::CycleTrack => false,
        StripKind::Parking => strip.parking.as_ref().is_none_or(|p| p.position != "on_kerb"),
        _ => true,
    }
}

/// A roadside's lines on one side of a section, by the region's rules: for the lanes' outer edge and then each strip's
/// outer line (`strips.len() + 1` lists), kerb outwards. A cycle lane's line (solid where `exclusive`, the warning
/// line where `advisory`), a buffer's two lines, an old-style bus lane's line, a shoulder's edge line, the kerb, and the kerb's paint for a parking restriction (`inward` is +1 on the road's left, -1 on its right).
pub fn roadside_strokes(
    strips: &[Strip],
    kerb: Option<KerbMark>,
    inward: f64,
    profile: Option<&Profile>,
) -> Vec<Vec<Stroke>> {
    let mut lines: Vec<Vec<Stroke>> = vec![Vec::new(); strips.len() + 1];
    let painted = |line: Line| strokes(line, profile);
    for (i, strip) in strips.iter().enumerate() {
        match strip.kind {
            StripKind::CycleLane | StripKind::SidewalkLane => {
                let line = match strip.cycle.as_ref().and_then(|c| c.line) {
                    Some(CycleLine::Advisory | CycleLine::ShareParking) => Line::Warning,
                    // symbols only: no line is painted
                    Some(CycleLine::Pictogram) => Line::None,
                    _ => Line::Solid,
                };
                // (unless a buffer's line is there already)
                if lines[i].is_empty() {
                    lines[i] = painted(line);
                }
            }
            StripKind::CycleBuffer => {
                lines[i] = painted(Line::Solid);
                lines[i + 1] = painted(Line::Solid);
            }
            StripKind::BusLane => lines[i] = painted(Line::Bus),
            // where parking on the road begins
            StripKind::Parking if before_kerb(strip) => lines[i].push(PARKING_EDGE),
            StripKind::Shoulder => lines[i] = painted(Line::Edge),
            _ => {}
        }
    }
    // what keeps a cycle lane or track apart from the lanes (`cycleway:<side>:separation`), on its inner line
    for (i, strip) in strips.iter().enumerate() {
        if let Some(sep) = strip.cycle.as_ref().and_then(|c| c.separation.as_deref()) {
            let first = sep.split(';').next().unwrap_or("").trim();
            lines[i].extend(separation_stroke(first));
            break;
        }
    }
    // the kerb: after the last strip on the road side of it
    let at = strips.iter().take_while(|s| before_kerb(s)).count();
    // (in the style of a kerb mapped as its own way, by `sidewalk:<side>:kerb`)
    lines[at].push(kerb_stroke(strips.get(at).and_then(|s| s.kerb.as_deref())));
    // a pavement's surface (`sidewalk:<side>:surface`) along its outer edge, in the colour a path of that surface has
    for (i, strip) in strips.iter().enumerate() {
        let pavement = matches!(strip.kind, StripKind::Sidewalk | StripKind::SidewalkLane);
        if let Some(c) = strip
            .surface
            .as_deref()
            .filter(|_| pavement)
            .and_then(|v| crate::values::lookup("surface", v))
            .and_then(|e| e.colour)
        {
            lines[i + 1].push(Stroke {
                offset: 0.0,
                dash: Dash {
                    width: 0.15,
                    mark: 0.0,
                    gap: 0.0,
                },
                colour: [c[0], c[1], c[2], 220],
            });
        }
    }
    if let Some(mark) = kerb {
        lines[at].extend(kerb_strokes(mark, inward, profile));
    }
    lines
}

/// A kerb's line by its height (wiki: Key:kerb): solid, or dashed in a colour of its own where a wheelchair can cross it
pub fn kerb_stroke(kerb: Option<&str>) -> Stroke {
    let (dash, colour) = match kerb {
        Some("lowered") => (Dash::px(1.5, 6.0, 3.0), [143, 227, 208, 255]),
        Some("flush" | "no") => (Dash::px(1.5, 2.0, 3.0), [127, 200, 255, 255]),
        Some("rolled") => (Dash::px(1.5, 8.0, 3.0), [201, 201, 255, 255]),
        _ => (KERB_LINE, KERB_COLOUR),
    };
    Stroke {
        offset: 0.0,
        dash,
        colour,
    }
}

/// What keeps a cycle lane apart from the lanes, drawn on its line as today's layer draws it: posts as dots, a kerb
/// or bumps as a grey line, planters as green blocks, a fence or guard rail as a thin grey line
fn separation_stroke(value: &str) -> Option<Stroke> {
    let (width, mark, gap, colour) = match value {
        "bollard" | "flex_post" | "vertical_panel" => (4.5, 4.5, 5.5, [242, 242, 242, 255]),
        "kerb" | "separation_kerb" | "bump" => (4.0, 0.0, 0.0, [200, 200, 196, 255]),
        "planter" => (6.0, 10.0, 6.0, [90, 150, 70, 255]),
        "fence" | "guard_rail" => (2.5, 0.0, 0.0, [185, 190, 198, 255]),
        _ => return None,
    };
    Some(Stroke {
        offset: 0.0,
        dash: Dash::px(width, mark, gap),
        colour,
    })
}

/// The lines along a kerb for a parking restriction: the region's paint (two lines where it holds at any time, one at
/// times), or where the region paints none, a faint dotted hint
pub fn kerb_strokes(mark: KerbMark, inward: f64, profile: Option<&Profile>) -> Vec<Stroke> {
    let Some(kerb) = profile.and_then(|p| p.paint.as_ref()).and_then(|p| p.kerb.as_ref()) else {
        return vec![Stroke {
            offset: inward * 0.3,
            dash: Dash {
                width: 0.1,
                mark: 0.3,
                gap: 0.6,
            },
            colour: if mark.no_stopping() {
                [230, 90, 90, 150]
            } else {
                [235, 200, 80, 150]
            },
        }];
    };
    let colour = if mark.no_stopping() {
        kerb.no_stopping.unwrap_or(kerb.no_waiting)
    } else {
        kerb.no_waiting
    };
    let count = if mark.always() { 2 } else { 1 };
    (0..count)
        .map(|n| Stroke {
            offset: inward * (kerb.inset + n as f64 * kerb.spacing),
            dash: Dash::px(1.5, 0.0, 0.0),
            colour,
        })
        .collect()
}

/// The line painted across an approach for what its traffic stops for ([`crate::junctions::control`]): a stop line at
/// signals or a stop sign, a give-way line's broken lines either side of where the lanes end (one or two, by the
/// region), and none where nothing is tagged
pub fn control_strokes(control: Control, profile: Option<&Profile>) -> Vec<Stroke> {
    let paint = profile.and_then(|p| p.paint.as_ref());
    let colour = paint.map_or([255, 255, 255, PAINT_ALPHA], |p| drawn(p.colour));
    let one = |offset: f64, dash: Dash| Stroke { offset, dash, colour };
    match control {
        Control::Unknown => vec![],
        Control::Stop => vec![one(0.0, STOP_LINE)],
        Control::Signals => vec![one(0.0, SIGNAL_LINE)],
        Control::GiveWay => match paint.filter(|p| p.give_way_lines > 1) {
            Some(p) => {
                let apart = (p.give_way.width + p.give_way_spacing) / 2.0;
                vec![one(-apart, GIVE_WAY_LINES), one(apart, GIVE_WAY_LINES)]
            }
            None => vec![one(0.0, GIVE_WAY_LINE)],
        },
    }
}

/// What a lane is for, as drawn (as `modules/lanes/model/kinds.ts`): a lane type, or `Restricted` for a lane closed
/// to traffic with no type of its own
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Kind {
    General,
    Bus,
    Psv,
    Taxi,
    Hov,
    Bicycle,
    Pedestrian,
    /// a lane opened and closed by signs, as a running hard shoulder (`access:lanes=variable`)
    Variable,
    Restricted,
}

/// A lane's type from its `*:lanes` values (wiki: Lanes): `designated` keeps a lane for a type of traffic; a lane closed
/// to general traffic (`access`, `motor_vehicle` or `vehicle:lanes=no|private`) open to buses, PSVs, taxis, HOVs or
/// cycles is kept for them; `cycleway:lanes=lane` is a cycle lane; a closed lane open to none of them is restricted. On
/// a busway a lane with no type is a bus lane, and a lane against a one-way road's traffic where only buses or PSVs may
/// go that way (`oneway:bus=no`, `oneway:psv=no`) is theirs.
pub fn lane_kind(lane: &Lane, tags: &Tags, direction: Direction) -> Kind {
    const RESERVED: [(Kind, &str); 6] = [
        (Kind::Bus, "bus:lanes"),
        (Kind::Psv, "psv:lanes"),
        (Kind::Taxi, "taxi:lanes"),
        (Kind::Hov, "hov:lanes"),
        (Kind::Bicycle, "bicycle:lanes"),
        (Kind::Pedestrian, "foot:lanes"),
    ];
    let v = |key: &str| lane.value(key).filter(|v| !v.is_empty());
    let closed = |key: &str| matches!(v(key), Some("no" | "private"));
    let open = |key: &str| matches!(v(key), Some("yes" | "designated" | "permissive"));
    if let Some((kind, _)) = RESERVED.iter().find(|(_, key)| v(key) == Some("designated")) {
        return *kind;
    }
    if v("cycleway:lanes") == Some("lane") {
        return Kind::Bicycle;
    }
    if v("access:lanes") == Some("variable") {
        return Kind::Variable;
    }
    if closed("access:lanes") || closed("motor_vehicle:lanes") || closed("vehicle:lanes") {
        return RESERVED
            .iter()
            .find(|(kind, key)| *kind != Kind::Pedestrian && open(key))
            .map_or(Kind::Restricted, |(kind, _)| *kind);
    }
    if matches!(built_highway(tags), Some("busway" | "bus_guideway")) {
        return Kind::Bus;
    }
    match lane_oneway(tags) {
        Some(traffic) if direction != traffic && direction != Direction::BothWays => {
            if tag(tags, "oneway:bus") == Some("no") {
                Kind::Bus
            } else if tag(tags, "oneway:psv") == Some("no") {
                Kind::Psv
            } else {
                Kind::General
            }
        }
        _ => Kind::General,
    }
}

/// A lane's look: its type, and a coloured surface (`surface:colour:lanes`, or the road's `surface:colour`)
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Look {
    pub kind: Kind,
    pub colour: Option<[u8; 4]>,
    /// what it is made of (`surface:lanes`, or the road's `surface`)
    pub surface: Option<Material>,
}

/// A lane's [`Look`]
/// A lane as it is at a time (plan step 5e): each `<mode>:lanes:conditional` slot of its direction (or of a one-way
/// road's plain key) whose rule matches then replaces the lane's `<mode>:lanes` value, as a conditional beats its base.
/// With no time, the lane as its base tags say.
pub fn lane_at(
    lane: &Lane,
    tags: &Tags,
    direction: Direction,
    index: usize,
    oneway: bool,
    at: Option<chrono::NaiveDateTime>,
) -> Lane {
    let mut out = lane.clone();
    let Some(at) = at else { return out };
    let side = match direction {
        Direction::Forward => ":lanes:forward:conditional",
        Direction::Backward => ":lanes:backward:conditional",
        Direction::BothWays => ":lanes:both_ways:conditional",
    };
    for (key, value) in tags.iter() {
        let base = key.strip_suffix(side).or_else(|| {
            if oneway {
                key.strip_suffix(":lanes:conditional")
            } else {
                None
            }
        });
        let Some(base) = base else { continue };
        let slots = crate::tags::lists::split_lanes(value);
        let Some(slot) = slots.get(index).map(|s| s.trim()).filter(|s| !s.is_empty()) else {
            continue;
        };
        let question = crate::access::Question {
            mode: base,
            at: Some(at),
            ..crate::access::Question::default()
        };
        if let (Some((v, _)), _) = crate::access::evaluate(slot, &question) {
            let id = format!("{base}:lanes");
            match out.values.iter_mut().find(|(k, _)| *k == id) {
                Some(slot) => slot.1 = v,
                None => out.values.push((id, v)),
            }
        }
    }
    out
}

pub fn lane_look(lane: &Lane, tags: &Tags, direction: Direction) -> Look {
    let colour = lane
        .value("surface:colour:lanes")
        .filter(|v| !v.is_empty())
        .or_else(|| tag(tags, "surface:colour"))
        .and_then(|c| match c {
            "red" => Some([190, 50, 45, 230]),
            "green" => Some([40, 150, 70, 230]),
            "blue" => Some([50, 110, 200, 220]),
            "yellow" | "orange" => Some([220, 160, 40, 220]),
            _ => None,
        });
    Look {
        kind: lane_kind(lane, tags, direction),
        colour,
        surface: material(
            lane.value("surface:lanes")
                .filter(|v| !v.is_empty())
                .or_else(|| tag(tags, "surface")),
        ),
    }
}

/// The arrow colour: the profile's paint, or a light grey with none
pub fn arrow_colour(profile: Option<&Profile>) -> [u8; 4] {
    profile
        .and_then(|p| p.paint.as_ref())
        .map_or([217, 217, 217, 230], |p| p.colour)
}

/// Which roads get an edge line by the profile
pub fn has_edge_line(tags: &Tags, profile: Option<&Profile>) -> bool {
    let Some(paint) = profile.and_then(|p| p.paint.as_ref()) else {
        return false;
    };
    tag(tags, "highway").is_some_and(|h| paint.edge_roads.iter().any(|r| r == h))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::fit::Section;
    use crate::layout::way_layout;
    use crate::store::{Node, Store, Way};

    fn tags(pairs: &[(&str, &str)]) -> Tags {
        pairs.iter().map(|(k, v)| ((*k).to_owned(), (*v).to_owned())).collect()
    }

    fn section(t: &[(&str, &str)]) -> (Section, Tags) {
        let mut s = Store::new();
        for (id, x) in [(1, 0.0), (2, 0.001)] {
            s.set_node(
                id,
                Node {
                    lon: x,
                    lat: 51.5,
                    tags: vec![],
                },
            );
        }
        let way_tags = tags(t);
        s.set_way(
            10,
            Way {
                nodes: vec![1, 2],
                tags: way_tags.clone(),
            },
        );
        let layout = way_layout(&s, 10, 0).unwrap();
        (
            Section {
                length: 0.0,
                way: 10,
                layout,
                reversed: false,
                from: 0,
                to: 1,
                span: (0, 1),
                along: vec![0.0, 1.0],
                placed: false,
                fitted: 0.0,
                lined_up: 0.0,
                leads: vec![],
            },
            way_tags,
        )
    }

    fn lines(t: &[(&str, &str)]) -> Vec<Line> {
        let (s, tags) = section(t);
        (0..=s.refs().len()).map(|k| line_at(&s, &tags, k, false)).collect()
    }

    #[test]
    fn a_two_way_road_has_a_centre_line_and_a_one_way_road_lane_lines() {
        use Line::*;
        assert_eq!(
            lines(&[("highway", "primary"), ("lanes", "2")]),
            vec![None, Centre, None]
        );
        assert_eq!(
            lines(&[("highway", "primary"), ("oneway", "yes"), ("lanes", "3")]),
            vec![None, Lane, Lane, None]
        );
        assert_eq!(
            lines(&[("highway", "primary"), ("lanes", "2"), ("lane_markings", "no")]),
            vec![None, None, None]
        );
        // no lane count tagged: its centre line is still drawn, as on every road of two lanes
        assert_eq!(lines(&[("highway", "residential")]), vec![None, Centre, None]);
    }

    #[test]
    fn overtaking_bans_make_double_lines_continuous_beside_the_traffic_that_may_not_cross() {
        use Line::*;
        assert_eq!(
            lines(&[("highway", "primary"), ("lanes", "2"), ("overtaking", "no")]),
            vec![None, CentreDouble(true, true), None]
        );
        // the continuous line beside the forward lane, whichever side traffic keeps to here
        let (s, _) = section(&[("highway", "primary"), ("lanes", "2")]);
        let forward_left = s.with_road(0) == Some(true);
        assert_eq!(
            lines(&[("highway", "primary"), ("lanes", "2"), ("overtaking:forward", "no")]),
            vec![None, CentreDouble(forward_left, !forward_left), None]
        );
        assert_eq!(
            lines(&[("highway", "primary"), ("lanes", "2"), ("overtaking", "forward")]),
            vec![None, CentreDouble(!forward_left, forward_left), None]
        );
        // a warning line where overtaking needs caution
        assert_eq!(
            lines(&[("highway", "primary"), ("lanes", "2"), ("overtaking", "caution")]),
            vec![None, CentreWarning, None]
        );
        assert_eq!(strokes(Warning, Profile::for_country("GB"))[0].dash, WARNING_LINE);
    }

    #[test]
    fn change_lanes_and_bus_lanes_pick_their_lines() {
        use Line::*;
        let one_way = [("highway", "primary"), ("oneway", "yes"), ("lanes", "3")];
        let with = |extra: (&str, &str)| lines(&[one_way[0], one_way[1], one_way[2], extra]);
        // (the continuous line beside the lane that may not cross)
        assert_eq!(
            with(("change:lanes", "no|no|yes")),
            vec![None, Solid, Double(true, false), None]
        );
        assert_eq!(
            with(("change:lanes", "not_right|yes|yes")),
            vec![None, Double(true, false), Lane, None]
        );
        assert_eq!(with(("bus:lanes", "designated|yes|yes")), vec![None, Bus, Lane, None]);
    }

    #[test]
    fn lines_are_the_same_size_everywhere_in_pixels() {
        let gb = Profile::for_country("GB");
        for profile in [gb, Profile::for_country("US"), None] {
            assert_eq!(strokes(Line::Lane, profile)[0].dash, LANE_LINE);
            assert_eq!(strokes(Line::Centre, profile)[0].dash, LANE_LINE);
            assert_eq!(strokes(Line::Solid, profile)[0].dash.gap, 0.0);
        }
        // (in pixels, which a dash says by being negative)
        let line = strokes(Line::Lane, gb)[0].dash;
        assert!(line.width < 0.0 && line.mark < 0.0 && line.gap < 0.0);
        let double = strokes(Line::Double(true, false), gb);
        assert_eq!(double.len(), 2);
        assert_eq!(double[0].dash.gap, 0.0);
        assert!(double[1].dash.gap < 0.0 && double[0].offset < 0.0 && double[1].offset > 0.0);
        assert!(has_edge_line(&tags(&[("highway", "motorway")]), gb));
        assert!(!has_edge_line(&tags(&[("highway", "residential")]), gb));
    }

    #[test]
    fn stop_and_give_way_lines_are_as_many_as_the_region_paints() {
        let gb = Profile::for_country("GB");
        let stop = control_strokes(Control::Signals, gb);
        assert_eq!((stop.len(), stop[0].dash), (1, SIGNAL_LINE));
        // diagram 1003: two broken lines
        let give_way = control_strokes(Control::GiveWay, gb);
        assert_eq!(give_way.len(), 2);
        assert!(give_way[0].offset < 0.0 && give_way[1].offset > 0.0 && give_way[0].dash.gap < 0.0);
        // nothing tagged: nothing painted
        assert!(control_strokes(Control::Unknown, gb).is_empty());
        assert_eq!(control_strokes(Control::Stop, None)[0].dash, STOP_LINE);
    }

    #[test]
    fn a_lanes_type_is_read_as_the_wiki_says() {
        let lane = |pairs: &[(&str, &str)]| Lane {
            values: pairs.iter().map(|(k, v)| ((*k).to_owned(), (*v).to_owned())).collect(),
        };
        let road = tags(&[("highway", "primary")]);
        let kind = |pairs: &[(&str, &str)]| lane_kind(&lane(pairs), &road, Direction::Forward);
        assert_eq!(kind(&[]), Kind::General);
        assert_eq!(kind(&[("bus:lanes", "designated")]), Kind::Bus);
        assert_eq!(kind(&[("access:lanes", "no"), ("psv:lanes", "yes")]), Kind::Psv);
        assert_eq!(kind(&[("access:lanes", "no")]), Kind::Restricted);
        assert_eq!(kind(&[("access:lanes", "variable")]), Kind::Variable);
        assert_eq!(kind(&[("cycleway:lanes", "lane")]), Kind::Bicycle);
        // a contraflow bus lane on a one-way road (Juliana Dunajewskiego, Kraków)
        let one_way = tags(&[("highway", "primary"), ("oneway", "yes"), ("oneway:bus", "no")]);
        assert_eq!(lane_kind(&lane(&[]), &one_way, Direction::Backward), Kind::Bus);
        assert_eq!(lane_kind(&lane(&[]), &one_way, Direction::Forward), Kind::General);
        let red = lane_look(&lane(&[("surface:colour:lanes", "red")]), &road, Direction::Forward);
        assert_eq!(red.colour.map(|c| c[0]), Some(190));
    }

    #[test]
    fn irelands_yield_line_is_one_broken_line_and_its_edge_lines_yellow() {
        let ie = Profile::for_country("IE");
        let give_way = control_strokes(Control::GiveWay, ie);
        assert_eq!(give_way.len(), 1);
        assert_eq!(give_way[0].dash, GIVE_WAY_LINE);
        assert_eq!(control_strokes(Control::GiveWay, Profile::for_country("GB")).len(), 2);
        let edge = strokes(Line::Edge, ie);
        assert_eq!(edge[0].colour, drawn([0xff, 0xd2, 0x00, 255]));
    }

    #[test]
    fn a_cycle_lanes_separation_is_drawn_on_its_line() {
        let road: Tags = vec![
            ("highway".to_owned(), "residential".to_owned()),
            ("cycleway:left".to_owned(), "lane".to_owned()),
            ("cycleway:left:separation".to_owned(), "bollard".to_owned()),
            ("sidewalk".to_owned(), "left".to_owned()),
        ];
        let r = crate::roadside::roadside(
            &road,
            crate::tags::lanes::DriveSide::Left,
            None,
            crate::roadside::LaneKinds::default(),
        );
        let gb = Profile::for_country("GB");
        let lines = roadside_strokes(&r.strips[0], None, 1.0, gb);
        // the cycle lane's line, its bollards as dots, and the kerb beyond the cycle lane
        assert!(lines[0].iter().any(|s| s.dash == Dash::px(4.5, 4.5, 5.5)));
        assert!(lines[1].iter().any(|s| s.dash == KERB_LINE && s.colour == KERB_COLOUR));
    }

    #[test]
    fn a_pavements_kerb_and_surface_are_drawn() {
        let road: Tags = vec![
            ("highway".to_owned(), "residential".to_owned()),
            ("sidewalk".to_owned(), "left".to_owned()),
            ("sidewalk:left:kerb".to_owned(), "lowered".to_owned()),
            ("sidewalk:left:surface".to_owned(), "paving_stones".to_owned()),
        ];
        let r = crate::roadside::roadside(
            &road,
            crate::tags::lanes::DriveSide::Left,
            None,
            crate::roadside::LaneKinds::default(),
        );
        let lines = roadside_strokes(&r.strips[0], None, 1.0, Profile::for_country("GB"));
        // a lowered kerb is dashed, in its own colour
        assert!(lines[0].contains(&kerb_stroke(Some("lowered"))));
        assert_ne!(kerb_stroke(Some("lowered")), kerb_stroke(None));
        // the paving stones' colour along the pavement's outer edge
        let stones = crate::values::lookup("surface", "paving_stones")
            .and_then(|e| e.colour)
            .unwrap();
        assert!(lines[1].iter().any(|s| s.colour[..3] == stones[..3]));
    }

    #[test]
    fn the_us_profile_paints_the_lines_between_directions_yellow() {
        let us = Profile::for_country("US");
        let paint = us.unwrap().paint.clone().unwrap();
        assert_eq!(strokes(Line::Centre, us)[0].colour, drawn(paint.centre_colour));
        assert!(
            strokes(Line::CentreDouble(true, true), us)
                .iter()
                .all(|s| s.colour == drawn(paint.centre_colour))
        );
        assert_eq!(strokes(Line::Lane, us)[0].colour, drawn([255, 255, 255, 255]));
        assert_ne!(paint.centre_colour, paint.colour);
        // a double line between lanes of one direction stays white
        assert!(
            strokes(Line::Double(true, false), us)
                .iter()
                .all(|s| s.colour == drawn(paint.colour))
        );
    }
}
