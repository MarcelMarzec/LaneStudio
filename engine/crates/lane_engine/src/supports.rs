//! What holds the power and telecom networks' lines up and works them (wiki: Power networks, Key:power, Key:telecom), drawn
//! as shapes in metres, turned to the line they are on:
//!
//! - **Towers and poles** from above: a tower's legs and bracing, a pole as thick as it is, and their arms out to the wires,
//!   as many and as long as their `design=*` says (levels one behind the other, so they can be counted), with an insulator
//!   at each wire. Beside each, from zoom 19, its design as it looks from the ground.
//! - **Portals**, terminals, insulators, switches, transformers, compensators and wind turbines.
//! - **Telecom** masts and towers by `tower:construction=*`, with what they carry, antennas and dishes.
//! - **Words** along a line and a site's edge: its voltages.

use std::f64::consts::{PI, TAU};

use crate::crossings::{Mark, line, outlined};
use crate::fixtures::{Fixture, Frame, bar, bearing, block, right_of, unit};
use crate::labels::Label;
use crate::reference::{Point, add, dot, len, scale, sub};
use crate::signs::{self, Sign};
use crate::store::{Id, Node, Store, Tags};
use crate::tags::tag;
use crate::utilities::{self as net, Network, metres, set};

type Colour = [u8; 4];

const STEEL: Colour = [186, 194, 206, 255];
const STEEL_EDGE: Colour = [52, 58, 70, 255];
const WOOD: Colour = [186, 136, 84, 255];
const CONCRETE: Colour = [196, 192, 182, 255];
const GLASS: Colour = [70, 196, 176, 255];
const GUY: Colour = [120, 128, 140, 200];
const TANK: Colour = [104, 118, 112, 255];
const PALE: Colour = [238, 241, 245, 255];
const BADGE: Colour = [138, 109, 0, 255];

/// towers and turbines, metres across, are drawn from this zoom; everything else from 18
const FAR_ZOOM: u32 = 16;
const NEAR_ZOOM: u32 = 18;
/// a line's words are no closer together than this, in metres
const WORDS_EVERY_M: f64 = 180.0;

/// A circle's points
fn circle(c: Point, r: f64) -> Vec<Point> {
    let n = (r * 6.0).clamp(10.0, 48.0) as usize;
    (0..n)
        .map(|k| {
            let (s, c0) = (TAU * k as f64 / n as f64).sin_cos();
            add(c, [r * c0, r * s])
        })
        .collect()
}

/// A line as wide at every zoom
fn thin(points: Vec<Point>, px: f64, colour: Colour) -> Mark {
    line(points, -px, 0.0, 0.0, colour, false)
}

fn edged(points: Vec<Point>, colour: Colour, edge: Colour, px: f64) -> Mark {
    let mut mark = outlined(points, colour, edge);
    if let Some(stroke) = &mut mark.line {
        stroke.dash.width = -px;
    }
    mark
}

/// A place on a line: the way it runs, and the tags of the line it holds or works
struct Place<'a> {
    along: Point,
    /// how much longer arms across a bend are than across a straight line
    stretch: f64,
    line: Option<&'a Tags>,
}

impl Place<'_> {
    fn p(&self, along: f64, across: f64) -> Point {
        add(scale(self.along, along), scale(right_of(self.along), across))
    }

    /// where the line's wires are across it
    fn wires(&self) -> Vec<f64> {
        let wires = self.line.map_or(vec![0.0], net::wires_across);
        wires.iter().map(|w| w * self.stretch).collect()
    }
}

/// How the most important overhead line a node is on runs through it: half way round a bend, as supports stand
fn place<'a>(store: &'a Store, id: Id, node: &Node) -> Place<'a> {
    let frame = Frame::new((node.lon, node.lat));
    // each line leaving the node: the way it goes, whether that is its way's own, and its line
    let mut rays: Vec<(Point, bool, &Tags)> = vec![];
    let ways = store.ways_of(id).iter().filter_map(|w| store.way(*w));
    for way in ways.filter(|w| net::is_overhead(&w.tags)) {
        for (i, _) in way.nodes.iter().enumerate().filter(|(_, n)| **n == id) {
            let mut ray = |to: Option<&Id>, forward: bool| {
                let to = to.and_then(|n| store.node(*n)).map(|n| frame.metres((n.lon, n.lat)));
                rays.extend(to.and_then(unit).map(|d| (d, forward, &way.tags)));
            };
            ray(way.nodes.get(i + 1), true);
            ray(i.checked_sub(1).and_then(|i| way.nodes.get(i)), false);
        }
    }
    let facing = ["direction", "direction:forward"]
        .iter()
        .find_map(|k| tag(&node.tags, k).and_then(bearing))
        .map(|b| [b.to_radians().sin(), b.to_radians().cos()]);
    let volts = |t: &Tags| net::voltages(t).first().copied().unwrap_or(0.0);
    let Some(main) = rays.iter().copied().reduce(|a, b| {
        if net::reach(b.2) > net::reach(a.2) || volts(b.2) > volts(a.2) {
            b
        } else {
            a
        }
    }) else {
        return Place {
            along: facing.unwrap_or([0.0, 1.0]),
            stretch: 1.0,
            line: None,
        };
    };
    // (the line leaving most nearly the other way is the one that goes on)
    let on = rays
        .iter()
        .map(|(d, _, _)| *d)
        .min_by(|a, b| dot(*a, main.0).total_cmp(&dot(*b, main.0)))
        .filter(|d| dot(*d, main.0) < 0.5);
    let along = on.and_then(|on| unit(sub(main.0, on))).unwrap_or(main.0);
    Place {
        stretch: 1.0 / dot(along, main.0).max(0.5),
        along: if main.1 { along } else { scale(along, -1.0) },
        line: Some(main.2),
    }
}

/// What a support is made of
fn material(tags: &Tags, usual: Colour) -> Colour {
    let own = crate::surfaces::read_colour(tag(tags, "colour"));
    if let Some([r, g, b]) = own {
        return [r, g, b, 255];
    }
    match tag(tags, "material") {
        Some("wood") => WOOD,
        Some("concrete" | "reinforced_concrete") => CONCRETE,
        Some("steel" | "metal" | "aluminium" | "aluminum" | "iron") => STEEL,
        Some("composite" | "plastic" | "fibreglass") => [170, 184, 176, 255],
        _ => usual,
    }
}

