//! The arrows painted on lanes: their shapes, and where along a lane they go.
//!
//! Turn arrows are the original Lane Studio's (`modules/lanes/svg/defs.ts`): a shared stem, a curve or a bend for the
//! turn and a head, in a box 24 units tall. They stand on the approach the lane leads to, level behind the line its
//! traffic stops at, and again every [`REPEAT_M`]. A one-way road's lanes also get small, faint arrows the way they go.

use crate::reference::{Point, dot, len, sub};

/// How tall the box an arrow is drawn in is, in its own units; its middle is the arrow's place
const BOX: f64 = 24.0;
/// The first turn arrow's middle is this far back from the lane's end, or less on a short road
const FIRST_M: f64 = 8.0;
/// The space between a stop line and the arrow behind it
const BEHIND_LINE_M: f64 = 2.0;
/// Turn arrows come again this often back along the lane
const REPEAT_M: f64 = 60.0;
/// A road shorter than this has one turn arrow, in its middle; a shorter one than the second none
const SHORT_M: f64 = 12.0;
const TINY_M: f64 = 2.5;
/// A one-way road's arrows keep this far from its ends, come this often, and this far from a turn arrow
const TRAVEL_CLEAR_M: f64 = 15.0;
const TRAVEL_EVERY_M: f64 = 45.0;
const TRAVEL_APART_M: f64 = 12.0;
/// a road shorter than this has no small arrow
const TRAVEL_SHORT_M: f64 = 16.0;

/// A turn arrow's length for its lane's width
pub fn turn_size(lane_width: f64) -> f64 {
    (lane_width * 1.4).min(5.0)
}

/// A travel arrow's length for its lane's width
pub fn travel_size(lane_width: f64) -> f64 {
    (lane_width * 0.55).min(2.0) * BOX / 20.0
}

/// A line `half` wide either side, as triangles, with rounded corners and ends as far as they show
fn bar(line: &[Point], half: f64, out: &mut Vec<[Point; 3]>) {
    let n = line.len();
    if n < 2 {
        return;
    }
    // each point's two sides, along the bisector of the pieces it joins
    let unit = |a: Point, b: Point| {
        let d = sub(b, a);
        let l = len(d).max(1e-9);
        [d[0] / l, d[1] / l]
    };
    let sides: Vec<(Point, Point)> = (0..n)
        .map(|i| {
            let before = (i > 0).then(|| unit(line[i - 1], line[i]));
            let after = (i + 1 < n).then(|| unit(line[i], line[i + 1]));
            let (u, v) = match (before, after) {
                (Some(u), Some(v)) => (u, v),
                (Some(u), None) | (None, Some(u)) => (u, u),
                (None, None) => ([0.0, 1.0], [0.0, 1.0]),
            };
            let m = [u[0] + v[0], u[1] + v[1]];
            let l = len(m).max(1e-9);
            let m = [m[0] / l, m[1] / l];
            let k = half / dot(m, u).max(0.6);
            // (an end runs on by half the line's width, as a round cap does)
            let cap = match (before, after) {
                (None, _) => -half * 0.7,
                (_, None) => half * 0.7,
                _ => 0.0,
            };
            let p = [line[i][0] + m[0] * cap, line[i][1] + m[1] * cap];
            ([p[0] + m[1] * k, p[1] - m[0] * k], [p[0] - m[1] * k, p[1] + m[0] * k])
        })
        .collect();
    for w in sides.windows(2) {
        out.push([w[0].0, w[1].0, w[1].1]);
        out.push([w[0].0, w[1].1, w[0].1]);
    }
}

/// Points along a quadratic curve, after its start
fn curve(a: Point, c: Point, b: Point) -> impl Iterator<Item = Point> {
    const STEPS: usize = 6;
    (1..=STEPS).map(move |i| {
        let t = i as f64 / STEPS as f64;
        let (p, q, r) = ((1.0 - t) * (1.0 - t), 2.0 * t * (1.0 - t), t * t);
        [p * a[0] + q * c[0] + r * b[0], p * a[1] + q * c[1] + r * b[1]]
    })
}

