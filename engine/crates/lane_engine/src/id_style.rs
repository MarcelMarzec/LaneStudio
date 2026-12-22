//! iD's look for its own map (plan phase 7): which features iD draws as areas, the classes it gives each one's paths
//! (`svgTagClasses`), and the colours and widths its style sheets give those paths.
//!
//! Nothing here is Lane Studio's own: the page hands the engine iD's style rules as the browser loaded them
//! ([`MapStyle::parse`]) and iD's area keys from its presets ([`AreaKeys::parse`]), so a change to iD's CSS or presets
//! reaches the GPU's map with no copy to keep in step. The rules are matched as the browser would: by the classes iD
//! gives a path, the `:not()` filters, the area fill setting (`.fill-partial`, `.fill-full`, `.fill-wireframe`), then
//! `!important`, specificity and order.

use std::cell::RefCell;
use std::collections::{HashMap, HashSet};

use crate::store::Tags;
use crate::tags::tag;

/// iD's area fill setting (Map Data, W)
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub enum FillMode {
    Wireframe,
    Partial,
    Full,
}

impl FillMode {
    fn class(self) -> &'static str {
        match self {
            FillMode::Wireframe => "fill-wireframe",
            FillMode::Partial => "fill-partial",
            FillMode::Full => "fill-full",
        }
    }
}

/* ---------- which features are areas: iD's osmTagSuggestingArea and isArea ---------- */

/// iD's area keys (`presetManager.areaKeys()`): for each key, the values that are not areas. A closed way with one
/// of these keys and any other value is an area.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct AreaKeys {
    keys: HashMap<String, HashSet<String>>,
}

/// Values iD treats as areas although their key is usually a line's, or not as areas although their key is an
/// area's (`osmAreaKeysExceptions` in modules/osm/tags.ts): true for an area, false for not
const AREA_EXCEPTIONS: &[(&str, &str, bool)] = &[
    ("aerialway", "station", true),
    ("highway", "elevator", true),
    ("highway", "rest_area", true),
    ("highway", "services", true),
    ("public_transport", "platform", true),
    ("railway", "platform", true),
    ("railway", "roundhouse", true),
    ("railway", "station", true),
    ("railway", "traverser", true),
    ("railway", "turntable", true),
    ("railway", "wash", true),
    ("railway", "ventilation_shaft", true),
    ("waterway", "dam", true),
    ("amenity", "bicycle_parking", true),
    ("emergency", "yes", false),
    ("emergency", "no", false),
    ("emergency", "private", false),
    ("emergency", "designated", false),
    ("emergency", "destination", false),
    ("emergency", "official", false),
];

/// iD's lifecycle prefixes (`osmLifecyclePrefixes`), in its order
pub const LIFECYCLE: &[&str] = &[
    "proposed",
    "planned",
    "construction",
    "disused",
    "abandoned",
    "was",
    "dismantled",
    "razed",
    "demolished",
    "destroyed",
    "removed",
    "intermittent",
];

/// A key without its lifecycle prefix (`osmRemoveLifecyclePrefix`): `disused:amenity` is `amenity`
fn without_lifecycle(key: &str) -> &str {
    match key.split_once(':') {
        Some((prefix, rest)) if LIFECYCLE.contains(&prefix) => rest,
        _ => key,
    }
}

impl AreaKeys {
    /// Reads iD's area keys, a line per key: the key, then the values that are not areas, separated by tabs
    pub fn parse(text: &str) -> AreaKeys {
        let mut keys = HashMap::new();
        for line in text.lines().filter(|l| !l.is_empty()) {
            let mut parts = line.split('\t');
            let Some(key) = parts.next() else { continue };
            keys.insert(
                key.to_owned(),
                parts.filter(|v| !v.is_empty()).map(str::to_owned).collect(),
            );
        }
        AreaKeys { keys }
    }

    /// Whether these tags make a closed way an area (`osmTagSuggestingArea`)
    pub fn suggest_area(&self, tags: &Tags) -> bool {
        match tag(tags, "area") {
            Some("yes") => return true,
            Some("no") => return false,
            _ => {}
        }
        for (real_key, value) in tags {
            let key = without_lifecycle(real_key);
            let exception = AREA_EXCEPTIONS
                .iter()
                .find(|(k, v, _)| *k == key && *v == value)
                .map(|(_, _, area)| *area);
            if exception == Some(false) {
                continue;
            }
            if self.keys.get(key).is_some_and(|not_areas| !not_areas.contains(value)) {
                return true;
            }
            if exception == Some(true) {
                return true;
            }
        }
        false
    }

    /// Whether iD draws a way as an area (`osmWay.isArea`): `area=yes`, or closed with tags suggesting an area
    pub fn is_area_way(&self, tags: &Tags, closed: bool) -> bool {
        if tag(tags, "area") == Some("yes") {
            return true;
        }
        closed && self.suggest_area(tags)
    }
}

/// Keys iD doesn't count as interesting (`osmIsInterestingTag`): a multipolygon's member way with only these is
/// drawn as the relation's edge
pub fn is_interesting_key(key: &str) -> bool {
    const DULL: &[&str] = &[
        "attribution",
        "created_by",
        "import_uuid",
        "lat",
        "latitude",
        "lon",
        "longitude",
        "source",
        "source_ref",
        "odbl",
        "odbl:note",
    ];
    const DULL_PREFIXES: &[&str] = &[
        "source:",
        "source_ref:",
        "at_bev:",
        "geobase:",
        "hcpaogis:",
        "KSJ2:",
        "mvdgis:",
        "nvdb:",
        "nysgissam:",
        "tiger:",
    ];
    const DULL_SUFFIXES: &[&str] = &[":identifier", ":ref", ":ref_id", ":id"];
    !(DULL.contains(&key)
        || DULL_PREFIXES.iter().any(|p| key.starts_with(p))
        || DULL_SUFFIXES.iter().any(|s| key.ends_with(s)))
}

/// Whether a feature has any interesting tag (`hasInterestingTags`)
pub fn has_interesting_tags(tags: &Tags) -> bool {
    tags.iter().any(|(k, _)| is_interesting_key(k))
}

/* ---------- iD's feature filters: rendererFeatures ---------- */

/// iD's feature filter rules (`rendererFeatures` keys), in its order: an area's [`feature_rules`] has bit `k` set
/// when it matches rule `k`; the page sends the rules iD hides as the same bits
pub const FEATURE_RULES: [&str; 17] = [
    "address_points",
    "points",
    "traffic_roads",
    "service_roads",
    "paths",
    "buildings",
    "building_parts",
    "indoor",
    "landuse",
    "boundaries",
    "water",
    "rail",
    "pistes",
    "aerialways",
    "power",
    "past_future",
    "others",
];

const TRAFFIC_ROADS: &[&str] = &[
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
    "residential",
    "unclassified",
    "living_street",
    "busway",
];
const SERVICE_ROADS: &[&str] = &["service", "road", "track"];
const FILTER_PATHS: &[&str] = &[
    "path",
    "footway",
    "cycleway",
    "bridleway",
    "steps",
    "ladder",
    "pedestrian",
];
/// `osmLanduseTags`' amenity values (its landuse, leisure and natural keys count with any value)
const LANDUSE_AMENITIES: &[&str] = &[
    "bicycle_parking",
    "college",
    "grave_yard",
    "hospital",
    "marketplace",
    "motorcycle_parking",
    "parking",
    "place_of_worship",
    "prison",
    "school",
    "university",
];

