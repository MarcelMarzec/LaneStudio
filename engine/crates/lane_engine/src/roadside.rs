//! The roadside: what lies beside a way's lanes on each side, kerb outwards (step 5a). Hard shoulders, cycle lanes
//! and their buffers, bus lanes in the old scheme, street parking, pedestrian lanes, bus bays, verges, cycle
//! tracks and pavements, each a strip with its width, as `modules/lanes/geometry/layout.ts`'s `roadsideStrips` reads
//! them, and the lines painted along the kerb where parking is restricted (`model/parking.ts`'s `kerbMarking`).
//!
//! Wiki: Key:sidewalk (and Sidewalks: a side tagged `separate` is mapped as its own way, so the road draws none),
//! Key:cycleway, Key:shoulder, Key:busway, Key:verge, Street parking, Key:bus_bay.

use crate::json::Json;
use crate::layout::parse_width;
use crate::paint::Kind;
use crate::store::Tags;
use crate::tags::conditional;
use crate::tags::lanes::{Direction, DriveSide, built_highway};
use crate::tags::tag;

/// One side of a way, looking along it
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Side {
    Left,
    Right,
}

impl Side {
    pub fn as_str(self) -> &'static str {
        match self {
            Side::Left => "left",
            Side::Right => "right",
        }
    }

    fn other(self) -> Side {
        match self {
            Side::Left => Side::Right,
            Side::Right => Side::Left,
        }
    }
}

/// What a strip is
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum StripKind {
    Shoulder,
    Sidewalk,
    /// a side of a road where pavements are expected and none is tagged: drawn faintly, as unknown
    SidewalkUnknown,
    /// a pedestrian lane painted on the road (`sidewalk=lane`)
    SidewalkLane,
    CycleLane,
    CycleBuffer,
    CycleTrack,
    Parking,
    BusLane,
    BusBay,
    /// the strip between the kerb and what lies beyond it, grass unless `verge:<side>:surface` says
    Verge,
}

impl StripKind {
    pub fn as_str(self) -> &'static str {
        match self {
            StripKind::Shoulder => "shoulder",
            StripKind::Sidewalk => "sidewalk",
            StripKind::SidewalkUnknown => "sidewalk_unknown",
            StripKind::SidewalkLane => "sidewalk_lane",
            StripKind::CycleLane => "cycle_lane",
            StripKind::CycleBuffer => "cycle_buffer",
            StripKind::CycleTrack => "cycle_track",
            StripKind::Parking => "parking",
            StripKind::BusLane => "bus_lane",
            StripKind::BusBay => "bus_bay",
            StripKind::Verge => "verge",
        }
    }
}

/// A cycle lane's line: solid, others may not cross it (`exclusive`), or dashed (`advisory`)
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum CycleLine {
    Exclusive,
    Advisory,
    /// bicycle symbols in a lane shared with traffic, no line (`cycleway:<side>:lane=pictogram`)
    Pictogram,
    /// a cycle lane parked cars may use (`cycleway:<side>:lane=share_parking`)
    ShareParking,
}

/// Which way cycles go along the way in a cycle lane or track
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Travel {
    Forward,
    Backward,
    Both,
}

impl Travel {
    pub fn as_str(self) -> &'static str {
        match self {
            Travel::Forward => "forward",
            Travel::Backward => "backward",
            Travel::Both => "both",
        }
    }
}

/// A cycle lane or track's details (wiki: Key:cycleway)
#[derive(Clone, Debug, PartialEq)]
pub struct Cycle {
    pub line: Option<CycleLine>,
    pub travel: Travel,
    /// `cycleway:<side>:separation`: what keeps it apart from the lanes (bollards, a kerb, planters…)
    pub separation: Option<String>,
    /// `cycleway:<side>:surface:colour`, when it is coloured
    pub colour: Option<[u8; 4]>,
}

/// How cars stand in a parking strip
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Orientation {
    Parallel,
    Diagonal,
    Perpendicular,
}

impl Orientation {
    pub fn as_str(self) -> &'static str {
        match self {
            Orientation::Parallel => "parallel",
            Orientation::Diagonal => "diagonal",
            Orientation::Perpendicular => "perpendicular",
        }
    }
}

/// What parking is kept for, for its colour
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Use {
    Loading,
    Charging,
    Disabled,
    Permit,
}

impl Use {
    pub fn as_str(self) -> &'static str {
        match self {
            Use::Loading => "loading",
            Use::Charging => "charging",
            Use::Disabled => "disabled",
            Use::Permit => "permit",
        }
    }
}

