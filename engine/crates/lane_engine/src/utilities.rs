//! Power and telecom networks (wiki: Power networks, Key:power, Key:telecom): their lines, as the wires they are, and the
//! colours their lines, sites and supports share. What stands on them is in [`crate::supports`].
//!
//! - **Overhead lines** (`power=line`, `minor_line`): a wire for each of their `cables=*` (else three for each of their
//!   `circuits=*`; one where neither is tagged), as far apart as lines of that voltage hold them, thicker for bundles
//!   (`wires=double`). A busbar's are bars, a bay's stand closer.
//! - **Cables** (`power=cable`, `communication=line`, `telecom=line`): one line, dashed underground, dotted under water.
//! - **Colours**: power by its highest voltage, in the bands Open Infrastructure Map draws; telecom by what carries it
//!   (`telecom:medium=*`).

use crate::markings::{Fill, Marking, Pattern};
use crate::paint::Stroke;
use crate::store::{Id, Tags};
use crate::surfaces::{AreaLook, Texture};
use crate::tags::profile::Dash;
use crate::tags::tag;

type Colour = [u8; 4];

/// Power with no voltage tagged
const UNKNOWN: Colour = [150, 152, 166, 255];
/// A site of the power network with no voltage tagged
pub(crate) const POWER: Colour = [214, 158, 30, 255];
pub(crate) const TELECOM: Colour = [20, 150, 166, 255];
/// direct current
const DIRECT: Colour = [122, 74, 232, 255];
/// each band's lowest voltage, and its colour
const BANDS: [(f64, Colour); 7] = [
    (550_000.0, [0, 193, 207, 255]),
    (310_000.0, [190, 84, 188, 255]),
    (220_000.0, [214, 54, 54, 255]),
    (132_000.0, [214, 112, 12, 255]),
    (52_000.0, [196, 172, 24, 255]),
    (25_000.0, [80, 180, 84, 255]),
    (10_000.0, [96, 154, 206, 255]),
];

/// How a network's wires are seen: a pixel width, whatever the zoom, as a real wire is too thin to see
const WIRE_PX: f64 = 1.3;
/// one line for wires nobody has counted
const LINE_PX: f64 = 2.0;
/// the most wires drawn of a line
const MOST_WIRES: usize = 24;

/// Which network a feature is part of
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Network {
    Power,
    Telecom,
}

/// The networks the Layers pane hides, with iD's power features and its other features
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct Hidden {
    pub power: bool,
    pub telecom: bool,
}

impl Hidden {
    /// Whether a feature is hidden (never one new since the last upload, as iD never hides those)
    pub fn hides(self, tags: &Tags, id: Id) -> bool {
        id >= 0
            && match network(tags) {
                Some(Network::Power) => self.power,
                Some(Network::Telecom) => self.telecom,
                None => false,
            }
    }
}

/// A tag's value where it says there is something
pub(crate) fn set<'a>(tags: &'a Tags, key: &str) -> Option<&'a str> {
    tag(tags, key).filter(|v| !v.is_empty() && *v != "no")
}

/// The network a feature is part of, by its own tags
pub fn network(tags: &Tags) -> Option<Network> {
    if set(tags, "power").is_some() || set(tags, "construction:power").is_some() {
        Some(Network::Power)
    } else if set(tags, "telecom").is_some()
        || set(tags, "communication").is_some()
        || set(tags, "construction:telecom").is_some()
    {
        Some(Network::Telecom)
    } else {
        None
    }
}

/// A number of metres, or none for anything else
pub(crate) fn metres(tags: &Tags, key: &str) -> Option<f64> {
    crate::features::metres(tags, key).filter(|m| *m > 0.0)
}

/// Every voltage in a list, highest first
pub(crate) fn voltages(tags: &Tags) -> Vec<f64> {
    let keys = ["voltage", "voltage:primary", "voltage:secondary", "voltage:tertiary"];
    let mut out: Vec<f64> = keys
        .iter()
        .filter_map(|k| tag(tags, k))
        .flat_map(|v| v.split([';', '/', '-']))
        .filter_map(|v| v.trim().parse().ok())
        .filter(|v| *v > 0.0)
        .collect();
    out.sort_by(|a, b| b.total_cmp(a));
    out.dedup();
    out
}

fn is_direct(tags: &Tags) -> bool {
    tag(tags, "frequency").is_some_and(|f| f.split(';').all(|f| f.trim() == "0"))
}

/// Voltages in words, as people write them: `400 / 132 kV`, `230 V`
pub(crate) fn volts_in_words(volts: &[f64]) -> String {
    let (high, low): (Vec<f64>, Vec<f64>) = volts.iter().partition(|v| **v >= 1000.0);
    let join = |v: Vec<f64>| v.iter().map(f64::to_string).collect::<Vec<_>>().join(" / ");
    let mut parts = vec![];
    if !high.is_empty() {
        // (to a tenth of a kilovolt)
        parts.push(join(high.iter().map(|v| (v / 100.0).round() / 10.0).collect()) + " kV");
    }
    if !low.is_empty() {
        parts.push(join(low) + " V");
    }
    parts.join(" / ")
}