/// The feature filter rules an area matches (`features.getMatches` for geometry `area`), as bits in
/// [`FEATURE_RULES`] order; `others` only when no other rule matches
pub fn feature_rules(tags: &Tags) -> u32 {
    rules_for(tags, Geometry::Area)
}

/// The feature filter rules a point matches (`features.getMatches` for geometry `point`): `address_points` or
/// `points`, and any other rule its tags match (a point always matches one, so never `others`)
pub fn point_feature_rules(tags: &Tags) -> u32 {
    let own = rules_for(tags, Geometry::Point) & !(1 << 16);
    own | if is_address_point(tags) { 1 } else { 2 }
}

/// Whether iD draws a point as an address (`isAddressPoint`): its only primary keys are `addr:*`
pub fn is_address_point(tags: &Tags) -> bool {
    const NON_PRIMARY: &[&str] = &[
        "building:flats",
        "check_date",
        "fixme",
        "layer",
        "level",
        "note",
        "start_date",
        "ele",
    ];
    // (`/^(ref|survey|note|([^:]+:|old_|alt_)addr):/`)
    let non_primary_prefix = |k: &str| {
        ["ref:", "survey:", "note:", "old_addr:", "alt_addr:"]
            .iter()
            .any(|p| k.starts_with(p))
            || k.split_once(':').is_some_and(|(_, rest)| rest.starts_with("addr:"))
    };
    let mut keys = tags
        .iter()
        .map(|(k, _)| k.as_str())
        .filter(|k| is_interesting_key(k) && !NON_PRIMARY.contains(k) && !non_primary_prefix(k))
        .peekable();
    keys.peek().is_some() && keys.all(|k| k.starts_with("addr:"))
}

/// The geometry a feature filter rule is matched for
#[derive(Clone, Copy, PartialEq, Eq)]
enum Geometry {
    Point,
    Line,
    Area,
}

/// The feature filter rules a line matches (`features.getMatches` for geometry `line`); a line matching none that
/// belongs only to boundary relations takes theirs (`boundary_member`), as iD means it to. (iD's own map does so only
/// when it happened to read the relation before the way, so it sometimes shows such a way while it hides boundaries,
/// as it does at first; `npm run golden` shows boundaries on both sides)
pub fn line_feature_rules(tags: &Tags, boundary_member: bool) -> u32 {
    let bits = rules_for(tags, Geometry::Line);
    if bits == 1 << 16 && boundary_member {
        1 << 9
    } else {
        bits
    }
}

fn rules_for(tags: &Tags, geometry: Geometry) -> u32 {
    let line = geometry == Geometry::Line;
    let get = |k: &str| tag(tags, k);
    let is = |k: &str, v: &str| get(k) == Some(v);
    let highway = get("highway").unwrap_or("");
    let road = TRAFFIC_ROADS.contains(&highway) || SERVICE_ROADS.contains(&highway) || FILTER_PATHS.contains(&highway);
    let buildings = get("building").is_some_and(|b| b != "no" && !LIFECYCLE.contains(&b))
        || ["multi-storey", "sheds", "carports", "garage_boxes"]
            .iter()
            .any(|v| is("parking", v));
    let parts = get("building:part").is_some_and(|v| !v.is_empty());
    let indoor = get("indoor").is_some_and(|v| v != "no") || get("indoormark").is_some_and(|v| v != "no");
    let water = get("waterway").is_some()
        || ["water", "coastline", "bay"].iter().any(|v| is("natural", v))
        || ["pond", "basin", "reservoir", "salt_pond"]
            .iter()
            .any(|v| is("landuse", v));
    let pistes = get("piste:type").is_some_and(|v| !v.is_empty());
    let landuse = geometry == Geometry::Area
        && (get("amenity").is_some_and(|a| LANDUSE_AMENITIES.contains(&a))
            || ["landuse", "leisure", "natural"]
                .iter()
                .any(|k| get(k).is_some_and(|v| !v.is_empty())))
        && !buildings
        && !parts
        && !indoor
        && !water
        && !pistes;
    let rail = (get("railway").is_some_and(|v| !v.is_empty()) || is("landuse", "railway"))
        && !road
        && !get("railway").is_some_and(|r| LIFECYCLE.contains(&r));
    let aerialways = get("aerialway").is_some_and(|a| !a.is_empty() && a != "yes" && a != "station");
    let power = get("power").is_some_and(|v| !v.is_empty());
    let past_future = !road
        && tags.iter().any(|(k, v)| {
            LIFECYCLE.contains(&v.as_str()) || k.split_once(':').is_some_and(|(p, _)| LIFECYCLE.contains(&p))
        });
    let matched = [
        false,
        false,
        TRAFFIC_ROADS.contains(&highway),
        SERVICE_ROADS.contains(&highway),
        FILTER_PATHS.contains(&highway),
        buildings,
        parts,
        indoor,
        landuse,
        line && get("boundary").is_some_and(|v| !v.is_empty())
            && !road
            && !["waterway", "railway", "landuse", "natural", "building", "power"]
                .iter()
                .any(|k| get(k).is_some_and(|v| !v.is_empty())),
        water,
        rail,
        pistes,
        aerialways,
        power,
        past_future,
    ];
    let bits = matched
        .iter()
        .enumerate()
        .filter(|(_, m)| **m)
        .fold(0, |b, (k, _)| b | 1 << k);
    if bits == 0 { 1 << 16 } else { bits }
}

/* ---------- the classes iD gives a feature's paths: svgTagClasses ---------- */

const PRIMARIES: &[&str] = &[
    "building",
    "highway",
    "railway",
    "waterway",
    "aeroway",
    "aerialway",
    "piste:type",
    "boundary",
    "power",
    "amenity",
    "natural",
    "landuse",
    "leisure",
    "military",
    "place",
    "man_made",
    "route",
    "attraction",
    "roller_coaster",
    "building:part",
    "indoor",
    "climbing",
    "cemetery",
    "playground",
];

const SECONDARIES: &[&str] = &[
    "oneway",
    "bridge",
    "tunnel",
    "ford",
    "barrier",
    "surface",
    "tracktype",
    "footway",
    "crossing",
    "service",
    "sport",
    "public_transport",
    "location",
    "parking",
    "golf",
    "type",
    "leisure",
    "man_made",
    "indoor",
    "construction",
    "proposed",
    "bicycle",
    "foot",
];

const PATH_HIGHWAYS: &[&str] = &[
    "path",
    "footway",
    "cycleway",
    "bridleway",
    "pedestrian",
    "corridor",
    "steps",
    "ladder",
];
const PAVED: &[&str] = &[
    "paved",
    "asphalt",
    "concrete",
    "chipseal",
    "concrete:lanes",
    "concrete:plates",
    "metal",
    "tiles",
];
const SEMIPAVED: &[&str] = &[
    "bricks",
    "cobblestone",
    "unhewn_cobblestone",
    "sett",
    "paving_stones",
    "grass_paver",
    "metal_grid",
    "fibre_reinforced_polymer_grate",
    "wood",
];