/// A parking strip's details (wiki: Street parking)
#[derive(Clone, Debug, PartialEq)]
pub struct Parking {
    pub orientation: Orientation,
    /// `lane`, `half_on_kerb` and `yes` on the carriageway, `street_side` in a layby, `shoulder` on the shoulder,
    /// `on_kerb` on the pavement
    pub position: &'static str,
    /// `back_in` diagonal bays lean the other way
    pub back_in: bool,
    /// bay lines are painted, unless `markings=no`
    pub markings: bool,
    pub capacity: Option<u32>,
    pub kept_for: Option<Use>,
    /// its badge on the map: P, then what it is kept for, what it costs, how long you may stay and its zone
    pub badge: Option<String>,
}

/// A strip beside the lanes
#[derive(Clone, Debug, PartialEq)]
pub struct Strip {
    pub kind: StripKind,
    /// metres
    pub width: f64,
    /// the width is a default, not tagged
    pub assumed: bool,
    pub cycle: Option<Cycle>,
    pub parking: Option<Parking>,
    /// a verge's `verge:<side>:surface`, or a pavement's `sidewalk:<side>:surface` and the kerb between it and the road (`sidewalk:<side>:kerb`)
    pub surface: Option<String>,
    pub kerb: Option<String>,
}

impl Strip {
    fn plain(kind: StripKind, width: Option<f64>, default: f64) -> Strip {
        Strip {
            kind,
            width: width.unwrap_or(default),
            assumed: width.is_none(),
            cycle: None,
            parking: None,
            surface: None,
            kerb: None,
        }
    }

    /// Whether it is on the carriageway, inside the kerbs `width` is measured between: a cycle lane and its buffer, a
    /// pedestrian lane, an old-style bus lane, and parking on the road (half of it, for half on the kerb)
    pub fn on_carriageway(&self) -> bool {
        match self.kind {
            StripKind::CycleLane | StripKind::CycleBuffer | StripKind::SidewalkLane | StripKind::BusLane => true,
            StripKind::Parking => self
                .parking
                .as_ref()
                .is_some_and(|p| matches!(p.position, "lane" | "yes" | "half_on_kerb")),
            _ => false,
        }
    }

    pub fn to_json(&self) -> Json {
        Json::obj([
            ("kind", Some(self.kind.as_str().into())),
            ("width", Some(Json::Num(self.width))),
            ("assumed", Some(self.assumed.into())),
            (
                "parking",
                self.parking.as_ref().map(|p| {
                    Json::obj([
                        ("orientation", Some(p.orientation.as_str().into())),
                        ("position", Some(p.position.into())),
                        ("markings", Some(p.markings.into())),
                        ("use", p.kept_for.map(|u| u.as_str().into())),
                    ])
                }),
            ),
            (
                "cycle",
                self.cycle.as_ref().map(|c| {
                    Json::obj([
                        (
                            "lane",
                            c.line.map(|l| {
                                match l {
                                    CycleLine::Exclusive => "exclusive",
                                    CycleLine::Advisory => "advisory",
                                    CycleLine::Pictogram => "pictogram",
                                    CycleLine::ShareParking => "share_parking",
                                }
                                .into()
                            }),
                        ),
                        ("travel", Some(c.travel.as_str().into())),
                    ])
                }),
            ),
        ])
    }
}

/// The lines painted along a kerb where parking is restricted, as in the UK: double yellow where waiting is banned at
/// any time (`no_parking`, `no_standing`), single yellow at times only, double or single red for no stopping
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum KerbMark {
    DoubleYellow,
    SingleYellow,
    DoubleRed,
    SingleRed,
}

impl KerbMark {
    pub fn as_str(self) -> &'static str {
        match self {
            KerbMark::DoubleYellow => "double_yellow",
            KerbMark::SingleYellow => "single_yellow",
            KerbMark::DoubleRed => "double_red",
            KerbMark::SingleRed => "single_red",
        }
    }

    /// Whether it says no stopping (red), rather than no waiting (yellow)
    pub fn no_stopping(self) -> bool {
        matches!(self, KerbMark::DoubleRed | KerbMark::SingleRed)
    }

    /// Whether it holds at any time (two lines), rather than at times (one)
    pub fn always(self) -> bool {
        matches!(self, KerbMark::DoubleYellow | KerbMark::DoubleRed)
    }
}

/// A way's roadside, on each side looking along it
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Roadside {
    /// strips kerb outwards: `[left, right]`
    pub strips: [Vec<Strip>; 2],
    pub kerbs: [Option<KerbMark>; 2],
}

impl Roadside {
    /// The strips on a side
    pub fn side(&self, side: Side) -> &[Strip] {
        &self.strips[side as usize]
    }