/// The arms of a support, top first: how far each reaches left and right, as parts of its longest
fn levels(design: &str) -> Vec<[f64; 2]> {
    let both = |parts: &[f64]| parts.iter().map(|p| [*p, *p]).collect::<Vec<_>>();
    let one = |design: &str| -> Vec<[f64; 2]> {
        match design {
            "two-level" | "delta_two-level" | "h-frame_two-level" | "portal_two-level" => both(&[0.8, 1.0]),
            "donau" => both(&[0.6, 1.0]),
            "donau_inverse" | "inverse_donau" => both(&[1.0, 0.6]),
            "three-level" | "armless_three-level" | "h-frame_three-level" | "portal_three-level" => {
                both(&[0.8, 0.9, 1.0])
            }
            "delta_three-level" => both(&[1.0, 0.9, 0.9]),
            "barrel" => both(&[0.7, 1.0, 0.7]),
            "four-level" => both(&[0.8, 0.9, 1.0, 1.0]),
            "six-level" => both(&[0.8, 0.9, 1.0, 0.8, 0.9, 1.0]),
            "nine-level" => both(&[0.8, 0.9, 1.0, 0.8, 0.9, 1.0, 0.8, 0.9, 1.0]),
            "asymmetric" | "armless_asymmetric" => vec![[1.0, 0.0], [0.0, 1.0], [1.0, 0.0]],
            "triangle" | "armless_triangle" => vec![[0.0, 0.8], [1.0, 1.0]],
            "flag" | "semi-vertical" => vec![[0.0, 1.0]; 3],
            _ => both(&[1.0]),
        }
    };
    let all: Vec<[f64; 2]> = design.split(';').flat_map(|d| one(d.trim())).collect();
    all.into_iter().take(9).collect()
}

/// An insulator at each of a support's wires: a string along the line where it is anchored, a disc where it hangs or sits
fn insulators(place: &Place, tags: &Tags, at: &[(f64, f64)], r: f64, out: &mut Vec<Mark>) {
    let anchored = tag(tags, "line_attachment").is_some_and(|v| v.contains("anchor"))
        || tag(tags, "line_management") == Some("termination");
    for (along, across) in at {
        if anchored {
            let string = bar(place.p(along - r * 4.0, *across), place.p(along + r * 4.0, *across), r);
            out.push(edged(string, GLASS, STEEL_EDGE, 0.6));
        } else {
            out.push(edged(circle(place.p(*along, *across), r), GLASS, STEEL_EDGE, 0.8));
        }
    }
}

/// Guy wires down from a support to the ground round it
fn guys(place: &Place, reach: f64, count: usize, turn: f64, out: &mut Vec<Mark>) {
    for k in 0..count {
        let (s, c) = (TAU * k as f64 / count as f64 + turn).sin_cos();
        let end = place.p(c * reach, s * reach);
        out.push(thin(vec![[0.0, 0.0], end], 0.8, GUY));
        out.push(edged(circle(end, 0.5), CONCRETE, STEEL_EDGE, 0.6));
    }
}

/// A lattice's square foot: its legs, the bracing between them, and the top they lean in to
fn lattice_foot(place: &Place, half: f64, colour: Colour, out: &mut Vec<Mark>) {
    let corners = [[-1.0, -1.0], [1.0, -1.0], [1.0, 1.0], [-1.0, 1.0]].map(|[a, b]| place.p(a * half, b * half));
    let [r, g, b, _] = colour;
    let mut foot = edged(corners.to_vec(), [r, g, b, 84], colour, 1.4);
    foot.closed = true;
    out.push(foot);
    out.push(thin(vec![corners[0], corners[2]], 1.0, colour));
    out.push(thin(vec![corners[1], corners[3]], 1.0, colour));
    for corner in corners {
        out.push(edged(
            block(corner, place.along, half * 0.24, half * 0.24),
            CONCRETE,
            STEEL_EDGE,
            0.6,
        ));
    }
}

/// A support's arms from its middle out to `reach` metres, each level a step behind the one above; returns how far along
/// the line each is, and how far it reaches either side
fn arms(
    place: &Place,
    design: &str,
    reach: f64,
    thick: f64,
    step: f64,
    colour: Colour,
    out: &mut Vec<Mark>,
) -> Vec<(f64, [f64; 2])> {
    let levels = levels(design);
    let n = levels.len();
    let mut made = vec![];
    for (k, [left, right]) in levels.into_iter().enumerate() {
        let along = ((n - 1) as f64 / 2.0 - k as f64) * step;
        let (l, r) = (-left * reach, right * reach);
        // (an arm tapers to its tips; one wide enough to see it shows its bracing)
        let (root, tip) = (thick / 2.0, thick * 0.16);
        let end = |at: f64| (at, if at == 0.0 { root } else { tip });
        let ends = [end(l), (0.0, root), end(r)];
        let mut ring: Vec<Point> = ends.iter().map(|(at, half)| place.p(along + half, *at)).collect();
        ring.extend(ends.iter().rev().map(|(at, half)| place.p(along - half, *at)));
        out.push(edged(ring, colour, STEEL_EDGE, 0.8));
        if thick > 0.6 {
            let steps = (((r - l) / thick / 1.2) as usize).clamp(4, 24);
            let brace = (0..=steps).map(|n| {
                let at = l + (r - l) * n as f64 / steps as f64;
                let reach = if at < 0.0 { l } else { r };
                let part = if reach == 0.0 { 0.0 } else { at / reach };
                let half = root + (tip - root) * part;
                place.p(along + if n % 2 == 0 { half } else { -half }, at)
            });
            out.push(thin(brace.collect(), 0.6, STEEL_EDGE));
        }
        made.push((along, [left * reach, right * reach]));
    }
    made
}

