//! Reference lines: each road's smooth centre line (the third stage starts here). The road's nodes, in metres, with
//! each corner rounded by a circular arc no tighter than half the road's width there, so that lines offset from it
//! by up to half the width (the lanes' edges and kerbs) never fold back on themselves.
//!
//! Corners stay as close to the way as that allows: each is rounded with the tightest arc allowed, so the line
//! leaves the way only by the arc's bulge. Where two corners are too close for both arcs, the corners are merged
//! (two bends the same way become one, at the meeting of the lines either side) or, for a bend each way, replaced
//! by the point between them. Arcs are drawn as chords turning at most [`MAX_TURN_DEG`] each, so the line never
//! kinks by more: the yardstick's check 3 for each road.

use crate::json::Json;

/// The most a reference line turns at any of its points, in degrees
pub const MAX_TURN_DEG: f64 = 2.0;
/// Corners turning less than this are left as they are, in radians (about 0.01°)
const STRAIGHT: f64 = 2e-4;

pub type Point = [f64; 2];

pub(crate) fn sub(a: Point, b: Point) -> Point {
    [a[0] - b[0], a[1] - b[1]]
}
pub(crate) fn add(a: Point, b: Point) -> Point {
    [a[0] + b[0], a[1] + b[1]]
}
pub(crate) fn scale(a: Point, k: f64) -> Point {
    [a[0] * k, a[1] * k]
}
pub(crate) fn len(a: Point) -> f64 {
    crate::hypot(a[0], a[1])
}
pub(crate) fn unit(a: Point) -> Point {
    let l = len(a);
    if l == 0.0 { [0.0, 0.0] } else { scale(a, 1.0 / l) }
}
fn cross(a: Point, b: Point) -> f64 {
    a[0] * b[1] - a[1] * b[0]
}
pub(crate) fn dot(a: Point, b: Point) -> f64 {
    a[0] * b[0] + a[1] * b[1]
}

/// The signed turn at `b` going from `a` through `b` to `c`, in radians: positive to the left
pub fn turn(a: Point, b: Point, c: Point) -> f64 {
    let (u, v) = (sub(b, a), sub(c, b));
    cross(u, v).atan2(dot(u, v))
}

/// The distance from `p` to the segment `a`–`b`
pub(crate) fn to_segment(p: Point, a: Point, b: Point) -> f64 {
    let ab = sub(b, a);
    let l2 = dot(ab, ab);
    let t = if l2 == 0.0 {
        0.0
    } else {
        (dot(sub(p, a), ab) / l2).clamp(0.0, 1.0)
    };
    len(sub(p, add(a, scale(ab, t))))
}

/// The distance from `p` to a polyline
pub fn to_line(p: Point, line: &[Point]) -> f64 {
    match line {
        [] => f64::INFINITY,
        [a] => len(sub(p, *a)),
        _ => line
            .windows(2)
            .map(|w| to_segment(p, w[0], w[1]))
            .fold(f64::INFINITY, f64::min),
    }
}

/// Where the lines through `a`–`b` and `c`–`d` meet, if they aren't parallel
fn meet(a: Point, b: Point, c: Point, d: Point) -> Option<Point> {
    let (r, s) = (sub(b, a), sub(d, c));
    let den = cross(r, s);
    if den.abs() < 1e-12 {
        return None;
    }
    let t = cross(sub(c, a), s) / den;
    Some(add(a, scale(r, t)))
}

/// A reference line, in metres in the road's own frame
#[derive(Clone, Debug, PartialEq)]
pub struct ReferenceLine {
    pub points: Vec<Point>,
    /// the tightest arc used, in metres (infinite for a straight line)
    pub tightest: f64,
    /// how far the line strays from the road's nodes at most, in metres
    pub deviation: f64,
    /// corners merged or replaced because they were too close for their arcs
    pub merged: usize,
    /// pairs of corners too close for arcs of half the road's width that couldn't be merged without the line
    /// leaving the road: their arcs are tighter, as wide as the side between them allows
    pub squeezed: usize,
    /// the points where the road turns back on itself (a cusp, sharper than [`CUSP_DEG`]): left as corners, as
    /// the ways bend there, by index in `points`
    pub cusps: Vec<usize>,
}