    /// How much of the carriageway the strips take, both sides
    pub fn on_carriageway(&self) -> f64 {
        self.strips
            .iter()
            .flatten()
            .filter(|s| s.on_carriageway())
            .map(|s| s.width)
            .sum()
    }

    pub fn to_json(&self) -> Json {
        let side = |s: &[Strip]| Json::Arr(s.iter().map(Strip::to_json).collect());
        Json::obj([
            ("left", Some(side(&self.strips[0]))),
            ("right", Some(side(&self.strips[1]))),
            (
                "kerbs",
                Some(Json::obj([
                    ("left", self.kerbs[0].map(|k| k.as_str().into())),
                    ("right", self.kerbs[1].map(|k| k.as_str().into())),
                ])),
            ),
        ])
    }
}

/// Roads where pavements are expected, so an untagged side is shown as unknown
const SIDEWALK_EXPECTED: [&str; 6] = [
    "primary",
    "secondary",
    "tertiary",
    "unclassified",
    "residential",
    "living_street",
];

/// The old values for a cycle lane or track against the flow of a one-way road (wiki: Key:cycleway, deprecated)
const OLD_CONTRAFLOW: [&str; 4] = ["opposite_lane", "opposite_track", "opposite", "opposite_share_busway"];

/// `<base>:<side>[:<key>]`, else `<base>:both[:<key>]`, else (with `plain`) `<base>[:<key>]`
#[inline(never)]
fn sided<'a>(tags: &'a Tags, base: &str, side: Side, key: &str, plain: bool) -> Option<&'a str> {
    let mut k = String::with_capacity(48);
    for s in [side.as_str(), "both", ""] {
        if s.is_empty() && !plain {
            break;
        }
        k.clear();
        k.push_str(base);
        for part in [s, key] {
            if !part.is_empty() {
                k.push(':');
                k.push_str(part);
            }
        }
        if let Some(v) = tag(tags, &k) {
            return Some(v);
        }
    }
    None
}

/// A side's value of `key`: `key:<side>`, `key:both`, or plain `key` read as a side list (`both`, `left`, `right`,
/// `none`)
fn side_value<'a>(tags: &'a Tags, key: &str, side: Side) -> Option<&'a str> {
    if let Some(v) = sided(tags, key, side, "", false) {
        return Some(v);
    }
    let plain = tag(tags, key)?;
    Some(match plain {
        "both" => "yes",
        "left" | "right" => {
            if plain == side.as_str() {
                "yes"
            } else {
                "no"
            }
        }
        "none" => "no",
        _ => plain,
    })
}

/// A key's value for a side: `<base>:<side>:<key>`, else `<base>:both:<key>`, else `<base>:<key>`
fn detail<'a>(tags: &'a Tags, base: &str, side: Side, key: &str) -> Option<&'a str> {
    sided(tags, base, side, key, true)
}

/// Whether a side has a hard shoulder (wiki: Key:shoulder): a plain `yes` is on `one_side` when given (a one-way
/// road's driving side), else on both
fn shoulder_value(tags: &Tags, side: Side, one_side: Option<Side>) -> Option<bool> {
    if let Some(v) = sided(tags, "shoulder", side, "", false) {
        return Some(v != "no");
    }
    let plain = tag(tags, "shoulder")?;
    Some(match plain {
        "no" => false,
        "both" => true,
        "left" | "right" => plain == side.as_str(),
        _ => one_side.is_none_or(|s| s == side),
    })
}

/// A motorway has a hard shoulder on the driving side of a one-way carriageway, or both sides of a two-way one, unless
/// that side is tagged or a lane is the running hard shoulder
fn assumed_shoulder(tags: &Tags, side: Side, one_side: Option<Side>, running: bool) -> bool {
    built_highway(tags) == Some("motorway")
        && !running
        && shoulder_value(tags, side, one_side).is_none()
        && one_side.is_none_or(|s| s == side)
}

/// A side's cycleway value; a plain `opposite_*` value on a one-way road is on the contraflow side only
fn cycleway_value(tags: &Tags, side: Side, contraflow: Option<Side>) -> Option<&str> {
    if let Some(v) = sided(tags, "cycleway", side, "", false) {
        return Some(v);
    }
    let plain = tag(tags, "cycleway")?;
    if let Some(c) = contraflow
        && OLD_CONTRAFLOW.contains(&plain)
    {
        return (side == c).then_some(plain);
    }
    Some(plain)
}

/// A side's cycle lane or track width in metres (`1.5`, `1.5 m`)
fn cycleway_width(tags: &Tags, side: Side) -> Option<f64> {
    let v = sided(tags, "cycleway", side, "width", true)?.trim();
    let n = v.strip_suffix('m').map_or(v, str::trim_end);
    let (whole, fraction) = n.split_once('.').unwrap_or((n, ""));
    let digits = |t: &str| !t.is_empty() && t.bytes().all(|b| b.is_ascii_digit());
    (digits(whole) && (!n.contains('.') || digits(fraction)))
        .then(|| n.parse().ok())
        .flatten()
}

