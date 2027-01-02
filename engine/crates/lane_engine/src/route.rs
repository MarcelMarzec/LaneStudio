//! Routing over roads (plan step 6a): A* on an edge-based graph, so turn restrictions apply, via ways included.
//!
//! Each arc is one stretch of a way between two of its nodes, the way it may be driven; a route is a chain of arcs,
//! and each step from one arc into the next is a turn at their node. A turn is refused where a `type=restriction`
//! relation forbids it (wiki: Relation:restriction): `no_*` forbids its from → via → to, `only_*` every other way on
//! from its from way; `no_entry` may have several from ways and `no_exit` several to ways; `restriction:<mode>`
//! replaces `restriction` for that mode, and `except` lifts the relation for the modes it names. A relation with via
//! ways is followed along them: it applies only to a route that takes its from way, then each via way in turn. A
//! U-turn is made only at a junction or a dead end.
//!
//! Travel time: a tagged limit (`maxspeed`, its `:forward`/`:backward`, or the limit a `CC:type` in `maxspeed`,
//! `maxspeed:type` or `source:maxspeed` sets) is driven at 0.8 of itself; with none, the profile's `[speed]` guess by
//! `highway=*`. Turns, signals, stop and give-way signs cost seconds as OSRM's car profile counts them. Access comes
//! from [`crate::access`]; one-way roads from `oneway` (implied on motorways and roundabouts) and `oneway:<mode>` up
//! the mode's hierarchy.
//!
//! Time (plan step 6d): a graph is built for one moment, the departure (else no time, and no condition with a time
//! applies). `access:conditional` and the rest come from [`crate::access`]; `oneway`, `maxspeed` and the size limits
//! take their `:conditional` values at that moment ([`at_time`]), and so do `restriction:conditional` and
//! `restriction:<mode>:conditional`. A reversible road with no direction for the moment is driven either way, at the
//! cost of a road the traveller may not be meant to use.

use std::borrow::Cow;
use std::cmp::Ordering;
use std::collections::{BinaryHeap, HashMap, HashSet};

use chrono::NaiveDateTime;

use crate::access::{self, Question};
use crate::geo::distance_m;
use crate::junctions::highway_rank;
use crate::movements::{Junction, arrow_exit};
use crate::regions::tag;
use crate::store::{Id, MemberKind, Relation, Store, Tags};
use crate::tags::lanes::DriveSide;
use crate::tags::profile::Profile;
use crate::tags::units::parse_value;

/// Who travels (plan step 6c): the access key of their mode (wiki: Key:access), the `highway=*` roads they may use,
/// their size for the limits, whether they carry dangerous goods, the speed they go under their own power, what the
/// sharpest turn costs them, and whether they are a vehicle (one-way roads, turn restrictions and the U-turn rule
/// apply to vehicles)
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Mode {
    pub key: &'static str,
    pub roads: &'static [&'static str],
    pub size: Size,
    pub hazmat: bool,
    pub own_speed: Option<f64>,
    pub turn_s: f64,
    pub vehicle: bool,
    /// what the traveller asked to keep off (the Route tool's Avoid)
    pub avoid: Avoid,
}

/// Roads a route keeps off when asked: those with a toll (`toll=yes`, `toll:<mode>=yes`), ferries (`route=ferry`) and
/// motorways
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct Avoid {
    pub toll: bool,
    pub ferry: bool,
    pub motorway: bool,
}

impl Avoid {
    pub const NONE: Avoid = Avoid {
        toll: false,
        ferry: false,
        motorway: false,
    };

    /// from a list like `toll,ferry` (unknown words left out)
    pub fn named(list: &str) -> Avoid {
        let has = |w: &str| list.split([',', ';', ' ']).any(|x| x.trim() == w);
        Avoid {
            toll: has("toll"),
            ferry: has("ferry"),
            motorway: has("motorway"),
        }
    }
}

/// A vehicle's size in metres and tonnes, as the limits measure it (0: not known, so no limit is checked)
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct Size {
    pub weight: f64,
    /// the vehicle's own weight, empty (for `maxunladenweight`)
    pub unladen: f64,
    pub axle: f64,
    pub height: f64,
    pub width: f64,
    pub length: f64,
}

const MOTOR_ROADS: &[&str] = &[
    "motorway",
    "motorway_link",
    "trunk",
    "trunk_link",
    "primary",
    "primary_link",
    "secondary",
    "secondary_link",
    "tertiary",
    "tertiary_link",
    "unclassified",
    "residential",
    "living_street",
    "service",
    "road",
    "track",
];

const BUS_ROADS: &[&str] = &[
    "motorway",
    "motorway_link",
    "trunk",
    "trunk_link",
    "primary",
    "primary_link",
    "secondary",
    "secondary_link",
    "tertiary",
    "tertiary_link",
    "unclassified",
    "residential",
    "living_street",
    "service",
    "road",
    "busway",
    "bus_guideway",
];

/// Every road and path someone on foot might use; the region's default access ([`Profile`]'s `[access_default]`)
/// and the tags say which they may
const ALL_WAYS: &[&str] = &[
    "motorway",
    "motorway_link",
    "trunk",
    "trunk_link",
    "primary",
    "primary_link",
    "secondary",
    "secondary_link",
    "tertiary",
    "tertiary_link",
    "unclassified",
    "residential",
    "living_street",
    "service",
    "road",
    "track",
    "pedestrian",
    "path",
    "bridleway",
    "cycleway",
    "footway",
    "steps",
    "corridor",
    "platform",
];

/// The same less steps, corridors and platforms, for a bicycle
const CYCLE_WAYS: &[&str] = &[
    "motorway",
    "motorway_link",
    "trunk",
    "trunk_link",
    "primary",
    "primary_link",
    "secondary",
    "secondary_link",
    "tertiary",
    "tertiary_link",
    "unclassified",
    "residential",
    "living_street",
    "service",
    "road",
    "track",
    "pedestrian",
    "path",
    "bridleway",
    "cycleway",
    "footway",
];

const CAR_SIZE: Size = Size {
    weight: 2.0,
    unladen: 1.4,
    axle: 0.0,
    height: 1.6,
    width: 1.9,
    length: 4.6,
};

impl Mode {
    pub const CAR: Mode = Mode {
        key: "motorcar",
        roads: MOTOR_ROADS,
        size: CAR_SIZE,
        hazmat: false,
        own_speed: None,
        turn_s: 7.5,
        vehicle: true,
        avoid: Avoid::NONE,
    };
    pub const MOTORCYCLE: Mode = Mode {
        key: "motorcycle",
        size: Size {
            weight: 0.3,
            unladen: 0.2,
            axle: 0.0,
            height: 1.4,
            width: 0.9,
            length: 2.2,
        },
        ..Mode::CAR
    };
    /// a light goods vehicle, up to 3.5 t (wiki: Key:goods)
    pub const VAN: Mode = Mode {
        key: "goods",
        size: Size {
            weight: 3.5,
            unladen: 2.0,
            axle: 0.0,
            height: 2.7,
            width: 2.1,
            length: 6.0,
        },
        ..Mode::CAR
    };
    /// a heavy goods vehicle at Great Britain's largest: 44 t, 11.5 t a driven axle, 16.5 m articulated; 4 m high
    pub const LORRY: Mode = Mode {
        key: "hgv",
        size: Size {
            weight: 44.0,
            unladen: 15.0,
            axle: 11.5,
            height: 4.0,
            width: 2.55,
            length: 16.5,
        },
        ..Mode::CAR
    };
    /// a lorry carrying dangerous goods (wiki: Key:hazmat)
    pub const HAZMAT_LORRY: Mode = Mode {
        hazmat: true,
        ..Mode::LORRY
    };
    /// a single-deck bus, 12 m long (a double-decker, 4.4 m high, would be kept out of many a tunnel buses use)
    pub const BUS: Mode = Mode {
        key: "bus",
        roads: BUS_ROADS,
        size: Size {
            weight: 18.0,
            unladen: 12.0,
            axle: 0.0,
            height: 3.3,
            width: 2.55,
            length: 12.0,
        },
        ..Mode::CAR
    };
    pub const TAXI: Mode = Mode {
        key: "taxi",
        ..Mode::CAR
    };
    /// 15 km/h, turns as OSRM's bicycle profile costs them
    pub const BICYCLE: Mode = Mode {
        key: "bicycle",
        roads: CYCLE_WAYS,
        size: Size {
            weight: 0.0,
            unladen: 0.0,
            axle: 0.0,
            height: 0.0,
            width: 0.0,
            length: 0.0,
        },
        hazmat: false,
        own_speed: Some(15.0),
        turn_s: 6.0,
        vehicle: true,
        avoid: Avoid::NONE,
    };
    /// 5 km/h, never held by one-way roads or turn restrictions
    pub const FOOT: Mode = Mode {
        key: "foot",
        roads: ALL_WAYS,
        own_speed: Some(5.0),
        turn_s: 0.0,
        vehicle: false,
        ..Mode::BICYCLE
    };

    pub fn named(name: &str) -> Option<Mode> {
        match name {
            "car" | "motorcar" => Some(Mode::CAR),
            "motorcycle" => Some(Mode::MOTORCYCLE),
            "van" | "goods" => Some(Mode::VAN),
            "lorry" | "hgv" => Some(Mode::LORRY),
            "hazmat" => Some(Mode::HAZMAT_LORRY),
            "bus" => Some(Mode::BUS),
            "taxi" => Some(Mode::TAXI),
            "bicycle" => Some(Mode::BICYCLE),
            "foot" => Some(Mode::FOOT),
            _ => None,
        }
    }

    /// the same traveller keeping off what `avoid` names
    pub fn avoiding(self, avoid: Avoid) -> Mode {
        Mode { avoid, ..self }
    }

    /// whether a way is one the mode could travel: a road of its kind, or a ferry (wiki: Tag:route=ferry)
    pub fn uses(&self, tags: &Tags) -> bool {
        tag(tags, "highway").is_some_and(|h| self.roads.contains(&h)) || tag(tags, "route") == Some("ferry")
    }

    /// the mode and the modes it is part of, short of `access`: the keys `restriction:*`, `except` and `oneway:*` name
    fn keys(&self) -> Vec<&'static str> {
        access::chain(self.key).into_iter().filter(|k| *k != "access").collect()
    }

    /// as the limits ask: its access keys and size
    fn limits_vehicle(&self) -> crate::limits::Vehicle {
        crate::limits::Vehicle {
            kinds: self.keys().into_iter().map(str::to_owned).collect(),
            weight: self.size.weight,
            rating: self.size.weight,
            axle: self.size.axle,
            unladen: self.size.unladen,
            height: self.size.height,
            width: self.size.width,
            length: self.size.length,
        }
    }
}

/// One stretch of a way between neighbouring nodes, the way it is driven
#[derive(Clone, Debug, PartialEq)]
pub struct Arc {
    pub way: Id,
    /// the node it leaves and the node it reaches, and their places in the way's nodes
    pub from: Id,
    pub to: Id,
    pub at: usize,
    pub forward: bool,
    pub metres: f64,
    pub seconds: f64,
    /// its heading, in degrees anticlockwise from east
    pub heading: f64,
}

#[derive(Clone, Debug, PartialEq)]
enum Via {
    Nodes(Vec<Id>),
    Ways(Vec<Id>),
}

/// Which way a restriction's value says its turn goes, for a road that carries on past the junction, where its members
/// alone name two turns
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum Side {
    Left,
    Right,
    Ahead,
    Back,
    /// `no_entry`, `no_exit`: whichever
    Any,
}

