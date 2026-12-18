//! Rail, water and platforms (plan step 5g), mapped as their own ways and drawn as street features
//! ([`crate::markings`]): a port of today's `geometry/railway.ts`, `water.ts` and the platforms of `rail_features.ts`.
//!
//! - Track (wiki: Key:railway, Key:gauge, Key:tracks, Key:electrified, Key:embedded): ballast, sleepers and rails at the
//!   track's gauge (`gauge` in mm, else the kind's usual: 1435 standard, 600 narrow gauge, 184 miniature), `tracks=n`
//!   side by side 1.9 m apart, a third rail (`electrified=rail`) or fourth (`4th_rail`) beside; tram track set in the
//!   road (`embedded`, trams unless `embedded=no`) has no ballast or sleepers and is drawn over the road. Out of use,
//!   being built and heritage lines as track; only a course left or planned (`abandoned`, `razed`, `proposed`) as the
//!   trackbed's dashed outline; a monorail as its beam. In a tunnel or under a roof: faded.
//! - Watercourses (wiki: Key:waterway): at their `width` (or `est_width`), else the kind's usual (a river 10 m, a stream
//!   1.5, a canal 12, a drain 2, a ditch 1); in a culvert or tunnel, or a pressurised pipe, as dashed walls; dry part of
//!   the year (`intermittent=yes`, `seasonal`) paler, with dashed banks. Weirs, dams, lock gates, sluice gates and
//!   waterfalls mapped as lines across the water as bands.
//! - Platforms (`railway=platform`, `public_transport=platform` as an area, or a line at its `width`, else 3 m): paved,
//!   with a yellow line along the edge.

use crate::markings::{Fill, Marking, Pattern};
use crate::paint::Stroke;
use crate::store::Tags;
use crate::tags::profile::Dash;
use crate::tags::{tag, units};

const TRACK_KINDS: [&str; 8] = [
    "rail",
    "light_rail",
    "subway",
    "tram",
    "narrow_gauge",
    "miniature",
    "funicular",
    "monorail",
];

const BALLAST: [u8; 4] = [150, 141, 126, 230];
const SLEEPER: [u8; 4] = [104, 82, 60, 255];
const RAIL: [u8; 4] = [196, 200, 206, 255];
const CONDUCTOR: [u8; 4] = [222, 196, 70, 255];
const BEAM: [u8; 4] = [175, 175, 170, 240];
const WATER: [u8; 4] = [84, 146, 214, 220];
const BANK: [u8; 4] = [60, 110, 170, 255];
const PLATFORM: [u8; 4] = [196, 190, 178, 235];
const PLATFORM_EDGE: [u8; 4] = [236, 200, 60, 255];

/// Whether a way is rail, water or a platform these functions draw
pub fn is_feature(tags: &Tags) -> bool {
    track(tags).is_some()
        || channel_width(tag(tags, "waterway").unwrap_or("")).is_some()
        || barrier(tag(tags, "waterway").unwrap_or("")).is_some()
        || is_platform(tags)
}

fn is_platform(tags: &Tags) -> bool {
    tag(tags, "railway") == Some("platform") || tag(tags, "public_transport") == Some("platform")
}

fn no(value: Option<&str>) -> bool {
    value.is_none_or(|v| v == "no")
}

/// In a tunnel or under a roof
fn covered(tags: &Tags) -> bool {
    !no(tag(tags, "tunnel")) || tag(tags, "covered") == Some("yes")
}

/// Drawn over the roads: on a bridge or above them
fn raised(tags: &Tags) -> bool {
    !no(tag(tags, "bridge"))
        || tag(tags, "layer")
            .and_then(|l| l.parse::<i32>().ok())
            .is_some_and(|l| l > 0)
}

fn metres(tags: &Tags, key: &str) -> Option<f64> {
    tag(tags, key)
        .and_then(|v| units::parse_value("width", v))
        .and_then(|v| v.number())
        .filter(|w| *w > 0.0 && *w <= 2000.0)
}