/// A side's bus lane in the old scheme (wiki: Key:busway); not on a busway, where `busway=*` says what kind it is
fn bus_value(tags: &Tags, side: Side, one_side: Option<Side>, contraflow: Option<Side>) -> Option<&str> {
    if built_highway(tags) == Some("busway") {
        return None;
    }
    if let Some(v) = sided(tags, "busway", side, "", false) {
        return Some(v);
    }
    let plain = tag(tags, "busway")?;
    if plain == "opposite_lane" {
        return (contraflow == Some(side)).then_some(plain);
    }
    one_side.is_none_or(|s| s == side).then_some(plain)
}

/// A colour named by `surface:colour`
pub fn surface_colour(value: Option<&str>) -> Option<[u8; 4]> {
    match value? {
        "red" => Some([190, 50, 45, 230]),
        "green" => Some([40, 150, 70, 230]),
        "blue" => Some([50, 110, 200, 220]),
        "yellow" | "orange" => Some([220, 160, 40, 220]),
        _ => None,
    }
}

/// One side's value of a parking key (`""` for the position): its own, else the `both` one
fn parking_value<'a>(tags: &'a Tags, side: Side, key: &str) -> Option<&'a str> {
    sided(tags, "parking", side, key, false)
}

/// A duration as a sign gives it: `2 hours` → `2h`, `30 minutes` → `30m`, `1 day` → `1d`
fn short_duration(value: &str) -> String {
    let v = value.trim();
    let digits = v.find(|c: char| !(c.is_ascii_digit() || c == '.')).unwrap_or(v.len());
    let (n, unit) = (&v[..digits], v[digits..].trim().to_ascii_lowercase());
    const UNITS: [&str; 13] = [
        "minutes", "minute", "mins", "min", "hours", "hour", "hrs", "hr", "days", "day", "h", "m", "d",
    ];
    if n.is_empty() || !UNITS.contains(&unit.as_str()) {
        return v.to_owned();
    }
    let short = match unit.as_bytes()[0] {
        b'h' => "h",
        b'd' => "d",
        _ => "m",
    };
    format!("{n}{short}")
}

/// A parking badge's words (as today's `parkingBadgeText`), or `None` when it would say nothing but P; `get` reads a
/// key for the side, or a parking area's own
pub fn badge<'a>(get: impl Fn(&str) -> Option<&'a str>, kept_for: Option<Use>) -> Option<String> {
    let mut words: Vec<String> = Vec::new();
    if let Some(u) = kept_for {
        words.push(
            match u {
                Use::Loading => "Loading",
                Use::Charging => "EV",
                Use::Disabled => "Disabled",
                Use::Permit => "Permit",
            }
            .to_owned(),
        );
    }
    match get("fee") {
        Some("yes") => words.push("Pay".to_owned()),
        Some("no") => words.push("Free".to_owned()),
        _ => {}
    }
    if let Some(m) = get("maxstay").filter(|m| !m.is_empty()) {
        words.push(short_duration(m));
    }
    if let Some(z) = get("zone").filter(|z| !z.is_empty()) {
        words.push(format!("Zone {z}"));
    }
    if get("authentication:disc") == Some("yes") {
        words.push("Disc".to_owned());
    }
    (!words.is_empty()).then(|| {
        let mut all = vec!["P".to_owned()];
        all.extend(words);
        all.join(" · ")
    })
}

/// What a side's parking is kept for: loading, charging, disabled drivers or permit holders
fn parking_use(tags: &Tags, side: Side) -> Option<Use> {
    kept_for(|key| parking_value(tags, side, key))
}

/// What parking is kept for, `get` reading its keys (a side's, or a parking area's own)
pub fn kept_for<'a>(get: impl Fn(&str) -> Option<&'a str>) -> Option<Use> {
    match get("restriction") {
        Some("loading_only") => return Some(Use::Loading),
        Some("charging_only") => return Some(Use::Charging),
        _ => {}
    }
    if matches!(get("disabled"), Some("designated" | "only")) {
        return Some(Use::Disabled);
    }
    matches!(get("access"), Some("private" | "permit" | "designated")).then_some(Use::Permit)
}