impl Side {
    pub(crate) fn of(value: &str) -> Side {
        if value.contains("left") {
            Side::Left
        } else if value.contains("right") {
            Side::Right
        } else if value.contains("straight") {
            Side::Ahead
        } else if value.contains("u_turn") {
            Side::Back
        } else {
            Side::Any
        }
    }

    /// how far a turn (degrees, left positive) is from this side's: the lower, the more it is the one meant
    pub(crate) fn off(self, turn: f64) -> f64 {
        match self {
            Side::Left => (turn - 90.0).abs(),
            Side::Right => (turn + 90.0).abs(),
            Side::Ahead => turn.abs(),
            Side::Back => 180.0 - turn.abs(),
            Side::Any => 0.0,
        }
    }

    /// whether a turn could be this side's at all
    pub(crate) fn fits(self, turn: f64) -> bool {
        self.off(turn) < 90.0
    }
}

/// A turn restriction as it applies to a mode
#[derive(Clone, Debug, PartialEq)]
pub struct Restriction {
    relation: Id,
    from: Vec<Id>,
    via: Via,
    to: Vec<Id>,
    only: bool,
    side: Side,
}

impl Restriction {
    /// whether it starts from one of `ways`
    pub fn from_any(&self, ways: &[Id]) -> bool {
        self.from.iter().any(|w| ways.contains(w))
    }
}

/// Why a turn can't be made
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Refusal {
    /// a turn restriction relation forbids it
    Restriction(Id),
    /// a U-turn away from a junction or dead end
    UTurn,
    /// a barrier at the node the mode can't pass
    Barrier(Id),
}

/// Restrictions part way followed along their via ways: up to two, each as its index + 1 shifted 8 bits and the via
/// way reached, packed in 32 bits each (0: none). A third overlapping one is let go.
pub(crate) type Active = u64;

fn entries(active: Active) -> impl Iterator<Item = (u32, u8)> {
    [active as u32, (active >> 32) as u32]
        .into_iter()
        .filter(|e| *e != 0)
        .map(|e| ((e >> 8) - 1, e as u8))
}

fn add(active: Active, r: u32, k: u8) -> Active {
    let e = (u64::from(r + 1) << 8) | u64::from(k);
    if entries(active).any(|x| x == (r, k)) {
        active
    } else if active as u32 == 0 {
        active | e
    } else if active >> 32 == 0 {
        active | (e << 32)
    } else {
        active
    }
}

/// A route: its arcs in order, and how long it is and takes
#[derive(Clone, Debug, PartialEq)]
pub struct Route {
    pub arcs: Vec<usize>,
    pub metres: f64,
    pub seconds: f64,
}

/// Where a search starts and ends: arcs, each with the cost of the part of it driven (seconds), the point it heads for,
/// the nodes it may use (all where `None`), and whether restrictions apply
pub struct Search<'a> {
    pub starts: Vec<(usize, f64)>,
    pub goals: Vec<(usize, f64)>,
    pub goal_at: (f64, f64),
    pub within: Option<&'a HashSet<Id>>,
    pub restrictions: bool,
    /// whether it may turn back on its road (never inside one junction: a banned turn is not made by a U-turn past it)
    pub u_turns: bool,
}

/// What OSRM's car profile (profiles/car.lua and lib/obstacles.lua) charges, in seconds
const TURN_BIAS: f64 = 1.075;
const ONCOMING_TURN_PENALTY_S: f64 = 2.0;
const U_TURN_PENALTY_S: f64 = 20.0;
const SIGNALS_S: f64 = 2.0;
const STOP_S: f64 = 2.0;
const GIVE_WAY_S: f64 = 1.0;
/// a tagged limit is driven at this share of itself (OSRM's speed_reduction)
const SPEED_REDUCTION: f64 = 0.8;
/// a route's ends may be on any road this many metres further than the nearest
const NEAR_M: f64 = 15.0;
/// how many arcs back the roads into a restriction's via way are looked along
const BACK_ARCS: usize = 40;
/// a way through a junction that turns this much more than its turn is a way round a block, not that turn
pub(crate) const ROUND_DEG: f64 = 225.0;
/// roads open only to some (private, destination…) cost this many times their time, so a route uses them only at its
/// ends
const LIMITED_ACCESS_FACTOR: f64 = 5.0;

/// The roads a mode may use, as arcs, and the restrictions that apply to it
pub struct Graph<'s> {
    store: &'s Store,
    pub mode: Mode,
    /// the moment it is built for: its conditions hold then
    pub at: Option<NaiveDateTime>,
    pub arcs: Vec<Arc>,
    out: HashMap<Id, Vec<usize>>,
    degree: HashMap<Id, usize>,
    restrictions: Vec<Restriction>,
    from_way: HashMap<Id, Vec<usize>>,
    /// nodes with a barrier the mode can't pass: reached, never passed (a map like `degree`'s, as one more kind of
    /// map costs the download more)
    shut: HashMap<Id, usize>,
    /// the fastest any arc is driven, metres a second, for the search's estimate
    top_speed: f64,
}

/// How fast a way is driven in a direction, km/h
pub fn speed_kmh(tags: &Tags, forward: bool, profile: &Profile) -> f64 {
    let highway = tag(tags, "highway").unwrap_or("");
    let guess = profile.speed(highway).unwrap_or(25.0);
    let limit = |value: &str| -> Option<f64> {
        let read = |v: &str| parse_value("maxspeed", v).and_then(|v| v.number());
        match value {
            "walk" => Some(6.0),
            "none" => None,
            v => read(v).or_else(|| {
                profile
                    .speed_type(v)
                    .and_then(|t| if t == "walk" { Some(6.0) } else { read(t) })
            }),
        }
    };
    let direction = if forward {
        "maxspeed:forward"
    } else {
        "maxspeed:backward"
    };
    let tagged = [direction, "maxspeed", "maxspeed:type", "source:maxspeed"]
        .iter()
        .find_map(|k| tag(tags, k).and_then(limit));
    match tagged {
        Some(kmh) if kmh > 0.0 => kmh * SPEED_REDUCTION,
        _ => guess,
    }
}

/// The keys whose `:conditional` values [`at_time`] applies (access keys are left to [`crate::access`])
const TIMED: &[&str] = &[
    "oneway",
    "maxspeed",
    "maxweight",
    "maxweightrating",
    "maxaxleload",
    "maxunladenweight",
    "maxheight",
    "maxwidth",
    "maxlength",
];

/// What `mode` is asked about a way at a moment: its access key, its size, its load
fn question<'q>(mode: &Mode, at: Option<NaiveDateTime>) -> Question<'q> {
    Question {
        mode: mode.key,
        at,
        vehicle: mode.limits_vehicle(),
        hazmat: mode.hazmat,
        ..Default::default()
    }
}

/// A way's tags as they stand at the moment asked: each `<key>:conditional` of [`TIMED`] whose condition holds (wiki:
/// Conditional restrictions; the last rule that holds wins) replaces `<key>`, `maxspeed:forward:conditional` replacing
/// `maxspeed:forward` and so on. Tags with none are borrowed as they are.
pub fn at_time<'t>(tags: &'t Tags, q: &Question) -> Cow<'t, Tags> {
    let timed = |k: &str| {
        k.strip_suffix(":conditional")
            .filter(|base| {
                TIMED
                    .iter()
                    .any(|t| base == t || base.strip_prefix(t).is_some_and(|r| r.starts_with(':')))
            })
            .map(str::to_owned)
    };
    if !tags.iter().any(|(k, _)| timed(k).is_some()) {
        return Cow::Borrowed(tags);
    }
    let mut out = tags.clone();
    for (k, v) in tags {
        let Some(base) = timed(k) else { continue };
        let Some((value, _)) = access::evaluate(v, q).0 else {
            continue;
        };
        match out.iter_mut().find(|(key, _)| *key == base) {
            Some(slot) => slot.1 = value,
            None => out.push((base, value)),
        }
    }
    Cow::Owned(out)
}

/// Whether a mode may travel a way in a direction, and the factor its time is multiplied by; `None` where it may not.
/// Access by the hierarchy, else the region's default for the road (`[access_default]`); `dismount` walks a bicycle;
/// `hazmat` for a vehicle carrying dangerous goods; the vehicle's size against the limits; one-way roads (a cycle
/// lane against the traffic lets a bicycle through; on foot only `oneway:foot` holds).
/// The way's tags are taken as they are: pass them through [`at_time`] first for a moment. `Err` names the tag that
/// keeps the mode off (`motor_vehicle=no`, `maxheight=3.8`, `oneway=yes`, `highway=footway` for a road the mode
/// doesn't use).
pub fn passable(
    tags: &Tags,
    mode: &Mode,
    forward: bool,
    at: Option<NaiveDateTime>,
    profile: &Profile,
) -> Result<f64, String> {
    if tag(tags, "route") == Some("ferry") && tag(tags, "highway").is_none() {
        return ferry(tags, mode, at);
    }
    let Some(highway) = tag(tags, "highway") else {
        return Err(String::new());
    };
    if !mode.roads.contains(&highway) {
        return Err(format!("highway={highway}"));
    }
    if mode.avoid.motorway && matches!(highway, "motorway" | "motorway_link") {
        return Err(format!("highway={highway}"));
    }
    if let Some(why) = tolled(tags, mode) {
        return Err(why);
    }
    if tag(tags, "area") == Some("yes") {
        return Err("area=yes".to_owned());
    }
    let q = Question {
        forward: Some(forward),
        ..question(mode, at)
    };
    // (motorroad=yes keeps off all but motor vehicles, wiki: Key:motorroad; else the region's default by road)
    let value = access::access(tags, &q)
        .map(|a| (a.value.clone(), format!("{}={}", a.key, a.value)))
        .or_else(|| {
            if tag(tags, "motorroad") == Some("yes") && !mode.keys().contains(&"motor_vehicle") {
                return Some(("no".to_owned(), "motorroad=yes".to_owned()));
            }
            mode.keys()
                .iter()
                .find_map(|k| profile.access_default(highway, k))
                .map(|v| (v.to_owned(), format!("highway={highway}")))
        });
    let factor = match value {
        Some((v, _)) if v == "dismount" && mode.key == "bicycle" => 3.0,
        Some((v, why))
            if matches!(
                v.as_str(),
                "no" | "agricultural" | "forestry" | "use_sidepath" | "military"
            ) =>
        {
            return Err(why);
        }
        Some((v, _))
            if matches!(
                v.as_str(),
                "private" | "destination" | "delivery" | "customers" | "permit" | "discouraged"
            ) =>
        {
            LIMITED_ACCESS_FACTOR
        }
        _ => 1.0,
    };
    if mode.hazmat {
        let q = Question {
            mode: "hazmat",
            hazmat: true,
            ..q.clone()
        };
        if let Some(a) = access::access(tags, &q).filter(|a| a.value == "no") {
            return Err(format!("{}=no", a.key));
        }
    }
    if mode.size.weight + mode.size.height + mode.size.width + mode.size.length > 0.0 {
        let limits = crate::limits::limits(tags, forward);
        if let Some(l) = crate::limits::over(&limits, &mode.limits_vehicle()).first() {
            return Err(format!("{}={}", l.key(), l.written));
        }
    }
    // the narrowest oneway:<mode> tagged, else oneway, else implied (on foot, only oneway:foot)
    let own = mode.keys().into_iter().find_map(|k| {
        let key = format!("oneway:{k}");
        tag(tags, &key).map(|v| (key, v))
    });
    let oneway = if mode.vehicle {
        own.clone()
            .or_else(|| tag(tags, "oneway").map(|v| ("oneway".to_owned(), v)))
    } else {
        own.clone()
    };
    let along = match oneway.as_ref().map(|(_, v)| *v) {
        Some("yes" | "1" | "true") => Some(true),
        Some("-1" | "reverse") => Some(false),
        // (a reversible road with no direction for the moment, its `oneway:conditional` silent: either way, warily)
        Some("reversible") if at.is_some() => return Ok(factor.max(LIMITED_ACCESS_FACTOR)),
        Some(_) => None,
        None if mode.vehicle
            && (highway == "motorway" || matches!(tag(tags, "junction"), Some("roundabout" | "circular"))) =>
        {
            Some(true)
        }
        None => None,
    };
    let contraflow = || {
        mode.key == "bicycle"
            && (tag(tags, "cycleway").is_some_and(|v| v.starts_with("opposite"))
                || ["cycleway:left:oneway", "cycleway:right:oneway", "cycleway:both:oneway"]
                    .iter()
                    .any(|k| matches!(tag(tags, k), Some("-1" | "no"))))
    };
    match along {
        Some(dir) if dir != forward && own.is_none() && contraflow() => Ok(factor),
        Some(dir) if dir != forward => Err(match oneway {
            Some((k, v)) => format!("{k}={v}"),
            None if highway == "motorway" => "highway=motorway".to_owned(),
            None => format!("junction={}", tag(tags, "junction").unwrap_or("roundabout")),
        }),
        _ => Ok(factor),
    }
}