/// Tags that make a way one-way for iD's markers (`osmOneWayForwardTags`, `osmOneWayBackwardTags` and
/// `osmOneWayBiDirectionalTags` in modules/osm/tags.ts)
const ONEWAY_FORWARD: &[(&str, &[&str])] = &[
    (
        "aerialway",
        &[
            "chair_lift",
            "drag_lift",
            "j-bar",
            "magic_carpet",
            "mixed_lift",
            "platter",
            "rope_tow",
            "t-bar",
            "zip_line",
        ],
    ),
    ("conveying", &["forward"]),
    ("highway", &["motorway"]),
    ("junction", &["circular", "roundabout"]),
    ("man_made", &["goods_conveyor", "piste:halfpipe"]),
    ("oneway", &["yes"]),
    ("piste:type", &["downhill", "sled", "yes"]),
    (
        "seamark:type",
        &[
            "two-way_route",
            "recommended_traffic_lane",
            "separation_lane",
            "separation_roundabout",
        ],
    ),
    (
        "waterway",
        &[
            "canal",
            "ditch",
            "drain",
            "fish_pass",
            "flowline",
            "pressurised",
            "river",
            "spillway",
            "stream",
            "tidal_channel",
        ],
    ),
];
const ONEWAY_BACKWARD: &[(&str, &[&str])] = &[("conveying", &["backward"]), ("oneway", &["-1"])];
const ONEWAY_BOTH: &[(&str, &[&str])] = &[
    ("conveying", &["reversible"]),
    ("oneway", &["alternating", "reversible"]),
];

/// How iD marks a way one-way: whether it does, and if so whether against the way's direction, or both ways
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Oneway {
    pub backward: bool,
    pub both: bool,
}

/// iD's one-way markers for a way's tags (`osmWay.isOneWay`, `isOneWayBackwards`, `isBiDirectional`)
pub fn oneway_markers(tags: &Tags) -> Option<Oneway> {
    if tag(tags, "oneway") == Some("no") {
        return None;
    }
    let any = |dict: &[(&str, &[&str])]| {
        tags.iter()
            .any(|(k, v)| dict.iter().any(|(dk, values)| dk == k && values.contains(&v.as_str())))
    };
    let (backward, both) = (any(ONEWAY_BACKWARD), any(ONEWAY_BOTH));
    (backward || both || any(ONEWAY_FORWARD)).then_some(Oneway { backward, both })
}

/// Tags that make a way sided, and the marker iD draws along it (`osmSidednessTags` in modules/osm/tags.ts; an empty
/// marker is the key's own)
const SIDED: &[(&str, &str, &str)] = &[
    ("natural", "cliff", ""),
    ("natural", "coastline", "coastline"),
    ("barrier", "retaining_wall", ""),
    ("barrier", "kerb", ""),
    ("barrier", "guard_rail", "guard_rail"),
    ("barrier", "city_wall", ""),
    ("man_made", "embankment", "embankment-man_made"),
    ("man_made", "quay", ""),
    ("waterway", "weir", ""),
    ("cutting", "yes", "cutting"),
    ("cutting", "both", "cutting"),
    ("cutting", "left", "cutting-left"),
    ("cutting", "right", "cutting-right"),
    ("embankment", "yes", "embankment"),
    ("embankment", "dyke", "embankment"),
    ("embankment", "both", "embankment"),
    ("embankment", "left", "embankment-left"),
    ("embankment", "right", "embankment-right"),
];

/// The sided marker iD draws along a way (`osmWay.sidednessIdentifier`, none when `isSided` is false): the first
/// tag, lifecycle prefix aside, that makes it sided
pub fn sidedness(tags: &Tags) -> Option<&'static str> {
    if tag(tags, "two_sided") == Some("yes") {
        return None;
    }
    tags.iter().find_map(|(k, v)| {
        let key = without_lifecycle(k);
        SIDED
            .iter()
            .find(|(sk, sv, _)| *sk == key && sv == v)
            .map(|&(sk, _, marker)| if marker.is_empty() { sk } else { marker })
    })
}

/// The pattern iD fills an area with, by its tags (iD's `svgTagPattern`, `modules/svg/tag_pattern.ts`): the name of
/// one of iD's `ideditor-pattern-*` patterns, or none. Earlier keys and rules win; a building is never patterned.
pub fn tag_pattern(tags: &Tags) -> Option<&'static str> {
    // (key, value or "" for any, rules: (tag that must match, its value) or none, pattern), in iD's order
    type PatternRule = (
        &'static str,
        &'static str,
        Option<(&'static str, &'static str)>,
        &'static str,
    );
    const PATTERNS: &[PatternRule] = &[
        ("amenity", "grave_yard", None, "cemetery"),
        ("amenity", "fountain", None, "water_standing"),
        (
            "landuse",
            "cemetery",
            Some(("religion", "christian")),
            "cemetery_christian",
        ),
        (
            "landuse",
            "cemetery",
            Some(("religion", "buddhist")),
            "cemetery_buddhist",
        ),
        ("landuse", "cemetery", Some(("religion", "muslim")), "cemetery_muslim"),
        ("landuse", "cemetery", Some(("religion", "jewish")), "cemetery_jewish"),
        ("landuse", "cemetery", None, "cemetery"),
        ("landuse", "construction", None, "construction"),
        ("landuse", "farmland", None, "farmland"),
        ("landuse", "farmyard", None, "farmyard"),
        ("landuse", "flowerbed", None, "flowers"),
        (
            "landuse",
            "forest",
            Some(("leaf_type", "broadleaved")),
            "forest_broadleaved",
        ),
        (
            "landuse",
            "forest",
            Some(("leaf_type", "needleleaved")),
            "forest_needleleaved",
        ),
        ("landuse", "forest", Some(("leaf_type", "leafless")), "forest_leafless"),
        ("landuse", "forest", None, "forest"),
        ("landuse", "grave_yard", None, "cemetery"),
        ("landuse", "grass", None, "grass"),
        ("landuse", "landfill", None, "landfill"),
        ("landuse", "meadow", None, "meadow"),
        ("landuse", "military", None, "construction"),
        ("landuse", "orchard", None, "orchard"),
        ("landuse", "quarry", None, "quarry"),
        ("landuse", "vineyard", None, "vineyard"),
        ("leisure", "horse_riding", None, "farmyard"),
        ("natural", "beach", None, "beach"),
        ("natural", "grassland", None, "grass"),
        ("natural", "sand", None, "beach"),
        ("natural", "scrub", None, "scrub"),
        ("natural", "water", Some(("water", "pond")), "pond"),
        ("natural", "water", Some(("water", "reservoir")), "water_standing"),
        ("natural", "water", None, "waves"),
        ("natural", "wetland", Some(("wetland", "marsh")), "wetland_marsh"),
        ("natural", "wetland", Some(("wetland", "swamp")), "wetland_swamp"),
        ("natural", "wetland", Some(("wetland", "bog")), "wetland_bog"),
        ("natural", "wetland", Some(("wetland", "reedbed")), "wetland_reedbed"),
        ("natural", "wetland", None, "wetland"),
        (
            "natural",
            "wood",
            Some(("leaf_type", "broadleaved")),
            "forest_broadleaved",
        ),
        (
            "natural",
            "wood",
            Some(("leaf_type", "needleleaved")),
            "forest_needleleaved",
        ),
        ("natural", "wood", Some(("leaf_type", "leafless")), "forest_leafless"),
        ("natural", "wood", None, "forest"),
        ("golf", "green", None, "golf_green"),
        ("golf", "tee", None, "grass"),
        ("golf", "fairway", None, "grass"),
        ("golf", "rough", None, "scrub"),
        ("surface", "grass", None, "grass"),
        ("surface", "sand", None, "beach"),
    ];
    if tag(tags, "building").is_some_and(|b| b != "no") {
        return None;
    }
    // iD goes key by key: the first key tagged with a value in its table decides (a value it lacks, none)
    for &(k, value, rule, pattern) in PATTERNS {
        if tag(tags, k) != Some(value) {
            continue;
        }
        if rule.is_none_or(|(rk, rv)| tag(tags, rk) == Some(rv)) {
            return Some(pattern);
        }
    }
    None
}