/// A power feature's colour by its highest voltage, or none where no voltage is tagged
pub(crate) fn voltage_colour(tags: &Tags) -> Option<Colour> {
    let highest = *voltages(tags).first()?;
    if is_direct(tags) {
        return Some(DIRECT);
    }
    Some(BANDS.iter().find(|(from, _)| highest >= *from).map_or(UNKNOWN, |b| b.1))
}

fn medium_colour(tags: &Tags) -> Colour {
    match tag(tags, "telecom:medium") {
        Some("fibre" | "fiber") => [240, 120, 40, 255],
        Some("copper") => [198, 124, 78, 255],
        Some("coaxial") => [128, 132, 210, 255],
        _ => TELECOM,
    }
}

/// How a way of a network runs
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Run {
    /// wires in the air
    Overhead,
    /// a line, bay or busbar in a substation: closer together
    Site,
    /// one cable, laid along the ground or held over it
    Cable,
    Buried,
    Sunk,
}

/// What kind of line a way is, and which network's; whether it is still being built
fn run(tags: &Tags) -> Option<(Network, Run, bool)> {
    let built = tag(tags, "power") == Some("construction");
    let power = if built {
        tag(tags, "construction")
    } else {
        set(tags, "power").or_else(|| set(tags, "construction:power"))
    };
    let building = built || (set(tags, "power").is_none() && set(tags, "construction:power").is_some());
    let location = tag(tags, "location");
    let sunk = location == Some("underwater") || tag(tags, "submarine") == Some("yes");
    let laid = |buried: bool| match location {
        _ if sunk => Run::Sunk,
        Some("overhead" | "overground" | "outdoor" | "indoor" | "surface" | "roof") => Run::Cable,
        Some("underground") => Run::Buried,
        _ if buried => Run::Buried,
        _ => Run::Cable,
    };
    match power {
        Some("line" | "minor_line") => {
            let run = match tag(tags, "line") {
                Some("busbar" | "bay" | "substation") => Run::Site,
                _ => Run::Overhead,
            };
            return Some((Network::Power, run, building));
        }
        Some("cable") => return Some((Network::Power, laid(true), building)),
        _ => {}
    }
    let telecom = tag(tags, "telecom") == Some("line") || tag(tags, "communication") == Some("line");
    let building = !telecom && tag(tags, "construction:telecom") == Some("line");
    (telecom || building).then(|| (Network::Telecom, laid(false), building))
}

/// Whether a way is a line or cable of a network
pub fn is_wire(tags: &Tags) -> bool {
    run(tags).is_some()
}

/// Whether a way's wires are in the air, so poles and towers hold them
pub(crate) fn is_overhead(tags: &Tags) -> bool {
    matches!(run(tags), Some((_, Run::Overhead | Run::Site | Run::Cable, _)))
}

/// A line's or its support's colour
pub(crate) fn colour(tags: &Tags) -> Colour {
    match network(tags) {
        Some(Network::Telecom) => medium_colour(tags),
        _ => voltage_colour(tags).unwrap_or(UNKNOWN),
    }
}

/// How many wires a line has, or none where nobody has counted them
fn wires(tags: &Tags) -> Option<usize> {
    let sum = |key: &str| -> Option<usize> {
        let n = tag(tags, key)?
            .split(';')
            .filter_map(|v| v.trim().parse::<usize>().ok())
            .fold(0, usize::saturating_add);
        (n > 0).then_some(n)
    };
    // (direct current has two poles, not three phases)
    let phases = if is_direct(tags) { 2 } else { 3 };
    sum("cables")
        .or_else(|| sum("circuits").map(|n| n.saturating_mul(phases)))
        .map(|n| n.min(MOST_WIRES))
}

/// How far the outermost wires are from the middle of an overhead line, in metres, by its voltage
fn half_width(tags: &Tags, run: Run) -> f64 {
    let highest = voltages(tags).first().copied();
    let half = match highest {
        _ if run == Run::Cable => 0.3,
        Some(v) if v < 1000.0 => 0.5,
        Some(v) if v < 50_000.0 => 1.0,
        Some(v) if v < 100_000.0 => 2.6,
        Some(v) if v < 200_000.0 => 4.0,
        Some(v) if v < 310_000.0 => 6.5,
        Some(v) if v < 550_000.0 => 9.0,
        Some(_) => 13.0,
        None if tag(tags, "power") == Some("line") => 4.0,
        None => 0.9,
    };
    if run == Run::Site { half * 0.6 } else { half }
}