/// Where each wire is held: on the arm its side has fewest wires on, the shortest that reaches it
fn held(wires: &[f64], arms: &[(f64, [f64; 2])]) -> Vec<(f64, f64)> {
    let mut used = vec![[0usize; 2]; arms.len()];
    wires
        .iter()
        .map(|w| {
            let side = usize::from(*w > 0.0);
            let best = (0..arms.len())
                .filter(|&k| arms[k].1[side] > 0.0)
                .min_by(|&a, &b| {
                    let rank = |k: usize| (arms[k].1[side] + 1e-6 < w.abs(), used[k][side]);
                    rank(a).cmp(&rank(b)).then(arms[a].1[side].total_cmp(&arms[b].1[side]))
                })
                .unwrap_or(0);
            if let Some(u) = used.get_mut(best) {
                u[side] += 1;
            }
            (arms.get(best).map_or(0.0, |a| a.0), *w)
        })
        .collect()
}

/// A frame of two legs with a beam across them, out past the legs by `over`
fn frame_of(place: &Place, leg: f64, reach: f64, thick: f64, colour: Colour, out: &mut Vec<Mark>) {
    let beam = bar(place.p(0.0, -reach), place.p(0.0, reach), thick);
    out.push(edged(beam, colour, STEEL_EDGE, 1.0));
    for side in [-leg, leg] {
        out.push(edged(
            block(place.p(0.0, side), place.along, thick * 2.0, thick * 1.6),
            colour,
            STEEL_EDGE,
            1.0,
        ));
    }
}

/// A transmission tower
fn tower(place: &Place, tags: &Tags) -> (Vec<Mark>, f64) {
    let wires = place.wires();
    let reach = place.line.map_or_else(|| net::reach(tags).max(4.0), net::reach) * place.stretch;
    let design = tag(tags, "design").unwrap_or("one-level");
    let colour = material(tags, STEEL);
    let half = (reach * 0.3 + 1.0).clamp(1.2, 4.6);
    let solid = matches!(tag(tags, "structure"), Some("tubular" | "solid"));
    let mut out = vec![];
    if design.contains("guyed") || tag(tags, "structure") == Some("guyed") {
        guys(place, reach * 1.5 + 4.0, 4, PI / 4.0, &mut out);
    }
    let bare = design.trim_start_matches("guyed_");
    let base = bare.split(['_', ';']).next().unwrap_or(bare);
    let thick = (half * 0.45).max(0.9);
    let arms = match base {
        "h-frame" | "portal" => {
            let count = levels(bare).len();
            let leg = if base == "portal" { reach } else { reach * 0.55 };
            for k in 0..count {
                let along = ((count - 1) as f64 / 2.0 - k as f64) * thick * 2.4;
                let beam = bar(place.p(along, -reach - 0.4), place.p(along, reach + 0.4), thick * 0.7);
                out.push(edged(beam, colour, STEEL_EDGE, 1.0));
            }
            for side in [-leg, leg] {
                out.push(edged(
                    block(place.p(0.0, side), place.along, thick * 2.6, thick),
                    colour,
                    STEEL_EDGE,
                    1.0,
                ));
            }
            vec![(0.0, [reach; 2])]
        }
        // (a window the middle wire goes through, on a waist or a V of legs)
        "delta" | "y-frame" | "x-frame" | "v-frame" => {
            lattice_foot(place, half * 0.8, colour, &mut out);
            let wide = reach * 0.55;
            for side in [-1.0, 1.0] {
                let leg = vec![place.p(0.0, 0.0), place.p(half, side * wide), place.p(0.0, side * wide)];
                out.push(thin(leg, 1.6, colour));
                if base == "x-frame" {
                    out.push(thin(
                        vec![place.p(-half, side * wide), place.p(half, -side * wide)],
                        1.6,
                        colour,
                    ));
                }
            }
            arms(place, bare, reach, thick, thick * 1.8, colour, &mut out)
        }
        "monopolar" => {
            lattice_foot(place, half * 0.7, colour, &mut out);
            vec![(0.0, [0.1; 2])]
        }
        _ => {
            if solid {
                out.push(edged(circle([0.0, 0.0], half * 0.4), colour, STEEL_EDGE, 1.2));
            } else {
                lattice_foot(place, half, colour, &mut out);
            }
            arms(place, bare, reach, thick, thick * 1.8, colour, &mut out)
        }
    };
    if solid && !matches!(base, "h-frame" | "portal") {
        out.push(edged(circle([0.0, 0.0], half * 0.34), colour, STEEL_EDGE, 1.2));
    }
    if wires.len() > 1 || base == "monopolar" {
        insulators(
            place,
            tags,
            &held(&wires, &arms),
            (reach * 0.045).clamp(0.2, 0.45),
            &mut out,
        );
    }
    (out, reach.max(half))
}

/// What is mounted on a pole or tower: a transformer, a switch, a cable going down it
fn mounted(place: &Place, tags: &Tags, r: f64, out: &mut Vec<Mark>) {
    if set(tags, "transformer").is_some() {
        let at = place.p(-r - 0.7, 0.0);
        out.push(edged(block(at, place.along, 0.9, 1.3), TANK, STEEL_EDGE, 1.0));
        for side in [-0.4, 0.0, 0.4] {
            out.push(edged(circle(place.p(-r - 0.7, side), 0.11), GLASS, STEEL_EDGE, 0.6));
        }
    }
    if set(tags, "switch").is_some() {
        let ends = vec![place.p(r + 0.3, -0.6), place.p(r + 1.1, 0.5)];
        out.push(thin(ends.clone(), 2.0, [224, 72, 56, 255]));
        for end in ends {
            out.push(edged(circle(end, 0.13), PALE, STEEL_EDGE, 0.8));
        }
    }
    if set(tags, "location:transition").is_some() {
        // (the cable's sealing ends at its foot)
        for side in [-0.5, 0.0, 0.5] {
            out.push(edged(
                circle(place.p(-r - 0.5, side), 0.18),
                [40, 42, 48, 255],
                PALE,
                0.8,
            ));
        }
    }
}