/// An arrow's triangles for one `turn:lanes` value (the wiki's `through`, `left`, `slight_left`, `sharp_left`,
/// `merge_to_left`, `slide_left`, `next_left`, the same to the right, and `reverse`), about its middle: x to the lane's
/// right, y the way it goes, `size` metres for the box. `reverse_right`: a U-turn turns round to the right, as it does
/// where traffic keeps left. A turn ban's icon (`no_right_turn`, as `restriction=*` names them) is its arrow crossed out;
/// a value that is no arrow gives nothing.
pub fn turn_arrow(value: &str, size: f64, reverse_right: bool) -> Vec<[Point; 3]> {
    let banned = match value {
        "no_left_turn" => Some("left"),
        "no_right_turn" => Some("right"),
        "no_straight_on" => Some("through"),
        "no_u_turn" => Some("reverse"),
        _ => None,
    };
    let k = size / BOX;
    if let Some(turn) = banned {
        let mut out = turn_arrow(turn, size, reverse_right);
        for (a, b) in [([-7.0, -8.0], [7.0, 9.0]), ([7.0, -8.0], [-7.0, 9.0])] {
            let scaled = |p: Point| [p[0] * k, p[1] * k];
            bar(&[scaled(a), scaled(b)], 0.8 * k, &mut out);
        }
        return out;
    }
    // drawn turning left, and mirrored for the right
    let (kind, mirrored) = match value.strip_suffix("right") {
        Some(kind) => (kind, true),
        None => (
            value.strip_suffix("left").unwrap_or(value),
            value == "reverse" && reverse_right,
        ),
    };
    let foot = [0.0, -10.0];
    let mut stub: Option<[Point; 2]> = None;
    let (stem, head): (Vec<Point>, [Point; 3]) = match kind {
        "through" => (vec![foot, [0.0, 6.0]], [[-3.2, 6.0], [0.0, 11.5], [3.2, 6.0]]),
        "" => {
            let mut stem = vec![foot, [0.0, -1.0]];
            stem.extend(curve([0.0, -1.0], [0.0, 5.0], [-4.5, 5.0]));
            (stem, [[-4.5, 8.2], [-9.5, 5.0], [-4.5, 1.8]])
        }
        "slight_" => (
            vec![foot, [0.0, -1.0], [-4.2, 4.2]],
            [[-1.9, 6.5], [-7.8, 7.8], [-6.5, 1.9]],
        ),
        "sharp_" => (
            vec![foot, [0.0, 3.0], [-4.5, -1.5]],
            [[-2.4, -3.6], [-8.0, -5.0], [-6.6, 0.6]],
        ),
        "reverse" => {
            let mut stem = vec![foot, [0.0, 4.0]];
            stem.extend(curve([0.0, 4.0], [0.0, 8.0], [-3.5, 8.0]));
            stem.extend(curve([-3.5, 8.0], [-7.0, 8.0], [-7.0, 4.0]));
            stem.push([-7.0, -1.5]);
            (stem, [[-10.0, -1.5], [-7.0, -7.0], [-4.0, -1.5]])
        }
        "merge_to_" => (
            vec![foot, [0.0, 1.0], [-6.0, 7.0], [-6.0, 8.5]],
            [[-9.0, 8.5], [-6.0, 13.0], [-3.0, 8.5]],
        ),
        "slide_" => (
            vec![foot, [0.0, 0.0], [-5.0, 5.0], [-5.0, 6.0]],
            [[-8.2, 6.0], [-5.0, 11.5], [-1.8, 6.0]],
        ),
        "next_" => {
            stub = Some([[0.0, -3.0], [3.0, -3.0]]);
            let mut stem = vec![foot, [0.0, 3.0]];
            stem.extend(curve([0.0, 3.0], [0.0, 8.0], [-4.5, 8.0]));
            (stem, [[-4.5, 11.2], [-9.5, 8.0], [-4.5, 4.8]])
        }
        _ => return vec![],
    };
    // (`through` and a U-turn have no side in their value; `left` alone does)
    if kind.is_empty() && value.is_empty() {
        return vec![];
    }
    let place = |p: Point| [if mirrored { -p[0] } else { p[0] } * k, p[1] * k];
    let mut out = vec![];
    let line = |line: &[Point], out: &mut Vec<[Point; 3]>| {
        bar(&line.iter().map(|p| place(*p)).collect::<Vec<_>>(), 0.8 * k, out);
    };
    line(&stem, &mut out);
    if let Some(stub) = stub {
        line(&stub, &mut out);
    }
    out.push(head.map(place));
    out
}

/// A one-way lane's small arrow about its middle, in the frame [`turn_arrow`] uses
pub fn travel_arrow(size: f64) -> Vec<[Point; 3]> {
    let k = size / BOX;
    let mut out = vec![];
    bar(&[[0.0, -9.0 * k], [0.0, 3.0 * k]], 0.7 * k, &mut out);
    out.push([[-3.2 * k, 2.0 * k], [0.0, 9.5 * k], [3.2 * k, 2.0 * k]]);
    out
}