/// What Lane Studio's Layers pane hides of iD's map beyond iD's own feature filters: land use (`landuse=*`, car
/// parks kept) and natural features (`natural=*`), as iD's primary tag class names them; things gone (demolished,
/// removed, razed, destroyed, dismantled, `was:`) unless shown; indoor features off the level picked; and with "hide
/// iD's own drawing" what the lane layer draws itself (its roads' lines and vertices, the areas it fills, the nodes it
/// draws as what they are)
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct MapHide {
    pub landuse: bool,
    pub natural: bool,
    pub originals: bool,
    /// things gone hidden (the default: the Layers pane's Gone features, or the Past and future view, show them)
    pub gone: bool,
    /// the level picked in the level picker: indoor features on no other level are drawn
    pub level: Option<f64>,
}

impl Default for MapHide {
    fn default() -> Self {
        Self {
            landuse: false,
            natural: false,
            originals: false,
            gone: true,
            level: None,
        }
    }
}

impl MapHide {
    /// Whether a feature read as `keys` is hidden (never one drawn since the last upload: iD shows those whatever)
    pub fn hides(&self, keys: &HideKeys) -> bool {
        (self.landuse && keys.landuse)
            || (self.natural && keys.natural)
            || (self.gone && keys.gone)
            || self
                .level
                .is_some_and(|level| keys.levels.as_ref().is_some_and(|l| !on_level(l, level)))
    }
}

/// The Map features page's primary keys: a feature with one of these, not prefixed, is there (a `was:` tag on it is
/// its history, not the feature)
const LIVE_KEYS: &[&str] = &[
    "aerialway",
    "aeroway",
    "amenity",
    "barrier",
    "boundary",
    "building",
    "craft",
    "emergency",
    "geological",
    "healthcare",
    "highway",
    "historic",
    "landuse",
    "leisure",
    "man_made",
    "military",
    "natural",
    "office",
    "place",
    "power",
    "public_transport",
    "railway",
    "route",
    "shop",
    "telecom",
    "tourism",
    "water",
    "waterway",
    "building:part",
    "indoor",
    "piste:type",
    "entrance",
    "door",
];

/// The lifecycle prefixes of things no longer there (Lifecycle prefix page); `abandoned:` and `ruins:` are still on
/// the ground and drawn
pub const GONE_PREFIXES: &[&str] = &["demolished", "removed", "razed", "destroyed", "dismantled", "was"];

/// What [`MapHide`] reads of a feature's tags, worked out when it is read
#[derive(Clone, Debug, Default, PartialEq)]
pub struct HideKeys {
    /// its primary tag class is land use, or natural
    pub landuse: bool,
    pub natural: bool,
    /// it is gone: a gone prefix (`demolished:building=yes`) or value (`railway=razed`), and nothing there now
    pub gone: bool,
    /// an indoor feature's levels (`level`, `repeat_on`), as ranges: none for features on every level
    pub levels: Option<Vec<(f64, f64)>>,
}

impl HideKeys {
    /// Reads a feature's tags; a new feature (negative id) is never hidden, as iD's filters never hide one
    pub fn of(tags: &Tags, id: crate::Id) -> Self {
        if id < 0 {
            return Self::default();
        }
        let primary = PRIMARIES
            .iter()
            .find(|k| tag(tags, k).is_some_and(|v| !v.is_empty() && v != "no"));
        Self {
            landuse: primary == Some(&"landuse"),
            natural: primary == Some(&"natural"),
            gone: is_gone(tags),
            levels: indoor_levels(tags),
        }
    }
}

/// Whether a feature is gone: tagged only with gone prefixes or values, nothing there now
pub fn is_gone(tags: &Tags) -> bool {
    let mut gone = false;
    for (k, v) in tags {
        if let Some((prefix, rest)) = k.split_once(':') {
            if GONE_PREFIXES.contains(&prefix) && LIVE_KEYS.contains(&rest) {
                gone = true;
            }
            continue;
        }
        if LIVE_KEYS.contains(&k.as_str()) && v != "no" {
            if GONE_PREFIXES.contains(&v.as_str()) {
                gone = true;
            } else {
                return false;
            }
        }
    }
    gone
}

/// A `level` or `repeat_on` value as ranges (`0;1`, `-2-32`, `-2;-1;0;0.5;1-11;13`); none when a part can't be read
pub fn parse_levels(value: &str) -> Option<Vec<(f64, f64)>> {
    let mut out = vec![];
    for part in value.split(';').map(str::trim).filter(|p| !p.is_empty()) {
        if let Ok(n) = part.parse::<f64>() {
            out.push((n, n));
            continue;
        }
        // a range: the hyphen after the first number (whose own sign may be a hyphen too)
        let cut = part.char_indices().skip(1).find(|&(_, c)| c == '-').map(|(i, _)| i)?;
        let a = part[..cut].trim().parse::<f64>().ok()?;
        let b = part[cut + 1..].trim().parse::<f64>().ok()?;
        out.push((a.min(b), a.max(b)));
    }
    (!out.is_empty()).then_some(out)
}

/// An indoor feature's levels (rooms, areas, corridors, walls, levels, doors and entrances with `level` or
/// `repeat_on`); none for any other feature, or levels that can't be read, which are drawn on every level
pub fn indoor_levels(tags: &Tags) -> Option<Vec<(f64, f64)>> {
    let indoor = ["indoor", "door", "entrance"]
        .iter()
        .any(|k| tag(tags, k).is_some_and(|v| v != "no"));
    if !indoor {
        return None;
    }
    let mut levels = vec![];
    for key in ["level", "repeat_on"] {
        if let Some(v) = tag(tags, key) {
            levels.extend(parse_levels(v)?);
        }
    }
    (!levels.is_empty()).then_some(levels)
}

/// Whether levels include one
pub fn on_level(levels: &[(f64, f64)], level: f64) -> bool {
    levels.iter().any(|&(a, b)| level >= a - 1e-6 && level <= b + 1e-6)
}