/// Where the wires of a line are across it, in metres right of its way, for its supports to hold them there: a circuit
/// each side of the towers, a single one over them
pub(crate) fn wires_across(tags: &Tags) -> Vec<f64> {
    let Some((_, run @ (Run::Overhead | Run::Site), _)) = run(tags) else {
        return vec![0.0];
    };
    let n = wires(tags).unwrap_or(if run == Run::Site { 3 } else { 1 });
    let half = half_width(tags, run);
    let even = |from: f64, to: f64, n: usize| -> Vec<f64> {
        (0..n)
            .map(|k| {
                if n == 1 {
                    to
                } else {
                    from + (to - from) * k as f64 / (n - 1) as f64
                }
            })
            .collect()
    };
    match n {
        1 => vec![0.0],
        n if n < 4 || n % 2 == 1 => even(-half, half, n),
        n => {
            let side = even(half * 0.4, half, n / 2);
            side.iter().rev().map(|w| -w).chain(side.iter().copied()).collect()
        }
    }
}

/// How far a support's arms reach for a line, counted or not, in metres
pub(crate) fn reach(tags: &Tags) -> f64 {
    match run(tags) {
        Some((_, run, _)) => half_width(tags, run),
        None => 0.5,
    }
}

/// A line or cable, ready to mesh
pub fn wire(tags: &Tags, points: Vec<(f64, f64)>) -> Option<Marking> {
    let (_, run, building) = run(tags)?;
    if points.len() < 2 {
        return None;
    }
    let mut colour = colour(tags);
    if tag(tags, "disused") == Some("yes") || tag(tags, "abandoned") == Some("yes") {
        colour[3] = 120;
    }
    let bundle = match tag(tags, "wires") {
        None | Some("single" | "1") => 1.0,
        Some("double" | "2") => 1.4,
        Some("triple" | "3") => 1.7,
        Some(_) => 2.0,
    };
    let across = wires_across(tags);
    let bar = tag(tags, "line") == Some("busbar") && tag(tags, "busbar") != Some("flexible");
    let (mark, gap) = match run {
        _ if building => (12.0, 8.0),
        Run::Buried => (8.0, 5.0),
        Run::Sunk => (2.0, 4.0),
        _ => (0.0, 0.0),
    };
    let stroke = |offset: f64| {
        let dash = if bar {
            Dash {
                width: 0.6,
                mark: 0.0,
                gap: 0.0,
            }
        } else if across.len() > 1 {
            Dash::px(WIRE_PX * bundle, mark, gap)
        } else {
            Dash::px(LINE_PX, mark, gap)
        };
        (Stroke { offset, dash, colour }, Pattern::Line)
    };
    // (a faint band under the wires of one line, so lines side by side read as what they are)
    let wide = across.last().map_or(0.0, |w| 2.0 * w);
    let [r, g, b, a] = colour;
    Some(Marking {
        points,
        area: false,
        lines: across.iter().map(|w| stroke(*w)).collect(),
        fill: Fill::None,
        hatch: (0.0, 0.0, 0.0),
        colour: [r, g, b, a / 6],
        ground: None,
        arrows: vec![],
        words: vec![],
        detail_only: false,
        band: wide,
        under: false,
        holes: vec![],
        faces: None,
        texture: Texture::Paint,
        parts: vec![],
        round: false,
    })
}

/// What is written along a line: its voltages, or what a telecom line is made of
pub(crate) fn line_words(tags: &Tags) -> Option<String> {
    let (network, _, _) = run(tags)?;
    match network {
        Network::Power => {
            let volts = voltages(tags);
            let direct = if is_direct(tags) { " DC" } else { "" };
            (!volts.is_empty()).then(|| volts_in_words(&volts) + direct)
        }
        Network::Telecom => match tag(tags, "telecom:medium") {
            Some("fibre" | "fiber") => Some("fibre".to_owned()),
            Some(m @ ("copper" | "coaxial")) => Some(m.to_owned()),
            _ => None,
        },
    }
}

/// The colour round a site or building of a network, by its voltage: a substation, a power station, an exchange
pub(crate) fn edge(tags: &Tags) -> Option<Colour> {
    let sites = [
        "substation",
        "plant",
        "generator",
        "switchgear",
        "converter",
        "compensator",
        "transformer",
        "inverter",
        "storage",
        "battery",
    ];
    if set(tags, "power").is_some_and(|v| sites.contains(&v)) {
        return Some(voltage_colour(tags).unwrap_or(POWER));
    }
    let site = [
        "exchange",
        "data_center",
        "data_centre",
        "cable_landing_station",
        "connection_point",
        "service_device",
        "remote_terminal",
        "cross-connect",
    ];
    set(tags, "telecom").filter(|v| site.contains(v)).map(|_| TELECOM)
}