/// A pole of a power, telecom or other line
fn pole(place: &Place, tags: &Tags) -> (Vec<Mark>, f64) {
    let wires = place.wires();
    let line_reach = place.line.map_or_else(|| net::reach(tags), net::reach) * place.stretch;
    let power = match (place.line.and_then(net::network), tag(tags, "utility")) {
        (Some(network), None) => network == Network::Power,
        (_, Some(utility)) => utility.split(';').any(|u| u.trim() == "power"),
        (None, None) => set(tags, "power").is_some(),
    };
    let low = place
        .line
        .and_then(|l| net::voltages(l).first().copied())
        .is_some_and(|v| v < 1000.0);
    let design = tag(tags, "design");
    let armless = design.is_some_and(|d| {
        d.starts_with("armless") || matches!(d, "flag" | "semi-vertical" | "bipole" | "triangle" | "delta")
    }) || (design.is_none() && (low || !power));
    let colour = material(tags, WOOD);
    let r = (metres(tags, "diameter").unwrap_or(0.0) / 2.0).clamp(0.28, 1.2);
    let reach = if armless { r + 0.25 } else { line_reach.max(0.9) };
    let kind = design.unwrap_or("one-level");
    let mut out = vec![];
    if kind.starts_with("guyed") || tag(tags, "structure") == Some("guyed") {
        guys(place, 5.0, 3, 0.0, &mut out);
    }
    let wide = if kind.starts_with("h-frame") || tag(tags, "structure") == Some("h-frame") {
        frame_of(
            place,
            line_reach.max(1.4) * 0.6,
            line_reach.max(1.4),
            0.3,
            colour,
            &mut out,
        );
        insulators(
            place,
            tags,
            &wires.iter().map(|w| (0.0, *w)).collect::<Vec<_>>(),
            0.16,
            &mut out,
        );
        mounted(place, tags, 0.4, &mut out);
        return (out, line_reach.max(1.4));
    } else if armless {
        // (its insulators on the pole itself, or a clamp)
        if power && !low {
            let n = levels(kind.split(';').next_back().unwrap_or(kind));
            for (k, [left, right]) in n.iter().enumerate() {
                let along = ((n.len() - 1) as f64 / 2.0 - k as f64) * 0.45;
                for (side, has) in [(-1.0, left), (1.0, right)] {
                    if *has > 0.0 {
                        out.push(edged(
                            circle(place.p(along, side * (r + 0.2)), 0.16),
                            GLASS,
                            STEEL_EDGE,
                            0.7,
                        ));
                    }
                }
            }
        }
        reach
    } else {
        let made = arms(place, kind, reach, 0.36, 0.6, colour, &mut out);
        let wires = if wires.len() > 1 { held(&wires, &made) } else { vec![] };
        insulators(place, tags, &wires, 0.16, &mut out);
        reach
    };
    if kind == "bipole" {
        for side in [-1.2, 1.2] {
            out.push(edged(circle(place.p(0.0, side), r.max(0.5)), colour, STEEL_EDGE, 1.4));
        }
    } else {
        out.push(edged(circle([0.0, 0.0], r), colour, STEEL_EDGE, 1.6));
    }
    mounted(place, tags, r, &mut out);
    (out, wide.max(if kind == "bipole" { 1.8 } else { r }))
}

/// A transformer, reactor or capacitor bank: its tank, its cooling and its bushings
fn tank(c: Point, along: Point, long: f64, wide: f64, kind: &str, edge: Colour) -> Vec<Mark> {
    let n = right_of(along);
    let p = |a: f64, b: f64| add(c, add(scale(along, a), scale(n, b)));
    let mut out = vec![];
    if kind == "capacitor" {
        // racks of cans
        for k in -1..=1 {
            let row = f64::from(k) * wide / 3.0;
            out.push(edged(
                block(p(0.0, row), along, long, wide / 5.0),
                [176, 182, 190, 255],
                edge,
                1.2,
            ));
            out.push(line(
                vec![p(-long / 2.0, row), p(long / 2.0, row)],
                wide / 5.0,
                long / 20.0,
                long / 20.0,
                [120, 128, 140, 255],
                false,
            ));
        }
        return out;
    }
    if kind == "reactor" {
        for k in -1..=1 {
            let at = p(f64::from(k) * long / 3.0, 0.0);
            let r = (long / 7.0).min(wide / 2.2);
            out.push(edged(circle(at, r), [200, 204, 208, 255], edge, 1.4));
            out.push(edged(circle(at, r * 0.55), [120, 128, 136, 255], STEEL_EDGE, 0.8));
        }
        return out;
    }
    // (radiators either side, fins across)
    for side in [-1.0, 1.0] {
        let at = side * wide * 0.41;
        out.push(line(
            vec![p(-long * 0.4, at), p(long * 0.4, at)],
            wide * 0.18,
            long * 0.03,
            long * 0.03,
            STEEL,
            false,
        ));
    }
    out.push(edged(block(c, along, long, wide * 0.6), TANK, edge, 1.8));
    let r = (wide * 0.07).clamp(0.1, 0.5);
    for k in -1..=1 {
        let at = f64::from(k) * long * 0.28;
        out.push(edged(circle(p(at, wide * 0.16), r * 1.3), GLASS, STEEL_EDGE, 0.7));
        out.push(edged(
            circle(p(at, -wide * 0.16), r),
            [206, 150, 84, 255],
            STEEL_EDGE,
            0.7,
        ));
    }
    out
}

/// A switch, a phase at a time: a blade between two posts, a breaker's chamber, an earthing blade
fn switch(place: &Place, tags: &Tags) -> Vec<Mark> {
    let kind = tag(tags, "switch").unwrap_or("");
    let size = place.line.map_or(0.8, |l| (net::reach(l) * 0.3).clamp(0.5, 2.0));
    let red = [224, 72, 56, 255];
    let mut out = vec![];
    for w in place.wires() {
        let (a, b) = (place.p(-size, w), place.p(size, w));
        match kind {
            "circuit_breaker" | "load_breaker" | "recloser" | "sectionalizer" => {
                let at = place.p(0.0, w);
                out.push(edged(block(at, place.along, size * 1.7, size * 0.7), PALE, red, 1.6));
                out.push(thin(vec![a, b], 1.4, red));
            }
            "earthing" | "grounding" => {
                out.push(thin(
                    vec![place.p(0.0, w), place.p(0.0, w + size * 0.9)],
                    1.8,
                    [72, 170, 80, 255],
                ));
                for (k, half) in [0.5, 0.32, 0.14].into_iter().enumerate() {
                    let at = w + size * (0.9 + 0.2 * k as f64);
                    out.push(thin(
                        vec![place.p(-size * half, at), place.p(size * half, at)],
                        1.6,
                        [72, 170, 80, 255],
                    ));
                }
            }
            _ => {
                // (drawn open, as the symbol for one is)
                out.push(thin(vec![a, place.p(size * 0.8, w + size * 0.6)], 2.0, red));
                for end in [a, b] {
                    out.push(edged(circle(end, size * 0.2), PALE, STEEL_EDGE, 1.0));
                }
            }
        }
    }
    out
}

