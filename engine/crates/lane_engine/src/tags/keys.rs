//! The key grammar. A key is split at its colons into the base key and its parts: side (`left`, `right`, `both`),
//! direction (`forward`, `backward`, `both_ways`), transport mode (Key:access's hierarchy), `lanes`, and suffixes
//! (`conditional`, `start`, `end`, `reason`). `parking:both:restriction:conditional` is `parking`, both sides,
//! `restriction`, at times. Parts the grammar doesn't know are kept in their place, so [`Key::to_key`] gives back the
//! key exactly.

use super::lanes::Direction;

/// Which side of the way a key is about (wiki: Street parking, Sidewalks, Key:cycleway)
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Side {
    Left,
    Right,
    /// both sides at once; a side's own key wins over it
    Both,
}

impl Side {
    pub fn as_str(self) -> &'static str {
        match self {
            Side::Left => "left",
            Side::Right => "right",
            Side::Both => "both",
        }
    }
}

/// The suffixes that change how a key's value is read rather than what it is about
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Suffix {
    /// `value @ condition; …` rules (wiki: Conditional restrictions)
    Conditional,
    /// the value at the way's start or end (`width:lanes:start`, `placement:end`)
    Start,
    End,
    /// why a restriction holds (`parking:left:restriction:reason`)
    Reason,
}

impl Suffix {
    pub fn as_str(self) -> &'static str {
        match self {
            Suffix::Conditional => "conditional",
            Suffix::Start => "start",
            Suffix::End => "end",
            Suffix::Reason => "reason",
        }
    }
}

/// One part of a key after its base
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Part {
    Side(Side),
    Direction(Direction),
    /// a transport mode from Key:access, as `hgv`, `bus` or `ski:nordic`
    Mode(String),
    /// `lanes`: the value has a slot per lane
    Lanes,
    Suffix(Suffix),
    /// anything else, kept as written: `ref` in `destination:ref`, `restriction` in `parking:both:restriction`
    Other(String),
}

/// A key read by the grammar
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Key {
    /// the first part, as `parking`, `maxspeed` or `turn`
    pub base: String,
    pub parts: Vec<Part>,
}

/// Transport modes in Key:access's hierarchy (land, by use, water and rail), read 16 December 2026
pub const MODES: &[&str] = &[
    // land, no vehicle
    "foot",
    "dog",
    "ski",
    "ice_skates",
    "inline_skates",
    "horse",
    "portage",
    // land, vehicles without a motor
    "vehicle",
    "bicycle",
    "electric_bicycle",
    "mtb",
    "cargo_bike",
    "kick_scooter",
    "carriage",
    "cycle_rickshaw",
    "hand_cart",
    "trailer",
    "caravan",
    // land, motor vehicles
    "motor_vehicle",
    "motorcycle",
    "moped",
    "speed_pedelec",
    "mofa",
    "small_electric_vehicle",
    "motorcar",
    "motorhome",
    "tourist_bus",
    "coach",
    "goods",
    "hgv",
    "hgv_articulated",
    "bdouble",
    "agricultural",
    "auto_rickshaw",
    "nev",
    "golf_cart",
    "microcar",
    "atv",
    "ohv",
    "snowmobile",
    // land, by use
    "psv",
    "bus",
    "taxi",
    "minibus",
    "share_taxi",
    "rideshare",
    "hov",
    "carpool",
    "car_sharing",
    "emergency",
    "hazmat",
    "school_bus",
    "disabled",
    // water
    "swimming",
    "boat",
    "motorboat",
    "sailboat",
    "canoe",
    "ship",
    "passenger",
    "cargo",
    "imdg",
    "isps",
    // rail
    "train",
    "subway",
    "tram",
];

/// Modes written with a colon of their own: `ski:nordic`, `hazmat:water` and the tunnel categories `hazmat:B`…
const SUB_MODES: &[(&str, &[&str])] = &[
    ("ski", &["nordic", "alpine", "telemark"]),
    ("hazmat", &["water", "A", "B", "C", "D", "E"]),
];

pub fn is_mode(token: &str) -> bool {
    MODES.contains(&token)
}

fn direction(token: &str) -> Option<Direction> {
    match token {
        "forward" => Some(Direction::Forward),
        "backward" => Some(Direction::Backward),
        "both_ways" => Some(Direction::BothWays),
        _ => None,
    }
}