/// A toll the traveller asked to avoid: `toll:<mode>` for its own modes first, else `toll` (wiki: Key:toll)
fn tolled(tags: &Tags, mode: &Mode) -> Option<String> {
    if !mode.avoid.toll {
        return None;
    }
    for key in mode
        .keys()
        .iter()
        .map(|k| format!("toll:{k}"))
        .chain(["toll".to_owned()])
    {
        match tag(tags, &key) {
            Some("no") => return None,
            Some(v) if v != "no" => return Some(format!("{key}={v}")),
            _ => {}
        }
    }
    None
}

/// Whether a ferry takes the mode (wiki: Tag:route=ferry: `motor_vehicle`, `hgv`, `motorcar`, `motorcycle`, `bicycle`,
/// `foot` say who it takes; untagged, it is taken to carry everyone, as OSRM's profiles do), and how much slower than
/// its line a crossing is (1: its `duration` sets the time, see [`ferry_seconds`])
fn ferry(tags: &Tags, mode: &Mode, at: Option<NaiveDateTime>) -> Result<f64, String> {
    if mode.avoid.ferry {
        return Err("route=ferry".to_owned());
    }
    if let Some(a) = access::access(tags, &question(mode, at))
        && matches!(a.value.as_str(), "no" | "private")
    {
        return Err(format!("{}={}", a.key, a.value));
    }
    if let Some(why) = tolled(tags, mode) {
        return Err(why);
    }
    Ok(1.0)
}

/// A ferry's crossing time in seconds from its `duration` (wiki: Key:duration: `HH:MM`, `HH:MM:SS` or minutes), or
/// None
fn ferry_seconds(tags: &Tags) -> Option<f64> {
    let d = tag(tags, "duration")?.trim();
    let parts: Vec<f64> = d
        .split(':')
        .map(|x| x.trim().parse::<f64>())
        .collect::<Result<_, _>>()
        .ok()?;
    let seconds = match parts.as_slice() {
        [m] => m * 60.0,
        [h, m] => h * 3600.0 + m * 60.0,
        [h, m, s] => h * 3600.0 + m * 60.0 + s,
        _ => return None,
    };
    (seconds > 0.0).then_some(seconds)
}

/// a ferry's speed without a `duration`: 5 km/h, as OSRM's profiles take it
const FERRY_KMH: f64 = 5.0;

/// Whether a barrier at a node lets a mode through (wiki: Key:barrier; which kinds a car or bicycle passes as OSRM's
/// profiles have them): the node's own access tags first (only `no` shuts it), `locked=yes` shut, its limits for the
/// vehicle's size, a kerb lowered or flush. A mode reaches such a barrier but never passes it.
pub fn barrier_passes(tags: &Tags, mode: &Mode, at: Option<NaiveDateTime>) -> bool {
    let Some(kind) = tag(tags, "barrier") else {
        return true;
    };
    let q = question(mode, at);
    if let Some(a) = access::access(tags, &q) {
        return a.value != "no";
    }
    if tag(tags, "locked") == Some("yes") {
        return false;
    }
    if mode.size.height > 0.0
        && !crate::limits::over(&crate::limits::limits(tags, true), &mode.limits_vehicle()).is_empty()
    {
        return false;
    }
    const MOTOR: &[&str] = &[
        "cattle_grid",
        "border_control",
        "toll_booth",
        "sally_port",
        "gate",
        "lift_gate",
        "swing_gate",
        "no",
        "entrance",
        "height_restrictor",
        "arch",
    ];
    const BUS: &[&str] = &["bus_trap", "sump_buster"];
    const BICYCLE: &[&str] = &[
        "bollard",
        "cycle_barrier",
        "block",
        "kerb",
        "chain",
        "bus_trap",
        "sump_buster",
        "motorcycle_barrier",
    ];
    const NOBODY: &[&str] = &[
        "wall",
        "fence",
        "hedge",
        "retaining_wall",
        "ditch",
        "city_wall",
        "guard_rail",
        "handrail",
    ];
    // (a kerb lowered or flush with the road is driven over, wiki: Key:kerb)
    if kind == "kerb" && matches!(tag(tags, "kerb"), Some("lowered" | "flush" | "no")) {
        return true;
    }
    match mode.key {
        "foot" => !NOBODY.contains(&kind),
        "bicycle" => MOTOR.contains(&kind) || BICYCLE.contains(&kind),
        "bus" => MOTOR.contains(&kind) || BUS.contains(&kind),
        _ => MOTOR.contains(&kind),
    }
}

fn heading(a: (f64, f64), b: (f64, f64)) -> f64 {
    let x = (b.0 - a.0) * ((a.1 + b.1) / 2.0).to_radians().cos();
    (b.1 - a.1).atan2(x).to_degrees()
}

/// An angle in (-180, 180]
fn wrap(angle: f64) -> f64 {
    let a = angle.rem_euclid(360.0);
    if a > 180.0 { a - 360.0 } else { a }
}

/// A restriction's legacy `day_on`/`day_off`/`hour_on`/`hour_off` (wiki: Relation:restriction, "Deprecated tags since
/// 2013": `day_on=Monday`, `day_off=Friday`, `hour_on=07:30`, `hour_off=09:30`) as an opening hours condition
/// (`Mo-Fr 07:30-09:30`); None without them, or where a day can't be read
fn legacy_times(tags: &Tags) -> Option<String> {
    const DAYS: [&str; 7] = ["Mo", "Tu", "We", "Th", "Fr", "Sa", "Su"];
    let day = |k: &str| -> Option<Option<&str>> {
        match tag(tags, k) {
            None => Some(None),
            Some(v) => {
                let v = v.trim();
                let short: String = v.chars().take(2).collect();
                DAYS.iter().find(|d| d.eq_ignore_ascii_case(&short)).map(|d| Some(*d))
            }
        }
    };
    let (on, off) = (day("day_on")?, day("day_off")?);
    let hour = |k: &str| tag(tags, k).map(str::trim).filter(|v| v.len() >= 4 && v.contains(':'));
    let (from, to) = (hour("hour_on"), hour("hour_off"));
    let days = match (on, off) {
        (Some(a), Some(b)) if a != b => Some(format!("{a}-{b}")),
        (Some(a), _) | (None, Some(a)) => Some(a.to_owned()),
        (None, None) => None,
    };
    let hours = match (from, to) {
        (Some(a), Some(b)) => Some(format!("{a}-{b}")),
        _ => None,
    };
    match (days, hours) {
        (None, None) => None,
        (Some(d), None) => Some(d),
        (None, Some(h)) => Some(h),
        (Some(d), Some(h)) => Some(format!("{d} {h}")),
    }
}

/// The ways of a restriction's `via`, in the order driven from one of its `from` ways (members come in any order)
fn in_order(store: &Store, from: &[Id], mut via: Vec<Id>) -> Vec<Id> {
    let touch = |a: Id, b: Id| {
        let (Some(a), Some(b)) = (store.way(a), store.way(b)) else {
            return false;
        };
        [a.nodes.first(), a.nodes.last()]
            .iter()
            .flatten()
            .any(|n| b.nodes.contains(n))
            || [b.nodes.first(), b.nodes.last()]
                .iter()
                .flatten()
                .any(|n| a.nodes.contains(n))
    };
    let mut out: Vec<Id> = vec![];
    while !via.is_empty() {
        let next = via.iter().position(|&w| match out.last() {
            Some(&last) => touch(last, w),
            None => from.iter().any(|&f| touch(f, w)),
        });
        out.push(via.remove(next.unwrap_or(0)));
    }
    out
}

/// The turn restrictions in the store that apply to a mode
pub fn restrictions(store: &Store, mode: &Mode, at: Option<NaiveDateTime>) -> Vec<Restriction> {
    restrictions_among(store, store.relations(), mode, at)
}

/// The same, of some relations
pub(crate) fn restrictions_among<'a>(
    store: &Store,
    relations: impl Iterator<Item = (Id, &'a Relation)>,
    mode: &Mode,
    at: Option<NaiveDateTime>,
) -> Vec<Restriction> {
    let keys = mode.keys();
    let mut out = vec![];
    // (turn restrictions are for vehicles)
    if !mode.vehicle {
        return out;
    }
    for (id, relation) in relations {
        if tag(&relation.tags, "type") != Some("restriction") {
            continue;
        }
        let except = tag(&relation.tags, "except").unwrap_or("");
        if except.split(';').any(|e| keys.contains(&e.trim())) {
            continue;
        }
        // the narrowest mode's key first, its conditional at the moment before its plain value
        let q = question(mode, at);
        let mut value: Option<String> = None;
        for k in keys
            .iter()
            .map(|k| format!("restriction:{k}"))
            .chain(["restriction".to_owned()])
        {
            let timed = tag(&relation.tags, &format!("{k}:conditional")).and_then(|v| access::evaluate(v, &q).0);
            value = timed
                .map(|(v, _)| v)
                .or_else(|| tag(&relation.tags, &k).map(str::to_owned));
            if value.is_some() {
                break;
            }
        }
        let Some(value) = value else {
            continue;
        };
        // the legacy times (wiki: Relation:restriction, deprecated since 2013) as a condition, where a time is asked
        if let (Some(_), Some(cond)) = (at, legacy_times(&relation.tags)) {
            let (found, unsure) = access::evaluate(&format!("{value} @ ({cond})"), &q);
            if found.is_none() && !unsure {
                continue;
            }
        }
        let only = value.starts_with("only_");
        if !only && !value.starts_with("no_") {
            continue;
        }
        let ways = |role: &str| -> Vec<Id> {
            relation
                .members
                .iter()
                .filter(|m| m.kind == MemberKind::Way && m.role == role)
                .map(|m| m.id)
                .collect()
        };
        let (from, to, mut via_ways) = (ways("from"), ways("to"), ways("via"));
        // (a from way given again as a via way is only the from way)
        via_ways.retain(|w| !from.contains(w));
        if from.is_empty() || to.is_empty() {
            continue;
        }
        let via_nodes: Vec<Id> = relation
            .members
            .iter()
            .filter(|m| m.kind == MemberKind::Node && m.role == "via")
            .map(|m| m.id)
            .collect();
        let via = if !via_ways.is_empty() {
            Via::Ways(in_order(store, &from, via_ways))
        } else if !via_nodes.is_empty() {
            Via::Nodes(via_nodes)
        } else {
            // (no via: the node its two roads share)
            let nodes = |w: &Id| store.way(*w).map(|w| &w.nodes[..]).unwrap_or_default();
            let shared = from.iter().flat_map(nodes).copied();
            let shared: Vec<Id> = shared.filter(|n| to.iter().any(|w| nodes(w).contains(n))).collect();
            match shared[..] {
                [node] => Via::Nodes(vec![node]),
                _ => continue,
            }
        };
        out.push(Restriction {
            relation: id,
            from,
            via,
            to,
            only,
            side: Side::of(&value),
        });
    }
    out
}