/// The `tag-…` classes iD gives a feature's paths (`svgTagClasses().getClassesString`), in its order
pub fn tag_classes(tags: &Tags) -> Vec<String> {
    let mut classes: Vec<String> = vec![];
    let (mut primary, mut status): (Option<String>, Option<String>) = (None, None);
    let set = |k: &str| tag(tags, k).filter(|v| !v.is_empty() && *v != "no");

    // at most one primary classification tag
    for key in PRIMARIES {
        let Some(value) = set(key) else { continue };
        let k = key.replacen(':', "_", 1);
        primary = Some(k.clone());
        if LIFECYCLE.contains(&value) {
            status = Some(value.to_owned());
            classes.push(format!("tag-{k}"));
        } else {
            classes.push(format!("tag-{k}"));
            classes.push(format!("tag-{k}-{value}"));
        }
        break;
    }
    if primary.is_none() {
        'prefixes: for prefix in LIFECYCLE {
            for key in PRIMARIES {
                if set(&format!("{prefix}:{key}")).is_some() {
                    status = Some((*prefix).to_owned());
                    break 'prefixes;
                }
            }
        }
    }
    // at most one status tag, only if it relates to the primary tag
    if status.is_none() {
        for key in LIFECYCLE {
            let Some(value) = set(key) else { continue };
            if value == "yes" || primary.as_deref() == Some(value) {
                status = Some((*key).to_owned());
            } else if primary.is_none() && PRIMARIES.contains(&value) {
                status = Some((*key).to_owned());
                primary = Some(value.to_owned());
                classes.push(format!("tag-{value}"));
            }
            if status.is_some() {
                break;
            }
        }
    }
    if let Some(s) = &status {
        classes.push("tag-status".to_owned());
        classes.push(format!("tag-status-{s}"));
    }
    for key in SECONDARIES {
        let Some(value) = set(key) else { continue };
        if primary.as_deref() == Some(*key) {
            continue;
        }
        classes.push(format!("tag-{key}"));
        classes.push(format!("tag-{key}-{value}"));
    }
    // highways and aeroways by surface
    let highway = tag(tags, "highway");
    let primary = primary.as_deref();
    if (primary == Some("highway") && !highway.is_some_and(|h| PATH_HIGHWAYS.contains(&h)))
        || primary == Some("aeroway")
    {
        if highway != Some("track") {
            let mut surface = "paved";
            for (k, v) in tags {
                if k == "surface" {
                    surface = if PAVED.contains(&v.as_str()) {
                        "paved"
                    } else {
                        "unpaved"
                    };
                } else if k == "tracktype" {
                    surface = if v == "grade1" { "paved" } else { "unpaved" };
                }
                if k == "surface" && SEMIPAVED.contains(&v.as_str()) {
                    surface = "semipaved";
                }
            }
            classes.push(format!("tag-{surface}"));
        } else if !matches!(
            tag(tags, "tracktype"),
            Some("grade1" | "grade2" | "grade3" | "grade4" | "grade5")
        ) {
            classes.push("tag-ungraded".to_owned());
        }
    }
    let wikidata = [
        "wikidata",
        "flag:wikidata",
        "brand:wikidata",
        "network:wikidata",
        "operator:wikidata",
    ];
    if wikidata.iter().any(|k| tag(tags, k).is_some_and(|v| !v.is_empty())) {
        classes.push("tag-wikidata".to_owned());
    }
    // (classes with characters a class can't hold are left out, as iD does)
    classes.retain(|c| {
        c.bytes()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-' || b == b'_')
    });
    classes
}

/* ---------- iD's style rules ---------- */

/// A colour as four bytes: red, green, blue and alpha (not premultiplied)
pub type Rgba = [u8; 4];

/// One part of a selector: the classes an element must have and those it must not
#[derive(Clone, Debug, Default, PartialEq)]
struct Compound {
    element: Option<String>,
    classes: Vec<String>,
    not: Vec<String>,
}

#[derive(Clone, Debug, PartialEq)]
enum Value {
    Colour(Rgba),
    None,
    Number(f32),
    Dashes(Vec<f32>),
    Hidden,
    Cap(Cap),
}

#[derive(Clone, Debug, PartialEq)]
struct Declaration {
    property: &'static str,
    value: Value,
    important: bool,
}

#[derive(Clone, Debug, PartialEq)]
struct Rule {
    /// the path's own part
    target: Compound,
    /// the fill setting it needs, if any
    mode: Option<FillMode>,
    /// whether it needs iD's low zoom (`.low-zoom`, below zoom 17 to 18.5 by latitude), or not (`svg:not(.low-zoom)`)
    low: Option<bool>,
    /// how specific it is: classes (with `:not()`'s) and elements, as CSS counts them
    specificity: (u32, u32),
    declarations: Vec<Declaration>,
}

/// What iD's styles give one path
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct PathStyle {
    pub fill: Option<Rgba>,
    pub stroke: Option<Rgba>,
    /// in CSS pixels
    pub stroke_width: f32,
    /// mark and gap in CSS pixels, or none for a whole line
    pub dash: Option<(f32, f32)>,
    /// `display: none`
    pub hidden: bool,
    /// `stroke-linecap`
    pub cap: Cap,
    /// `fill-opacity` and `stroke-opacity` alone (in [`Self::fill`] and [`Self::stroke`] already): what is left of a
    /// fill or stroke iD sets to a pattern
    pub fill_opacity: f32,
    pub stroke_opacity: f32,
}

/// How a stroke's ends are drawn (`stroke-linecap`; SVG's default is butt)
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum Cap {
    #[default]
    Butt,
    Round,
    Square,
}

/// iD's style rules for paths on the map, as the page loaded them
#[derive(Debug, Default)]
pub struct MapStyle {
    rules: Vec<Rule>,
    resolved: RefCell<HashMap<(String, FillMode, bool), PathStyle>>,
}

/// Classes on an element above the path that are always there while the map is drawn (iD's container, Lane
/// Studio's, iD's OSM layer, iD's modes); a rule needing any other is not for the map as the engine draws it
const ALWAYS_ABOVE: &[&str] = &[
    "ideditor",
    "lane-studio",
    "surface",
    // (Lane Studio's: its lane layer shown; only [`crate::map_lines`]' `lanes-drawn` variant matches its rules)
    "lanes-visible",
    "layer-osm",
    "mode-browse",
    "mode-select",
    "mode-select-data",
    "mode-select-error",
    "mode-select-note",
];

const PROPERTIES: &[&str] = &[
    "fill",
    "stroke",
    "stroke-width",
    "stroke-dasharray",
    "fill-opacity",
    "stroke-opacity",
    "display",
    "stroke-linecap",
];

/// How a declaration ranks in the cascade: `!important`, then specificity (classes, elements), then order
type Precedence = (bool, (u32, u32), usize);

impl MapStyle {
    /// Reads style rules (CSS text: iD's style sheets, or the rules the page found in them). Rules for anything
    /// but a `path`, and rules that need a class the map doesn't have (`.low-zoom`, a preset icon's), are left out.
    pub fn parse(css: &str) -> MapStyle {
        let mut rules = vec![];
        let css = strip_comments(css);
        // (a block inside a block, @media, is read as its rules)
        for block in css.split('}') {
            let Some((selectors, body)) = block.rsplit_once('{') else {
                continue;
            };
            let selectors = selectors.rsplit('{').next().unwrap_or(selectors);
            let declarations = parse_declarations(body);
            if declarations.is_empty() {
                continue;
            }
            for selector in split_top(selectors, ',') {
                if let Some((target, mode, low, specificity)) = parse_selector(selector.trim()) {
                    rules.push(Rule {
                        target,
                        mode,
                        low,
                        specificity,
                        declarations: declarations.clone(),
                    });
                }
            }
        }
        MapStyle {
            rules,
            resolved: RefCell::default(),
        }
    }

