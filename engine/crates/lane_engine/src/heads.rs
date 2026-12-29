//! Where a road widens at one of its nodes (plan step 10a): turning heads at a road's end or along it
//! (`highway=turning_circle|turning_loop`), passing places (`highway=passing_place`) and emergency bays
//! (`highway=emergency_bay`). Each is a surface under the road's lanes, over its roadside strips, with the kerb round
//! it, and the road's own edge lines stop where they cross it, so road and head read as one surface.
//!
//! - **Turning heads** have the shape `turning_circle=*` gives (wiki: Key:turning_circle): `circle` (the default),
//!   `oval`, `square`, `hammer`, or `knuckle` (a bulge on the outside of a bend); `diameter=*` across, else 12 m or
//!   twice the road's width. At a dead end the road stops at the head's mouth ([`end_trim`]) and its kerbs flare out
//!   into it; a loop has its island (`inner_diameter=*`). The road's pavement goes round the kerb. A head mapped as an
//!   area (`area:highway=turning_circle`, or any road area round the node) is drawn as that area instead.
//! - **Passing places** are 20 m bays 3 m deep, tapered, on the side `direction=forward|backward` gives (beside that
//!   traffic), else `passing_place=left|right`, else both.
//! - **Emergency bays** are 100 m laybys with 30 m tapers, 4.6 m deep, past any shoulder, on their traffic's side.

use crate::crossings::{Cross, cross};
use crate::fit::{Section, SectionLines, inside};
use crate::network::is_lane_road;
use crate::reference::{Point, add, dot, len, scale, sub};
use crate::regions::tag;
use crate::store::{Id, Store, Tags};
use crate::tags::lanes::DriveSide;

/// How far a head's kerbs flare back along the road, for a head of radius `r`, metres
fn flare(r: f64) -> f64 {
    (r * 0.6).clamp(2.0, 6.0)
}
/// A hammerhead's kerbs turn into its bar over this much
const HAMMER_FLARE_M: f64 = 2.5;

/// A widening of a road at one of its nodes, in the road's metres
#[derive(Clone, Debug, PartialEq)]
pub struct Head {
    pub node: Id,
    pub ring: Vec<Point>,
    pub kerbs: Vec<Vec<Point>>,
    /// the road's pavement carried round each kerb: the kerb's points, then as many along its outer edge back
    pub pavements: Vec<Vec<Point>>,
    /// the island in the middle of a turning loop
    pub island: Option<Vec<Point>>,
    /// an emergency bay, whose surface is orange
    pub emergency: bool,
}

/// Whether a node is a turning head
pub fn is_head(tags: &Tags) -> bool {
    matches!(tag(tags, "highway"), Some("turning_circle" | "turning_loop"))
}

/// A head's radius, for a road `width` wide
fn radius(tags: &Tags, width: f64) -> f64 {
    let across = crate::features::metres(tags, "diameter").unwrap_or((2.0 * width).max(12.0));
    (across / 2.0).max(width / 2.0 + 1.5)
}

fn hammer(tags: &Tags) -> bool {
    tag(tags, "turning_circle") == Some("hammer")
}

/// A hammerhead's bar: how far it reaches either side, and how deep it is
fn bar(tags: &Tags, width: f64) -> (f64, f64) {
    (radius(tags, width).max(width / 2.0 + 6.0), (width * 0.9).max(5.5))
}

/// How far short of its last node a dead end stops at a turning head there, for a road `width` wide: where the head's
/// kerbs begin; 0 at any other node
pub fn end_trim(tags: &Tags, width: f64) -> f64 {
    if !is_head(tags) {
        return 0.0;
    }
    if hammer(tags) {
        return bar(tags, width).1 * 0.35 + HAMMER_FLARE_M;
    }
    let r = radius(tags, width);
    let half = width / 2.0;
    match tag(tags, "turning_circle") {
        Some("square") => r * 0.54 + flare(r),
        Some("oval") => r * 0.75 + flare(r),
        _ => (r * r - half * half).max(0.0).sqrt() + flare(r),
    }
}

/// Points round an ellipse, `a` along `u` and `b` along `v`
fn ellipse(centre: Point, u: Point, v: Point, a: f64, b: f64, steps: usize) -> Vec<Point> {
    (0..steps)
        .map(|i| {
            let t = i as f64 / steps as f64 * std::f64::consts::TAU;
            add(centre, add(scale(u, a * t.cos()), scale(v, b * t.sin())))
        })
        .collect()
}