#[derive(Clone, Copy, PartialEq)]
struct Entry {
    f: f64,
    g: f64,
    state: usize,
    /// a route's end reached from this state, at cost `g`
    finish: bool,
}

impl Eq for Entry {}

impl Ord for Entry {
    fn cmp(&self, other: &Self) -> Ordering {
        other.f.total_cmp(&self.f).then(other.g.total_cmp(&self.g))
    }
}

impl PartialOrd for Entry {
    fn partial_cmp(&self, other: &Self) -> Option<Ordering> {
        Some(self.cmp(other))
    }
}

impl<'s> Graph<'s> {
    /// The roads `mode` may use in the store
    /// The roads `mode` may use in the store, at the map's time
    pub fn build(store: &'s Store, mode: Mode) -> Graph<'s> {
        Graph::build_at(store, mode, store.time())
    }

    /// The roads `mode` may use in the store at a moment (`None`: no condition with a time holds)
    pub fn build_at(store: &'s Store, mode: Mode, at: Option<NaiveDateTime>) -> Graph<'s> {
        let ways: Vec<Id> = store.ways().map(|(id, _)| id).collect();
        Graph::build_from(store, mode, &ways, restrictions(store, &mode, at), at)
    }

    /// The roads `mode` may use among `ways`, with the restrictions given (those of [`restrictions`] that matter)
    pub fn build_from(
        store: &'s Store,
        mode: Mode,
        ways: &[Id],
        restrictions: Vec<Restriction>,
        at: Option<NaiveDateTime>,
    ) -> Graph<'s> {
        let asked = question(&mode, at);
        let mut arcs = vec![];
        let mut out: HashMap<Id, Vec<usize>> = HashMap::new();
        let mut neighbours: HashMap<Id, Vec<Id>> = HashMap::new();
        let mut top: f64 = 1.0;
        let mut shut: HashMap<Id, usize> = HashMap::new();
        for (id, way) in ways.iter().filter_map(|&id| Some((id, store.way(id)?))) {
            if !mode.uses(&way.tags) {
                continue;
            }
            let profile = store.profile(id).unwrap_or_else(Profile::world);
            let tags = at_time(&way.tags, &asked);
            // a ferry's speed is its crossing's: its `duration` over its length
            let is_ferry = tag(&tags, "route") == Some("ferry") && tag(&tags, "highway").is_none();
            let ferry_speed = is_ferry.then(|| {
                let length: f64 = way
                    .nodes
                    .windows(2)
                    .filter_map(|w| {
                        Some(distance_m(
                            store.node(w[0]).map(|n| (n.lon, n.lat))?,
                            store.node(w[1]).map(|n| (n.lon, n.lat))?,
                        ))
                    })
                    .sum();
                ferry_seconds(&tags).map_or(FERRY_KMH / 3.6, |s| (length / s).max(0.1))
            });
            for forward in [true, false] {
                let Ok(factor) = passable(&tags, &mode, forward, at, profile) else {
                    continue;
                };
                let speed = ferry_speed
                    .unwrap_or_else(|| mode.own_speed.unwrap_or_else(|| speed_kmh(&tags, forward, profile)) / 3.6);
                top = top.max(speed);
                for i in 0..way.nodes.len().saturating_sub(1) {
                    let (a, b) = if forward { (i, i + 1) } else { (i + 1, i) };
                    let (from, to) = (way.nodes[a], way.nodes[b]);
                    let (Some(p), Some(q)) = (store.node(from), store.node(to)) else {
                        continue;
                    };
                    for (n, node) in [(from, p), (to, q)] {
                        if !barrier_passes(&node.tags, &mode, at) {
                            shut.insert(n, 0);
                        }
                    }
                    let metres = distance_m((p.lon, p.lat), (q.lon, q.lat));
                    out.entry(from).or_default().push(arcs.len());
                    for (n, m) in [(from, to), (to, from)] {
                        let list = neighbours.entry(n).or_default();
                        if !list.contains(&m) {
                            list.push(m);
                        }
                    }
                    arcs.push(Arc {
                        way: id,
                        from,
                        to,
                        at: a,
                        forward,
                        metres,
                        seconds: metres / speed * factor,
                        heading: heading((p.lon, p.lat), (q.lon, q.lat)),
                    });
                }
            }
        }
        let mut from_way: HashMap<Id, Vec<usize>> = HashMap::new();
        for (i, r) in restrictions.iter().enumerate() {
            for &w in &r.from {
                from_way.entry(w).or_default().push(i);
            }
        }
        Graph {
            store,
            mode,
            at,
            arcs,
            out,
            degree: neighbours.into_iter().map(|(n, s)| (n, s.len())).collect(),
            restrictions,
            from_way,
            shut,
            top_speed: top,
        }
    }

    /// The arc along `way` from node `from` to its neighbour `to`
    pub fn arc(&self, way: Id, from: Id, to: Id) -> Option<usize> {
        self.out
            .get(&from)?
            .iter()
            .copied()
            .find(|&i| self.arcs[i].way == way && self.arcs[i].to == to)
    }

    /// The arcs leaving a node
    pub fn arcs_from(&self, node: Id) -> &[usize] {
        self.out.get(&node).map_or(&[], |v| v.as_slice())
    }

    /// The nearest stretch of a road to a point: an arc of it (either way) and how far along that arc the point is,
    /// from 0 to 1, with the distance in metres
    /// The arcs nearest a point: the nearest, and any others within a few metres more (the other carriageway of a
    /// dual road, the other road at a corner), each with how far along it the point falls (0 to 1) and how far away
    pub fn nearest_all(&self, at: (f64, f64)) -> Vec<(usize, f64, f64)> {
        let mut found: Vec<(usize, f64, f64)> = vec![];
        let k = at.1.to_radians().cos();
        for (i, arc) in self.arcs.iter().enumerate() {
            let (Some(p), Some(q)) = (self.store.node(arc.from), self.store.node(arc.to)) else {
                continue;
            };
            let (dx, dy) = ((q.lon - p.lon) * k, q.lat - p.lat);
            let (px, py) = ((at.0 - p.lon) * k, at.1 - p.lat);
            let len = dx * dx + dy * dy;
            let t = if len > 0.0 {
                ((px * dx + py * dy) / len).clamp(0.0, 1.0)
            } else {
                0.0
            };
            let foot = (p.lon + (q.lon - p.lon) * t, p.lat + (q.lat - p.lat) * t);
            found.push((i, t, distance_m(at, foot)));
        }
        let best = found.iter().map(|f| f.2).fold(f64::INFINITY, f64::min);
        found.retain(|f| f.2 <= best + NEAR_M);
        found
    }

    /// The arc nearest a point, how far along it the point falls (0 to 1) and how far away
    pub fn nearest(&self, at: (f64, f64)) -> Option<(usize, f64, f64)> {
        self.nearest_all(at).into_iter().min_by(|a, b| a.2.total_cmp(&b.2))
    }

    /// The least time any arc could take over some metres
    pub(crate) fn least_seconds(&self, metres: f64) -> f64 {
        metres / self.top_speed
    }

    /// The arc driving the same stretch the other way, if the mode may
    pub fn reverse(&self, arc: usize) -> Option<usize> {
        let a = &self.arcs[arc];
        self.arc(a.way, a.to, a.from)
    }

    /// Whether the turn from arc `a` into arc `b` (which leaves the node `a` reaches) may be made, and the
    /// restrictions followed after it; the restrictions to apply with `restrictions`
    fn step(&self, a: usize, b: usize, active: Active, restrictions: bool) -> Result<Active, Refusal> {
        let (x, y) = (&self.arcs[a], &self.arcs[b]);
        let node = x.to;
        let reversal = x.way == y.way && y.to == x.from;
        let shut = self.shut.contains_key(&node);
        if shut && !reversal {
            return Err(Refusal::Barrier(node));
        }
        let dead_end = shut || self.arcs_from(node).iter().all(|&i| self.arcs[i].to == x.from);
        if reversal && self.mode.vehicle && !dead_end && self.degree.get(&node).copied().unwrap_or(0) < 3 {
            return Err(Refusal::UTurn);
        }
        if !restrictions {
            return Ok(0);
        }
        let mut next: Active = 0;
        for (r, k) in entries(active) {
            let rule = &self.restrictions[r as usize];
            let Via::Ways(via) = &rule.via else {
                continue;
            };
            let k = k as usize;
            if y.way == via[k] && x.way == via[k] {
                next = add(next, r, k as u8);
            } else if k + 1 < via.len() && y.way == via[k + 1] {
                next = add(next, r, (k + 1) as u8);
            } else if k + 1 == via.len() {
                let into = rule.to.contains(&y.way);
                if into != rule.only {
                    return Err(Refusal::Restriction(rule.relation));
                }
            }
        }
        // (the lowest numbered relation is named, where several refuse)
        let mut refused: Option<Id> = None;
        for &r in self.from_way.get(&x.way).map_or(&[][..], |v| v.as_slice()) {
            let rule = &self.restrictions[r];
            match &rule.via {
                Via::Nodes(v) if v.contains(&node) => {
                    if self.bans(rule, a, b) && refused.is_none_or(|id| rule.relation < id) {
                        refused = Some(rule.relation);
                    }
                }
                Via::Ways(via) if via[0] == y.way && x.way != y.way => next = add(next, r as u32, 0),
                _ => {}
            }
        }
        if let Some(id) = refused {
            return Err(Refusal::Restriction(id));
        }
        Ok(next)
    }

    /// Whether a restriction at the node arc `a` reaches bans going on into arc `b`. Its members name one turn where
    /// both its roads end at the node, as the wiki asks; where one carries on past it, its value says which is meant
    fn bans(&self, rule: &Restriction, a: usize, b: usize) -> bool {
        let (x, y) = (&self.arcs[a], &self.arcs[b]);
        let node = x.to;
        // the headings a way leaves the node by
        let leaving = |way: Id| -> Vec<f64> {
            let Some(w) = self.store.way(way) else { return vec![] };
            let at = |n: Id| self.store.node(n).map(|n| (n.lon, n.lat));
            let ends = w.nodes.windows(2).flat_map(|p| {
                let [p, q] = [p[0], p[1]];
                [(p == node).then_some(q), (q == node).then_some(p)]
            });
            ends.flatten()
                .filter_map(|to| Some(heading(at(node)?, at(to)?)))
                .collect()
        };
        let turn = |out: f64| wrap(out - x.heading);
        let through = leaving(x.way).len() > 1;
        // the turn it is about: of those into its `to` road, the likest its value's
        let mut outs: Vec<f64> = rule
            .to
            .iter()
            .filter(|w| **w != x.way)
            .flat_map(|&w| leaving(w))
            .collect();
        if outs.is_empty() || rule.to.contains(&x.way) && matches!(rule.side, Side::Back | Side::Ahead) {
            outs = leaving(x.way);
        }
        let meant = outs
            .iter()
            .map(|&o| turn(o))
            .min_by(|p, q| rule.side.off(*p).total_cmp(&rule.side.off(*q)));
        // (arriving along a road that carries on, from the side it isn't about)
        if through && meant.is_some_and(|t| !rule.side.fits(t)) {
            return false;
        }
        let into = rule.to.contains(&y.way)
            && (leaving(y.way).len() < 2
                || rule.side == Side::Any
                || meant.is_some_and(|t| rule.side.off(turn(y.heading)) <= rule.side.off(t) + 1e-6));
        into != rule.only
    }

    /// The restrictions followed after driving on from arc `a` into arc `b`, `active` followed before; or why it can't be
    pub(crate) fn on(&self, a: usize, b: usize, active: Active) -> Result<Active, Refusal> {
        self.step(a, b, active, true)
    }

    /// What traffic setting out along an arc may be following: for each way it may have come, the restrictions part way
    /// along their via ways (nothing where it is on none, or may have joined at the arc's start)
    pub(crate) fn came(&self, arc: usize) -> Vec<Active> {
        let on_via = |way: Id| {
            let ways = |r: &Restriction| matches!(&r.via, Via::Ways(via) if via.contains(&way));
            self.restrictions.iter().any(ways)
        };
        if !on_via(self.arcs[arc].way) {
            return vec![0];
        }
        // back along the roads into it, to the first that is no via way
        let mut out: Vec<Active> = vec![];
        let mut back = vec![vec![arc]];
        while let Some(chain) = back.pop() {
            let first = chain[0];
            let cut = chain.len() > BACK_ARCS || out.len() + back.len() > BACK_ARCS;
            let before: Vec<usize> = if cut || !on_via(self.arcs[first].way) {
                vec![]
            } else {
                let into = self.into(self.arcs[first].from);
                into.filter(|&p| self.refusal(p, first).is_none() && !self.reverses(p, first))
                    .collect()
            };
            if before.is_empty() {
                let mut active = Some(0);
                for w in chain.windows(2) {
                    active = active.and_then(|now| self.on(w[0], w[1], now).ok());
                }
                let active = if cut { Some(0) } else { active };
                out.extend(active.filter(|a| !out.contains(a)));
            }
            back.extend(before.into_iter().map(|p| [&[p], &chain[..]].concat()));
        }
        if out.is_empty() { vec![0] } else { out }
    }

    /// The arcs arriving at a node
    fn into(&self, node: Id) -> impl Iterator<Item = usize> {
        let ways = self
            .store
            .ways_of(node)
            .iter()
            .filter_map(|&w| Some((w, self.store.way(w)?)));
        let pairs = ways.flat_map(move |(id, w)| {
            let near = w.nodes.windows(2).flat_map(move |p| {
                let from = |a: Id, b: Id| (b == node).then_some(a);
                [from(p[0], p[1]), from(p[1], p[0])]
            });
            near.flatten().map(move |from| (id, from))
        });
        pairs.filter_map(move |(way, from)| self.arc(way, from, node))
    }

    /// Whether going on from arc `a` into arc `b` turns back the way it came
    pub(crate) fn reverses(&self, a: usize, b: usize) -> bool {
        let (x, y) = (&self.arcs[a], &self.arcs[b]);
        x.way == y.way && y.to == x.from
    }

    /// How far a line of arcs turns in all, in degrees to the left: more than half a turn round goes round a block
    pub(crate) fn winding(&self, arcs: &[usize]) -> f64 {
        let turns = arcs
            .windows(2)
            .map(|w| wrap(self.arcs[w[1]].heading - self.arcs[w[0]].heading));
        turns.sum()
    }

    /// The seconds a turn from arc `a` into arc `b` costs at their node: its angle, crossing oncoming traffic, a U-turn,
    /// and the signals or signs the traffic arriving along `a` stops for there
    pub fn turn_cost(&self, a: usize, b: usize) -> f64 {
        let (x, y) = (&self.arcs[a], &self.arcs[b]);
        let node = x.to;
        let roads = self.degree.get(&node).copied().unwrap_or(0);
        let u_turn = x.way == y.way && y.to == x.from;
        let mut cost = 0.0;
        if let Some(n) = self.store.node(node) {
            let way_tags = self.store.way(x.way).map(|w| &w.tags);
            let applies = |key: &str| match tag(&n.tags, key).or_else(|| tag(&n.tags, "direction")) {
                Some("forward") => x.forward,
                Some("backward") => !x.forward,
                _ => true,
            };
            match tag(&n.tags, "highway") {
                Some("traffic_signals") if applies("traffic_signals:direction") => cost += SIGNALS_S,
                Some("stop") if applies("direction") => {
                    // stop=minor: only the smaller roads stop
                    let minor = tag(&n.tags, "stop") == Some("minor");
                    let rank = |w: Id| {
                        self.store
                            .way(w)
                            .and_then(|w| tag(&w.tags, "highway"))
                            .map_or(0, highway_rank)
                    };
                    let biggest = self.store.ways_of(node).iter().map(|&w| rank(w)).max().unwrap_or(0);
                    let mine = way_tags.and_then(|t| tag(t, "highway")).map_or(0, highway_rank);
                    if !minor || mine < biggest {
                        cost += STOP_S;
                    }
                }
                Some("give_way") if applies("direction") => cost += GIVE_WAY_S,
                _ => {}
            }
        }
        if (roads <= 2 && !u_turn) || !self.mode.vehicle {
            return cost;
        }
        let penalty = self.mode.turn_s;
        // OSRM's angle is positive to the right; ours is positive to the left
        let angle = -wrap(y.heading - x.heading);
        let left_hand = self.store.drive_side(x.way) == DriveSide::Left;
        let bias = if left_hand { 1.0 / TURN_BIAS } else { TURN_BIAS };
        cost += if angle >= 0.0 {
            penalty / (1.0 + (-((13.0 / bias) * angle / 180.0 - 6.5 * bias)).exp())
        } else {
            penalty / (1.0 + (-((13.0 * bias) * -angle / 180.0 - 6.5 / bias)).exp())
        };
        let ring = |w: Id| {
            self.store
                .way(w)
                .is_some_and(|w| matches!(tag(&w.tags, "junction"), Some("roundabout" | "circular")))
        };
        let oncoming = if left_hand { angle > 0.0 } else { angle < 0.0 };
        if oncoming && !u_turn && roads > 2 && !ring(x.way) && !ring(y.way) {
            let sharpness = 1.0 / (1.0 + (-(13.0 * angle.abs() / 180.0 - 3.25)).exp());
            cost += ONCOMING_TURN_PENALTY_S * sharpness;
        }
        if u_turn {
            cost += U_TURN_PENALTY_S;
        }
        cost
    }

    /// Whether the turn from arc `a` into arc `b` may be made with nothing followed before it, and why not
    pub fn refusal(&self, a: usize, b: usize) -> Option<Refusal> {
        self.step(a, b, 0, true).err()
    }

    /// The quickest route from one of the starts to one of the goals
    pub fn search(&self, s: &Search) -> Option<Route> {
        self.search_on(s, 0).map(|(route, _)| route)
    }

    /// The same, `followed` the restrictions its starts are part way along already; and those it is at its end
    pub(crate) fn search_on(&self, s: &Search, followed: Active) -> Option<(Route, Active)> {
        let estimate = |arc: usize| {
            let Some(n) = self.store.node(self.arcs[arc].to) else {
                return 0.0;
            };
            distance_m((n.lon, n.lat), s.goal_at) / self.top_speed
        };
        let inside = |arc: usize| {
            s.within
                .is_none_or(|w| w.contains(&self.arcs[arc].from) && w.contains(&self.arcs[arc].to))
        };
        let goal = |arc: usize| s.goals.iter().find(|(g, _)| *g == arc).map(|(_, c)| *c);
        // states: an arc and the restrictions followed so far, with the cost at the arc's end and the state before
        let mut states: Vec<(usize, Active, f64, Option<usize>)> = vec![];
        let mut index: HashMap<(usize, Active), usize> = HashMap::new();
        let mut heap = BinaryHeap::new();
        let mut best_finish: Option<(f64, usize)> = None;
        for &(arc, cost) in &s.starts {
            // a start that is itself a goal ahead along the same arc
            if let Some(g) = goal(arc) {
                let left = self.arcs[arc].seconds - cost;
                let direct = g - left;
                if direct >= 0.0 && best_finish.is_none_or(|b| direct < b.0) {
                    states.push((arc, followed, cost, None));
                    best_finish = Some((direct, states.len() - 1));
                }
            }
            let key = (arc, followed);
            if index.contains_key(&key) {
                continue;
            }
            states.push((arc, followed, cost, None));
            index.insert(key, states.len() - 1);
            heap.push(Entry {
                f: cost + estimate(arc),
                g: cost,
                state: states.len() - 1,
                finish: false,
            });
        }
        if let Some((cost, state)) = best_finish {
            heap.push(Entry {
                f: cost,
                g: cost,
                state,
                finish: true,
            });
        }
        let mut done = HashSet::new();
        while let Some(Entry { g, state, finish, .. }) = heap.pop() {
            if finish {
                let mut arcs = vec![];
                let mut at = Some(state);
                while let Some(i) = at {
                    arcs.push(states[i].0);
                    at = states[i].3;
                }
                arcs.reverse();
                let metres = arcs.iter().map(|&a| self.arcs[a].metres).sum();
                let route = Route {
                    arcs,
                    metres,
                    seconds: g,
                };
                return Some((route, states[state].1));
            }
            if !done.insert(state) {
                continue;
            }
            let (arc, active) = (states[state].0, states[state].1);
            let node = self.arcs[arc].to;
            for &next in self.arcs_from(node) {
                if !inside(next) || !s.u_turns && self.reverses(arc, next) {
                    continue;
                }
                let Ok(follow) = self.step(arc, next, active, s.restrictions) else {
                    continue;
                };
                let turn = self.turn_cost(arc, next);
                if let Some(partial) = goal(next) {
                    states.push((next, follow, g + turn + partial, Some(state)));
                    let total = g + turn + partial;
                    heap.push(Entry {
                        f: total,
                        g: total,
                        state: states.len() - 1,
                        finish: true,
                    });
                }
                let cost = g + turn + self.arcs[next].seconds;
                let key = (next, follow);
                match index.get(&key) {
                    Some(&i) if states[i].2 <= cost => continue,
                    Some(&i) => {
                        states[i].2 = cost;
                        states[i].3 = Some(state);
                        heap.push(Entry {
                            f: cost + estimate(next),
                            g: cost,
                            state: i,
                            finish: false,
                        });
                    }
                    None => {
                        states.push((next, follow, cost, Some(state)));
                        index.insert(key, states.len() - 1);
                        heap.push(Entry {
                            f: cost + estimate(next),
                            g: cost,
                            state: states.len() - 1,
                            finish: false,
                        });
                    }
                }
            }
        }
        None
    }

    /// The quickest route between two points, each taken to the nearest stretch of road (or one a few metres further)
    pub fn between(&self, from: (f64, f64), to: (f64, f64)) -> Option<Route> {
        // (each end on any arc near it, the part of the arc not driven costing nothing)
        let starts = self
            .nearest_all(from)
            .into_iter()
            .map(|(a, t, _)| (a, (1.0 - t) * self.arcs[a].seconds))
            .collect();
        let goals = self
            .nearest_all(to)
            .into_iter()
            .map(|(b, t, _)| (b, t * self.arcs[b].seconds))
            .collect();
        self.search(&Search {
            starts,
            goals,
            goal_at: to,
            within: None,
            restrictions: true,
            u_turns: true,
        })
    }
}

/// Whether a car (or, where a car may not, a bus) can drive through a junction from its approach (`from`: a way and
/// the arc's two nodes, arriving) to its exit (`to`, leaving), kept to the nodes `within`: the nodes it passes, from the
/// approach's last to the exit's first; `Err(true)` where it can't, `Err(false)` where neither may drive the approach,
/// so the router can't say
pub fn through(
    graphs: &[Graph; 2],
    from: (Id, Id, Id),
    to: (Id, Id, Id),
    within: &HashSet<Id>,
) -> Result<Vec<Id>, bool> {
    let mut judged = false;
    for g in graphs {
        let Some(start) = g.arc(from.0, from.1, from.2) else {
            continue;
        };
        judged = true;
        let Some(end) = g.arc(to.0, to.1, to.2) else {
            continue;
        };
        let at = g.store.node(to.2).map_or((0.0, 0.0), |n| (n.lon, n.lat));
        let search = Search {
            starts: vec![(start, 0.0)],
            goals: vec![(end, 0.0)],
            goal_at: at,
            within: Some(within),
            restrictions: true,
            u_turns: false,
        };
        if let Some(r) = g.search(&search).filter(|r| g.winding(&r.arcs).abs() < ROUND_DEG) {
            let last = r.arcs.len() - 1;
            return Ok(r.arcs[..last].iter().map(|&a| g.arcs[a].to).collect());
        }
    }
    Err(judged)
}

/// A turn arrow's route through its junction (yardstick check 16): from the approach to the exit the arrow points to
#[derive(Clone, Debug, PartialEq)]
pub struct ArrowRoute {
    /// the junction node the approach arrives at, its way, the lane (from the left) and the arrow
    pub node: Id,
    pub way: Id,
    pub lane: usize,
    pub arrow: String,
    pub exit_way: Id,
    /// the mode a route was found for (a car, else a bus), or `None`
    pub found: Option<&'static str>,
    /// with no route: the restriction that refuses it, where one does
    pub refused: Option<Id>,
    /// with a route and a lane graph: whether the route can be driven lane by lane (step 6b)
    pub lanes: Option<bool>,
    /// and the approach's lanes (from the left) guidance says to use for it (step 6e)
    pub guided: Option<Vec<usize>>,
}

/// For every turn arrow at the junctions that points to an exit, on an approach a car or bus may drive, a route from
/// the approach to that exit, kept to the junction's own nodes and roads: an arrow whose turn can't be driven has none
pub fn arrow_routes(
    store: &Store,
    junctions: &[Junction],
    lane_graph: Option<(&crate::graph::LaneGraph, &crate::regions::Regions)>,
) -> Vec<ArrowRoute> {
    // (at no particular time, as the junction's lanes are drawn)
    let graphs = [
        Graph::build_at(store, Mode::CAR, None),
        Graph::build_at(store, Mode::BUS, None),
    ];
    let mut out = vec![];
    for j in junctions {
        let mut within: HashSet<Id> = j.nodes.iter().copied().collect();
        for link in &j.links {
            within.extend(link.nodes.iter().copied());
        }
        for arm in &j.arms {
            within.extend(arm.path.iter().take(2).copied());
        }
        for ap in &j.approaches {
            let arm = &j.arms[ap.arm];
            if arm.path.len() < 2 {
                continue;
            }
            for (lane, arrows) in arm.approach.iter().enumerate() {
                for arrow in arrows {
                    if arrow.is_empty() || arrow == "none" {
                        continue;
                    }
                    let Some(exit) = arrow_exit(arrow, &ap.exits, &ap.banned) else {
                        continue;
                    };
                    let to = &j.arms[exit];
                    if to.path.len() < 2 {
                        continue;
                    }
                    let mut found = None;
                    let mut refused = None;
                    let mut judged = false;
                    let mut lanes = None;
                    let mut guided = None;
                    for (g, name) in graphs.iter().zip(["car", "bus"]) {
                        let (Some(start), Some(end)) = (
                            g.arc(arm.way, arm.path[1], arm.path[0]),
                            g.arc(to.way, to.path[0], to.path[1]),
                        ) else {
                            judged |= g.arc(arm.way, arm.path[1], arm.path[0]).is_some();
                            continue;
                        };
                        judged = true;
                        let at = store.node(to.path[1]).map_or((0.0, 0.0), |n| (n.lon, n.lat));
                        let mut search = Search {
                            starts: vec![(start, 0.0)],
                            goals: vec![(end, 0.0)],
                            goal_at: at,
                            within: Some(&within),
                            restrictions: true,
                            u_turns: false,
                        };
                        if let Some(route) = g.search(&search) {
                            found = Some(name);
                            if let Some((lg, regions)) = lane_graph {
                                let lr = crate::lane_route::lanes_along(store, lg, regions, g, &route, None);
                                lanes = Some(lr.is_some());
                                guided = lr.map(|lr| {
                                    let mut use_: Vec<usize> = lr
                                        .lanes_at(0)
                                        .into_iter()
                                        .filter(|(_, _, to_use)| *to_use)
                                        .map(|(l, _, _)| lg.lanes[l].lane.index)
                                        .collect();
                                    use_.dedup();
                                    use_
                                });
                            }
                            break;
                        }
                        if refused.is_none() {
                            search.restrictions = false;
                            if let Some(route) = g.search(&search) {
                                refused = route.arcs.windows(2).find_map(|w| match g.refusal(w[0], w[1]) {
                                    Some(Refusal::Restriction(r)) => Some(r),
                                    _ => None,
                                });
                            }
                        }
                    }
                    // an approach no car or bus may drive is left to other modes' routers
                    if !judged {
                        continue;
                    }
                    out.push(ArrowRoute {
                        node: arm.node,
                        way: arm.way,
                        lane,
                        arrow: arrow.clone(),
                        exit_way: to.way,
                        found,
                        refused: if found.is_some() { None } else { refused },
                        lanes,
                        guided,
                    });
                }
            }
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::store::{Member, Node, Relation, Way};

    fn tags(pairs: &[(&str, &str)]) -> Tags {
        pairs.iter().map(|(k, v)| (k.to_string(), v.to_string())).collect()
    }

    /// A grid of nodes 100 m apart: node 10·x + y at (x, y)
    fn store() -> Store {
        let mut s = Store::new();
        for x in 0..4 {
            for y in 0..4 {
                let id = 10 * x + y;
                s.set_node(
                    id,
                    Node {
                        lon: x as f64 * 0.0009,
                        lat: y as f64 * 0.0009,
                        tags: vec![],
                    },
                );
            }
        }
        s
    }

    fn way(s: &mut Store, id: Id, nodes: &[Id], extra: &[(&str, &str)]) {
        let mut t = tags(extra);
        if !extra.iter().any(|(k, _)| *k == "highway") {
            t.insert(0, ("highway".to_owned(), "residential".to_owned()));
        }
        s.set_way(
            id,
            Way {
                nodes: nodes.to_vec(),
                tags: t,
            },
        );
    }

    fn restriction(s: &mut Store, id: Id, value: &str, from: Id, via: Member, to: Id, extra: &[(&str, &str)]) {
        let mut t = tags(&[("type", "restriction"), ("restriction", value)]);
        t.extend(tags(extra));
        let m = |id, role: &str| Member {
            kind: MemberKind::Way,
            id,
            role: role.to_owned(),
        };
        s.set_relation(
            id,
            Relation {
                members: vec![m(from, "from"), via, m(to, "to")],
                tags: t,
            },
        );
    }

    fn via_node(id: Id) -> Member {
        Member {
            kind: MemberKind::Node,
            id,
            role: "via".to_owned(),
        }
    }

    fn via_way(id: Id) -> Member {
        Member {
            kind: MemberKind::Way,
            id,
            role: "via".to_owned(),
        }
    }

    /// the ways a route takes, each once in order
    fn ways(g: &Graph, r: &Route) -> Vec<Id> {
        let mut out: Vec<Id> = vec![];
        for &a in &r.arcs {
            if out.last() != Some(&g.arcs[a].way) {
                out.push(g.arcs[a].way);
            }
        }
        out
    }

    fn go(g: &Graph, from: (Id, Id, Id), to: (Id, Id, Id)) -> Option<Vec<Id>> {
        let start = g.arc(from.0, from.1, from.2)?;
        let end = g.arc(to.0, to.1, to.2)?;
        let at = g.store.node(to.2).map(|n| (n.lon, n.lat))?;
        let r = g.search(&Search {
            starts: vec![(start, 0.0)],
            goals: vec![(end, 0.0)],
            goal_at: at,
            within: None,
            restrictions: true,
            u_turns: true,
        })?;
        Some(ways(g, &r))
    }

    /// a crossroads at node 11: way 1 from the west (01 → 11), way 2 on to the east (11 → 21), way 3 north (11 → 12),
    /// way 4 south (11 → 10), and a block round the north-east (12 → 22 → 21) to go round by
    fn crossroads() -> Store {
        let mut s = store();
        way(&mut s, 1, &[1, 11], &[]);
        way(&mut s, 2, &[11, 21], &[]);
        way(&mut s, 3, &[11, 12], &[]);
        way(&mut s, 4, &[11, 10], &[]);
        way(&mut s, 5, &[12, 22, 21], &[]);
        s
    }

    #[test]
    fn the_quickest_route_goes_straight() {
        let s = crossroads();
        let g = Graph::build(&s, Mode::CAR);
        assert_eq!(go(&g, (1, 1, 11), (2, 11, 21)), Some(vec![1, 2]));
    }

    #[test]
    fn a_no_turn_sends_the_route_round_the_block() {
        let mut s = crossroads();
        restriction(&mut s, 100, "no_straight_on", 1, via_node(11), 2, &[]);
        let g = Graph::build(&s, Mode::CAR);
        assert_eq!(go(&g, (1, 1, 11), (5, 22, 21)), Some(vec![1, 3, 5]));
        // east along way 2 only after turning back at the dead end of way 4
        assert_eq!(go(&g, (1, 1, 11), (2, 11, 21)), Some(vec![1, 4, 2]));
    }

    #[test]
    fn an_only_turn_bans_the_others() {
        let mut s = crossroads();
        restriction(&mut s, 100, "only_left_turn", 1, via_node(11), 3, &[]);
        let g = Graph::build(&s, Mode::CAR);
        assert_eq!(go(&g, (1, 1, 11), (3, 11, 12)), Some(vec![1, 3]));
        // south only round the block and back across the junction from way 2
        assert_eq!(go(&g, (1, 1, 11), (4, 11, 10)), Some(vec![1, 3, 5, 2, 4]));
    }

    #[test]
    fn except_and_restriction_by_mode() {
        let mut s = crossroads();
        restriction(
            &mut s,
            100,
            "no_left_turn",
            1,
            via_node(11),
            3,
            &[("except", "psv;bicycle")],
        );
        restriction(&mut s, 101, "no_right_turn", 1, via_node(11), 4, &[]);
        let car = Graph::build(&s, Mode::CAR);
        let bus = Graph::build(&s, Mode::BUS);
        assert_eq!(
            car.refusal(car.arc(1, 1, 11).unwrap(), car.arc(3, 11, 12).unwrap()),
            Some(Refusal::Restriction(100))
        );
        assert_eq!(
            bus.refusal(bus.arc(1, 1, 11).unwrap(), bus.arc(3, 11, 12).unwrap()),
            None
        );
        assert_eq!(
            car.refusal(car.arc(1, 1, 11).unwrap(), car.arc(4, 11, 10).unwrap()),
            Some(Refusal::Restriction(101))
        );
        // a restriction for lorries alone leaves cars be
        let mut s2 = crossroads();
        restriction(&mut s2, 102, "no_straight_on", 1, via_node(11), 2, &[]);
        let rel = s2.relation(102).unwrap().clone();
        s2.set_relation(
            102,
            Relation {
                tags: tags(&[("type", "restriction"), ("restriction:hgv", "no_straight_on")]),
                ..rel
            },
        );
        let car = Graph::build(&s2, Mode::CAR);
        assert_eq!(go(&car, (1, 1, 11), (2, 11, 21)), Some(vec![1, 2]));
    }

    #[test]
    fn a_via_way_restriction_holds_only_along_its_ways() {
        // a dual carriageway's gap: way 1 from the west to 11, the gap way 6 (11 → 12), then way 7 west (12 → 02);
        // no U-turn from 1 via 6 into 7, while 3 (also 11 → 12) is the same stretch by another way
        let mut s = store();
        way(&mut s, 1, &[1, 11], &[("oneway", "yes")]);
        way(&mut s, 6, &[11, 12], &[("oneway", "yes")]);
        way(&mut s, 7, &[12, 2], &[("oneway", "yes")]);
        way(&mut s, 8, &[11, 21], &[]);
        way(&mut s, 9, &[21, 22, 12], &[]);
        restriction(&mut s, 100, "no_u_turn", 1, via_way(6), 7, &[]);
        let g = Graph::build(&s, Mode::CAR);
        assert_eq!(go(&g, (1, 1, 11), (7, 12, 2)), Some(vec![1, 8, 9, 7]));
        // arriving at 12 by the other road, the turn into 7 is allowed
        assert_eq!(go(&g, (8, 11, 21), (7, 12, 2)), Some(vec![8, 9, 7]));
    }

    #[test]
    fn one_way_roads_and_access() {
        let mut s = crossroads();
        way(&mut s, 2, &[11, 21], &[("oneway", "-1")]);
        let g = Graph::build(&s, Mode::CAR);
        assert_eq!(go(&g, (1, 1, 11), (2, 11, 21)), None);
        way(&mut s, 2, &[11, 21], &[("oneway", "-1"), ("oneway:bus", "no")]);
        let bus = Graph::build(&s, Mode::BUS);
        assert_eq!(go(&bus, (1, 1, 11), (2, 11, 21)), Some(vec![1, 2]));
        way(&mut s, 2, &[11, 21], &[("motor_vehicle", "no")]);
        let g = Graph::build(&s, Mode::CAR);
        assert!(g.arc(2, 11, 21).is_none());
        way(&mut s, 2, &[11, 21], &[("motor_vehicle", "no"), ("motorcar", "yes")]);
        let g = Graph::build(&s, Mode::CAR);
        assert!(g.arc(2, 11, 21).is_some());
    }

    #[test]
    fn speeds_come_from_the_limit_else_the_class() {
        let world = Profile::world();
        let gb = Profile::of("GB");
        assert_eq!(speed_kmh(&tags(&[("highway", "primary")]), true, world), 65.0);
        let kmh = speed_kmh(&tags(&[("highway", "primary"), ("maxspeed", "30 mph")]), true, gb);
        assert!((kmh - 30.0 * 1.609_344 * 0.8).abs() < 0.01);
        let nsl = speed_kmh(
            &tags(&[
                ("highway", "primary"),
                ("maxspeed", "national"),
                ("maxspeed:type", "GB:nsl_single"),
            ]),
            true,
            gb,
        );
        assert!((nsl - 60.0 * 1.609_344 * 0.8).abs() < 0.01);
        assert_eq!(
            speed_kmh(&tags(&[("highway", "primary"), ("maxspeed", "DE:urban")]), true, world),
            40.0
        );
        let directed = tags(&[("highway", "primary"), ("maxspeed", "50"), ("maxspeed:backward", "30")]);
        assert_eq!(speed_kmh(&directed, false, world), 24.0);
        assert_eq!(speed_kmh(&directed, true, world), 40.0);
    }

    #[test]
    fn u_turns_only_at_junctions_and_dead_ends() {
        let mut s = store();
        way(&mut s, 1, &[1, 11, 21], &[]);
        let g = Graph::build(&s, Mode::CAR);
        let (a, back) = (g.arc(1, 1, 11).unwrap(), g.arc(1, 11, 1).unwrap());
        assert_eq!(g.refusal(a, back), Some(Refusal::UTurn));
        let end = g.arc(1, 11, 21).unwrap();
        assert_eq!(g.refusal(end, g.arc(1, 21, 11).unwrap()), None);
    }

    #[test]
    fn through_a_junction_a_restriction_on_a_road_inside_holds() {
        // a junction of two nodes, 11 and 21, joined by way 2 inside it: in from way 1, out by way 6 (21 → 22)
        let mut s = crossroads();
        way(&mut s, 6, &[21, 22], &[]);
        let within: HashSet<Id> = [1, 11, 21, 22].into_iter().collect();
        let graphs = || [Graph::build(&s, Mode::CAR), Graph::build(&s, Mode::BUS)];
        assert!(through(&graphs(), (1, 1, 11), (6, 21, 22), &within).is_ok());
        let mut s2 = crossroads();
        way(&mut s2, 6, &[21, 22], &[]);
        restriction(&mut s2, 100, "no_left_turn", 2, via_node(21), 6, &[]);
        let graphs = [Graph::build(&s2, Mode::CAR), Graph::build(&s2, Mode::BUS)];
        assert_eq!(through(&graphs, (1, 1, 11), (6, 21, 22), &within), Err(true));
        // an approach neither may drive: the router can't say
        way(&mut s2, 1, &[1, 11], &[("access", "no")]);
        let graphs = [Graph::build(&s2, Mode::CAR), Graph::build(&s2, Mode::BUS)];
        assert_eq!(through(&graphs, (1, 1, 11), (6, 21, 22), &within), Err(false));
    }

    #[test]
    fn a_route_between_points() {
        let s = crossroads();
        let g = Graph::build(&s, Mode::CAR);
        let r = g.between((0.0, 0.0009), (0.0017, 0.0009)).unwrap();
        assert_eq!(ways(&g, &r), vec![1, 2]);
        assert!(
            (r.metres - 200.0).abs() < 1.0,
            "the whole of the last stretch is listed"
        );
    }

    /// the crossroads with way 6 on east from 21 (21 → 31): straight on is 1, 2, 6; round the block 1, 3, 5, 6
    fn detour(on_2: &[(&str, &str)]) -> Store {
        let mut s = crossroads();
        way(&mut s, 2, &[11, 21], on_2);
        way(&mut s, 6, &[21, 31], &[]);
        s
    }

    fn east(s: &Store, mode: Mode) -> Option<Vec<Id>> {
        go(&Graph::build(s, mode), (1, 1, 11), (6, 21, 31))
    }

    #[test]
    fn a_route_avoids_tolls_motorways_and_ferries_when_asked() {
        let round = Some(vec![1, 3, 5, 6]);
        let straight = Some(vec![1, 2, 6]);
        let avoiding = |list| Mode::CAR.avoiding(Avoid::named(list));
        let s = detour(&[("toll", "yes")]);
        assert_eq!(east(&s, Mode::CAR), straight);
        assert_eq!(east(&s, avoiding("toll")), round);
        // a toll for lorries alone doesn't keep a car off
        let s = detour(&[("toll:hgv", "yes")]);
        assert_eq!(east(&s, avoiding("toll")), straight);
        assert_eq!(east(&s, Mode::LORRY.avoiding(Avoid::named("toll"))), round);
        let s = detour(&[("highway", "motorway")]);
        assert_eq!(east(&s, avoiding("motorway")), round);
        // a ferry is crossed in its `duration`, and kept off when asked
        let mut s = detour(&[]);
        let mut ferry = s.way(2).unwrap().clone();
        ferry.tags = vec![
            ("route".to_owned(), "ferry".to_owned()),
            ("duration".to_owned(), "00:00:10".to_owned()),
        ];
        s.set_way(2, ferry);
        assert_eq!(east(&s, Mode::CAR), straight);
        assert_eq!(east(&s, avoiding("ferry,toll")), round);
        let g = Graph::build(&s, Mode::CAR);
        assert!((g.arcs[g.arc(2, 11, 21).unwrap()].seconds - 10.0).abs() < 0.1);
        // a ferry that takes no motor vehicles
        let mut walk = s.way(2).unwrap().clone();
        walk.tags.push(("motor_vehicle".to_owned(), "no".to_owned()));
        s.set_way(2, walk);
        assert_eq!(east(&s, Mode::CAR), round);
        assert_eq!(east(&s, Mode::FOOT), straight);
    }

    #[test]
    fn a_lorry_keeps_within_every_limit() {
        let round = Some(vec![1, 3, 5, 6]);
        let straight = Some(vec![1, 2, 6]);
        for limit in [
            ("maxheight", "3.8"),
            ("maxheight", "12'6\""),
            ("maxweight", "7.5"),
            ("maxweightrating", "18"),
            ("maxweightrating:hgv", "7.5"),
            ("maxweight:hgv", "26"),
            ("maxaxleload", "10"),
            ("maxunladenweight", "7.5"),
            ("maxwidth", "2.2"),
            ("maxlength", "10"),
            ("hgv", "no"),
            ("hazmat", "no"),
        ] {
            let s = detour(&[limit]);
            let mode = if limit.0 == "hazmat" {
                Mode::HAZMAT_LORRY
            } else {
                Mode::LORRY
            };
            assert_eq!(east(&s, mode), round, "{limit:?}");
            assert_eq!(east(&s, Mode::CAR), straight, "a car passes {limit:?}");
        }
        // a limit for one direction holds only that way
        let s = detour(&[("maxheight:backward", "3.0")]);
        assert_eq!(east(&s, Mode::LORRY), straight);
        // a hazmat ban leaves an ordinary lorry, and a limit for buses leaves the lorry
        assert_eq!(east(&detour(&[("hazmat", "no")]), Mode::LORRY), straight);
        assert_eq!(east(&detour(&[("maxweight:bus", "5")]), Mode::LORRY), straight);
        // a van is held by a 3 t limit but not 7.5 t
        assert_eq!(east(&detour(&[("maxweight", "3")]), Mode::VAN), round);
        assert_eq!(east(&detour(&[("maxweight", "7.5")]), Mode::VAN), straight);
        // advice is not a ban: the lorry prefers the detour only when it is shorter in time
        assert_eq!(east(&detour(&[("hgv", "discouraged")]), Mode::LORRY), round);
        assert_eq!(east(&detour(&[("hgv", "destination")]), Mode::CAR), straight);
    }

    #[test]
    fn bicycles_take_cycle_lanes_against_the_traffic_and_walk_footways() {
        let s = detour(&[("oneway", "-1")]);
        assert_eq!(east(&s, Mode::CAR), Some(vec![1, 3, 5, 6]));
        assert_eq!(east(&s, Mode::BICYCLE), Some(vec![1, 3, 5, 6]));
        let s = detour(&[("oneway", "-1"), ("cycleway:right:oneway", "-1")]);
        assert_eq!(east(&s, Mode::BICYCLE), Some(vec![1, 2, 6]));
        let s = detour(&[("oneway", "-1"), ("oneway:bicycle", "no")]);
        assert_eq!(east(&s, Mode::BICYCLE), Some(vec![1, 2, 6]));
        // a footway: the bicycle is walked, three times as slow as ridden
        let s = detour(&[("highway", "footway")]);
        assert_eq!(east(&s, Mode::CAR), Some(vec![1, 3, 5, 6]));
        assert_eq!(east(&s, Mode::FOOT), Some(vec![1, 2, 6]));
        let seconds = |s: &Store, w| {
            let g = Graph::build(s, Mode::BICYCLE);
            g.arcs[g.arc(w, 11, 21).unwrap()].seconds
        };
        let ridden = seconds(&detour(&[]), 2);
        assert!((seconds(&s, 2) / ridden - 3.0).abs() < 0.01);
        let s = detour(&[("highway", "footway"), ("bicycle", "yes")]);
        assert_eq!(east(&s, Mode::BICYCLE), Some(vec![1, 2, 6]));
        // motorways and motor roads are not for bicycles or walkers
        let s = detour(&[("highway", "trunk"), ("motorroad", "yes")]);
        assert_eq!(east(&s, Mode::BICYCLE), Some(vec![1, 3, 5, 6]));
        assert_eq!(east(&s, Mode::FOOT), Some(vec![1, 3, 5, 6]));
        assert_eq!(east(&s, Mode::CAR), Some(vec![1, 2, 6]));
        let s = detour(&[("highway", "motorway")]);
        assert_eq!(east(&s, Mode::BICYCLE), Some(vec![1, 3, 5, 6]));
        assert_eq!(
            east(&detour(&[("highway", "motorway"), ("bicycle", "yes")]), Mode::BICYCLE),
            Some(vec![1, 2, 6])
        );
    }

    #[test]
    fn on_foot_one_way_roads_and_turn_restrictions_do_not_hold() {
        let mut s = detour(&[("oneway", "-1")]);
        restriction(&mut s, 100, "no_right_turn", 1, via_node(11), 4, &[]);
        assert_eq!(east(&s, Mode::FOOT), Some(vec![1, 2, 6]));
        let g = Graph::build(&s, Mode::FOOT);
        assert_eq!(go(&g, (1, 1, 11), (4, 11, 10)), Some(vec![1, 4]));
        let car = Graph::build(&s, Mode::CAR);
        assert_ne!(go(&car, (1, 1, 11), (4, 11, 10)), Some(vec![1, 4]));
        assert_eq!(
            east(&detour(&[("oneway:foot", "-1")]), Mode::FOOT),
            Some(vec![1, 3, 5, 6])
        );
    }

    #[test]
    fn barriers_at_nodes() {
        let barrier = |pairs: &[(&str, &str)]| {
            let mut s = detour(&[]);
            way(&mut s, 2, &[11, 16, 21], &[]);
            s.set_node(
                16,
                Node {
                    lon: 0.00135,
                    lat: 0.0009,
                    tags: tags(pairs),
                },
            );
            s
        };
        let (round, straight) = (Some(vec![1, 3, 5, 6]), Some(vec![1, 2, 6]));
        let s = barrier(&[("barrier", "bollard")]);
        assert_eq!(east(&s, Mode::CAR), round);
        assert_eq!(east(&s, Mode::BICYCLE), straight);
        assert_eq!(east(&s, Mode::FOOT), straight);
        let s = barrier(&[("barrier", "bus_trap")]);
        assert_eq!(east(&s, Mode::CAR), round);
        assert_eq!(east(&s, Mode::BUS), straight);
        assert_eq!(east(&barrier(&[("barrier", "gate")]), Mode::CAR), straight);
        assert_eq!(
            east(&barrier(&[("barrier", "gate"), ("locked", "yes")]), Mode::CAR),
            round
        );
        assert_eq!(
            east(&barrier(&[("barrier", "bollard"), ("motor_vehicle", "yes")]), Mode::CAR),
            straight
        );
        let s = barrier(&[("barrier", "height_restrictor"), ("maxheight", "2.1")]);
        assert_eq!(east(&s, Mode::CAR), straight);
        assert_eq!(east(&s, Mode::VAN), round);
        assert_eq!(east(&barrier(&[("barrier", "fence")]), Mode::FOOT), round);
        assert_eq!(
            east(&barrier(&[("barrier", "gate"), ("access", "private")]), Mode::CAR),
            straight
        );
        assert_eq!(
            east(&barrier(&[("barrier", "kerb"), ("kerb", "lowered")]), Mode::CAR),
            straight
        );
        assert_eq!(
            east(&barrier(&[("barrier", "kerb"), ("kerb", "raised")]), Mode::CAR),
            round
        );
        // a car reaches the bollard, and turns back there
        let s = barrier(&[("barrier", "bollard")]);
        let g = Graph::build(&s, Mode::CAR);
        assert_eq!(go(&g, (1, 1, 11), (2, 11, 16)), Some(vec![1, 2]));
        let (a, b) = (g.arc(2, 11, 16).unwrap(), g.arc(2, 16, 21).unwrap());
        assert_eq!(g.refusal(a, b), Some(Refusal::Barrier(16)));
        assert_eq!(g.refusal(a, g.arc(2, 16, 11).unwrap()), None);
    }

    fn at(when: &str) -> Option<NaiveDateTime> {
        NaiveDateTime::parse_from_str(when, "%Y-%m-%dT%H:%M").ok()
    }

    fn east_at(s: &Store, mode: Mode, when: &str) -> Option<Vec<Id>> {
        go(&Graph::build_at(s, mode, at(when)), (1, 1, 11), (6, 21, 31))
    }

    // (19 December 2026 is a Saturday; the 21st a Monday)
    const MONDAY_8: &str = "2026-12-21T08:00";
    const MONDAY_NOON: &str = "2026-12-21T12:00";
    const SATURDAY_8: &str = "2026-12-19T08:00";

    #[test]
    fn access_and_one_way_roads_change_with_the_time() {
        let (round, straight) = (Some(vec![1, 3, 5, 6]), Some(vec![1, 2, 6]));
        let s = detour(&[("motor_vehicle:conditional", "no @ (Mo-Fr 07:00-09:30)")]);
        assert_eq!(east_at(&s, Mode::CAR, MONDAY_8), round);
        assert_eq!(east_at(&s, Mode::CAR, MONDAY_NOON), straight);
        assert_eq!(east_at(&s, Mode::CAR, SATURDAY_8), straight);
        // with no time, no condition with a time holds
        assert_eq!(
            go(&Graph::build_at(&s, Mode::CAR, None), (1, 1, 11), (6, 21, 31)),
            straight
        );
        // a bus gate in the peak, buses through
        let s = detour(&[
            ("motor_vehicle:conditional", "no @ (Mo-Fr 07:00-09:30)"),
            ("bus:conditional", "yes @ (Mo-Fr 07:00-09:30)"),
        ]);
        assert_eq!(east_at(&s, Mode::BUS, MONDAY_8), straight);
        // a one-way street in the mornings only, and one whose direction is reversed in the afternoon
        let s = detour(&[("oneway:conditional", "-1 @ (Mo-Fr 07:00-10:00)")]);
        assert_eq!(east_at(&s, Mode::CAR, MONDAY_8), round);
        assert_eq!(east_at(&s, Mode::CAR, MONDAY_NOON), straight);
        let s = detour(&[
            ("oneway", "reversible"),
            ("oneway:conditional", "yes @ (06:00-11:00); -1 @ (11:00-20:00)"),
        ]);
        assert_eq!(east_at(&s, Mode::CAR, MONDAY_8), straight);
        assert_eq!(east_at(&s, Mode::CAR, MONDAY_NOON), round);
        // a lorry ban at night and a weight limit in the day
        let s = detour(&[("hgv:conditional", "no @ (22:00-07:00)")]);
        assert_eq!(east_at(&s, Mode::LORRY, "2026-12-21T23:00"), round);
        assert_eq!(east_at(&s, Mode::LORRY, MONDAY_NOON), straight);
        let s = detour(&[("maxweight:conditional", "7.5 @ (Mo-Sa 08:00-18:00)")]);
        assert_eq!(east_at(&s, Mode::LORRY, MONDAY_NOON), round);
        assert_eq!(east_at(&s, Mode::LORRY, "2026-12-20T12:00"), straight);
        // and access by the lorry's weight
        let s = detour(&[("motor_vehicle:conditional", "no @ (weight>7.5)")]);
        assert_eq!(east_at(&s, Mode::LORRY, MONDAY_NOON), round);
        assert_eq!(east_at(&s, Mode::CAR, MONDAY_NOON), straight);
    }

    #[test]
    fn speed_limits_change_with_the_time() {
        let s = detour(&[("maxspeed", "30"), ("maxspeed:conditional", "10 @ (Mo-Fr 08:00-09:00)")]);
        let seconds = |when| {
            let g = Graph::build_at(&s, Mode::CAR, at(when));
            g.arcs[g.arc(2, 11, 21).unwrap()].seconds
        };
        assert!((seconds(MONDAY_8) / seconds(MONDAY_NOON) - 3.0).abs() < 0.01);
    }

    #[test]
    fn turn_restrictions_change_with_the_time() {
        let mut s = detour(&[]);
        restriction(
            &mut s,
            100,
            "",
            1,
            via_node(11),
            2,
            &[("restriction:conditional", "no_straight_on @ (Mo-Fr 07:00-10:00)")],
        );
        s.set_relation(100, {
            let mut r = s.relation(100).unwrap().clone();
            r.tags.retain(|(k, v)| !(k == "restriction" && v.is_empty()));
            r
        });
        let route = |when| go(&Graph::build_at(&s, Mode::CAR, at(when)), (1, 1, 11), (6, 21, 31));
        assert_eq!(route(MONDAY_8), Some(vec![1, 3, 5, 6]));
        assert_eq!(route(MONDAY_NOON), Some(vec![1, 2, 6]));
        // a plain restriction lifted at times, and one for buses only at times
        let mut s = detour(&[]);
        restriction(
            &mut s,
            100,
            "no_straight_on",
            1,
            via_node(11),
            2,
            &[("restriction:conditional", "none @ (Sa,Su)")],
        );
        let route = |mode, when| go(&Graph::build_at(&s, mode, at(when)), (1, 1, 11), (6, 21, 31));
        assert_eq!(route(Mode::CAR, MONDAY_8), Some(vec![1, 3, 5, 6]));
        assert_eq!(route(Mode::CAR, SATURDAY_8), Some(vec![1, 2, 6]));
        let mut s = detour(&[]);
        restriction(
            &mut s,
            100,
            "no_straight_on",
            1,
            via_node(11),
            2,
            &[("restriction:bus:conditional", "none @ (Mo-Fr 07:00-10:00)")],
        );
        let route = |mode, when| go(&Graph::build_at(&s, mode, at(when)), (1, 1, 11), (6, 21, 31));
        assert_eq!(route(Mode::BUS, MONDAY_8), Some(vec![1, 2, 6]));
        assert_eq!(route(Mode::BUS, MONDAY_NOON), Some(vec![1, 3, 5, 6]));
        // the legacy day_on/day_off/hour_on/hour_off, read as a condition at a time and ignored without one
        let mut s = detour(&[]);
        restriction(
            &mut s,
            100,
            "no_straight_on",
            1,
            via_node(11),
            2,
            &[
                ("day_on", "Monday"),
                ("day_off", "Friday"),
                ("hour_on", "07:30"),
                ("hour_off", "09:30"),
            ],
        );
        let legacy = |when| go(&Graph::build_at(&s, Mode::CAR, at(when)), (1, 1, 11), (6, 21, 31));
        assert_eq!(legacy(MONDAY_8), Some(vec![1, 3, 5, 6]));
        assert_eq!(legacy(MONDAY_NOON), Some(vec![1, 2, 6]));
        assert_eq!(legacy(SATURDAY_8), Some(vec![1, 2, 6]));
        assert_eq!(
            go(&Graph::build_at(&s, Mode::CAR, None), (1, 1, 11), (6, 21, 31)),
            Some(vec![1, 3, 5, 6])
        );
        assert_eq!(route(Mode::CAR, MONDAY_8), Some(vec![1, 3, 5, 6]));
    }

    #[test]
    fn gates_open_at_their_times() {
        let mut s = detour(&[]);
        way(&mut s, 2, &[11, 16, 21], &[]);
        s.set_node(
            16,
            Node {
                lon: 0.00135,
                lat: 0.0009,
                tags: tags(&[
                    ("barrier", "gate"),
                    ("access", "no"),
                    ("access:conditional", "yes @ (07:00-19:00)"),
                ]),
            },
        );
        assert_eq!(east_at(&s, Mode::CAR, MONDAY_NOON), Some(vec![1, 2, 6]));
        assert_eq!(east_at(&s, Mode::CAR, "2026-12-21T22:00"), Some(vec![1, 3, 5, 6]));
    }
}