fn solid(offset: f64, width: f64, colour: [u8; 4]) -> (Stroke, Pattern) {
    dashed(offset, width, 0.0, 0.0, colour)
}

fn dashed(offset: f64, width: f64, mark: f64, gap: f64, colour: [u8; 4]) -> (Stroke, Pattern) {
    (
        Stroke {
            offset,
            dash: Dash { width, mark, gap },
            colour,
        },
        Pattern::Line,
    )
}

fn faded(colour: [u8; 4], by: f64) -> [u8; 4] {
    [colour[0], colour[1], colour[2], (f64::from(colour[3]) * by) as u8]
}

/// A track's kind and status: active, preserved, disused, construction, or only a course (abandoned, razed, proposed)
fn track(tags: &Tags) -> Option<(&str, &'static str)> {
    let railway = tag(tags, "railway")?;
    let was = |value: Option<&str>| -> &str {
        value
            .and_then(|v| TRACK_KINDS.iter().find(|k| **k == v))
            .copied()
            .unwrap_or("rail")
    };
    if let Some(kind) = TRACK_KINDS.iter().find(|k| **k == railway) {
        let heritage = tag(tags, "usage") == Some("tourism") || tag(tags, "railway:preserved") == Some("yes");
        return Some((kind, if heritage { "preserved" } else { "active" }));
    }
    Some(match railway {
        "preserved" => ("rail", "preserved"),
        "disused" => (was(tag(tags, "disused:railway")), "disused"),
        "construction" => (
            was(tag(tags, "construction").or_else(|| tag(tags, "construction:railway"))),
            "construction",
        ),
        "abandoned" | "razed" => (
            was(tag(tags, "abandoned:railway").or_else(|| tag(tags, "razed:railway"))),
            "course",
        ),
        "proposed" => (
            was(tag(tags, "proposed").or_else(|| tag(tags, "proposed:railway"))),
            "course",
        ),
        _ => return None,
    })
}

/// The track gauge in metres: the first value of `gauge` (mm, or `standard`), else the kind's usual
pub fn gauge(tags: &Tags, kind: &str) -> f64 {
    let first = tag(tags, "gauge").map(|g| g.split(';').next().unwrap_or("").trim());
    let tagged = match first {
        Some("standard") => Some(1435.0),
        Some(v) => v.parse::<f64>().ok(),
        None => None,
    };
    let usual = match kind {
        "narrow_gauge" => 600.0,
        "miniature" => 184.0,
        _ => 1435.0,
    };
    tagged.filter(|mm| *mm > 100.0 && *mm < 3000.0).unwrap_or(usual) / 1000.0
}

/// A watercourse's usual width, or `None` for what is not one drawn (`link`, `fairway` and `flowline` are routes)
fn channel_width(waterway: &str) -> Option<f64> {
    Some(match waterway {
        "river" => 10.0,
        "stream" => 1.5,
        "tidal_channel" => 5.0,
        "canal" => 12.0,
        "drain" => 2.0,
        "ditch" => 1.0,
        "pressurised" => 1.0,
        "fish_pass" => 1.5,
        "canoe_pass" => 2.0,
        _ => return None,
    })
}

/// A barrier across the water mapped as a line: its band's width and colour
fn barrier(waterway: &str) -> Option<(f64, [u8; 4])> {
    Some(match waterway {
        "weir" => (1.0, [228, 232, 236, 240]),
        "dam" => (4.0, [150, 150, 148, 245]),
        "lock_gate" | "sluice_gate" | "floodgate" | "security_lock" => (0.6, [110, 80, 52, 255]),
        "waterfall" => (0.8, [240, 248, 255, 240]),
        _ => return None,
    })
}

fn line(points: Vec<(f64, f64)>, band: f64, colour: [u8; 4], lines: Vec<(Stroke, Pattern)>, under: bool) -> Marking {
    Marking {
        points,
        area: false,
        lines,
        fill: Fill::None,
        hatch: (0.0, 0.0, 0.0),
        colour,
        arrows: vec![],
        words: vec![],
        detail_only: false,
        band,
        under,
    }
}