/// How far back from a lane's end its turn arrows' middles go, on a road `length` metres long, `size` metres each;
/// `stop` is how far back the line its traffic stops at is
pub fn turn_places(length: f64, size: f64, stop: Option<f64>) -> Vec<f64> {
    if length < SHORT_M {
        return if length > TINY_M { vec![length / 2.0] } else { vec![] };
    }
    let behind = stop
        .map(|d| d + BEHIND_LINE_M + size / 2.0)
        .filter(|d| *d < length - 4.0);
    let mut back = behind.unwrap_or_else(|| FIRST_M.min(length * 0.3));
    let mut out = vec![];
    while back < length - 4.0 {
        out.push(back);
        back += REPEAT_M;
    }
    out
}

/// How far along a one-way road `length` metres long its lanes' small arrows go, clear of its ends and of the turn
/// arrows at `turns`; a short road has one, where there is room
pub fn travel_places(length: f64, turns: &[f64]) -> Vec<f64> {
    let span = length - 2.0 * TRAVEL_CLEAR_M;
    let clear = |d: &f64| turns.iter().all(|t| (t - d).abs() >= TRAVEL_APART_M);
    let count = (span / TRAVEL_EVERY_M).floor().max(0.0) as usize + 1;
    let out: Vec<f64> = if count == 1 {
        vec![length / 2.0]
    } else {
        (0..count)
            .map(|k| TRAVEL_CLEAR_M + span * k as f64 / (count - 1) as f64)
            .collect()
    };
    let out: Vec<f64> = out.into_iter().filter(clear).collect();
    if !out.is_empty() {
        return if length < TRAVEL_SHORT_M { vec![] } else { out };
    }
    // (else halfway from its last turn arrow to where it starts)
    let last = turns.iter().copied().fold(0.0, f64::max);
    let d = (last + length) / 2.0;
    if length - d >= TRAVEL_SHORT_M / 2.0 && clear(&d) {
        vec![d]
    } else {
        vec![]
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// the tip of an arrow's head, the second corner of its last triangle
    fn tip(value: &str, reverse_right: bool) -> Point {
        turn_arrow(value, BOX, reverse_right).last().unwrap()[1]
    }

    #[test]
    fn an_arrow_points_the_way_its_value_turns() {
        assert!(tip("through", false)[1] > 11.0 && tip("through", false)[0] == 0.0);
        assert!(tip("left", false)[0] < -9.0 && tip("right", false)[0] > 9.0);
        for (left, right) in [
            ("slight_left", "slight_right"),
            ("sharp_left", "sharp_right"),
            ("merge_to_left", "merge_to_right"),
            ("slide_left", "slide_right"),
            ("next_left", "next_right"),
        ] {
            let (l, r) = (tip(left, false), tip(right, false));
            assert!(l[0] < 0.0 && r[0] == -l[0] && r[1] == l[1], "{left}");
        }
        // a sharp turn and a U-turn point back; a U-turn turns across the road, by the side traffic keeps to
        assert!(tip("sharp_left", false)[1] < 0.0);
        assert!(tip("reverse", false)[0] < 0.0 && tip("reverse", true)[0] > 0.0);
        for value in ["none", "", "merge", "|"] {
            assert!(turn_arrow(value, 4.0, false).is_empty(), "{value}");
        }
    }

    #[test]
    fn a_banned_turn_is_its_arrow_crossed_out() {
        assert_eq!(
            turn_arrow("no_right_turn", 4.0, false).len(),
            turn_arrow("right", 4.0, false).len() + 4
        );
    }

    #[test]
    fn turn_arrows_stand_behind_the_stop_line_and_come_again() {
        assert_eq!(turn_places(100.0, 4.0, None), vec![8.0, 68.0]);
        assert_eq!(turn_places(100.0, 4.0, Some(10.0)), vec![14.0, 74.0]);
        assert_eq!(turn_places(10.0, 4.0, None), vec![5.0]);
        assert!(turn_places(2.0, 4.0, None).is_empty());
    }

    #[test]
    fn travel_arrows_keep_clear_of_the_ends_and_of_turn_arrows() {
        assert_eq!(travel_places(120.0, &[]), vec![15.0, 60.0, 105.0]);
        assert_eq!(travel_places(120.0, &[110.0]), vec![15.0, 60.0]);
        assert_eq!(travel_places(40.0, &[]), vec![20.0]);
        assert_eq!(travel_places(28.0, &[]), vec![14.0]);
        assert!(travel_places(12.0, &[]).is_empty());
        // halfway back from the turn arrow where the middle is too near it
        assert_eq!(travel_places(36.0, &[8.0]), vec![22.0]);
    }
}