/// A road that turns more than this at a node turns back on itself, as two carriageways joined at a tip do: the
/// line is left with a corner there, in degrees
pub const CUSP_DEG: f64 = 120.0;

/// Builds a road's reference line from its points in metres and, for each segment between them, the road's width
/// there. A loop (first point = last) is rounded all the way round. Where the road turns back on itself (a cusp),
/// the line keeps the corner and each part either side is rounded on its own.
pub fn reference_line(points: &[Point], widths: &[f64]) -> ReferenceLine {
    let n = points.len();
    // the next point along that isn't in the same place, either way
    let distinct = |i: usize, step: isize| -> Option<usize> {
        let mut j = i as isize + step;
        while j >= 0 && (j as usize) < n {
            if len(sub(points[j as usize], points[i])) >= 0.05 {
                return Some(j as usize);
            }
            j += step;
        }
        None
    };
    let is_loop = n > 3 && len(sub(points[0], points[n - 1])) < 1e-9;
    let cusp_at = |i: usize| -> bool {
        let (before, after) = if is_loop && (i == 0 || i == n - 1) {
            (distinct(n - 1, -1), distinct(0, 1))
        } else {
            (distinct(i, -1), distinct(i, 1))
        };
        match (before, after) {
            (Some(a), Some(c)) => turn(points[a], points[i], points[c]).abs() > CUSP_DEG.to_radians(),
            _ => false,
        }
    };
    let mut cusps: Vec<usize> = (1..n.saturating_sub(1)).filter(|&i| cusp_at(i)).collect();
    if cusps.is_empty() && !(is_loop && cusp_at(0)) {
        return smooth(points, widths, is_loop);
    }
    // a loop is cut open at a cusp, its first if its start isn't one
    let (points, widths): (Vec<Point>, Vec<f64>) = if is_loop {
        let start = if cusp_at(0) { 0 } else { cusps[0] };
        let order: Vec<usize> = (0..n - 1).map(|k| (start + k) % (n - 1)).chain([start]).collect();
        let ws = (0..n - 1)
            .map(|k| widths.get((start + k) % (n - 1)).copied().unwrap_or(0.0))
            .collect();
        cusps = (1..n - 1).filter(|&k| cusp_at(order[k])).collect();
        (order.iter().map(|&i| points[i]).collect(), ws)
    } else {
        (points.to_vec(), widths.to_vec())
    };
    let mut line = ReferenceLine {
        points: Vec::new(),
        tightest: f64::INFINITY,
        deviation: 0.0,
        merged: 0,
        squeezed: 0,
        cusps: Vec::new(),
    };
    let mut from = 0;
    for &to in cusps.iter().chain([&(points.len() - 1)]) {
        let part = smooth(
            &points[from..=to],
            &widths[from.min(widths.len())..to.min(widths.len())],
            false,
        );
        if !line.points.is_empty() {
            line.cusps.push(line.points.len() - 1);
        }
        let skip = usize::from(!line.points.is_empty());
        line.points.extend(part.points.into_iter().skip(skip));
        line.tightest = line.tightest.min(part.tightest);
        line.deviation = line.deviation.max(part.deviation);
        line.merged += part.merged;
        line.squeezed += part.squeezed;
        from = to;
    }
    line
}