    /// How many rules apply to the map's paths
    pub fn rule_count(&self) -> usize {
        self.rules.len()
    }

    /// The style of a path with these classes, under a fill setting
    pub fn resolve(&self, classes: &[&str], mode: FillMode) -> PathStyle {
        self.resolve_at(classes, mode, false)
    }

    /// The style of a path with these classes, under a fill setting, at iD's low zoom or not
    pub fn resolve_at(&self, classes: &[&str], mode: FillMode, low: bool) -> PathStyle {
        let key = (classes.join(" "), mode, low);
        if let Some(style) = self.resolved.borrow().get(&key) {
            return *style;
        }
        let has = |c: &str| classes.contains(&c);
        // the winner for each property: (important, specificity, order)
        let mut won: HashMap<&'static str, (Precedence, &Value)> = HashMap::new();
        for (order, rule) in self.rules.iter().enumerate() {
            if rule.mode.is_some_and(|m| m != mode) || rule.low.is_some_and(|l| l != low) {
                continue;
            }
            let t = &rule.target;
            if t.element.as_deref().is_some_and(|e| e != "path")
                || !t.classes.iter().all(|c| has(c))
                || t.not.iter().any(|c| has(c))
            {
                continue;
            }
            for d in &rule.declarations {
                let rank = (d.important, rule.specificity, order);
                if won.get(d.property).is_none_or(|(r, _)| rank >= *r) {
                    won.insert(d.property, (rank, &d.value));
                }
            }
        }
        let colour = |p: &str| match won.get(p).map(|(_, v)| *v) {
            Some(Value::Colour(c)) => Some(*c),
            _ => None,
        };
        let number = |p: &str| match won.get(p).map(|(_, v)| *v) {
            Some(Value::Number(n)) => Some(*n),
            _ => None,
        };
        let fade = |c: Option<Rgba>, opacity: Option<f32>| {
            c.map(|mut c| {
                c[3] = (f32::from(c[3]) * opacity.unwrap_or(1.0).clamp(0.0, 1.0)).round() as u8;
                c
            })
            .filter(|c| c[3] > 0)
        };
        let dash = match won.get("stroke-dasharray").map(|(_, v)| *v) {
            Some(Value::Dashes(d)) if d.len() >= 2 && d.iter().any(|&x| x > 0.0) => Some((d[0], d[1])),
            Some(Value::Dashes(d)) if d.len() == 1 && d[0] > 0.0 => Some((d[0], d[0])),
            _ => None,
        };
        let style = PathStyle {
            // (SVG's default fill is black, but iD gives every path on the map a fill or none)
            fill: fade(colour("fill"), number("fill-opacity")),
            stroke: fade(colour("stroke"), number("stroke-opacity")),
            stroke_width: number("stroke-width").unwrap_or(1.0).max(0.0),
            dash,
            hidden: matches!(won.get("display").map(|(_, v)| *v), Some(Value::Hidden)),
            cap: match won.get("stroke-linecap").map(|(_, v)| *v) {
                Some(Value::Cap(c)) => *c,
                _ => Cap::Butt,
            },
            fill_opacity: number("fill-opacity").unwrap_or(1.0).clamp(0.0, 1.0),
            stroke_opacity: number("stroke-opacity").unwrap_or(1.0).clamp(0.0, 1.0),
        };
        self.resolved.borrow_mut().insert(key, style);
        style
    }
}

fn strip_comments(css: &str) -> String {
    let mut out = String::with_capacity(css.len());
    let mut rest = css;
    while let Some(start) = rest.find("/*") {
        out.push_str(&rest[..start]);
        rest = rest[start + 2..]
            .find("*/")
            .map_or("", |end| &rest[start + 2 + end + 2..]);
    }
    out.push_str(rest);
    out
}

/// Splits at a character outside brackets
fn split_top(text: &str, at: char) -> Vec<&str> {
    let (mut depth, mut start, mut parts) = (0i32, 0, vec![]);
    for (i, c) in text.char_indices() {
        match c {
            '(' => depth += 1,
            ')' => depth -= 1,
            c if c == at && depth == 0 => {
                parts.push(&text[start..i]);
                start = i + c.len_utf8();
            }
            _ => {}
        }
    }
    parts.push(&text[start..]);
    parts
}

/// A selector's path part, the fill setting and low zoom it needs and its specificity; none for a rule not for the
/// map's paths
/// A parsed selector: its target, the fill mode and low-zoom state it needs, and its specificity.
type Selector = (Compound, Option<FillMode>, Option<bool>, (u32, u32));

fn parse_selector(selector: &str) -> Option<Selector> {
    let parts: Vec<&str> = selector
        .split(|c: char| c.is_whitespace() || c == '>')
        .filter(|p| !p.is_empty())
        .collect();
    let (last, above) = parts.split_last()?;
    let target = parse_compound(last)?;
    if target.element.as_deref() != Some("path") {
        return None;
    }
    let mut mode = None;
    let mut low = None;
    let mut specificity = (0, 0);
    let mut count = |c: &Compound| {
        specificity.0 += (c.classes.len() + c.not.len()) as u32;
        specificity.1 += u32::from(c.element.is_some());
    };
    count(&target);
    for part in above {
        let c = parse_compound(part)?;
        count(&c);
        if c.element.as_deref().is_some_and(|e| e != "svg") {
            return None;
        }
        // `svg:not(.low-zoom)`
        if c.not.iter().any(|n| n != "low-zoom") {
            return None;
        }
        if !c.not.is_empty() {
            low = Some(false);
        }
        for class in &c.classes {
            let fill = [FillMode::Wireframe, FillMode::Partial, FillMode::Full]
                .into_iter()
                .find(|m| m.class() == class);
            if let Some(m) = fill {
                mode = Some(m);
            } else if class == "low-zoom" {
                low = Some(true);
            } else if !ALWAYS_ABOVE.contains(&class.as_str()) {
                return None;
            }
        }
    }
    Some((target, mode, low, specificity))
}

/// One compound selector (`path.area.fill.tag-building:not(.tag-building-no)`), or none for one with parts the
/// map's paths can't match (ids, attributes, other pseudo-classes)
fn parse_compound(text: &str) -> Option<Compound> {
    let mut c = Compound::default();
    let mut rest = text;
    let name_end = rest.find(['.', ':']).unwrap_or(rest.len());
    if name_end > 0 {
        let name = &rest[..name_end];
        if !name.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-') {
            return None;
        }
        c.element = Some(name.to_owned());
        rest = &rest[name_end..];
    }
    while !rest.is_empty() {
        if let Some(r) = rest.strip_prefix(":not(") {
            let end = r.find(')')?;
            let inner = &r[..end];
            let class = inner.strip_prefix('.')?;
            if class.contains(['.', ':', '[']) {
                return None;
            }
            c.not.push(class.to_owned());
            rest = &r[end + 1..];
        } else {
            let r = rest.strip_prefix('.')?;
            let end = r.find(['.', ':']).unwrap_or(r.len());
            let class = &r[..end];
            if class.is_empty()
                || !class
                    .bytes()
                    .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
            {
                return None;
            }
            c.classes.push(class.to_owned());
            rest = &r[end..];
        }
    }
    Some(c)
}