/// A way's drawing as rail, water or a platform, or `None`
pub fn feature(tags: &Tags, points: Vec<(f64, f64)>) -> Option<Marking> {
    if points.len() < 2 {
        return None;
    }
    if let Some((kind, status)) = track(tags) {
        return Some(rail(tags, kind, status, points));
    }
    let waterway = tag(tags, "waterway").unwrap_or("");
    if let Some(usual) = channel_width(waterway) {
        let width = metres(tags, "width")
            .or_else(|| metres(tags, "est_width"))
            .unwrap_or(usual);
        let dry = tag(tags, "intermittent") == Some("yes") || !no(tag(tags, "seasonal"));
        if covered(tags) || waterway == "pressurised" {
            let walls = vec![
                dashed(-width / 2.0, 0.2, 1.0, 1.0, BANK),
                dashed(width / 2.0, 0.2, 1.0, 1.0, BANK),
            ];
            return Some(line(points, width, faded(WATER, 0.35), walls, true));
        }
        let banks = if dry {
            vec![
                dashed(-width / 2.0, 0.15, 1.0, 0.8, BANK),
                dashed(width / 2.0, 0.15, 1.0, 0.8, BANK),
            ]
        } else {
            vec![]
        };
        return Some(line(
            points,
            width,
            if dry { faded(WATER, 0.5) } else { WATER },
            banks,
            true,
        ));
    }
    if let Some((width, colour)) = barrier(waterway) {
        return Some(line(points, width, colour, vec![], false));
    }
    if is_platform(tags) {
        let closed = points.len() > 3 && points.first() == points.last();
        if closed {
            return Some(Marking {
                points,
                area: true,
                lines: vec![solid(0.0, 0.3, PLATFORM_EDGE)],
                fill: Fill::Solid,
                hatch: (0.0, 0.0, 0.0),
                colour: PLATFORM,
                arrows: vec![],
                words: vec![],
                detail_only: true,
                band: 0.0,
                under: true,
            });
        }
        let width = metres(tags, "width").unwrap_or(3.0);
        let edges = vec![
            solid(-width / 2.0 + 0.15, 0.3, PLATFORM_EDGE),
            solid(width / 2.0 - 0.15, 0.3, PLATFORM_EDGE),
        ];
        return Some(line(points, width, PLATFORM, edges, true));
    }
    None
}