/// A wind turbine: the circle its blades sweep, its blades and nacelle
fn turbine(tags: &Tags) -> (Vec<Mark>, f64) {
    let blades = metres(tags, "rotor:diameter").or_else(|| metres(tags, "height").map(|h| h * 0.6));
    let r = (blades.unwrap_or(50.0) / 2.0).clamp(0.5, 130.0);
    let faces = tag(tags, "direction").and_then(bearing).unwrap_or(0.0).to_radians();
    let mut out = vec![edged(
        circle([0.0, 0.0], r),
        [226, 234, 242, 26],
        [226, 234, 242, 190],
        1.0,
    )];
    if tag(tags, "generator:type") == Some("vertical_axis") {
        for k in 0..3 {
            let (s, c) = (TAU * f64::from(k) / 3.0).sin_cos();
            out.push(edged(
                circle([c * r * 0.9, s * r * 0.9], r * 0.1),
                PALE,
                STEEL_EDGE,
                0.8,
            ));
        }
    } else {
        for k in 0..3 {
            let (s, c) = (faces + TAU * f64::from(k) / 3.0).sin_cos();
            let d = [s, c];
            let n = right_of(d);
            let blade = vec![
                scale(n, -r * 0.012),
                add(scale(d, r * 0.2), scale(n, -r * 0.02)),
                scale(d, r),
                add(scale(d, r * 0.2), scale(n, r * 0.055)),
                scale(n, r * 0.012),
            ];
            out.push(edged(blade, PALE, [90, 98, 110, 255], 0.9));
        }
    }
    out.push(edged(
        circle([0.0, 0.0], (r * 0.05).clamp(0.4, 3.0)),
        [206, 212, 220, 255],
        STEEL_EDGE,
        1.2,
    ));
    (out, (r * 0.08).max(2.5))
}

/// Whether what a mast or tower carries includes a service (`communication:mobile_phone=yes`)
fn carries(tags: &Tags, service: &str) -> bool {
    set(tags, &format!("communication:{service}")).is_some()
}

/// A dish `r` across its half, turned to where it faces, with its feed held out over it
fn dish(at: Point, r: f64, faces: f64, out: &mut Vec<Mark>) {
    let d = [faces.sin(), faces.cos()];
    out.push(edged(circle(at, r), PALE, STEEL_EDGE, 1.2));
    out.push(edged(
        circle(at, r * 0.72),
        [214, 220, 228, 255],
        [176, 184, 196, 255],
        0.7,
    ));
    let feed = add(at, scale(d, r * 0.35));
    for turn in [-0.9, 0.9, PI] {
        let (s, c) = (faces + turn).sin_cos();
        out.push(thin(vec![add(at, [s * r * 0.95, c * r * 0.95]), feed], 0.9, STEEL_EDGE));
    }
    out.push(edged(circle(feed, r * 0.12), [70, 78, 90, 255], STEEL_EDGE, 0.6));
}

/// What a mast or tower `r` wide carries: three panels for mobile phones, dishes for microwave links, rods for radio
fn aerials(tags: &Tags, r: f64, out: &mut Vec<Mark>) {
    let phone = carries(tags, "mobile_phone") || carries(tags, "mobile") || carries(tags, "gsm-r");
    let links = carries(tags, "microwave") || carries(tags, "satellite");
    let radio = ["radio", "television", "amateur_radio", "radar", "tetra"]
        .iter()
        .any(|s| carries(tags, s));
    let plain = !phone && !links && !radio;
    if radio || plain {
        for k in 0..4 {
            let (s, c) = (PI / 4.0 + PI / 2.0 * f64::from(k)).sin_cos();
            out.push(thin(
                vec![[s * r, c * r], [s * (r + 1.3), c * (r + 1.3)]],
                1.6,
                net::TELECOM,
            ));
        }
    }
    if phone {
        for k in 0..3 {
            let (s, c) = (TAU * f64::from(k) / 3.0).sin_cos();
            let d = [s, c];
            let at = scale(d, r + 0.9);
            out.push(thin(vec![scale(d, r), at], 1.2, STEEL_EDGE));
            out.push(edged(block(at, d, 0.35, 1.5), PALE, net::TELECOM, 1.2));
        }
    }
    if links {
        for turn in [PI / 3.0, PI] {
            let d = [turn.sin(), turn.cos()];
            dish(scale(d, r + 0.9), 0.65, turn, out);
        }
    }
}

/// A telecom mast or tower from above
fn mast(tags: &Tags) -> (Vec<Mark>, f64) {
    let tall = metres(tags, "height").unwrap_or(30.0);
    let built = tag(tags, "tower:construction").unwrap_or("");
    let tower = tag(tags, "man_made") != Some("mast");
    let big = tag(tags, "man_made") == Some("communications_tower");
    let north = Place {
        along: [0.0, 1.0],
        stretch: 1.0,
        line: None,
    };
    let mut out = vec![];
    if built.contains("guyed") {
        guys(&north, (tall * 0.5).clamp(6.0, 90.0), 3, 0.0, &mut out);
    }
    let own = metres(tags, "diameter").map(|d| d / 2.0);
    let r = if built.contains("lattice") {
        // (one held up by wires is as slim at its foot as at its top)
        let half = own.unwrap_or(if built.contains("guyed") {
            0.8
        } else {
            (tall * 0.05).clamp(1.2, 5.0)
        });
        lattice_foot(&north, half, material(tags, STEEL), &mut out);
        out.push(edged(
            circle([0.0, 0.0], half * 0.35),
            material(tags, STEEL),
            STEEL_EDGE,
            1.0,
        ));
        half
    } else {
        let usual = if big {
            6.0
        } else if tower {
            2.0
        } else {
            0.55
        };
        let r = own.unwrap_or(usual).clamp(0.3, 20.0);
        let colour = if built == "concealed" {
            [112, 150, 96, 255]
        } else {
            material(tags, if big || tower { CONCRETE } else { STEEL })
        };
        out.push(edged(circle([0.0, 0.0], r), colour, STEEL_EDGE, 1.6));
        if big {
            out.push(edged(
                circle([0.0, 0.0], r * 0.7),
                [224, 222, 214, 255],
                STEEL_EDGE,
                1.0,
            ));
            out.push(edged(circle([0.0, 0.0], r * 0.2), STEEL, STEEL_EDGE, 1.0));
        }
        r
    };
    aerials(tags, r, &mut out);
    (out, r + 1.6)
}