impl Key {
    /// Reads a key by the grammar; never fails, since every part it doesn't know is kept as [`Part::Other`]
    pub fn parse(key: &str) -> Key {
        let mut tokens = key.split(':');
        let base = tokens.next().unwrap_or_default().to_owned();
        let tokens: Vec<&str> = tokens.collect();
        let mut parts = Vec::with_capacity(tokens.len());
        let mut i = 0;
        while i < tokens.len() {
            let token = tokens[i];
            let part = if let Some(d) = direction(token) {
                Part::Direction(d)
            } else {
                match token {
                    "left" => Part::Side(Side::Left),
                    "right" => Part::Side(Side::Right),
                    "both" => Part::Side(Side::Both),
                    "lanes" => Part::Lanes,
                    "conditional" => Part::Suffix(Suffix::Conditional),
                    "start" => Part::Suffix(Suffix::Start),
                    "end" => Part::Suffix(Suffix::End),
                    "reason" => Part::Suffix(Suffix::Reason),
                    _ if is_mode(token) => {
                        let sub = SUB_MODES
                            .iter()
                            .find(|(mode, _)| *mode == token)
                            .and_then(|(_, subs)| tokens.get(i + 1).filter(|next| subs.contains(next)));
                        match sub {
                            Some(sub) => {
                                i += 1;
                                Part::Mode(format!("{token}:{sub}"))
                            }
                            None => Part::Mode(token.to_owned()),
                        }
                    }
                    _ => Part::Other(token.to_owned()),
                }
            };
            parts.push(part);
            i += 1;
        }
        Key { base, parts }
    }

    /// The key as written
    pub fn to_key(&self) -> String {
        let mut key = self.base.clone();
        for part in &self.parts {
            key.push(':');
            key.push_str(match part {
                Part::Side(side) => side.as_str(),
                Part::Direction(d) => d.as_str(),
                Part::Mode(mode) | Part::Other(mode) => mode,
                Part::Lanes => "lanes",
                Part::Suffix(suffix) => suffix.as_str(),
            });
        }
        key
    }

    pub fn side(&self) -> Option<Side> {
        self.parts
            .iter()
            .find_map(|p| if let Part::Side(s) = p { Some(*s) } else { None })
    }

    pub fn direction(&self) -> Option<Direction> {
        self.parts
            .iter()
            .find_map(|p| if let Part::Direction(d) = p { Some(*d) } else { None })
    }

    /// The transport modes, as `hgv` in `maxweight:hgv`; the base key is one too in `hgv:conditional`
    pub fn modes(&self) -> Vec<&str> {
        let base = is_mode(&self.base).then_some(self.base.as_str());
        base.into_iter()
            .chain(
                self.parts
                    .iter()
                    .filter_map(|p| if let Part::Mode(m) = p { Some(m.as_str()) } else { None }),
            )
            .collect()
    }

    pub fn has_lanes(&self) -> bool {
        self.parts.contains(&Part::Lanes)
    }

    pub fn has(&self, suffix: Suffix) -> bool {
        self.parts.contains(&Part::Suffix(suffix))
    }

    pub fn is_conditional(&self) -> bool {
        self.has(Suffix::Conditional)
    }

    /// The parts that are neither side, direction, mode, lanes nor suffix, as `ref` in `destination:ref:lanes`
    pub fn others(&self) -> Vec<&str> {
        self.parts
            .iter()
            .filter_map(|p| if let Part::Other(o) = p { Some(o.as_str()) } else { None })
            .collect()
    }

    /// The same key for another side (`parking:both:restriction` for `left` is `parking:left:restriction`), or
    /// `None` when it has no side
    pub fn with_side(&self, side: Side) -> Option<Key> {
        let at = self.parts.iter().position(|p| matches!(p, Part::Side(_)))?;
        let mut key = self.clone();
        key.parts[at] = Part::Side(side);
        Some(key)
    }
}

// Keys that mention `lanes` but carry free text about them, not one value per lane (as `keys.ts`)
const IGNORED_PREFIXES: &[&str] = &[
    "source",
    "note",
    "fixme",
    "FIXME",
    "description",
    "check_date",
    "survey",
];

/// A per-lane key, as `keys.ts`'s `parseLaneTagKey` reads it
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct LaneTagKey {
    /// the key without its direction, as `maxspeed:lanes:conditional`
    pub id: String,
    /// the part before `:lanes`, as `destination:ref`
    pub base: String,
    pub direction: Option<Direction>,
    /// `:conditional` keys hold `value @ (condition)` rules, kept as tagged
    pub conditional: bool,
}