fn parse_declarations(body: &str) -> Vec<Declaration> {
    let mut out = vec![];
    for d in split_top(body, ';') {
        let Some((property, value)) = d.split_once(':') else {
            continue;
        };
        let property = property.trim();
        let Some(&property) = PROPERTIES.iter().find(|p| **p == property) else {
            continue;
        };
        let mut value = value.trim();
        let important = value.ends_with("!important");
        if important {
            value = value.trim_end_matches("!important").trim();
        }
        let parsed = match property {
            "fill" | "stroke" => parse_colour(value),
            "stroke-width" | "fill-opacity" | "stroke-opacity" => parse_number(value).map(Value::Number),
            "stroke-dasharray" => {
                if value == "none" {
                    Some(Value::Dashes(vec![]))
                } else {
                    value
                        .split([',', ' '])
                        .filter(|p| !p.is_empty())
                        .map(parse_number)
                        .collect::<Option<Vec<f32>>>()
                        .map(Value::Dashes)
                }
            }
            "stroke-linecap" => match value {
                "round" => Some(Value::Cap(Cap::Round)),
                "square" => Some(Value::Cap(Cap::Square)),
                "butt" => Some(Value::Cap(Cap::Butt)),
                _ => None,
            },
            "display" => Some(if value == "none" {
                Value::Hidden
            } else {
                Value::Number(1.0)
            }),
            _ => None,
        };
        if let Some(value) = parsed {
            out.push(Declaration {
                property,
                value,
                important,
            });
        }
    }
    out
}

fn parse_number(text: &str) -> Option<f32> {
    text.trim().trim_end_matches("px").trim().parse().ok()
}

fn parse_colour(text: &str) -> Option<Value> {
    let text = text.trim().to_ascii_lowercase();
    match text.as_str() {
        "none" | "transparent" => return Some(Value::None),
        "white" => return Some(Value::Colour([255, 255, 255, 255])),
        "black" => return Some(Value::Colour([0, 0, 0, 255])),
        _ => {}
    }
    if let Some(hex) = text.strip_prefix('#') {
        let digit = |i: usize, n: usize| u8::from_str_radix(&hex[i..i + n], 16).ok();
        return match hex.len() {
            3 => Some(Value::Colour([
                digit(0, 1)? * 17,
                digit(1, 1)? * 17,
                digit(2, 1)? * 17,
                255,
            ])),
            6 => Some(Value::Colour([digit(0, 2)?, digit(2, 2)?, digit(4, 2)?, 255])),
            8 => Some(Value::Colour([digit(0, 2)?, digit(2, 2)?, digit(4, 2)?, digit(6, 2)?])),
            _ => None,
        };
    }
    let inner = text
        .strip_prefix("rgba(")
        .or_else(|| text.strip_prefix("rgb("))?
        .strip_suffix(')')?;
    let parts: Vec<f32> = inner
        .split([',', ' ', '/'])
        .filter(|p| !p.is_empty())
        .map(|p| p.trim().parse::<f32>().ok())
        .collect::<Option<_>>()?;
    if parts.len() < 3 {
        return None;
    }
    let byte = |v: f32| v.round().clamp(0.0, 255.0) as u8;
    let alpha = parts
        .get(3)
        .map_or(255, |a| (a * 255.0).round().clamp(0.0, 255.0) as u8);
    Some(Value::Colour([byte(parts[0]), byte(parts[1]), byte(parts[2]), alpha]))
}