/// An antenna on its own: a rod with its elements, turned the way it points
fn antenna(tags: &Tags) -> Vec<Mark> {
    let d = tag(tags, "direction").and_then(bearing).unwrap_or(0.0).to_radians();
    let d = [d.sin(), d.cos()];
    let n = right_of(d);
    let mut out = vec![thin(vec![scale(d, -1.0), scale(d, 1.4)], 1.8, STEEL_EDGE)];
    for (k, half) in [0.9, 0.75, 0.6, 0.45].into_iter().enumerate() {
        let at = scale(d, -0.8 + 0.65 * k as f64);
        out.push(thin(
            vec![sub(at, scale(n, half)), add(at, scale(n, half))],
            1.6,
            net::TELECOM,
        ));
    }
    out.push(edged(circle([0.0, 0.0], 0.28), STEEL, STEEL_EDGE, 1.2));
    out
}

/// Whether a mast or tower carries telecom, going by its tags
fn is_telecom_mast(tags: &Tags) -> bool {
    match tag(tags, "man_made") {
        Some("communications_tower") => true,
        Some("mast") => matches!(
            tag(tags, "tower:type"),
            None | Some("communication" | "radar" | "radio")
        ),
        Some("tower") => tag(tags, "tower:type") == Some("communication"),
        _ => false,
    }
}

fn is_turbine(tags: &Tags) -> bool {
    tag(tags, "power") == Some("generator") && tag(tags, "generator:source") == Some("wind")
}

/// Whether a node is drawn here as what it is
pub fn draws(tags: &Tags) -> bool {
    matches!(
        tag(tags, "power"),
        Some(
            "tower"
                | "pole"
                | "portal"
                | "terminal"
                | "insulator"
                | "connection"
                | "switch"
                | "transformer"
                | "compensator"
                | "heliostat"
        )
    ) || is_turbine(tags)
        || is_telecom_mast(tags)
        || matches!(
            tag(tags, "man_made"),
            Some("utility_pole" | "antenna" | "satellite_dish" | "communications_dish")
        )
        || tag(tags, "telecom") == Some("antenna")
}

/// A support's design from the ground, as Röntgen draws it
fn design_picture(tags: &Tags) -> String {
    let pole = tag(tags, "power") != Some("tower");
    let design = tag(tags, "design").unwrap_or("");
    let known = match design {
        "one-level" | "semi-horizontal_one-level" => "1_level",
        "two-level" => "2_level",
        "three-level" | "armless_three-level" => "3_level",
        "four-level" | "six-level" | "nine-level" => "4_level",
        "asymmetric" => "asymmetric",
        "triangle" => "triangle",
        "flag" => "flag",
        "delta" => "delta",
        "armless_asymmetric" => "asymmetric_armless",
        "armless_triangle" => "triangle_armless",
        "semi-vertical" => "flag_armless",
        "donau" => "donau",
        "donau;one-level" => "donau_1_level",
        "donau_inverse" | "inverse_donau" => "donau_inverse",
        "barrel" => "barrel",
        "barrel;one-level" => "barrel_1_level",
        "delta_two-level" => "delta_2_level",
        "delta_three-level" => "delta_3_level",
        "y-frame" => "y_frame",
        "x-frame" => "x_frame",
        "h-frame" => "h_frame",
        "h-frame_two-level" => "h_frame_2_level",
        "h-frame_three-level" => "h_frame_3_level",
        "guyed_h-frame" => "guyed_h_frame",
        "guyed_v-frame" => "guyed_v_frame",
        "portal" | "guyed_portal" => "portal",
        "portal_two-level" => "portal_2_level",
        "portal_three-level" => "portal_3_level",
        "monopolar" | "guyed_monopolar" => "monopolar",
        "guyed_delta" => "delta",
        _ => "",
    };
    let on_poles = [
        "1_level",
        "2_level",
        "3_level",
        "4_level",
        "asymmetric",
        "asymmetric_armless",
        "delta",
        "flag",
        "flag_armless",
        "triangle",
        "triangle_armless",
    ];
    if known.is_empty() {
        let usual = if pole {
            "temaki-power_pole"
        } else {
            "temaki-power_tower"
        };
        return usual.to_owned();
    }
    // (frames of poles look as a tower's do, and an armless design is a pole's)
    if pole && on_poles.contains(&known) {
        format!("roentgen-power_pole_{known}")
    } else {
        format!("roentgen-power_tower_{}", known.trim_end_matches("_armless"))
    }
}

/// The badge beside a support or a piece of equipment: what it looks like from the ground, and what is tagged of it
fn badge(tags: &Tags, id: Id) -> Option<Sign> {
    let row = crate::values::point(tags);
    // (its `ref` is the map's own label beside it)
    let note = row.as_ref().map_or_else(String::new, |p| p.note.clone());
    let (picture, colour) = match tag(tags, "power") {
        Some("tower" | "pole") => (design_picture(tags), BADGE),
        _ if is_telecom_mast(tags) => {
            let tower = tag(tags, "man_made") != Some("mast");
            let picture = if tower {
                "temaki-tower_communication"
            } else {
                "temaki-mast_communication"
            };
            (picture.to_owned(), net::TELECOM)
        }
        _ => {
            let p = row?;
            (p.picture, p.colour)
        }
    };
    Some(signs::badge(&picture, &note, colour).of(id))
}