/// Splits a key like `turn:lanes:forward` into its lane key id and direction; `None` for keys that aren't per-lane
/// lists, the counts `lanes`, `lanes:forward` and `lanes:bus` among them
pub fn parse_lane_tag_key(key: &str) -> Option<LaneTagKey> {
    let tokens: Vec<&str> = key.split(':').collect();
    let i = tokens.iter().position(|t| *t == "lanes")?;
    if i == 0 || IGNORED_PREFIXES.contains(&tokens[0]) {
        return None;
    }
    let rest = &tokens[i + 1..];
    let directions: Vec<Direction> = rest.iter().filter_map(|t| direction(t)).collect();
    if directions.len() > 1 {
        return None;
    }
    let suffix: Vec<&str> = rest.iter().copied().filter(|t| direction(t).is_none()).collect();
    let base = tokens[..i].join(":");
    let mut id = vec![base.as_str(), "lanes"];
    id.extend(&suffix);
    Some(LaneTagKey {
        id: id.join(":"),
        conditional: suffix.contains(&"conditional"),
        base,
        direction: directions.first().copied(),
    })
}

/// The tag key for a lane key id and direction: (`turn:lanes`, forward) is `turn:lanes:forward`
pub fn lane_tag_key(id: &str, direction: Option<Direction>) -> String {
    let Some(direction) = direction else {
        return id.to_owned();
    };
    let mut tokens: Vec<&str> = id.split(':').collect();
    let at = tokens.iter().position(|t| *t == "lanes").map_or(0, |i| i + 1);
    tokens.insert(at, direction.as_str());
    tokens.join(":")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn keys_split_into_their_parts_and_back() {
        let key = Key::parse("parking:both:restriction:conditional");
        assert_eq!(key.base, "parking");
        assert_eq!(key.side(), Some(Side::Both));
        assert_eq!(key.others(), ["restriction"]);
        assert!(key.is_conditional());
        assert_eq!(key.to_key(), "parking:both:restriction:conditional");
        assert_eq!(
            key.with_side(Side::Left).unwrap().to_key(),
            "parking:left:restriction:conditional"
        );

        let key = Key::parse("maxweightrating:hgv:conditional");
        assert_eq!(key.modes(), ["hgv"]);
        let key = Key::parse("hgv:conditional");
        assert_eq!(key.modes(), ["hgv"]);
        let key = Key::parse("motor_vehicle:backward:conditional");
        assert_eq!(key.direction(), Some(Direction::Backward));
        let key = Key::parse("destination:ref:lanes:forward");
        assert!(key.has_lanes());
        assert_eq!(key.others(), ["ref"]);
        assert_eq!(key.direction(), Some(Direction::Forward));
        let key = Key::parse("access:hazmat:water");
        assert_eq!(key.modes(), ["hazmat:water"]);
    }

    #[test]
    fn unknown_parts_are_kept() {
        for key in [
            "fancy:new:thing",
            "name:cy",
            "cycleway:left:separation:right",
            "width:lanes:start",
            "a::b",
        ] {
            assert_eq!(Key::parse(key).to_key(), key);
        }
    }

    #[test]
    fn lane_tag_keys_read_as_keys_ts_does() {
        let k = parse_lane_tag_key("maxspeed:lanes:forward:conditional").unwrap();
        assert_eq!(
            (k.id.as_str(), k.direction, k.conditional),
            ("maxspeed:lanes:conditional", Some(Direction::Forward), true)
        );
        let k = parse_lane_tag_key("destination:ref:lanes:backward").unwrap();
        assert_eq!(
            (k.id.as_str(), k.base.as_str()),
            ("destination:ref:lanes", "destination:ref")
        );
        for key in [
            "lanes",
            "lanes:forward",
            "lanes:bus",
            "source:lanes",
            "note:lanes",
            "highway",
        ] {
            assert_eq!(parse_lane_tag_key(key), None, "{key}");
        }
        assert_eq!(
            lane_tag_key("maxspeed:lanes:conditional", Some(Direction::Backward)),
            "maxspeed:lanes:backward:conditional"
        );
        assert_eq!(lane_tag_key("turn:lanes", None), "turn:lanes");
    }
}