/// The values a `*:conditional` sets at times, or none when a rule can't be read
fn times(value: Option<&str>) -> Vec<String> {
    let Some(v) = value.filter(|v| !v.trim().is_empty()) else {
        return Vec::new();
    };
    let c = conditional::parse(v);
    if c.problems.iter().any(|p| {
        matches!(
            p,
            conditional::Problem::NoCondition { .. } | conditional::Problem::EmptyValue { .. }
        )
    }) {
        return Vec::new();
    }
    c.rules.into_iter().map(|r| r.value).collect()
}

/// A side's kerb paint for its parking restriction, drawn only where nobody parks on the road there
pub fn kerb_mark(tags: &Tags, side: Side) -> Option<KerbMark> {
    if let Some(p) = parking_value(tags, side, "")
        && matches!(
            p,
            "lane" | "street_side" | "half_on_kerb" | "on_kerb" | "shoulder" | "yes"
        )
    {
        return None;
    }
    let always = parking_value(tags, side, "restriction");
    let times = times(parking_value(tags, side, "restriction:conditional"));
    let has = |v: &str| times.iter().any(|t| t == v);
    // lifted at times (`none @ …`): banned the rest of the time, a single line
    let lifted = has("none");
    match always {
        Some("no_stopping") => {
            return Some(if lifted {
                KerbMark::SingleRed
            } else {
                KerbMark::DoubleRed
            });
        }
        Some("no_parking" | "no_standing") => {
            return Some(if lifted {
                KerbMark::SingleYellow
            } else {
                KerbMark::DoubleYellow
            });
        }
        _ => {}
    }
    if has("no_stopping") {
        Some(KerbMark::SingleRed)
    } else if has("no_parking") || has("no_standing") {
        Some(KerbMark::SingleYellow)
    } else {
        None
    }
}

/// What the way's lanes say about its roadside: a running hard shoulder, and bus lanes of their own
#[derive(Clone, Copy, Debug, Default)]
pub struct LaneKinds {
    pub running_shoulder: bool,
    pub bus_lanes: bool,
}

impl LaneKinds {
    pub fn of(kinds: &[Kind]) -> LaneKinds {
        LaneKinds {
            running_shoulder: kinds.contains(&Kind::Variable),
            bus_lanes: kinds.iter().any(|k| matches!(k, Kind::Bus | Kind::Psv)),
        }
    }
}

/// A way's roadside on both sides
pub fn roadside(tags: &Tags, drive_side: DriveSide, oneway: Option<Direction>, lanes: LaneKinds) -> Roadside {
    let drive = match drive_side {
        DriveSide::Left => Side::Left,
        DriveSide::Right => Side::Right,
    };
    // a plain shoulder=yes on a one-way road is on the side traffic keeps to
    let one_side = match oneway {
        Some(Direction::Forward) => Some(drive),
        Some(Direction::Backward) => Some(drive.other()),
        _ => None,
    };
    // the side of a one-way road its contraflow cycles keep to
    let contraflow = oneway.map(|o| {
        if (drive == Side::Right) == (o == Direction::Forward) {
            Side::Left
        } else {
            Side::Right
        }
    });
    let ctx = Context {
        drive,
        oneway,
        one_side,
        contraflow,
        lanes,
    };
    Roadside {
        strips: [strips(tags, Side::Left, &ctx), strips(tags, Side::Right, &ctx)],
        kerbs: [kerb_mark(tags, Side::Left), kerb_mark(tags, Side::Right)],
    }
}

struct Context {
    drive: Side,
    oneway: Option<Direction>,
    one_side: Option<Side>,
    contraflow: Option<Side>,
    lanes: LaneKinds,
}

/// A side's cycle lane or track details
fn cycle(tags: &Tags, side: Side, value: &str, ctx: &Context) -> Cycle {
    let get = |key: &str| detail(tags, "cycleway", side, key);
    // which way traffic beside this side goes: the side's own on a two-way road, the road's on a one-way one
    let travel = match ctx.oneway {
        Some(Direction::Backward) => Travel::Backward,
        Some(_) => Travel::Forward,
        None if (side == Side::Right) == (ctx.drive == Side::Right) => Travel::Forward,
        None => Travel::Backward,
    };
    let against = if travel == Travel::Forward {
        Travel::Backward
    } else {
        Travel::Forward
    };
    Cycle {
        line: match get("lane") {
            Some("exclusive") => Some(CycleLine::Exclusive),
            Some("advisory") => Some(CycleLine::Advisory),
            Some("pictogram") => Some(CycleLine::Pictogram),
            Some("share_parking") => Some(CycleLine::ShareParking),
            _ => None,
        },
        travel: match get("oneway") {
            Some("-1") => Travel::Backward,
            Some("yes") => Travel::Forward,
            Some("no") => Travel::Both,
            _ if value.starts_with("opposite") && Some(side) == ctx.contraflow => against,
            _ => travel,
        },
        separation: get("separation")
            .or_else(|| get("separation:left"))
            .or_else(|| get("separation:right"))
            .map(str::to_owned),
        colour: surface_colour(get("surface:colour")),
    }
}