#[cfg(test)]
pub(crate) fn id_css() -> String {
    // iD's style sheets for the map, as the browser loads them, and Lane Studio's after them
    [
        include_str!("../../../../css/20_map.css"),
        include_str!("../../../../css/25_areas.css"),
        include_str!("../../../../css/30_highways.css"),
        include_str!("../../../../css/35_aeroways.css"),
        include_str!("../../../../css/40_railways.css"),
        include_str!("../../../../css/45_waterways.css"),
        include_str!("../../../../css/50_misc.css"),
        include_str!("../../../../css/70_fills.css"),
        include_str!("../../../../css-lanes/20_lanes_layer.css"),
    ]
    .join("\n")
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tags(pairs: &[(&str, &str)]) -> Tags {
        pairs.iter().map(|(k, v)| ((*k).to_owned(), (*v).to_owned())).collect()
    }

    fn keys() -> AreaKeys {
        AreaKeys::parse("building\nlanduse\nnatural\tcoastline\ttree_row\nleisure\ttrack\n")
    }

    #[test]
    fn hides_land_use_and_nature_alone() {
        let hide = MapHide {
            landuse: true,
            gone: false,
            ..MapHide::default()
        };
        assert!(hide.hides(&HideKeys::of(&tags(&[("landuse", "residential")]), 1)));
        assert!(!hide.hides(&HideKeys::of(&tags(&[("natural", "wood")]), 1)));
        // (car parks are amenity=parking: kept; a new feature is never hidden)
        assert!(!hide.hides(&HideKeys::of(&tags(&[("amenity", "parking")]), 1)));
        assert!(!hide.hides(&HideKeys::of(&tags(&[("landuse", "grass")]), -1)));
        assert!(
            !MapHide {
                gone: false,
                ..MapHide::default()
            }
            .hides(&HideKeys::of(&tags(&[("landuse", "grass")]), 1))
        );
        let nature = MapHide {
            natural: true,
            gone: false,
            ..MapHide::default()
        };
        assert!(nature.hides(&HideKeys::of(&tags(&[("natural", "scrub")]), 1)));
        assert!(!nature.hides(&HideKeys::of(&tags(&[("landuse", "forest")]), 1)));
    }

    #[test]
    fn things_gone_as_the_lifecycle_page_tags_them() {
        assert!(is_gone(&tags(&[("demolished:building", "yes")])));
        assert!(is_gone(&tags(&[("was:shop", "bakery"), ("name", "Smith's")])));
        assert!(is_gone(&tags(&[("railway", "razed")])));
        assert!(is_gone(&tags(&[("removed:highway", "footway")])));
        // (still there: a former use on a building that stands, abandoned or ruined things)
        assert!(!is_gone(&tags(&[("building", "yes"), ("was:amenity", "pub")])));
        assert!(!is_gone(&tags(&[("shop", "cafe"), ("was:shop", "bakery")])));
        assert!(!is_gone(&tags(&[("abandoned:railway", "rail")])));
        assert!(!is_gone(&tags(&[("railway", "abandoned")])));
        assert!(!is_gone(&tags(&[("ruins:building", "yes")])));
        assert!(MapHide::default().hides(&HideKeys::of(&tags(&[("was:building", "yes")]), 1)));
    }

    #[test]
    fn levels_as_the_level_page_writes_them() {
        assert_eq!(parse_levels("0;1"), Some(vec![(0.0, 0.0), (1.0, 1.0)]));
        assert_eq!(parse_levels("-1;0"), Some(vec![(-1.0, -1.0), (0.0, 0.0)]));
        assert_eq!(parse_levels("-2-32"), Some(vec![(-2.0, 32.0)]));
        assert_eq!(
            parse_levels("-2;-1;0;0.5;1-11;13"),
            Some(vec![
                (-2.0, -2.0),
                (-1.0, -1.0),
                (0.0, 0.0),
                (0.5, 0.5),
                (1.0, 11.0),
                (13.0, 13.0)
            ])
        );
        assert_eq!(parse_levels("-2--1"), Some(vec![(-2.0, -1.0)]));
        assert_eq!(parse_levels("ground"), None);
        let room = tags(&[("indoor", "room"), ("level", "1-3")]);
        let levels = indoor_levels(&room).unwrap();
        assert!(on_level(&levels, 2.0) && !on_level(&levels, 0.0));
        // (repeat_on adds levels; a shop with a level isn't an indoor feature here, nor a room whose level can't be read)
        let repeated = tags(&[("indoor", "corridor"), ("level", "0"), ("repeat_on", "2;4")]);
        assert!(on_level(&indoor_levels(&repeated).unwrap(), 4.0));
        assert_eq!(indoor_levels(&tags(&[("shop", "books"), ("level", "1")])), None);
        assert_eq!(indoor_levels(&tags(&[("indoor", "room"), ("level", "G")])), None);
        let picked = MapHide {
            level: Some(0.0),
            ..MapHide::default()
        };
        assert!(picked.hides(&HideKeys::of(&room, 1)));
        assert!(!picked.hides(&HideKeys::of(&tags(&[("indoor", "room"), ("level", "0")]), 1)));
        assert!(!picked.hides(&HideKeys::of(&tags(&[("building", "yes")]), 1)));
    }

    #[test]
    fn areas_as_id_tells_them() {
        let k = keys();
        assert!(k.is_area_way(&tags(&[("building", "yes")]), true));
        assert!(!k.is_area_way(&tags(&[("building", "yes")]), false));
        assert!(!k.is_area_way(&tags(&[("natural", "coastline")]), true));
        assert!(k.is_area_way(&tags(&[("natural", "wood")]), true));
        assert!(!k.is_area_way(&tags(&[("building", "yes"), ("area", "no")]), true));
        assert!(k.is_area_way(&tags(&[("highway", "footway"), ("area", "yes")]), false));
        // (iD's exceptions, and a lifecycle prefix)
        assert!(k.is_area_way(&tags(&[("railway", "platform")]), true));
        assert!(!k.is_area_way(&tags(&[("highway", "residential")]), true));
        assert!(k.is_area_way(&tags(&[("disused:landuse", "quarry")]), true));
    }

    #[test]
    fn feature_rules_as_id_matches_them() {
        let bit = |name: &str| 1 << FEATURE_RULES.iter().position(|r| *r == name).unwrap();
        assert_eq!(feature_rules(&tags(&[("building", "yes")])), bit("buildings"));
        assert_eq!(
            feature_rules(&tags(&[("building", "construction")])),
            bit("past_future")
        );
        assert_eq!(feature_rules(&tags(&[("landuse", "grass")])), bit("landuse"));
        assert_eq!(feature_rules(&tags(&[("natural", "water")])), bit("water"));
        assert_eq!(
            feature_rules(&tags(&[("amenity", "parking"), ("parking", "multi-storey")])),
            bit("buildings")
        );
        assert_eq!(feature_rules(&tags(&[("amenity", "parking")])), bit("landuse"));
        assert_eq!(
            feature_rules(&tags(&[("highway", "pedestrian"), ("area", "yes")])),
            bit("paths")
        );
        assert_eq!(
            feature_rules(&tags(&[("landuse", "railway")])),
            bit("rail") | bit("landuse")
        );
        assert_eq!(feature_rules(&tags(&[("amenity", "fountain")])), bit("others"));
        assert_eq!(
            feature_rules(&tags(&[("building:part", "yes"), ("indoor", "room")])),
            bit("building_parts") | bit("indoor")
        );
    }

    #[test]
    fn classes_as_id_gives_them() {
        assert_eq!(
            tag_classes(&tags(&[("building", "house")])),
            ["tag-building", "tag-building-house"]
        );
        assert_eq!(
            tag_classes(&tags(&[("leisure", "pitch"), ("sport", "tennis")])),
            ["tag-leisure", "tag-leisure-pitch", "tag-sport", "tag-sport-tennis"]
        );
        assert_eq!(
            tag_classes(&tags(&[("landuse", "construction")])),
            ["tag-landuse", "tag-status", "tag-status-construction"]
        );
        assert_eq!(
            tag_classes(&tags(&[("highway", "pedestrian"), ("area", "yes")])),
            ["tag-highway", "tag-highway-pedestrian"]
        );
        assert_eq!(
            tag_classes(&tags(&[("aeroway", "apron"), ("surface", "grass")])),
            [
                "tag-aeroway",
                "tag-aeroway-apron",
                "tag-surface",
                "tag-surface-grass",
                "tag-unpaved"
            ]
        );
    }

    #[test]
    fn styles_from_ids_own_sheets() {
        let style = MapStyle::parse(&id_css());
        assert!(style.rule_count() > 200, "{} rules", style.rule_count());
        let wood = ["way", "area", "fill", "tag-natural", "tag-natural-wood"];
        let partial = style.resolve(&wood, FillMode::Partial);
        assert_eq!(partial.stroke, Some([140, 208, 95, 77]));
        assert_eq!(partial.stroke_width, 60.0);
        // (in partial fill, the fill itself is see-through)
        assert_eq!(partial.fill, None);
        let full = style.resolve(&wood, FillMode::Full);
        assert_eq!(full.fill, Some([140, 208, 95, 77]));
        assert_eq!(full.stroke_width, 0.0);
        let edge = style.resolve(
            &["way", "area", "stroke", "tag-natural", "tag-natural-wood"],
            FillMode::Partial,
        );
        assert_eq!(edge.stroke, Some([140, 208, 95, 255]));
        assert_eq!(edge.stroke_width, 1.0);
        // a building part's band is 40 px
        let part = style.resolve(&["way", "area", "fill", "tag-building_part"], FillMode::Partial);
        assert_eq!(part.stroke_width, 40.0);
        // the default grey edge, and a building's
        let plain = style.resolve(&["way", "area", "stroke"], FillMode::Partial);
        assert_eq!(plain.stroke, Some([170, 170, 170, 255]));
        let building = style.resolve(
            &["way", "area", "stroke", "tag-building", "tag-building-yes"],
            FillMode::Partial,
        );
        assert_eq!(building.stroke, Some([224, 110, 95, 255]));
        // wireframe: a thin, half-strength edge with no dashes, and no fill
        let wire = style.resolve(&["way", "area", "stroke", "tag-status"], FillMode::Wireframe);
        assert_eq!((wire.stroke_width, wire.dash), (1.0, None));
        assert!(style.resolve(&wood, FillMode::Wireframe).hidden);
        // a lifecycle status dashes the edge
        let planned = style.resolve(
            &["way", "area", "stroke", "tag-landuse", "tag-status"],
            FillMode::Partial,
        );
        assert_eq!(planned.dash, Some((7.0, 3.0)));
        // Lane Studio's own: places are not filled
        let place = style.resolve(
            &["way", "area", "fill", "tag-place", "tag-place-island"],
            FillMode::Partial,
        );
        assert_eq!((place.fill, place.stroke), (None, None));
    }

    #[test]
    fn colours_read() {
        assert_eq!(parse_colour("#fff"), Some(Value::Colour([255, 255, 255, 255])));
        assert_eq!(parse_colour("rgba(1, 2, 3, 0.5)"), Some(Value::Colour([1, 2, 3, 128])));
        assert_eq!(parse_colour("none"), Some(Value::None));
    }
}