/// A rectangle from `u0` to `u1` along `u` and `v0` to `v1` along `v`, its corners rounded by `r`
fn rounded(centre: Point, u: Point, v: Point, [u0, u1]: [f64; 2], [v0, v1]: [f64; 2], r: f64) -> Vec<Point> {
    let corners = [
        (u1 - r, v1 - r, 0.0),
        (u0 + r, v1 - r, 90.0),
        (u0 + r, v0 + r, 180.0),
        (u1 - r, v0 + r, 270.0),
    ];
    let mut out = vec![];
    for (cu, cv, start) in corners {
        for k in 0..=6 {
            let t = f64::to_radians(start + f64::from(k) * 15.0);
            out.push(add(centre, add(scale(u, cu + r * t.cos()), scale(v, cv + r * t.sin()))));
        }
    }
    out
}

/// The convex hull of points, counter-clockwise
fn hull(points: &[Point]) -> Vec<Point> {
    let mut sorted = points.to_vec();
    sorted.sort_by(|a, b| a[0].total_cmp(&b[0]).then(a[1].total_cmp(&b[1])));
    let turn = |o: Point, a: Point, b: Point| (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
    let half = |points: &mut dyn Iterator<Item = Point>| {
        let mut out: Vec<Point> = vec![];
        for p in points {
            while out.len() >= 2 && turn(out[out.len() - 2], out[out.len() - 1], p) <= 0.0 {
                out.pop();
            }
            out.push(p);
        }
        out.pop();
        out
    };
    let mut out = half(&mut sorted.iter().copied());
    out.extend(half(&mut sorted.iter().rev().copied()));
    out
}

/// The parts of a closed ring outside `road`, each a line, as its kerbs
fn kerbs(ring: &[Point], road: &dyn Fn(Point) -> bool) -> Vec<Vec<Point>> {
    let n = ring.len();
    let outside: Vec<bool> = (0..n)
        .map(|i| !road(scale(add(ring[i], ring[(i + 1) % n]), 0.5)))
        .collect();
    // start where a run begins, so each kerb comes out in one piece
    let Some(start) = (0..n)
        .find(|&i| outside[i] && !outside[(i + n - 1) % n])
        .or_else(|| outside.iter().position(|o| *o))
    else {
        return vec![];
    };
    let mut out = vec![];
    let mut run: Vec<Point> = vec![];
    for k in 0..n {
        let i = (start + k) % n;
        if outside[i] {
            if run.is_empty() {
                run.push(ring[i]);
            }
            run.push(ring[(i + 1) % n]);
        } else if !run.is_empty() {
            out.push(std::mem::take(&mut run));
        }
    }
    if !run.is_empty() {
        out.push(run);
    }
    out
}

/// The parts of a line outside every ring (its own points where there are none): a road's edge line, open where a head
/// or bay joins the road
pub fn outside(line: &[Point], heads: &[Head]) -> Vec<Vec<Point>> {
    let near = |h: &Head| {
        let bounds = |ps: &[Point]| {
            ps.iter().fold([f64::MAX, f64::MAX, f64::MIN, f64::MIN], |b, p| {
                [b[0].min(p[0]), b[1].min(p[1]), b[2].max(p[0]), b[3].max(p[1])]
            })
        };
        let (a, b) = (bounds(line), bounds(&h.ring));
        a[0] <= b[2] && b[0] <= a[2] && a[1] <= b[3] && b[1] <= a[3]
    };
    let heads: Vec<&Head> = heads.iter().filter(|h| near(h)).collect();
    if heads.is_empty() {
        return vec![line.to_vec()];
    }
    let mut out = vec![];
    let mut run: Vec<Point> = vec![];
    for (i, w) in line.windows(2).enumerate() {
        let d = sub(w[1], w[0]);
        let steps = (len(d) / 0.25).ceil().max(1.0) as usize;
        for k in usize::from(i > 0)..=steps {
            let p = add(w[0], scale(d, k as f64 / steps as f64));
            if heads.iter().any(|h| inside(p, &h.ring)) {
                if run.len() > 1 {
                    out.push(std::mem::take(&mut run));
                }
                run.clear();
            } else {
                // (points on a straight between two samples aren't needed)
                if run.len() > 1 && k > 1 && k <= steps {
                    run.pop();
                }
                run.push(p);
            }
        }
    }
    if run.len() > 1 {
        out.push(run);
    }
    out
}

/// A line moved out from the ring it runs round, `d` metres, as a pavement round a kerb
fn round_kerb(kerb: &[Point], centre: Point, d: f64) -> Vec<Point> {
    let mut outer = crate::mesh::offset_line(kerb, d);
    let middle = kerb.len() / 2;
    if len(sub(outer[middle], centre)) < len(sub(kerb[middle], centre)) {
        outer = crate::mesh::offset_line(kerb, -d);
    }
    outer
}

/// How wide the pavement round a head is: the wider of the road's own on each side, 0 for none
fn pavement(section: &Section) -> f64 {
    section
        .road_strips()
        .iter()
        .map(|side| {
            side.iter()
                .filter(|s| !crate::paint::before_kerb(s))
                .take_while(|s| s.kind == crate::roadside::StripKind::Sidewalk)
                .map(|s| s.width)
                .sum::<f64>()
        })
        .fold(0.0, f64::max)
}

/// A dead end's head: `out` the way back along the road, `mouth` its lanes' outer edges where the road stops, to the
/// left and right looking back along it
fn end_head(node: Id, tags: &Tags, at: Point, out: Point, mouth: [Point; 2], pavement: f64) -> Head {
    let right = [out[1], -out[0]];
    let across = [dot(sub(mouth[0], at), right), dot(sub(mouth[1], at), right)];
    let width = across[1] - across[0];
    let half = width / 2.0;
    let r = radius(tags, width);
    let centre = add(at, scale(right, (across[0] + across[1]) / 2.0));
    let ahead = scale(out, -1.0);
    let kind = tag(tags, "turning_circle").unwrap_or("circle");
    let mut shift = 0.0;
    let ring = if kind == "hammer" {
        // a T: a bar across the end of the road, its inside corners filled
        let (reach, depth) = bar(tags, width);
        let p = |along: f64, x: f64| add(centre, add(scale(out, along), scale(right, x)));
        let (near, far) = (depth * 0.35, -depth * 0.65);
        let corner = 0.8;
        vec![
            mouth[1],
            p(near, half + HAMMER_FLARE_M),
            p(near, reach - corner),
            p(near - corner, reach),
            p(far + corner, reach),
            p(far, reach - corner),
            p(far, corner - reach),
            p(far + corner, -reach),
            p(near - corner, -reach),
            p(near, corner - reach),
            p(near, -half - HAMMER_FLARE_M),
            mouth[0],
        ]
    } else {
        let mut shape = match kind {
            "oval" => {
                let across = (half + 1.5).max(r * 0.75);
                shift = r * 1.3 - across;
                ellipse(add(centre, scale(ahead, shift)), ahead, right, r * 1.3, across, 40)
            }
            "square" => {
                let size = r * 0.9;
                rounded(
                    centre,
                    ahead,
                    right,
                    [-size * 0.6, size * 1.4],
                    [-size, size],
                    (size * 0.25).min(2.0),
                )
            }
            _ => ellipse(centre, ahead, right, r, r, 40),
        };
        shape.extend(mouth);
        hull(&shape)
    };
    let along = dot(sub(mouth[0], at), out).min(dot(sub(mouth[1], at), out));
    let road = |p: Point| {
        let d = sub(p, at);
        dot(d, out) > along - 0.1 && (across[0] - 0.01..=across[1] + 0.01).contains(&dot(d, right))
    };
    let island = (tag(tags, "highway") == Some("turning_loop")).then(|| {
        let inner = crate::features::metres(tags, "inner_diameter").unwrap_or(r) / 2.0;
        ellipse(add(centre, scale(ahead, shift)), ahead, right, inner, inner, 32)
    });
    finish(node, ring, &road, centre, pavement, island)
}

fn finish(
    node: Id,
    ring: Vec<Point>,
    road: &dyn Fn(Point) -> bool,
    centre: Point,
    pavement: f64,
    island: Option<Vec<Point>>,
) -> Head {
    let kerbs = kerbs(&ring, road);
    let pavements = if pavement > 0.0 {
        kerbs
            .iter()
            .map(|kerb| {
                let mut ring = kerb.clone();
                ring.extend(round_kerb(kerb, centre, pavement).into_iter().rev());
                ring
            })
            .collect()
    } else {
        vec![]
    };
    Head {
        node,
        ring,
        kerbs,
        pavements,
        island,
        emergency: false,
    }
}

/// A head along a road: round the node, its kerbs flaring out of the road's either side of it; `back` and `on` the
/// road's directions either way from the node
fn through_head(node: Id, tags: &Tags, at: Point, c: &Cross, [back, on]: [Point; 2], pavement: f64) -> Head {
    let (left, right) = (c.edges[0], c.edges[c.edges.len() - 1]);
    let width = right - left;
    let half = width / 2.0;
    let r = radius(tags, width);
    let normal = c.normal;
    let mut centre = add(at, scale(normal, (left + right) / 2.0));
    let bend = add(back, on);
    // a knuckle stands out only on the outside of its bend: looking along the road, its right or its left
    let mut sides = vec![(left, -1.0), (right, 1.0)];
    if tag(tags, "turning_circle") == Some("knuckle") {
        let l = len(bend);
        let outward = if l > 0.2 { scale(bend, -1.0 / l) } else { normal };
        centre = add(at, scale(outward, r - half));
        sides.retain(|(_, s)| dot(outward, normal) * s > 0.0);
    }
    let mut points = ellipse(centre, on, [on[1], -on[0]], r, r, 40);
    let circle = points.clone();
    for (across, side) in &sides {
        for (d, turned) in [(on, 1.0), (back, -1.0)] {
            // (this arm's own right, so the flare starts on its kerb)
            let own = scale([d[1], -d[0]], turned);
            let p = |s: f64| add(at, add(scale(d, s), scale(own, *across)));
            if !inside(add(p(0.0), scale(own, side * 0.3)), &circle) {
                continue;
            }
            let mut s = 0.0;
            while s < 3.0 * r && inside(p(s + 0.2), &circle) {
                s += 0.2;
            }
            points.push(p(s + flare(r)));
        }
    }
    let ring = hull(&points);
    let road = |p: Point| {
        [(on, 1.0), (back, -1.0)].iter().any(|&(d, turned)| {
            let own = scale([d[1], -d[0]], turned);
            let v = sub(p, at);
            dot(v, d) >= -half && (left - 0.05..=right + 0.05).contains(&dot(v, own))
        })
    };
    finish(node, ring, &road, centre, pavement, None)
}

/// A bay beside the road at a node: `half` long each way with its tapers, `flat` of it at full `depth`, out from `edge`
fn bay(node: Id, at: Point, c: &Cross, side: f64, edge: f64, [half, flat]: [f64; 2], depth: f64) -> Head {
    // (over the road's edge a little, so no seam shows along it and its edge line opens)
    let p = |along: f64, out: f64| add(at, add(scale(c.dir, along), scale(c.normal, edge + side * out)));
    let kerb = vec![p(-half, 0.0), p(-flat, depth), p(flat, depth), p(half, 0.0)];
    let mut ring = kerb.clone();
    ring.extend([p(half, -0.3), p(-half, -0.3)]);
    Head {
        node,
        ring,
        kerbs: vec![kerb],
        pavements: vec![],
        island: None,
        emergency: false,
    }
}

/// Which side of the road (its right 1, its left -1) traffic going the way's direction, or against it, is on
fn side_of(c: &Cross, forward: bool) -> f64 {
    let along = forward == c.way_forward;
    if along == c.keep_left { -1.0 } else { 1.0 }
}

/// How many ends of lane roads meet at a node (2 for a road passing through)
pub fn arms_at(store: &Store, node: Id) -> usize {
    store
        .ways_of(node)
        .iter()
        .filter_map(|&w| store.way(w).filter(|w| is_lane_road(w)))
        .map(|way| {
            let last = way.nodes.len() - 1;
            way.nodes
                .iter()
                .enumerate()
                .filter(|(_, n)| **n == node)
                .map(|(i, _)| if i == 0 || i == last { 1 } else { 2 })
                .sum::<usize>()
        })
        .sum()
}

/// The heads and bays on a road's nodes; `mapped` says whether a road area is mapped round a node, which is drawn in
/// place of a head
pub fn heads(
    store: &Store,
    nodes: &[Id],
    points: &[Point],
    sections: &[Section],
    lines: &[SectionLines],
    mapped: &dyn Fn(usize) -> bool,
) -> Vec<Head> {
    let mut out = vec![];
    let last = nodes.len() - 1;
    for (i, &id) in nodes.iter().enumerate() {
        let Some(node) = store.node(id) else { continue };
        let kind = tag(&node.tags, "highway");
        if !is_head(&node.tags) && !matches!(kind, Some("passing_place" | "emergency_bay")) {
            continue;
        }
        let Some((section, laid)) = sections.iter().zip(lines).find(|(s, _)| s.from <= i && i <= s.to) else {
            continue;
        };
        let keep_left = store.drive_side(section.way) == DriveSide::Left;
        let Some(c) = cross(section, laid, points[i], keep_left) else {
            continue;
        };
        if is_head(&node.tags) {
            let arms = arms_at(store, id);
            if arms > 2 || mapped(i) {
                continue;
            }
            let towards = |j: usize| {
                let d = sub(points[j], points[i]);
                scale(d, 1.0 / len(d).max(1e-9))
            };
            if arms == 1 && (i == 0 || i == last) {
                let (Some(l), Some(r)) = (laid.edges.first(), laid.edges.last()) else {
                    continue;
                };
                // (looking back along the road, so its sides swap at its last node)
                let (mouth, back) = if i == 0 {
                    ([l.first(), r.first()], 1)
                } else {
                    ([r.last(), l.last()], last - 1)
                };
                if let [Some(&a), Some(&b)] = mouth {
                    out.push(end_head(
                        id,
                        &node.tags,
                        points[i],
                        towards(back),
                        [a, b],
                        pavement(section),
                    ));
                }
            } else if i > 0 && i < last {
                out.push(through_head(
                    id,
                    &node.tags,
                    c.at,
                    &c,
                    [towards(i - 1), towards(i + 1)],
                    pavement(section),
                ));
            }
            continue;
        }
        let direction = tag(&node.tags, "direction");
        if kind == Some("passing_place") {
            let way_right = if c.way_forward { 1.0 } else { -1.0 };
            let sides = match (direction, tag(&node.tags, "passing_place")) {
                (Some("forward"), _) => vec![side_of(&c, true)],
                (Some("backward"), _) => vec![side_of(&c, false)],
                (_, Some("left")) => vec![-way_right],
                (_, Some("right")) => vec![way_right],
                _ => vec![-1.0, 1.0],
            };
            for side in sides {
                let edge = if side > 0.0 {
                    c.edges[c.edges.len() - 1]
                } else {
                    c.edges[0]
                };
                out.push(bay(id, c.at, &c, side, edge, [10.0, 4.0], 3.0));
            }
        } else {
            let backward = direction.map_or(
                section.layout.model.oneway == Some(crate::tags::lanes::Direction::Backward),
                |d| d == "backward",
            );
            let side = side_of(&c, !backward);
            let edge = c.kerbs[usize::from(side > 0.0)];
            out.push(Head {
                emergency: true,
                ..bay(id, c.at, &c, side, edge, [50.0, 20.0], 4.6)
            });
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::fit::inside;
    use crate::roads::Roads;
    use crate::store::{Node, Way};

    const M: f64 = 1.0 / 111_319.49;

    /// A 100 m road north from the equator, its last node (or, with `middle`, the one half way) tagged
    fn road(way: &[(&str, &str)], node: &[(&str, &str)], middle: bool) -> Roads {
        let tags =
            |list: &[(&str, &str)]| -> Tags { list.iter().map(|(k, v)| ((*k).to_owned(), (*v).to_owned())).collect() };
        let mut store = Store::new();
        for (id, y) in [(1, 0.0), (2, 50.0), (3, 100.0)] {
            let tagged = id == if middle { 2 } else { 3 };
            store.set_node(
                id,
                Node {
                    lon: 0.0,
                    lat: y * M,
                    tags: if tagged { tags(node) } else { vec![] },
                },
            );
        }
        store.set_way(
            10,
            Way {
                nodes: vec![1, 2, 3],
                tags: tags(way),
            },
        );
        let mut roads = Roads::new();
        let dirty = store.take_dirty();
        roads.update(&store, &dirty);
        roads
    }

    fn head(roads: &Roads) -> (Head, Vec<Vec<Point>>) {
        let shape = roads.shape(roads.ids()[0]).unwrap();
        (shape.heads[0].clone(), shape.lanes[0].edges.clone())
    }

    const HOME: [(&str, &str); 3] = [("highway", "residential"), ("lanes", "2"), ("width", "6")];

    #[test]
    fn a_dead_ends_road_stops_where_its_turning_circle_begins() {
        let roads = road(&HOME, &[("highway", "turning_circle"), ("diameter", "16")], false);
        let (head, edges) = head(&roads);
        // 8 m round the node, and the road stops where the flare meets it: 7.4 m to the circle and 4.8 m of flare
        for p in [[7.5, 100.0], [-7.5, 100.0], [0.0, 107.5], [0.0, 90.0]] {
            assert!(inside(p, &head.ring), "{p:?}");
        }
        assert!(!inside([8.5, 100.0], &head.ring));
        let end = edges[0].last().unwrap()[1];
        assert!((end - (100.0 - 55.0_f64.sqrt() - 4.8)).abs() < 0.2, "{end}");
        // one kerb, from one of the road's kerbs round to the other
        assert_eq!(head.kerbs.len(), 1);
        let ends = [head.kerbs[0][0], *head.kerbs[0].last().unwrap()];
        assert!(
            ends.iter()
                .all(|p| (p[1] - end).abs() < 0.2 && (p[0].abs() - 3.0).abs() < 0.2),
            "{ends:?}"
        );
    }

    #[test]
    fn a_turning_heads_shape_is_as_tagged() {
        let at = |shape: &str| {
            head(&road(
                &HOME,
                &[("highway", "turning_circle"), ("turning_circle", shape)],
                false,
            ))
            .0
        };
        // a hammerhead's bar reaches 9 m either side but not on ahead; a circle's 6 m all round
        let hammer = at("hammer");
        assert!(inside([8.5, 100.0], &hammer.ring) && !inside([0.0, 104.0], &hammer.ring));
        assert!(!inside([5.8, 95.0], &hammer.ring));
        let circle = at("circle");
        assert!(!inside([8.5, 100.0], &circle.ring) && inside([0.0, 105.5], &circle.ring));
        // an oval is longer than it is wide
        let oval = at("oval");
        assert!(inside([0.0, 109.0], &oval.ring) && !inside([5.0, 104.0], &oval.ring));
    }

    #[test]
    fn a_loop_has_its_island_and_a_pavement_goes_round() {
        let mut way = HOME.to_vec();
        way.push(("sidewalk", "both"));
        let (head, _) = head(&road(&way, &[("highway", "turning_loop"), ("diameter", "20")], false));
        assert!(head.island.is_some_and(|i| inside([0.0, 104.0], &i)));
        assert_eq!(head.pavements.len(), 1);
        assert!(inside([10.8, 100.0], &head.pavements[0]));
    }

    #[test]
    fn a_turning_circle_along_a_road_stands_out_either_side() {
        let (head, edges) = head(&road(&HOME, &[("highway", "turning_circle")], true));
        assert!(inside([5.5, 50.0], &head.ring) && inside([-5.5, 50.0], &head.ring));
        assert_eq!(head.kerbs.len(), 2);
        // the road's lanes run through, its kerb line opening where the head is
        assert_eq!(outside(&edges[0], std::slice::from_ref(&head)).len(), 2);
        assert_eq!(outside(&edges[1], &[]).len(), 1);
    }

    #[test]
    fn bays_are_beside_the_traffic_their_direction_gives() {
        // (these roads keep right: traffic along the way is on its right)
        let bays = |tags: &[(&str, &str)]| -> Vec<f64> {
            let roads = road(&HOME, tags, true);
            let shape = roads.shape(roads.ids()[0]).unwrap();
            shape.heads.iter().map(|h| h.kerbs[0][1][0]).collect()
        };
        let place = ("highway", "passing_place");
        assert_eq!(bays(&[place]).len(), 2);
        assert!((bays(&[place, ("direction", "forward")])[0] - 6.0).abs() < 0.1);
        assert!((bays(&[place, ("passing_place", "left")])[0] + 6.0).abs() < 0.1);
        assert!((bays(&[("highway", "emergency_bay"), ("direction", "backward")])[0] + 7.6).abs() < 0.1);
    }
}