/// A line with no cusps, rounded; a loop all the way round
fn smooth(points: &[Point], widths: &[f64], is_loop: bool) -> ReferenceLine {
    // points with the radius each corner needs: half the widest road at it
    let mut pts: Vec<(Point, f64)> = Vec::with_capacity(points.len());
    for (i, p) in points.iter().enumerate() {
        let w = |s: usize| widths.get(s).copied().unwrap_or(0.0);
        let width = w(i.saturating_sub(1)).max(w(i.min(points.len().saturating_sub(2))));
        let radius = (width / 2.0).max(0.5);
        match pts.last_mut() {
            // the same point twice: keep one, needing the larger radius
            Some((q, r)) if len(sub(*p, *q)) < 0.05 => *r = r.max(radius),
            _ => pts.push((*p, radius)),
        }
    }
    if is_loop {
        // start in the middle of the longest side, so the line's ends meet on a straight
        pts.pop();
        let n = pts.len();
        let longest = (0..n).max_by(|&a, &b| {
            let la = len(sub(pts[(a + 1) % n].0, pts[a].0));
            let lb = len(sub(pts[(b + 1) % n].0, pts[b].0));
            la.total_cmp(&lb)
        });
        if let Some(i) = longest {
            let mid = scale(add(pts[i].0, pts[(i + 1) % n].0), 0.5);
            let mut rotated = vec![(mid, 0.5)];
            rotated.extend((1..=n).map(|k| pts[(i + k) % n]));
            rotated.push((mid, 0.5));
            pts = rotated;
        }
    }

    let mut merged = 0;
    let mut squeezed = 0;
    // round the corners, merging those too close for their arcs, until every arc fits
    loop {
        let n = pts.len();
        if n < 3 {
            break;
        }
        // drop straight-through points
        let before = pts.len();
        let mut i = 1;
        while i + 1 < pts.len() {
            if turn(pts[i - 1].0, pts[i].0, pts[i + 1].0).abs() < STRAIGHT {
                let r = pts[i].1;
                pts.remove(i);
                pts[i].1 = pts[i].1.max(r);
            } else {
                i += 1;
            }
        }
        if pts.len() != before {
            continue;
        }
        let tangent = |i: usize| -> f64 {
            if i == 0 || i + 1 >= pts.len() {
                return 0.0;
            }
            let t = turn(pts[i - 1].0, pts[i].0, pts[i + 1].0).abs();
            pts[i].1 * (t / 2.0).tan()
        };
        // the side whose corners overrun it most
        let worst = (0..n - 1)
            .map(|s| {
                let need = tangent(s) + tangent(s + 1);
                (s, need / len(sub(pts[s + 1].0, pts[s].0)).max(1e-9))
            })
            .filter(|(_, ratio)| *ratio > 1.0 + 1e-9)
            .max_by(|a, b| a.1.total_cmp(&b.1));
        let Some((s, _)) = worst else { break };
        let (a, b) = (s, s + 1);
        let r = pts[a].1.max(pts[b].1);
        let mut next = pts.clone();
        if a == 0 {
            // a corner too near the road's end: the end stays, the corner goes
            next.remove(b);
            next[a].1 = next[a].1.max(r);
        } else if b == n - 1 {
            next.remove(a);
            next[a].1 = next[a].1.max(r);
        } else {
            let ta = turn(pts[a - 1].0, pts[a].0, pts[b].0);
            let tb = turn(pts[a].0, pts[b].0, pts[b + 1].0);
            let side = len(sub(pts[b].0, pts[a].0));
            // two bends the same way: one corner where the sides either side meet, if that is near
            let joined = (ta.signum() == tb.signum() && (ta + tb).abs() < 0.95 * std::f64::consts::PI)
                .then(|| meet(pts[a - 1].0, pts[a].0, pts[b].0, pts[b + 1].0))
                .flatten()
                .filter(|m| len(sub(*m, pts[a].0)) <= side * 2.0 + r && len(sub(*m, pts[b].0)) <= side * 2.0 + r);
            let at = joined.unwrap_or_else(|| scale(add(pts[a].0, pts[b].0), 0.5));
            next[a] = (at, r);
            next.remove(b);
        }
        // the merged line must stay on the road: within half its width of every node
        // (or no further than it was, where an earlier merge took it further)
        let corners: Vec<Point> = next.iter().map(|p| p.0).collect();
        let before: Vec<Point> = pts.iter().map(|p| p.0).collect();
        let stays = |p: &Point| {
            let now = to_line(*p, &corners);
            now <= r + 1e-9 || now <= to_line(*p, &before) + 1e-9
        };
        // and never turn back on itself where the way doesn't: a corner sharper than a cusp would cut far inside it
        let sharp = (1..next.len().saturating_sub(1))
            .any(|i| turn(next[i - 1].0, next[i].0, next[i + 1].0).abs() > CUSP_DEG.to_radians());
        if !sharp && points.iter().all(stays) {
            merged += 1;
            pts = next;
        } else {
            // it would leave the road: the corners keep their places, with arcs as wide as the side between them
            // allows, tighter than half the road's width
            let need = tangent(a) + tangent(b);
            let k = len(sub(pts[b].0, pts[a].0)) / need * (1.0 - 1e-9);
            for i in [a, b] {
                pts[i].1 *= k;
            }
            squeezed += 1;
        }
    }

    // the line: straight sides, and each corner an arc drawn as chords
    let mut out: Vec<Point> = Vec::new();
    let mut tightest = f64::INFINITY;
    let n = pts.len();
    if let Some(first) = pts.first() {
        out.push(first.0);
    }
    for i in 1..n.saturating_sub(1) {
        let (p, c, q) = (pts[i - 1].0, pts[i].0, pts[i + 1].0);
        let theta = turn(p, c, q);
        let r = pts[i].1;
        let t = r * (theta.abs() / 2.0).tan();
        let (u, v) = (unit(sub(c, p)), unit(sub(q, c)));
        let start = sub(c, scale(u, t));
        tightest = tightest.min(r);
        // the arc's centre, to the left for a left turn
        let normal = if theta > 0.0 { [-u[1], u[0]] } else { [u[1], -u[0]] };
        let centre = add(start, scale(normal, r));
        let steps = (theta.abs().to_degrees() / (MAX_TURN_DEG * 0.95)).ceil().max(1.0) as usize;
        let from = sub(start, centre);
        out.push(start);
        for k in 1..steps {
            let a = theta * k as f64 / steps as f64;
            let (sin, cos) = a.sin_cos();
            out.push(add(
                centre,
                [from[0] * cos - from[1] * sin, from[0] * sin + from[1] * cos],
            ));
        }
        out.push(add(c, scale(v, t)));
    }
    if n > 1 {
        out.push(pts[n - 1].0);
    }
    out.dedup_by(|a, b| len(sub(*a, *b)) < 1e-6);

    let deviation = points.iter().map(|p| to_line(*p, &out)).fold(0.0, f64::max);
    ReferenceLine {
        points: out,
        tightest,
        deviation,
        merged,
        squeezed,
        cusps: Vec::new(),
    }
}