/// A track's ballast, sleepers, rails and conductor rails, as today's `trackShape` lays them
fn rail(tags: &Tags, kind: &str, status: &str, points: Vec<(f64, f64)>) -> Marking {
    let gauge = gauge(tags, kind);
    let embedded = matches!(tag(tags, "embedded"), Some("yes" | "partial"))
        || (kind == "tram" && tag(tags, "embedded") != Some("no"));
    let fade = if covered(tags) { 0.4 } else { 1.0 };
    // sizes scale with the gauge (a standard gauge sleeper is 2.6 m long, laid every 0.65 m)
    let k = (gauge / 1.435).clamp(0.35, 1.0);
    let sleeper = gauge * 1.81;
    let spacing = gauge + 1.9;
    let count = tag(tags, "tracks")
        .and_then(|t| t.parse::<usize>().ok())
        .unwrap_or(1)
        .clamp(1, 8);
    let centres: Vec<f64> = (0..count)
        .map(|i| (i as f64 - (count - 1) as f64 / 2.0) * spacing)
        .collect();
    let half = sleeper / 2.0 + 0.5 * k;
    let across = (count - 1) as f64 * spacing;
    let under = !(embedded || raised(tags));
    let course = status == "course";
    if course {
        // only the trackbed's outline: dashed, no track
        let edge = |d: f64| dashed(d, 0.15, 2.0, 2.0, faded(SLEEPER, 0.7 * fade));
        return line(
            points,
            0.0,
            BALLAST,
            vec![edge(-across / 2.0 - half), edge(across / 2.0 + half)],
            under,
        );
    }
    if kind == "monorail" {
        return line(points, across + 0.8, faded(BEAM, fade), vec![], under);
    }
    let mut lines = vec![];
    if !embedded {
        for &c in &centres {
            lines.push(dashed(c, sleeper, 0.26 * k, 0.39 * k, faded(SLEEPER, fade)));
        }
    }
    for &c in &centres {
        lines.push(solid(c - gauge / 2.0, 0.08, faded(RAIL, fade)));
        lines.push(solid(c + gauge / 2.0, 0.08, faded(RAIL, fade)));
        // third rail beside the track; fourth rail in the middle and beside (the Underground)
        match tag(tags, "electrified") {
            Some("rail") => lines.push(solid(c + gauge / 2.0 + 0.41, 0.08, faded(CONDUCTOR, fade))),
            Some("4th_rail") => {
                lines.push(solid(c, 0.08, faded(CONDUCTOR, fade)));
                lines.push(solid(c - gauge / 2.0 - 0.41, 0.08, faded(CONDUCTOR, fade)));
            }
            _ => {}
        }
    }
    let band = if embedded { 0.0 } else { across + 2.0 * half };
    line(points, band, faded(BALLAST, fade), lines, under)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tags(pairs: &[(&str, &str)]) -> Tags {
        pairs.iter().map(|(k, v)| ((*k).to_owned(), (*v).to_owned())).collect()
    }

    fn line_points() -> Vec<(f64, f64)> {
        vec![(0.0, 51.0), (0.001, 51.0)]
    }

    #[test]
    fn track_is_laid_at_its_gauge_with_its_tracks_and_conductor_rails() {
        let two = feature(
            &tags(&[("railway", "rail"), ("tracks", "2"), ("electrified", "rail")]),
            line_points(),
        )
        .unwrap();
        // two sleeper lines, then for each track two rails and a third rail
        assert_eq!(two.lines.len(), 2 + 2 * 3);
        let offsets: Vec<f64> = two.lines.iter().skip(2).map(|(s, _)| s.offset).collect();
        assert!((offsets[1] - offsets[0] - 1.435).abs() < 1e-9, "{offsets:?}");
        assert!(two.under && two.band > 6.0);
        let narrow = feature(&tags(&[("railway", "narrow_gauge"), ("gauge", "610")]), line_points()).unwrap();
        assert!((narrow.lines[2].0.offset - narrow.lines[1].0.offset - 0.61).abs() < 1e-9);
        // a tram in the road: rails only, over the road
        let tram = feature(&tags(&[("railway", "tram")]), line_points()).unwrap();
        assert!(!tram.under && tram.band == 0.0 && tram.lines.len() == 2);
        // a course left: its dashed outline
        let gone = feature(&tags(&[("railway", "abandoned")]), line_points()).unwrap();
        assert!(gone.band == 0.0 && gone.lines.iter().all(|(s, _)| s.dash.gap > 0.0));
        assert!(feature(&tags(&[("railway", "signal")]), line_points()).is_none());
    }

    #[test]
    fn water_is_drawn_at_its_width_and_platforms_with_their_edges() {
        let river = feature(&tags(&[("waterway", "river")]), line_points()).unwrap();
        assert!((river.band - 10.0).abs() < 1e-9 && river.lines.is_empty());
        let stream = feature(
            &tags(&[("waterway", "stream"), ("width", "3"), ("intermittent", "yes")]),
            line_points(),
        )
        .unwrap();
        assert!((stream.band - 3.0).abs() < 1e-9 && stream.lines.len() == 2);
        let culvert = feature(&tags(&[("waterway", "ditch"), ("tunnel", "culvert")]), line_points()).unwrap();
        assert!(culvert.colour[3] < WATER[3]);
        assert!(feature(&tags(&[("waterway", "weir")]), line_points()).is_some_and(|m| !m.under));
        assert!(feature(&tags(&[("waterway", "fairway")]), line_points()).is_none());
        let ring = vec![(0.0, 0.0), (0.0001, 0.0), (0.0001, 0.0001), (0.0, 0.0)];
        let platform = feature(&tags(&[("railway", "platform")]), ring).unwrap();
        assert!(platform.area && platform.fill == Fill::Solid);
    }
}