fn strips(tags: &Tags, side: Side, ctx: &Context) -> Vec<Strip> {
    let mut out = Vec::new();
    let s = side.as_str();

    // a hard shoulder runs right beside the carriageway (wiki: Key:shoulder)
    if shoulder_value(tags, side, ctx.one_side) == Some(true)
        || assumed_shoulder(tags, side, ctx.one_side, ctx.lanes.running_shoulder)
    {
        let width = parse_width(sided(tags, "shoulder", side, "width", true));
        out.push(Strip::plain(StripKind::Shoulder, width, 2.5));
    }

    // a bus lane in the old scheme, when the lanes have none of their own
    let bus = bus_value(tags, side, ctx.one_side, ctx.contraflow);
    if !ctx.lanes.bus_lanes && matches!(bus, Some("lane" | "opposite_lane")) {
        out.push(Strip::plain(StripKind::BusLane, None, 3.0));
    }

    // a cycle lane is painted on the carriageway, with a painted buffer between it and the lanes
    let cycleway = cycleway_value(tags, side, ctx.contraflow);
    let cycle_width = cycleway_width(tags, side);
    if let Some(v @ ("lane" | "opposite_lane")) = cycleway {
        let buffer = sided(tags, "cycleway", side, "buffer", false);
        let buffer_width = if buffer == Some("yes") {
            Some(0.5)
        } else {
            parse_width(buffer)
        };
        if let Some(w) = buffer_width.filter(|w| *w != 0.0) {
            out.push(Strip {
                assumed: buffer == Some("yes"),
                ..Strip::plain(StripKind::CycleBuffer, Some(w), w)
            });
        }
        out.push(Strip {
            cycle: Some(cycle(tags, side, v, ctx)),
            ..Strip::plain(StripKind::CycleLane, cycle_width, 1.5)
        });
    }

    // on-street parking sits between the carriageway (or its cycle lane) and the kerb (wiki: Street parking)
    let parking = parking_value(tags, side, "");
    let orientation = match parking_value(tags, side, "orientation") {
        Some("perpendicular") => Orientation::Perpendicular,
        Some("diagonal") => Orientation::Diagonal,
        _ => Orientation::Parallel,
    };
    let tagged_width = parse_width(parking_value(tags, side, "width"));
    let parking_width = tagged_width.unwrap_or(match orientation {
        Orientation::Perpendicular => 5.0,
        Orientation::Diagonal => 4.5,
        Orientation::Parallel => 2.2,
    });
    let capacity = parking_value(tags, side, "capacity")
        .and_then(|c| {
            let digits: String = c.trim().chars().take_while(char::is_ascii_digit).collect();
            digits.parse::<u32>().ok()
        })
        .filter(|c| *c > 0);
    let details = |position: &'static str| Parking {
        orientation,
        position,
        back_in: parking_value(tags, side, "direction") == Some("back_in"),
        markings: parking_value(tags, side, "markings") != Some("no"),
        capacity,
        kept_for: parking_use(tags, side),
        badge: badge(|k| parking_value(tags, side, k), parking_use(tags, side)),
    };
    let position: Option<&'static str> = match parking {
        Some("lane") => Some("lane"),
        Some("street_side") => Some("street_side"),
        Some("half_on_kerb") => Some("half_on_kerb"),
        Some("shoulder") => Some("shoulder"),
        Some("yes") => Some("yes"),
        _ => None,
    };
    if let Some(position) = position {
        // half on the kerb: half the car on the carriageway (the other half stands on the pavement)
        let width = if position == "half_on_kerb" && tagged_width.is_none() {
            parking_width / 2.0
        } else {
            parking_width
        };
        out.push(Strip {
            width,
            assumed: tagged_width.is_none(),
            parking: Some(details(position)),
            ..Strip::plain(StripKind::Parking, None, 0.0)
        });
    }

    // a pedestrian lane painted on the road (`sidewalk=lane`)
    let sidewalk = side_value(tags, "sidewalk", side);
    let sidewalk_width = parse_width(sided(tags, "sidewalk", side, "width", true));
    if sidewalk == Some("lane") {
        out.push(Strip::plain(StripKind::SidewalkLane, sidewalk_width, 1.5));
    }

    // a bus bay (`bus_bay=left|right|both`): a layby the kerb goes round
    if matches!(tag(tags, "bus_bay"), Some(v) if v == s || v == "both") {
        out.push(Strip::plain(StripKind::BusBay, None, 3.0));
    }

    // a verge beyond the kerb (wiki: Key:verge); `separate` is mapped as its own area, so the road draws none
    if side_value(tags, "verge", side) == Some("yes") {
        let width = parse_width(sided(tags, "verge", side, "width", true));
        out.push(Strip {
            surface: detail(tags, "verge", side, "surface").map(str::to_owned),
            ..Strip::plain(StripKind::Verge, width, 2.0)
        });
    }

    if let Some(v @ ("track" | "opposite_track")) = cycleway {
        out.push(Strip {
            cycle: Some(cycle(tags, side, v, ctx)),
            ..Strip::plain(StripKind::CycleTrack, cycle_width, 2.0)
        });
    }
    // parking on the pavement: beyond the kerb, before the walking space
    if parking == Some("on_kerb") {
        out.push(Strip {
            width: parking_width,
            assumed: tagged_width.is_none(),
            parking: Some(details("on_kerb")),
            ..Strip::plain(StripKind::Parking, None, 0.0)
        });
    }

    // a pavement; `separate` is mapped as its own way, so the road draws none (wiki: Sidewalks)
    if sidewalk == Some("yes") {
        out.push(Strip {
            surface: detail(tags, "sidewalk", side, "surface").map(str::to_owned),
            kerb: detail(tags, "sidewalk", side, "kerb").map(str::to_owned),
            ..Strip::plain(StripKind::Sidewalk, sidewalk_width, 2.0)
        });
    } else if sidewalk.is_none() && built_highway(tags).is_some_and(|h| SIDEWALK_EXPECTED.contains(&h)) {
        out.push(Strip::plain(StripKind::SidewalkUnknown, None, 1.5));
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tags(pairs: &[(&str, &str)]) -> Tags {
        pairs.iter().map(|(k, v)| ((*k).to_owned(), (*v).to_owned())).collect()
    }

    fn kinds(r: &Roadside, side: Side) -> Vec<&'static str> {
        r.side(side).iter().map(|s| s.kind.as_str()).collect()
    }

    fn of(pairs: &[(&str, &str)]) -> Roadside {
        let t = tags(pairs);
        roadside(
            &t,
            DriveSide::Left,
            crate::tags::lanes::lane_oneway(&t),
            LaneKinds::default(),
        )
    }

    #[test]
    fn pavements_by_side_and_separate_ones_left_to_their_own_way() {
        let r = of(&[("highway", "residential"), ("sidewalk", "left")]);
        assert_eq!(kinds(&r, Side::Left), ["sidewalk"]);
        assert!(kinds(&r, Side::Right).is_empty());
        // separately mapped: none drawn on the road
        let r = of(&[("highway", "residential"), ("sidewalk:both", "separate")]);
        assert!(kinds(&r, Side::Left).is_empty() && kinds(&r, Side::Right).is_empty());
        // untagged where pavements are expected: unknown
        let r = of(&[("highway", "residential")]);
        assert_eq!(kinds(&r, Side::Right), ["sidewalk_unknown"]);
        let r = of(&[
            ("highway", "residential"),
            ("sidewalk:right", "yes"),
            ("sidewalk:right:width", "3"),
        ]);
        assert_eq!(r.side(Side::Right)[0].width, 3.0);
        assert!(!r.side(Side::Right)[0].assumed);
        let r = of(&[("highway", "residential"), ("sidewalk", "lane")]);
        assert_eq!(kinds(&r, Side::Left), ["sidewalk_lane"]);
    }

    #[test]
    fn cycle_lanes_buffers_and_tracks() {
        let r = of(&[
            ("highway", "primary"),
            ("cycleway:left", "lane"),
            ("cycleway:left:buffer", "yes"),
            ("cycleway:left:lane", "exclusive"),
            ("cycleway:right", "track"),
            ("sidewalk", "both"),
        ]);
        assert_eq!(kinds(&r, Side::Left), ["cycle_buffer", "cycle_lane", "sidewalk"]);
        assert_eq!(kinds(&r, Side::Right), ["cycle_track", "sidewalk"]);
        let lane = &r.side(Side::Left)[1];
        assert_eq!(lane.cycle.as_ref().unwrap().line, Some(CycleLine::Exclusive));
        // keeping left, the left side's traffic runs along the way
        assert_eq!(lane.cycle.as_ref().unwrap().travel, Travel::Forward);
        assert!((r.on_carriageway() - 2.0).abs() < 1e-9);
        // an old contraflow lane on a one-way road keeping left: on the right, against the way
        let r = of(&[
            ("highway", "residential"),
            ("oneway", "yes"),
            ("cycleway", "opposite_lane"),
            ("sidewalk", "no"),
        ]);
        assert!(kinds(&r, Side::Left).is_empty());
        assert_eq!(kinds(&r, Side::Right), ["cycle_lane"]);
        assert_eq!(r.side(Side::Right)[0].cycle.as_ref().unwrap().travel, Travel::Backward);
    }

    #[test]
    fn shoulders_and_old_bus_lanes() {
        // a motorway has one on the side traffic keeps to
        let r = of(&[("highway", "motorway")]);
        assert_eq!(kinds(&r, Side::Left), ["shoulder"]);
        assert!(kinds(&r, Side::Right).is_empty());
        let r = of(&[("highway", "trunk"), ("shoulder", "both"), ("shoulder:width", "1")]);
        assert_eq!(r.side(Side::Right)[0].width, 1.0);
        let t = tags(&[("highway", "motorway")]);
        let running = LaneKinds {
            running_shoulder: true,
            bus_lanes: false,
        };
        assert!(roadside(&t, DriveSide::Left, Some(Direction::Forward), running).strips[0].is_empty());
        let r = of(&[("highway", "primary"), ("busway:left", "lane"), ("sidewalk", "no")]);
        assert_eq!(kinds(&r, Side::Left), ["bus_lane"]);
    }

    #[test]
    fn street_parking_by_position_and_orientation() {
        let r = of(&[
            ("highway", "residential"),
            ("parking:left", "lane"),
            ("parking:left:orientation", "diagonal"),
            ("parking:right", "on_kerb"),
            ("parking:right:restriction", "loading_only"),
            ("sidewalk", "both"),
        ]);
        assert_eq!(kinds(&r, Side::Left), ["parking", "sidewalk"]);
        assert_eq!(r.side(Side::Left)[0].width, 4.5);
        assert!(r.side(Side::Left)[0].on_carriageway());
        assert_eq!(kinds(&r, Side::Right), ["parking", "sidewalk"]);
        let right = r.side(Side::Right)[0].parking.as_ref().unwrap();
        assert_eq!(right.position, "on_kerb");
        assert_eq!(right.kept_for, Some(Use::Loading));
        assert!(!r.side(Side::Right)[0].on_carriageway());
        let r = of(&[
            ("highway", "residential"),
            ("parking:both", "half_on_kerb"),
            ("sidewalk", "no"),
        ]);
        assert_eq!(r.side(Side::Left)[0].width, 1.1);
    }

    #[test]
    fn kerb_paint_for_restrictions() {
        let mark = |pairs: &[(&str, &str)]| kerb_mark(&tags(pairs), Side::Left);
        assert_eq!(
            mark(&[("parking:both:restriction", "no_parking")]),
            Some(KerbMark::DoubleYellow)
        );
        assert_eq!(
            mark(&[("parking:left:restriction", "no_stopping")]),
            Some(KerbMark::DoubleRed)
        );
        assert_eq!(
            mark(&[
                ("parking:left:restriction", "no_parking"),
                ("parking:left:restriction:conditional", "none @ (Su)")
            ]),
            Some(KerbMark::SingleYellow)
        );
        assert_eq!(
            mark(&[(
                "parking:left:restriction:conditional",
                "no_stopping @ (Mo-Fr 07:00-10:00)"
            )]),
            Some(KerbMark::SingleRed)
        );
        // where cars park on the road, no line
        assert_eq!(
            mark(&[("parking:left", "lane"), ("parking:left:restriction", "no_parking")]),
            None
        );
        assert_eq!(mark(&[("parking:left:restriction:conditional", "nonsense")]), None);
    }

    #[test]
    fn a_verge_is_between_the_kerb_and_the_pavement_by_its_side_width_and_surface() {
        let r = of(&[("highway", "tertiary"), ("sidewalk", "both"), ("verge", "left")]);
        assert_eq!(kinds(&r, Side::Left), ["verge", "sidewalk"]);
        assert_eq!(kinds(&r, Side::Right), ["sidewalk"]);
        assert!(r.side(Side::Left)[0].assumed);
        let r = of(&[
            ("highway", "tertiary"),
            ("sidewalk", "no"),
            ("verge:right", "yes"),
            ("verge:right:width", "3.5"),
            ("verge:right:surface", "gravel"),
        ]);
        assert_eq!(r.side(Side::Right)[0].width, 3.5);
        assert_eq!(r.side(Side::Right)[0].surface.as_deref(), Some("gravel"));
        // mapped as its own area, or none
        for v in ["separate", "no", "none"] {
            let r = of(&[("highway", "tertiary"), ("sidewalk", "no"), ("verge", v)]);
            assert!(kinds(&r, Side::Left).is_empty(), "{v}");
        }
    }
}