/// A node's shapes and badge, or `None` for a node drawn as something else
pub fn of_node(store: &Store, id: Id, node: &Node) -> Option<Fixture> {
    let tags = &node.tags;
    if !draws(tags) {
        return None;
    }
    let place = place(store, id, node);
    let line = place.line.unwrap_or(tags);
    let volt = net::voltage_colour(tags)
        .or_else(|| place.line.map(net::colour))
        .unwrap_or(net::POWER);
    let size = net::voltages(tags)
        .first()
        .copied()
        .or_else(|| net::voltages(line).first().copied())
        .unwrap_or(10_000.0);
    let mut from = NEAR_ZOOM;
    // (its shapes, and how far across the line its badge must stand to clear them)
    let (marks, clear) = match tag(tags, "power") {
        Some("tower") => {
            from = FAR_ZOOM;
            tower(&place, tags)
        }
        Some("pole") => pole(&place, tags),
        Some("portal") => {
            let reach = place.line.map_or(4.0, net::reach) * place.stretch + 1.0;
            let mut out = vec![];
            frame_of(&place, reach, reach + 0.3, 0.6, material(tags, STEEL), &mut out);
            let at: Vec<(f64, f64)> = place.wires().iter().map(|w| (0.0, *w)).collect();
            insulators(&place, tags, &at, 0.25, &mut out);
            (out, reach)
        }
        Some("terminal") => {
            let reach = place.line.map_or(0.8, net::reach).max(0.8) * place.stretch;
            let wall = bar(place.p(0.0, -reach - 0.3), place.p(0.0, reach + 0.3), 0.35);
            let mut out = vec![edged(wall, CONCRETE, STEEL_EDGE, 1.2)];
            let at: Vec<(f64, f64)> = place.wires().iter().map(|w| (0.0, *w)).collect();
            insulators(&place, tags, &at, 0.22, &mut out);
            (out, reach)
        }
        Some("insulator") => {
            let mut out = vec![];
            for w in place.wires() {
                for k in -1..=1 {
                    let at = place.p(f64::from(k) * 0.42, w);
                    out.push(edged(block(at, place.along, 0.24, 0.6), GLASS, STEEL_EDGE, 0.8));
                }
            }
            (out, place.wires().last().map_or(0.5, |w| w.abs() + 0.5))
        }
        Some("connection") => {
            let dots = place.wires().into_iter();
            let out = dots
                .map(|w| edged(circle(place.p(0.0, w), 0.35), volt, PALE, 1.2))
                .collect();
            (out, place.wires().last().map_or(0.5, |w| w.abs() + 0.5))
        }
        Some("switch") => {
            let reach = place.wires().last().map_or(1.0, |w| w.abs() + 1.5);
            (switch(&place, tags), reach)
        }
        Some(kind @ ("transformer" | "compensator")) => {
            let long = (size / 30_000.0).sqrt().clamp(0.5, 4.0) * 2.4;
            let kind = match tag(tags, "compensator") {
                _ if kind == "transformer" => "",
                Some("capacitor" | "series_capacitor" | "shunt_capacitor" | "filter") => "capacitor",
                Some("reactor" | "shunt_reactor" | "series_reactor") => "reactor",
                _ => "",
            };
            (
                tank([0.0, 0.0], place.along, long, long * 0.75, kind, volt),
                long * 0.55,
            )
        }
        Some("heliostat") => {
            let glass = block([0.0, 0.0], place.along, 3.0, 4.0);
            let mut out = vec![edged(glass, [150, 200, 232, 255], PALE, 1.2)];
            out.push(thin(vec![place.p(-1.5, 0.0), place.p(1.5, 0.0)], 1.0, PALE));
            (out, 2.4)
        }
        _ if is_turbine(tags) => {
            from = FAR_ZOOM;
            turbine(tags)
        }
        _ => match tag(tags, "man_made") {
            Some("utility_pole") => pole(&place, tags),
            Some(kind @ ("satellite_dish" | "communications_dish")) => {
                let usual = if kind == "satellite_dish" { 3.0 } else { 15.0 };
                let r = (metres(tags, "diameter").unwrap_or(usual) / 2.0).clamp(0.3, 60.0);
                if r > 5.0 {
                    from = FAR_ZOOM;
                }
                let faces = tag(tags, "direction").and_then(bearing).unwrap_or(180.0);
                let mut out = vec![];
                dish([0.0, 0.0], r, faces.to_radians(), &mut out);
                (out, r)
            }
            _ if is_telecom_mast(tags) => {
                from = FAR_ZOOM;
                mast(tags)
            }
            _ => (antenna(tags), 1.4),
        },
    };
    let beside = place.p(0.0, clear + 1.8);
    Some(Fixture {
        badge: badge(tags, id).map(|sign| (beside, sign)),
        from,
        ..Fixture::of((node.lon, node.lat), marks)
    })
}

/// Words on a pill in their network's colour
fn words(text: String, [r, g, b, _]: Colour) -> Label {
    // (the sum's weights are how bright each colour looks)
    let bright = (u32::from(r) * 299 + u32::from(g) * 587 + u32::from(b) * 114) / 1000;
    Label {
        text,
        background: [r, g, b, 235],
        colour: if bright > 140 {
            [20, 22, 26, 255]
        } else {
            [255, 255, 255, 255]
        },
    }
}

/// The words along a line, in the middle of its spans, no closer than [`WORDS_EVERY_M`]
fn line_words(tags: &Tags, points: &[(f64, f64)]) -> Vec<Fixture> {
    let Some(text) = net::line_words(tags) else {
        return vec![];
    };
    let label = words(text, net::colour(tags));
    let frame = Frame::new(points[0]);
    let line_m: Vec<Point> = points.iter().map(|p| frame.metres(*p)).collect();
    let mut out = vec![];
    let mut since = f64::INFINITY;
    for w in line_m.windows(2) {
        let v = sub(w[1], w[0]);
        let long = len(v);
        if long > 12.0 && since + long / 2.0 >= WORDS_EVERY_M {
            let angle = v[1].atan2(v[0]);
            let from = if long > 80.0 { 16 } else { 18 };
            out.push(Fixture {
                words: Some((angle, from, label.clone())),
                from: FAR_ZOOM,
                ..Fixture::of(frame.place(add(w[0], scale(v, 0.5))), vec![])
            });
            since = long / 2.0;
        } else {
            since += long;
        }
    }
    out
}