impl ReferenceLine {
    /// The most the line turns at any point but its cusps, in degrees
    pub fn max_turn_deg(&self) -> f64 {
        self.points
            .windows(3)
            .enumerate()
            .filter(|(i, _)| !self.cusps.contains(&(i + 1)))
            .map(|(_, w)| turn(w[0], w[1], w[2]).abs().to_degrees())
            .fold(0.0, f64::max)
    }

    pub fn to_json(&self) -> Json {
        Json::obj([
            (
                "tightest",
                Some(if self.tightest.is_finite() {
                    Json::Num(self.tightest)
                } else {
                    Json::Null
                }),
            ),
            ("deviation", Some(self.deviation.into())),
            ("merged", Some((self.merged as u32).into())),
            ("squeezed", Some((self.squeezed as u32).into())),
            ("cusps", Some((self.cusps.len() as u32).into())),
            ("maxTurn", Some(self.max_turn_deg().into())),
        ])
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn check(line: &ReferenceLine, width: f64) {
        assert!(line.max_turn_deg() <= MAX_TURN_DEG, "turns {}°", line.max_turn_deg());
        assert!(line.tightest >= width / 2.0 - 1e-9, "an arc of {} m", line.tightest);
    }

    #[test]
    fn a_straight_road_is_its_way() {
        let line = reference_line(&[[0.0, 0.0], [50.0, 0.0], [100.0, 0.0]], &[7.0, 7.0]);
        assert_eq!(line.points, [[0.0, 0.0], [100.0, 0.0]]);
        assert_eq!(line.deviation, 0.0);
    }

    #[test]
    fn a_corner_is_rounded_no_tighter_than_half_the_width() {
        let line = reference_line(&[[0.0, 0.0], [50.0, 0.0], [50.0, 50.0]], &[7.3, 7.3]);
        check(&line, 7.3);
        // a right angle rounded with a 3.65 m arc strays 3.65 × (√2 − 1) from the corner
        assert!(
            (line.deviation - 3.65 * (2f64.sqrt() - 1.0)).abs() < 1e-6,
            "{}",
            line.deviation
        );
        assert_eq!(line.merged, 0);
    }

    #[test]
    fn a_zigzag_of_close_nodes_is_merged_into_a_smooth_line() {
        // the yellow kinks of the plan's figure: nodes a few metres apart, bending each way
        let pts = [
            [0.0, 0.0],
            [20.0, 0.0],
            [23.0, 1.5],
            [26.0, -1.5],
            [29.0, 1.5],
            [32.0, 0.0],
            [60.0, 0.0],
        ];
        let line = reference_line(&pts, &[7.0; 6]);
        check(&line, 7.0);
        assert!(line.merged > 0);
        assert!(line.deviation < 3.0, "{}", line.deviation);
    }

    #[test]
    fn a_curve_drawn_with_many_nodes_stays_on_its_nodes() {
        // a 40 m radius bend drawn with a node every 5°
        let pts: Vec<Point> = (0..=18)
            .map(|k| {
                let a = (k as f64 * 5.0).to_radians();
                [40.0 * a.sin(), 40.0 * (1.0 - a.cos())]
            })
            .collect();
        let line = reference_line(&pts, &[7.0; 18]);
        check(&line, 7.0);
        assert!(line.deviation < 0.02, "{}", line.deviation);
        assert_eq!(line.merged, 0);
    }

    #[test]
    fn a_loop_is_rounded_all_the_way_round() {
        let line = reference_line(
            &[[0.0, 0.0], [30.0, 0.0], [30.0, 30.0], [0.0, 30.0], [0.0, 0.0]],
            &[8.0; 4],
        );
        check(&line, 8.0);
        let (first, last) = (line.points[0], line.points[line.points.len() - 1]);
        assert!(len(sub(first, last)) < 1e-9);
        // and its ends meet in a straight line, so there is no kink where they join
        let n = line.points.len();
        assert!(
            turn(line.points[n - 2], line.points[0], line.points[1])
                .abs()
                .to_degrees()
                < MAX_TURN_DEG
        );
    }

    #[test]
    fn a_hairpin_narrower_than_the_road_keeps_to_the_way() {
        // a U-turn 4 m across on a road 6 m wide: arcs of 3 m can't fit, and merging would cut the U off
        let line = reference_line(&[[0.0, 0.0], [30.0, 0.0], [30.5, 3.0], [0.0, 4.0]], &[6.0; 3]);
        assert!(line.max_turn_deg() <= MAX_TURN_DEG);
        assert_eq!((line.merged, line.squeezed), (0, 1));
        assert!(line.tightest < 3.0 && line.tightest > 1.0, "{}", line.tightest);
        assert!(line.deviation < 1.5, "{}", line.deviation);
    }

    #[test]
    fn a_road_turning_back_on_itself_keeps_the_corner() {
        // two carriageways joined at a tip, as at a Y fork: out 300 m, back 300 m beside the first, 8 m off
        let pts = [[0.0, 0.0], [150.0, 0.0], [300.0, 0.0], [150.0, 8.0], [0.0, 8.0]];
        let line = reference_line(&pts, &[7.0; 4]);
        check(&line, 7.0);
        assert_eq!(line.cusps.len(), 1);
        assert_eq!(line.points[line.cusps[0]], [300.0, 0.0]);
        assert!(line.deviation < 0.1, "{}", line.deviation);
        // and a loop of them, closed at the start
        let pts = [[0.0, 0.0], [300.0, 0.0], [150.0, 8.0], [0.0, 0.0]];
        let line = reference_line(&pts, &[7.0; 3]);
        check(&line, 7.0);
        assert!(!line.cusps.is_empty());
        assert!(line.deviation < 20.0, "{}", line.deviation);
    }
}