/// A site's ground: see-through, in its network's colour, with a line in its voltage's round it
pub(crate) fn ground(tags: &Tags) -> Option<AreaLook> {
    let line = edge(tags)?;
    let fill = match set(tags, "power") {
        // (gravel)
        Some("substation") => [158, 156, 160, 97],
        // (large, with everything in it mapped over it)
        Some("plant") => [214, 178, 92, 36],
        Some("generator") => [214, 178, 92, 77],
        Some(_) => [126, 130, 142, 140],
        None => [20, 150, 166, 56],
    };
    Some(AreaLook {
        fill,
        line,
        line_px: 2.0,
    })
}

/// Whether an area is a substation's switchgear, mapped as a whole (wiki: Tag:power=switchgear)
pub fn is_switchgear(tags: &Tags) -> bool {
    tag(tags, "power") == Some("switchgear") && set(tags, "building").is_none()
}

/// Switchgear's busbars and bays, as a grid over its ground
pub fn switchgear(tags: &Tags, points: Vec<(f64, f64)>) -> Marking {
    let [r, g, b, _] = voltage_colour(tags).unwrap_or(POWER);
    Marking {
        points,
        area: true,
        lines: vec![],
        fill: Fill::Grid,
        hatch: (0.15, 4.0, 0.0),
        colour: [r, g, b, 150],
        ground: None,
        arrows: vec![],
        words: vec![],
        detail_only: true,
        band: 0.0,
        under: true,
        holes: vec![],
        faces: None,
        texture: Texture::Paint,
        parts: vec![],
        round: false,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tags(pairs: &[(&str, &str)]) -> Tags {
        pairs.iter().map(|(k, v)| ((*k).to_owned(), (*v).to_owned())).collect()
    }

    fn drawn(pairs: &[(&str, &str)]) -> Marking {
        wire(&tags(pairs), vec![(0.0, 0.0), (0.001, 0.0)]).unwrap()
    }

    #[test]
    fn a_line_has_the_wires_it_is_tagged_with() {
        let six = drawn(&[("power", "line"), ("voltage", "400000"), ("cables", "6")]);
        let at: Vec<f64> = six.lines.iter().map(|(s, _)| s.offset).collect();
        assert_eq!(at.len(), 6);
        // three each side, the outermost where the arms end
        assert_eq!(at.iter().filter(|w| **w > 0.0).count(), 3);
        assert!((at[5] - 9.0).abs() < 1e-9 && (at[0] + 9.0).abs() < 1e-9);
        assert!((six.band - 18.0).abs() < 1e-9);
        // three phases to a circuit, two poles to a direct current one
        assert_eq!(wires_across(&tags(&[("power", "line"), ("circuits", "2")])).len(), 6);
        let direct = [("power", "line"), ("circuits", "1"), ("frequency", "0")];
        assert_eq!(wires_across(&tags(&direct)).len(), 2);
        // one line where nobody has counted them
        assert_eq!(drawn(&[("power", "minor_line")]).lines.len(), 1);
        assert_eq!(
            drawn(&[("power", "line"), ("cables", "9000000")]).lines.len(),
            MOST_WIRES
        );
    }

    #[test]
    fn colours_go_by_the_highest_voltage() {
        let c = |v: &str| voltage_colour(&tags(&[("power", "line"), ("voltage", v)]));
        assert_eq!(c("132000;400000"), c("400000"));
        assert_ne!(c("132000"), c("400000"));
        assert_eq!(c("medium"), None);
        assert_eq!(volts_in_words(&[400_000.0, 132_000.0]), "400 / 132 kV");
        assert_eq!(volts_in_words(&[6600.0, 230.0]), "6.6 kV / 230 V");
    }

    #[test]
    fn buried_cables_are_dashed() {
        let dash = |pairs: &[(&str, &str)]| drawn(pairs).lines[0].0.dash;
        assert!(dash(&[("power", "cable")]).gap != 0.0);
        assert!(dash(&[("power", "cable"), ("location", "overhead")]).gap == 0.0);
        assert!(dash(&[("communication", "line"), ("submarine", "yes")]).gap != 0.0);
        assert!(dash(&[("telecom", "line")]).gap == 0.0);
        assert!(dash(&[("construction:power", "line")]).gap != 0.0);
        assert!(!is_wire(&tags(&[("power", "tower")])));
    }

    #[test]
    fn networks_are_hidden_with_their_switch() {
        let hidden = Hidden {
            power: true,
            telecom: false,
        };
        assert!(hidden.hides(&tags(&[("power", "pole")]), 1));
        assert!(!hidden.hides(&tags(&[("power", "pole")]), -1));
        assert!(!hidden.hides(&tags(&[("telecom", "line")]), 1));
        assert!(!hidden.hides(&tags(&[("highway", "residential")]), 1));
    }
}