/// A portal mapped along its beam (`power=portal`, `catenary_portal`): its beam, with a leg at each node
fn portal(tags: &Tags, points: &[(f64, f64)]) -> Fixture {
    let frame = Frame::new(points[0]);
    let beam: Vec<Point> = points.iter().map(|p| frame.metres(*p)).collect();
    let colour = material(tags, STEEL);
    let mut marks = vec![];
    for w in beam.windows(2) {
        marks.push(edged(bar(w[0], w[1], 0.9), colour, STEEL_EDGE, 1.0));
        // (its bracing)
        if let Some(d) = unit(sub(w[1], w[0])) {
            let steps = (len(sub(w[1], w[0])) / 1.2).clamp(1.0, 60.0) as usize;
            let n = right_of(d);
            let zig = (0..=steps).map(|k| {
                let at = add(w[0], scale(sub(w[1], w[0]), k as f64 / steps as f64));
                add(at, scale(n, if k % 2 == 0 { 0.4 } else { -0.4 }))
            });
            marks.push(thin(zig.collect(), 0.7, STEEL_EDGE));
        }
    }
    let ends = beam.first().into_iter().chain(beam.last());
    for (p, d) in ends.zip([sub(beam[1], beam[0]), sub(beam[beam.len() - 1], beam[beam.len() - 2])]) {
        if let Some(d) = unit(d) {
            marks.push(edged(block(*p, d, 1.0, 1.8), colour, STEEL_EDGE, 1.2));
        }
    }
    Fixture::of(points[0], marks)
}

/// What is drawn in an area of a network: the machine in a transformer's, a turbine's blades, a dish; along the edge of a
/// site its voltages
fn of_area(tags: &Tags, points: &[(f64, f64)]) -> Vec<Fixture> {
    let frame = Frame::new(points[0]);
    let ring: Vec<Point> = points.iter().map(|p| frame.metres(*p)).collect();
    let corners = &ring[..ring.len() - 1];
    let middle = scale(
        corners.iter().fold([0.0, 0.0], |m, p| add(m, *p)),
        1.0 / corners.len() as f64,
    );
    let Some(longest) = ring
        .windows(2)
        .max_by(|a, b| len(sub(a[1], a[0])).total_cmp(&len(sub(b[1], b[0]))))
    else {
        return vec![];
    };
    let edge = sub(longest[1], longest[0]);
    let Some(d) = unit(edge) else { return vec![] };
    let span = |d: Point| {
        let along = corners.iter().map(|p| dot(sub(*p, middle), d));
        let (lo, hi) = along.fold((0.0f64, 0.0f64), |(lo, hi), a| (lo.min(a), hi.max(a)));
        hi - lo
    };
    let (long, wide) = (span(d), span(right_of(d)));
    let mut out = vec![];
    let here = |marks: Vec<Mark>| Fixture::of(frame.place(middle), marks);
    let volt = net::voltage_colour(tags).unwrap_or(net::POWER);
    match tag(tags, "power") {
        _ if set(tags, "building").is_some() => {}
        Some("transformer") => {
            let marks = tank([0.0, 0.0], d, long * 0.85, wide * 0.85, "", volt);
            out.push(here(marks));
        }
        Some("compensator") => {
            let kind = if tag(tags, "compensator").is_some_and(|c| c.contains("reactor")) {
                "reactor"
            } else {
                "capacitor"
            };
            out.push(here(tank([0.0, 0.0], d, long * 0.85, wide * 0.85, kind, volt)));
        }
        Some("generator") if is_turbine(tags) => out.push(Fixture {
            from: FAR_ZOOM,
            ..here(turbine(tags).0)
        }),
        _ => {}
    }
    match tag(tags, "man_made") {
        Some("satellite_dish" | "communications_dish") => {
            let faces = tag(tags, "direction").and_then(bearing).unwrap_or(180.0);
            let mut marks = vec![];
            dish([0.0, 0.0], long.min(wide) / 2.0, faces.to_radians(), &mut marks);
            out.push(here(marks));
        }
        _ if is_telecom_mast(tags) => {
            let mut marks = vec![];
            aerials(tags, long.min(wide) * 0.3, &mut marks);
            out.push(here(marks));
        }
        _ => {}
    }
    let volts = net::voltages(tags);
    let site = matches!(
        tag(tags, "power"),
        Some("substation" | "plant" | "switchgear" | "converter")
    );
    if site && !volts.is_empty() {
        // (inside its longest side)
        let inward = {
            let n = right_of(d);
            let to = sub(middle, longest[0]);
            if dot(n, to) > 0.0 { n } else { scale(n, -1.0) }
        };
        let side = len(edge);
        let at = add(add(longest[0], scale(edge, 0.5)), scale(inward, (wide * 0.12).min(3.0)));
        let from = if side > 70.0 {
            16
        } else if side > 20.0 {
            18
        } else {
            19
        };
        out.push(Fixture {
            words: Some((d[1].atan2(d[0]), from, words(net::volts_in_words(&volts), volt))),
            from: FAR_ZOOM,
            ..Fixture::of(frame.place(at), vec![])
        });
    }
    out
}

/// Whether a way may have fixtures of a network
pub fn is_way(tags: &Tags) -> bool {
    net::network(tags).is_some() || is_telecom_mast(tags) || tag(tags, "man_made").is_some_and(|m| m.ends_with("_dish"))
}

/// A way's fixtures: a line's words, a portal, what stands in a site
pub fn of_way(tags: &Tags, points: &[(f64, f64)]) -> Vec<Fixture> {
    if net::is_wire(tags) {
        return line_words(tags, points);
    }
    if points.len() > 3 && points.first() == points.last() {
        return of_area(tags, points);
    }
    if matches!(tag(tags, "power"), Some("portal" | "catenary_portal")) {
        return vec![portal(tags, points)];
    }
    // (an insulator as long as it is: its discs along it)
    if tag(tags, "power") == Some("insulator") {
        let frame = Frame::new(points[0]);
        let string: Vec<Point> = points.iter().map(|p| frame.metres(*p)).collect();
        let discs = line(string.clone(), 0.6, 0.2, 0.15, GLASS, false);
        return vec![Fixture::of(points[0], vec![thin(string, 1.2, STEEL_EDGE), discs])];
    }
    vec![]
}
