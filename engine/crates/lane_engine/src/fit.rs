//! The fit: each road's lanes laid along its reference line (step 2c). Each piece of a way on the road is a lane
//! section with the way's lanes across it ([`way_layout`]); placement fixes where the way line lies on them.
//!
//! - **Placement is fixed.** A piece whose way says where it lies (`placement`, or the road joining it, as the wiki
//!   allows) keeps that place exactly.
//! - **The rest is fitted.** A piece with no placement is moved across the road by the least squares of its lane
//!   edges' mismatch with the pieces either side, so its lanes line up with theirs; with nothing to line up with it
//!   stays in the middle. Where the fit moves it off the middle, that place is a guess.
//! - **Lanes join without gaps.** Where the lanes still differ at a join (a lane gained or lost, a width that
//!   changes), the piece with more lanes (else the later one) eases its edges to the other's over up to 30 m, a lane
//!   gained opening from nothing beside the lanes that carry on. Which side a lane is gained on comes from its turn
//!   arrows (a left-turn lane on the left), else the lanes line up on the left. On a two-way road each direction's
//!   lanes join their own, and a lane gained is by the middle unless its arrows put it at the kerb.
//!
//! Offsets are in metres across the road, right positive, looking along the road (the way line's own frame turned
//! round where a piece runs against its way).

use crate::geo::distance_m;
use crate::junctions::Stop;
use crate::layout::{Median, WayLayout, way_layout};
use crate::leads::{self, Lead};
use crate::network::Road;
use crate::reference::{Point, ReferenceLine, add, dot, len, scale, sub, unit};
use crate::roadside::{KerbMark, Strip};
use crate::store::{Id, Store};
use crate::tags::lanes::{Direction, LaneRef};
use crate::tags::lists::split_list;

/// The longest a lane edge takes to ease from one piece's place to the next's, in metres
pub const TAPER_M: f64 = 30.0;
/// How strongly a section is held in the middle, against its lane edges' mismatches (weighted 1 each): enough to
/// decide where sections that only line up with each other go, never enough to pull lanes apart. A section gaining
/// lanes at a join is held far more loosely than one whose lanes carry on, as mappers keep the way on the lanes that
/// carry on.
const MIDDLE_WEIGHT: f64 = 1e-3;
const GAINING_WEIGHT: f64 = 1e-6;
/// A section shorter than twice this leaves easing to a longer neighbour, in metres
const SHORT_M: f64 = 10.0;
/// A fitted place this far off the middle is a guess, in metres
const GUESS_M: f64 = 0.05;

/// One piece of a way on a road, as the fit sees it
#[derive(Clone, Debug, PartialEq)]
pub struct Section {
    pub way: Id,
    pub layout: WayLayout,
    /// the piece runs against its way
    pub reversed: bool,
    /// its first and last node, as indexes into the road's nodes
    pub from: usize,
    pub to: usize,
    /// its first and last node's places in its way's nodes, in the way's order
    pub span: (usize, usize),
    /// how far along its way each of its nodes is (0 at the way's first node, 1 at its last), in road order
    pub along: Vec<f64>,
    /// whether placement fixes it
    pub placed: bool,
    /// the fit's move across the road, in the way's own frame (right positive looking along the way)
    pub fitted: f64,
    /// what a connectivity relation says of the join to the next section: which of its lanes lead into which
    pub leads: Vec<Lead>,
}

impl Section {
    /// Its lane edges across the road at a point `f` of the way along it, left to right looking along the road,
    /// with the fit's move
    pub fn edges_at(&self, f: f64) -> Vec<f64> {
        let l = &self.layout;
        // (changing along the way as an S, level at each end, so the edges run on smoothly into the next way)
        let f = smoothstep(f);
        let widths: Vec<f64> = match &l.widths_along {
            Some((start, end)) => start.iter().zip(end).map(|(a, b)| a + (b - a) * f).collect(),
            None => l.widths.clone(),
        };
        let widths = l.with_median(widths);
        let total: f64 = widths.iter().sum();
        let shift = l.shift_start + (l.shift_end - l.shift_start) * f + self.fitted;
        let mut edges = Vec::with_capacity(widths.len() + 1);
        edges.push(shift - total / 2.0);
        for w in &widths {
            edges.push(edges[edges.len() - 1] + w);
        }
        if self.reversed {
            edges.iter().rev().map(|e| -e).collect()
        } else {
            edges
        }
    }

    /// Whether placement fixes the section's start or end, looking along the road
    pub fn placed_at(&self, road_start: bool) -> bool {
        let way_start = road_start != self.reversed;
        if way_start {
            self.layout.placed.0
        } else {
            self.layout.placed.1
        }
    }

    /// The roadside strips on the road's left and right looking along the road, kerb outwards
    pub fn road_strips(&self) -> [&[Strip]; 2] {
        let [left, right] = &self.layout.roadside.strips;
        if self.reversed { [right, left] } else { [left, right] }
    }

    /// Its median, and the lane edge it is over, looking along the road
    pub fn median(&self) -> Option<(usize, &Median)> {
        let median = self.layout.median.as_ref()?;
        let at = if self.reversed {
            self.layout.refs.len() - median.at
        } else {
            median.at
        };
        Some((at, median))
    }

    /// The kerb paint for parking restrictions on the road's left and right looking along the road
    pub fn road_kerbs(&self) -> [Option<KerbMark>; 2] {
        let [left, right] = self.layout.roadside.kerbs;
        if self.reversed { [right, left] } else { [left, right] }
    }

    /// The lanes left to right looking along the road
    pub fn refs(&self) -> Vec<LaneRef> {
        let mut refs = self.layout.refs.clone();
        if self.reversed {
            refs.reverse();
        }
        refs
    }

    /// Whether a lane (by its place looking along the road) carries traffic the road's way
    pub fn with_road(&self, k: usize) -> Option<bool> {
        let r = self.refs().get(k).copied()?;
        match r.direction {
            Direction::BothWays => None,
            d => Some((d == Direction::Forward) != self.reversed),
        }
    }

    fn turns(&self, k: usize) -> Vec<String> {
        let r = self.refs()[k];
        self.layout.model.lanes[r.direction.index()][r.index]
            .value("turn:lanes")
            .map(split_list)
            .unwrap_or_default()
    }
}

/// How far along each way its nodes are, by length
fn way_fractions(store: &Store, way: Id) -> Vec<f64> {
    let Some(w) = store.way(way) else { return vec![] };
    let mut along = vec![0.0];
    for pair in w.nodes.windows(2) {
        let d = match (store.node(pair[0]), store.node(pair[1])) {
            (Some(a), Some(b)) => distance_m((a.lon, a.lat), (b.lon, b.lat)),
            _ => 0.0,
        };
        along.push(along[along.len() - 1] + d);
    }
    let total = along[along.len() - 1];
    along
        .iter()
        .map(|d| if total > 0.0 { d / total } else { 0.0 })
        .collect()
}

/// A road's sections with the fit's moves worked out
pub fn sections(store: &Store, road: &Road) -> Vec<Section> {
    let mut out = Vec::with_capacity(road.pieces.len());
    let mut at = 0;
    for piece in &road.pieces {
        let span = piece.to.abs_diff(piece.from);
        let Some(layout) = way_layout(store, piece.way, 0) else {
            at += span;
            continue;
        };
        let fractions = way_fractions(store, piece.way);
        let along: Vec<f64> = (0..=span)
            .map(|k| {
                let i = if piece.reversed { piece.to - k } else { piece.from + k };
                fractions.get(i).copied().unwrap_or(0.0)
            })
            .collect();
        let placed = layout.placed.0 || layout.placed.1;
        out.push(Section {
            way: piece.way,
            layout,
            reversed: piece.reversed,
            from: at,
            to: at + span,
            span: (piece.from.min(piece.to), piece.from.max(piece.to)),
            along,
            placed,
            fitted: 0.0,
            leads: vec![],
        });
        at += span;
    }
    for k in 0..out.len() {
        let next = if k + 1 < out.len() { k + 1 } else { 0 };
        let node = |i: usize| road.nodes.get(i).copied();
        if let Some(at) = node(out[k].to).filter(|&n| next != k && node(out[next].from) == Some(n)) {
            out[k].leads = leads::declared(store, at, &out[k], &out[next]);
        }
    }
    fit(&mut out);
    out
}

/// Which lanes carry on across a join: pairs of edge indexes (the earlier section's, the later's), and whether the
/// lanes are known to line up that way (by a relation, their arrows or having as many lanes) rather than guessed
pub fn matching(a: &Section, b: &Section) -> (Vec<(usize, usize)>, bool) {
    // a connectivity relation says which lanes carry on
    if let Some(pairs) = leads::edge_pairs(a, b) {
        return (pairs, true);
    }
    let (na, nb) = (a.layout.refs.len(), b.layout.refs.len());
    // placement fixing both sides of the join says where each lane is: the edges that line up there carry on (a
    // lane may open on one side and close on the other, where lanes change direction)
    if a.placed_at(false) && b.placed_at(true) {
        let (ea, eb) = (
            a.edges_at(*a.along.last().unwrap_or(&1.0)),
            b.edges_at(*b.along.first().unwrap_or(&0.0)),
        );
        let pairs_at = |shift: isize| -> Vec<(usize, usize)> {
            (0..ea.len())
                .filter_map(|i| {
                    let j = usize::try_from(i as isize + shift).ok()?;
                    (j < eb.len()).then_some((i, j))
                })
                .collect()
        };
        let miss = |shift: isize| -> f64 {
            let pairs = pairs_at(shift);
            pairs.iter().map(|&(i, j)| (ea[i] - eb[j]).powi(2)).sum::<f64>() / pairs.len().max(1) as f64
        };
        let (lo, hi) = (-(na as isize) - 1, nb as isize + 1);
        let best = (lo..=hi)
            .filter(|&k| pairs_at(k).len() >= na.min(nb).max(1))
            .min_by(|&x, &y| {
                miss(x)
                    .total_cmp(&miss(y))
                    .then(x.unsigned_abs().cmp(&y.unsigned_abs()))
            })
            .unwrap_or(0);
        return (pairs_at(best), true);
    }
    if na == nb {
        return ((0..=na).map(|i| (i, i)).collect(), true);
    }
    if let Some(found) = two_way_matching(a, b) {
        return found;
    }
    let (wide, narrow, wide_is_a) = if na > nb { (a, nb, true) } else { (b, na, false) };
    let n = wide.layout.refs.len();
    // a lane gained on the road's left: the leftmost turns off to the left (or, against the road, to its own right)
    let gained_left = match wide.with_road(0) {
        Some(true) => leftish(&wide.turns(0)),
        Some(false) => rightish(&wide.turns(0)),
        None => false,
    };
    let gained_right = match wide.with_road(n - 1) {
        Some(true) => rightish(&wide.turns(n - 1)),
        Some(false) => leftish(&wide.turns(n - 1)),
        None => false,
    };
    let d = n - narrow;
    let known = gained_left != gained_right;
    let shift = if gained_left && !gained_right { d } else { 0 };
    let pairs = (0..=narrow)
        .map(|i| if wide_is_a { (i + shift, i) } else { (i, i + shift) })
        .collect();
    (pairs, known)
}

/// Whether every arrow of a lane turns off to the left, or to the right
fn leftish(turns: &[String]) -> bool {
    !turns.is_empty()
        && turns
            .iter()
            .all(|v| matches!(v.as_str(), "left" | "slight_left" | "sharp_left" | "reverse"))
}

fn rightish(turns: &[String]) -> bool {
    !turns.is_empty()
        && turns
            .iter()
            .all(|v| matches!(v.as_str(), "right" | "slight_right" | "sharp_right"))
}

/// [`matching`] where both sections carry traffic each way: each direction's lanes carry on into the same direction's.
/// A lane gained is by the middle of the road (`1+1` lanes into `2+1`, the second a right turn), unless the arrows put
/// it at the kerb. `None` for any other join, or where a direction's lanes don't lie together.
fn two_way_matching(a: &Section, b: &Section) -> Option<(Vec<(usize, usize)>, bool)> {
    // the lanes on the road's left up to where the direction changes, and those on its right from where it does
    let sides = |s: &Section| -> Option<(bool, usize, usize)> {
        let ways: Vec<Option<bool>> = (0..s.layout.refs.len()).map(|k| s.with_road(k)).collect();
        let (first, last) = ((*ways.first()?)?, (*ways.last()?)?);
        let left = ways.iter().take_while(|w| **w == Some(first)).count();
        let right = ways.iter().rev().take_while(|w| **w == Some(last)).count();
        // (between them only lanes for both directions)
        let between = ways.get(left..ways.len() - right)?;
        (first != last && between.iter().all(Option::is_none)).then_some((first, left, right))
    };
    let (na, nb) = (a.layout.refs.len(), b.layout.refs.len());
    let ((first_a, left_a, right_a), (first_b, left_b, right_b)) = (sides(a)?, sides(b)?);
    if first_a != first_b {
        return None;
    }
    let mut pairs = vec![];
    let mut known = true;
    for (on_left, ca, cb) in [(true, left_a, left_b), (false, right_a, right_b)] {
        // an edge of each section, counted from the kerb
        let pair = |i: usize, j: usize| if on_left { (i, j) } else { (na - i, nb - j) };
        let (wide, n, count) = if ca > cb { (a, na, ca) } else { (b, nb, cb) };
        let mut at_kerb = false;
        if ca != cb {
            let (kerb, middle) = if on_left { (0, count - 1) } else { (n - 1, n - count) };
            // (traffic that keeps to the kerb on its own left turns left at the kerb, right by the middle)
            let kerb_on_its_left = wide.with_road(kerb) == Some(on_left);
            let turns_off = |k: usize, left: bool| {
                let turns = wide.turns(k);
                if left { leftish(&turns) } else { rightish(&turns) }
            };
            let gained_kerb = turns_off(kerb, kerb_on_its_left);
            let gained_middle = turns_off(middle, !kerb_on_its_left);
            at_kerb = gained_kerb && !gained_middle;
            known &= gained_kerb != gained_middle;
        }
        if at_kerb {
            pairs.extend((0..=ca.min(cb)).map(|i| pair(ca - i, cb - i)));
        } else {
            pairs.extend((0..=ca.min(cb)).map(|i| pair(i, i)));
        }
        // the middle line carries on, so a lane gained beside it opens from it (or its neighbour widens into both)
        pairs.push(pair(ca, cb));
    }
    // (the last pair of an edge is the one it eases to: its middle line's)
    pairs.sort_by_key(|&p| (p == (left_a, left_b) || p == (na - right_a, nb - right_b), p));
    pairs.dedup();
    Some((pairs, known))
}

/// Moves each section without placement across the road by the least squares of its edges' mismatches at the joins
/// either side: a tridiagonal system, solved along the road
fn fit(sections: &mut [Section]) {
    let n = sections.len();
    if n == 0 {
        return;
    }
    // the road frame's move for a way frame's move of 1
    let sign: Vec<f64> = sections.iter().map(|s| if s.reversed { -1.0 } else { 1.0 }).collect();
    let free: Vec<bool> = sections.iter().map(|s| !s.placed).collect();
    let (mut diag, mut upper, mut rhs) = (vec![0.0; n], vec![0.0; n], vec![0.0; n]);
    for k in 0..n {
        let joined = |j: usize| sections[k].to == sections[j].from || sections[j].to == sections[k].from;
        let more = |j: usize| sections[k].layout.refs.len() > sections[j].layout.refs.len();
        let gaining = (k > 0 && joined(k - 1) && more(k - 1)) || (k + 1 < n && joined(k + 1) && more(k + 1));
        if free[k] {
            diag[k] = if gaining { GAINING_WEIGHT } else { MIDDLE_WEIGHT };
        }
    }
    for k in 0..n.saturating_sub(1) {
        let (a, b) = (&sections[k], &sections[k + 1]);
        if a.to != b.from {
            continue;
        }
        let (pairs, known) = matching(a, b);
        if !known {
            continue;
        }
        let ea = a.edges_at(*a.along.last().unwrap_or(&1.0));
        let eb = b.edges_at(*b.along.first().unwrap_or(&0.0));
        for (i, j) in pairs {
            // residual: (ea[i] + sa·xa) − (eb[j] + sb·xb)
            let r0 = ea[i] - eb[j];
            let (ca, cb) = (sign[k], -sign[k + 1]);
            match (free[k], free[k + 1]) {
                (true, true) => {
                    diag[k] += ca * ca;
                    diag[k + 1] += cb * cb;
                    upper[k] += ca * cb;
                    rhs[k] -= ca * r0;
                    rhs[k + 1] -= cb * r0;
                }
                (true, false) => {
                    diag[k] += ca * ca;
                    rhs[k] -= ca * r0;
                }
                (false, true) => {
                    diag[k + 1] += cb * cb;
                    rhs[k + 1] -= cb * r0;
                }
                (false, false) => {}
            }
        }
    }
    // Thomas's algorithm on the symmetric tridiagonal system (placed sections have a row of their own: x = 0)
    let mut c = vec![0.0; n];
    let mut d = vec![0.0; n];
    for k in 0..n {
        if !free[k] {
            diag[k] = 1.0;
            rhs[k] = 0.0;
            upper[k] = 0.0;
            if k > 0 {
                upper[k - 1] = 0.0;
            }
        }
    }
    for k in 0..n {
        let lower = if k > 0 { upper[k - 1] } else { 0.0 };
        let m = diag[k] - lower * if k > 0 { c[k - 1] } else { 0.0 };
        c[k] = if m.abs() > 1e-12 { upper[k] / m } else { 0.0 };
        d[k] = if m.abs() > 1e-12 {
            (rhs[k] - lower * if k > 0 { d[k - 1] } else { 0.0 }) / m
        } else {
            0.0
        };
    }
    let mut x = vec![0.0; n];
    for k in (0..n).rev() {
        x[k] = d[k] - c[k] * if k + 1 < n { x[k + 1] } else { 0.0 };
    }
    for (s, x) in sections.iter_mut().zip(x) {
        if !s.placed {
            // (a move of under a centimetre is the middle)
            s.fitted = if x.abs() < 0.01 { 0.0 } else { x };
        }
    }
}

/// The fit's guess: a section moved off the middle to line up with its neighbours
pub fn guessed(section: &Section) -> bool {
    !section.placed && section.fitted.abs() > GUESS_M
}

/// A section's lane edges along the reference line: one line per edge, left kerb first looking along the road
#[derive(Clone, Debug, PartialEq)]
pub struct SectionLines {
    pub edges: Vec<Vec<Point>>,
    /// the reference line along the section: the way line as drawn
    pub centre: Vec<Point>,
    /// the lane edges' offsets at the section's first and last node, before any trim
    pub ends: [Vec<f64>; 2],
    /// the roadside strips' outer lines on the road's left and right, kerb outwards ([`Section::road_strips`])
    pub sides: [Vec<Vec<Point>>; 2],
    /// where a mapped carriageway area disagrees with the section ([`disagreement`]): `area_narrow` or `area_drift`,
    /// and the first place it does
    pub disagrees: Option<(&'static str, Point)>,
    /// how far its painted lines stop short of its first and last sample: [`PAINT_BACK_M`] where it meets a junction's
    /// mouth; `None` where the junctions at its ends take more than its whole length, so none of it is road of its own
    pub paint_cut: Option<[f64; 2]>,
}

/// How far painted lines stop short of a junction's mouth, so none runs into it where the mouth meets the road at a
/// slant
pub const PAINT_BACK_M: f64 = 1.0;

/// A road between two nodes of the same junction with less than this left between their mouths is covered by it
const COVERED_M: f64 = 8.0;

/// A line with `from_start` metres cut off its start and `from_end` off its end (empty when they meet)
pub fn cut_ends(line: &[Point], from_start: f64, from_end: f64) -> Vec<Point> {
    let total: f64 = line.windows(2).map(|w| len(sub(w[1], w[0]))).sum();
    let (a, b) = (from_start.max(0.0), total - from_end.max(0.0));
    if b - a < 1e-6 {
        return vec![];
    }
    let mut out = vec![];
    let mut walked = 0.0;
    for w in line.windows(2) {
        let l = len(sub(w[1], w[0]));
        let at = |d: f64| {
            add(
                w[0],
                scale(sub(w[1], w[0]), if l > 1e-12 { (d - walked) / l } else { 0.0 }),
            )
        };
        if out.is_empty() && walked + l >= a {
            out.push(at(a));
        }
        if !out.is_empty() {
            if walked + l >= b {
                out.push(at(b));
                return out;
            }
            out.push(w[1]);
        }
        walked += l;
    }
    out
}

/// Where each road node lies along the reference line, in metres from its start, found in order
fn node_positions(line: &[Point], nodes: &[Point]) -> (Vec<f64>, Vec<f64>) {
    let mut s = vec![0.0];
    for w in line.windows(2) {
        s.push(s[s.len() - 1] + len(sub(w[1], w[0])));
    }
    let mut out = Vec::with_capacity(nodes.len());
    let mut seg = 0;
    for (i, p) in nodes.iter().enumerate() {
        if i == 0 {
            out.push(0.0);
            continue;
        }
        if i == nodes.len() - 1 {
            out.push(s[s.len() - 1]);
            continue;
        }
        // the nearest point on the line from where the last node was on, looking a little way back too
        let mut best = (f64::INFINITY, out[out.len() - 1]);
        let from = seg;
        for k in from..line.len().saturating_sub(1) {
            let (a, b) = (line[k], line[k + 1]);
            let ab = sub(b, a);
            let l2 = dot(ab, ab);
            let t = if l2 > 0.0 {
                (dot(sub(*p, a), ab) / l2).clamp(0.0, 1.0)
            } else {
                0.0
            };
            let d = len(sub(*p, add(a, scale(ab, t))));
            if d < best.0 - 1e-9 {
                best = (d, s[k] + t * l2.sqrt());
                seg = k;
            }
            // (past the nearest by far: stop)
            if d > best.0 + 200.0 {
                break;
            }
        }
        out.push(best.1.max(out[out.len() - 1]));
    }
    (s, out)
}

/// Takes the loops out of an offset line: where it crosses itself (inside a bend tighter than the offset), the part
/// between is cut and the line runs on from the crossing
pub fn untangle(line: &mut Vec<Point>) {
    const REACH: usize = 400;
    let mut i = 0;
    while i + 3 < line.len() {
        let (a, b) = (line[i], line[i + 1]);
        let mut cut = None;
        for j in (i + 2..line.len().saturating_sub(1).min(i + REACH)).rev() {
            if let Some(p) = crossing(a, b, line[j], line[j + 1]) {
                cut = Some((j, p));
                break;
            }
        }
        if let Some((j, p)) = cut {
            line.splice(i + 1..=j, [p]);
        }
        i += 1;
    }
    line.dedup_by(|a, b| len(sub(*a, *b)) < 1e-6);
}

/// Where segments `a`–`b` and `c`–`d` cross, strictly inside both
fn crossing(a: Point, b: Point, c: Point, d: Point) -> Option<Point> {
    let (r, s) = (sub(b, a), sub(d, c));
    let den = r[0] * s[1] - r[1] * s[0];
    if den.abs() < 1e-12 {
        return None;
    }
    let ac = sub(c, a);
    let t = (ac[0] * s[1] - ac[1] * s[0]) / den;
    let u = (ac[0] * r[1] - ac[1] * r[0]) / den;
    (t > 1e-9 && t < 1.0 - 1e-9 && u > 1e-9 && u < 1.0 - 1e-9).then(|| add(a, scale(r, t)))
}

fn smoothstep(u: f64) -> f64 {
    let u = u.clamp(0.0, 1.0);
    u * u * (3.0 - 2.0 * u)
}

/// Each section's lane edges along the reference line, eased into each other where they differ at a join
///
/// `trim`: how far the lanes stop short of the road's first and last node, where it ends at a junction (until
/// junctions are drawn, phase 3, so that roads meeting there don't overlap)
pub fn lay(
    sections: &[Section],
    line: &ReferenceLine,
    nodes: &[Point],
    stops: [Stop; 2],
    areas: &[Vec<Vec<Point>>],
) -> Vec<SectionLines> {
    let trim = (stops[0].mouth, stops[1].mouth);
    let (s_line, s_node) = node_positions(&line.points, nodes);
    let total = *s_line.last().unwrap_or(&0.0);
    let mut eases: Vec<Ease> = Vec::new();
    for k in 0..sections.len().saturating_sub(1) {
        let (a, b) = (&sections[k], &sections[k + 1]);
        if a.to != b.from {
            continue;
        }
        let ea = a.edges_at(*a.along.last().unwrap_or(&1.0));
        let eb = b.edges_at(*b.along.first().unwrap_or(&0.0));
        if ea.len() == eb.len() && ea.iter().zip(&eb).all(|(x, y)| (x - y).abs() < 0.01) {
            continue;
        }
        let (pairs, _) = matching(a, b);
        let length_of = |s: &Section| s_node[s.to] - s_node[s.from];
        // the section that eases: one whose placement doesn't fix this end, else the one gaining lanes, else the
        // later one (unless it is too short)
        let (a_fixed, b_fixed) = (a.placed_at(false), b.placed_at(true));
        let b_eases = if a_fixed != b_fixed {
            a_fixed
        } else if length_of(a).min(length_of(b)) < 2.0 * SHORT_M && length_of(a).max(length_of(b)) >= 2.0 * SHORT_M {
            // a section too short to ease in leaves it to the other
            length_of(b) > length_of(a)
        } else if ea.len() != eb.len() {
            eb.len() > ea.len()
        } else {
            true
        };
        let (section, at_start, own, other) = if b_eases {
            (k + 1, true, &eb, &ea)
        } else {
            (k, false, &ea, &eb)
        };
        // the other's edge for each of this one's: matched, else the nearest matched edge (a lane opening from it)
        let mut target: Vec<Option<f64>> = vec![None; own.len()];
        for &(i, j) in &pairs {
            let (mine, theirs) = if b_eases { (j, i) } else { (i, j) };
            if mine < target.len() && theirs < other.len() {
                target[mine] = Some(other[theirs]);
            }
        }
        let matched: Vec<usize> = (0..own.len()).filter(|&e| target[e].is_some()).collect();
        let target: Vec<f64> = (0..own.len())
            .map(|e| {
                target[e].unwrap_or_else(|| {
                    let nearest = matched.iter().min_by_key(|&&m| m.abs_diff(e)).copied().unwrap_or(e);
                    target[nearest].unwrap_or(own[e])
                })
            })
            .collect();
        // the run of sections easing: on from the join while they have as many lanes, as far as an ease reaches
        let mut run = vec![section];
        let mut run_length = length_of(&sections[section]);
        loop {
            let last = *run.last().unwrap_or(&section);
            let next = if at_start { last + 1 } else { last.wrapping_sub(1) };
            let Some(n) = sections.get(next) else { break };
            let joined = if at_start {
                sections[last].to == n.from
            } else {
                n.to == sections[last].from
            };
            if run_length >= TAPER_M / 0.45 || !joined || n.layout.refs.len() != own.len() - 1 {
                break;
            }
            run.push(next);
            run_length += length_of(n);
        }
        let s_join = if at_start {
            s_node[sections[section].from]
        } else {
            s_node[sections[section].to]
        };
        eases.push(Ease {
            sections: run,
            s_join,
            onwards: at_start,
            delta: target.iter().zip(own.iter()).map(|(t, o)| t - o).collect(),
            length: TAPER_M.min(run_length * 0.45),
        });
    }

    // the road's outline where mapped carriageway areas hold it, measured along the whole road so sections fitted
    // to one area meet at their joins
    let mut raw = vec![];
    let mut disagrees: Vec<Option<(&'static str, Point)>> = vec![None; sections.len()];
    if !areas.is_empty() {
        for (k, sec) in sections.iter().enumerate() {
            let mine: Vec<&Ease> = eases.iter().filter(|e| e.sections.contains(&k)).collect();
            let (s0, s1) = (s_node[sec.from], s_node[sec.to]);
            // (on one grid along the whole road, so a join between sections is no different from anywhere else)
            let mut s = (s0 / AREA_STEP_M).ceil() * AREA_STEP_M;
            let mut measured = vec![];
            while s <= s1 {
                let offs = offsets_at(sec, &mine, &s_node, s);
                let at = s.clamp(0.0, total);
                let measure = area_measure(&offs, &line.points, &s_line, &line.cusps, at, areas);
                // (an edge further out than the line's tightest arc would fold round it; a placed section keeps its
                // place, but is still checked against the area)
                if let Measure::Holds(left, right) = measure
                    && !sec.placed
                    && (-left).max(right) < 0.9 * line.tightest
                {
                    raw.push((s, left, right));
                }
                measured.push((at, measure));
                s += AREA_STEP_M;
            }
            disagrees[k] = disagreement(&measured).and_then(|(code, at)| {
                let &(p, _) = frames(&line.points, &s_line, &line.cusps, at).first()?;
                Some((code, p))
            });
        }
    }
    let fits = smoothed(&raw);
    // a short road between two nodes of one junction has nothing of its own to show between their mouths
    let covered =
        stops[0].region.is_some() && stops[0].region == stops[1].region && total - trim.0 - trim.1 < COVERED_M;
    sections
        .iter()
        .enumerate()
        .map(|(k, sec)| {
            let (s0, s1) = (s_node[sec.from], s_node[sec.to]);
            // the part drawn: short of the road's ends at a junction, keeping at least half the section
            let half = (s1 - s0) / 2.0;
            let squeezed = covered || (k == 0 && trim.0 > half) || (k + 1 == sections.len() && trim.1 > half);
            let paint_cut = (!squeezed).then(|| {
                [
                    if k == 0 && trim.0 > 0.0 { PAINT_BACK_M } else { 0.0 },
                    if k + 1 == sections.len() && trim.1 > 0.0 {
                        PAINT_BACK_M
                    } else {
                        0.0
                    },
                ]
            });
            let from = if k == 0 { s0 + trim.0.min(half) } else { s0 };
            let to = if k + 1 == sections.len() {
                s1 - trim.1.min(half)
            } else {
                s1
            };
            let mine: Vec<&Ease> = eases.iter().filter(|e| e.sections.contains(&k)).collect();
            let offsets = |s: f64| offsets_at(sec, &mine, &s_node, s);
            // where to sample: the line's points within, the ends, and every 2 m where it eases
            let mut samples: Vec<f64> = vec![from, to];
            samples.extend(s_line.iter().copied().filter(|&s| s > from + 1e-6 && s < to - 1e-6));
            for e in &mine {
                let steps = ((e.length / 2.0).ceil() as usize).max(8);
                for i in 1..steps {
                    let d = e.length * i as f64 / steps as f64;
                    samples.push(if e.onwards { e.s_join + d } else { e.s_join - d });
                }
            }
            // and every few metres where a mapped carriageway area may give the road its outline
            let fitting = !areas.is_empty() && !sec.placed;
            if fitting {
                let mut s = (from / AREA_STEP_M).ceil() * AREA_STEP_M;
                while s < to {
                    samples.push(s);
                    s += AREA_STEP_M;
                }
            }
            samples.retain(|&s| s >= from - 1e-9 && s <= to + 1e-9);
            samples.sort_by(f64::total_cmp);
            samples.dedup_by(|a, b| (*a - *b).abs() < 1e-6);
            let fitted = |s: f64, offs: Vec<f64>| if fitting { fit_into(&fits, s, offs) } else { offs };
            let count = sec.layout.refs.len() + 1;
            let mut edges: Vec<Vec<Point>> = vec![Vec::with_capacity(samples.len()); count];
            let mut centre = Vec::with_capacity(samples.len());
            let strips = sec.road_strips();
            let mut sides: [Vec<Vec<Point>>; 2] = [
                vec![Vec::with_capacity(samples.len()); strips[0].len()],
                vec![Vec::with_capacity(samples.len()); strips[1].len()],
            ];
            for s in samples {
                let offs = fitted(s, offsets(s));
                // (at an end where the road runs straight on into another, both take the bisector between them)
                let mitre = if s < 1e-6 {
                    stops[0].mitre
                } else if s > total - 1e-6 {
                    stops[1].mitre.map(|m| scale(m, -1.0))
                } else {
                    None
                };
                for (p, normal) in frames(&line.points, &s_line, &line.cusps, s.clamp(0.0, total)) {
                    let normal = mitre.unwrap_or(normal);
                    centre.push(p);
                    for (e, off) in offs.iter().enumerate() {
                        edges[e].push(add(p, scale(normal, *off)));
                    }
                    // the strips outwards from the outer lane edges
                    for (side, sign) in [(0, -1.0), (1, 1.0)] {
                        let mut d = if side == 0 { offs[0] } else { offs[offs.len() - 1] };
                        for (i, strip) in strips[side].iter().enumerate() {
                            d += sign * strip.width;
                            sides[side][i].push(add(p, scale(normal, d)));
                        }
                    }
                }
            }
            for edge in edges.iter_mut().chain(sides.iter_mut().flatten()) {
                untangle(edge);
            }
            SectionLines {
                edges,
                centre,
                // (fitted as at the drawn ends, where the junction's mouth meets them)
                ends: [fitted(from, offsets(s0)), fitted(to, offsets(s1))],
                sides,
                disagrees: disagrees[k],
                paint_cut,
            }
        })
        .collect()
}

/// The edges either side of a join, and which section eases into the other's
struct Ease {
    /// the sections easing: the one at the join, and those after it with as many lanes, up to the ease's length
    sections: Vec<usize>,
    /// where the join is along the line, and whether the ease runs on from it (towards the road's end)
    s_join: f64,
    onwards: bool,
    /// how far each edge moves at the join to meet the other section's (an edge with no match its neighbour's)
    delta: Vec<f64>,
    length: f64,
}

/// A section's lane edge offsets at `s` along the line: its layout's at that point of its way, eased into its
/// neighbours' at the joins
fn offsets_at(sec: &Section, mine: &[&Ease], s_node: &[f64], s: f64) -> Vec<f64> {
    // where `s` is along its way
    let f_at = |s: f64| -> f64 {
        for i in sec.from..sec.to {
            let (a, b) = (s_node[i], s_node[i + 1]);
            if s <= b + 1e-9 || i + 1 == sec.to {
                let (fa, fb) = (sec.along[i - sec.from], sec.along[i + 1 - sec.from]);
                return if b - a > 1e-9 {
                    fa + (fb - fa) * ((s - a) / (b - a)).clamp(0.0, 1.0)
                } else {
                    fb
                };
            }
        }
        *sec.along.last().unwrap_or(&0.0)
    };
    let mut edges = sec.edges_at(f_at(s));
    for e in mine {
        let from_join = if e.onwards { s - e.s_join } else { e.s_join - s };
        let u = if e.length > 1e-9 { from_join / e.length } else { 1.0 };
        let keep = 1.0 - smoothstep(u);
        if keep <= 0.0 || e.delta.len() != edges.len() {
            continue;
        }
        for (edge, delta) in edges.iter_mut().zip(&e.delta) {
            *edge += keep * delta;
        }
    }
    edges
}

/// Samples along a road where a carriageway area is sampled for its outline (step 5f)
const AREA_STEP_M: f64 = 4.0;
/// How far a fit to an area fades out beyond the last place it was measured, and the widest gap it bridges
const AREA_FADE_M: f64 = 10.0;
const AREA_GAP_M: f64 = 20.0;

/// Whether a point is inside a ring (even-odd)
pub fn inside(p: Point, ring: &[Point]) -> bool {
    let mut odd = false;
    for w in ring.windows(2) {
        let (a, b) = (w[0], w[1]);
        if (a[1] > p[1]) != (b[1] > p[1]) && p[0] < a[0] + (p[1] - a[1]) / (b[1] - a[1]) * (b[0] - a[0]) {
            odd = !odd;
        }
    }
    odd
}

/// Whether a point is inside an area of one or more rings: a way's, or a multipolygon's outer rings less its inner
/// ones (even-odd over them all)
pub fn inside_area(p: Point, rings: &[Vec<Point>]) -> bool {
    rings.iter().filter(|ring| inside(p, ring)).count() % 2 == 1
}

/// What a mapped carriageway area says of the road at a point
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Measure {
    /// no area there
    Outside,
    /// its outline straight across: the nearest edge to the left and to the right, in the lanes' offsets
    Holds(f64, f64),
    /// narrower than 0.6 times the lanes: they don't fit in it
    Narrow,
    /// its middle further off the lanes' than half their width (at least 1.5 m): it drifts away from the way
    Off,
    /// wider than 2.5 times the lanes: a junction, a plaza or another road's area, which says nothing of this road
    Wide,
}

/// Where a mapped carriageway area (`area:highway=<road>`, wiki: Key:area:highway) holds the road at a point, its
/// outline straight across. It counts only inside the area, where the area is between 0.6 and 2.5 times the lanes'
/// width and its middle no further off than half of it.
fn area_measure(
    offs: &[f64],
    line: &[Point],
    s_line: &[f64],
    cusps: &[usize],
    s: f64,
    areas: &[Vec<Vec<Point>>],
) -> Measure {
    let (Some(&first), Some(&last)) = (offs.first(), offs.last()) else {
        return Measure::Outside;
    };
    let band = last - first;
    let Some(&(p, normal)) = frames(line, s_line, cusps, s).first() else {
        return Measure::Outside;
    };
    let Some(rings) = areas.iter().find(|rings| inside_area(p, rings)) else {
        return Measure::Outside;
    };
    let (mut left, mut right) = (f64::NEG_INFINITY, f64::INFINITY);
    for w in rings.iter().flat_map(|ring| ring.windows(2)) {
        let (a, e) = (w[0], sub(w[1], w[0]));
        let denom = normal[0] * e[1] - normal[1] * e[0];
        if denom.abs() < 1e-9 {
            continue;
        }
        let d = sub(a, p);
        let t = (d[0] * e[1] - d[1] * e[0]) / denom;
        let u = (d[0] * normal[1] - d[1] * normal[0]) / denom;
        if !(0.0..=1.0).contains(&u) {
            continue;
        }
        if t >= 0.0 {
            right = right.min(t);
        } else {
            left = left.max(t);
        }
    }
    let width = right - left;
    if !width.is_finite() || band <= 0.0 || width > band * 2.5 {
        return Measure::Wide;
    }
    if width < band * 0.6 {
        return Measure::Narrow;
    }
    if ((left + right) / 2.0 - (first + last) / 2.0).abs() > (band / 2.0).max(1.5) {
        return Measure::Off;
    }
    Measure::Holds(left, right)
}

/// How many measures in a row (every [`AREA_STEP_M`]) make a disagreement, so a corner of the area or a kink in the
/// way isn't one
const DISAGREE_RUN: usize = 3;

/// Whether a carriageway area disagrees with a section measured along it (plan step 5f's check): `area_narrow` where
/// the lanes don't fit in it, `area_drift` where it drifts away from the way (off its middle, or the way leaving it
/// between places it holds the road), each for [`DISAGREE_RUN`] measures in a row, with where the run starts. A
/// section the area never reaches is none of its business.
pub fn disagreement(measured: &[(f64, Measure)]) -> Option<(&'static str, f64)> {
    let holds = |m: &Measure| matches!(m, Measure::Holds(..) | Measure::Narrow | Measure::Off);
    let first_hold = measured.iter().position(|(_, m)| holds(m))?;
    let last_hold = measured.iter().rposition(|(_, m)| holds(m))?;
    let mut run: Option<(usize, &'static str)> = None;
    for (i, (_, m)) in measured.iter().enumerate() {
        let code = match m {
            Measure::Narrow => Some("area_narrow"),
            Measure::Off => Some("area_drift"),
            Measure::Outside if i > first_hold && i < last_hold => Some("area_drift"),
            _ => None,
        };
        run = match (run, code) {
            (Some((start, was)), Some(code)) if was == code => Some((start, was)),
            (_, Some(code)) => Some((i, code)),
            (_, None) => None,
        };
        if let Some((start, code)) = run
            && i + 1 - start >= DISAGREE_RUN
        {
            return Some((code, measured[start].0));
        }
    }
    None
}

/// Measured outlines smoothed so the area's corners don't kink the lanes: a running median of five drops a corner's
/// spike, then a running mean of five eases what is left (each over the measures next to it, a gap ending the run)
fn smoothed(raw: &[(f64, f64, f64)]) -> Vec<(f64, f64, f64)> {
    let window = |v: &[(f64, f64, f64)], i: usize| -> std::ops::Range<usize> {
        let (mut a, mut b) = (i, i + 1);
        while a > 0 && i - a < 2 && v[a].0 - v[a - 1].0 <= AREA_GAP_M {
            a -= 1;
        }
        while b < v.len() && b - i < 3 && v[b].0 - v[b - 1].0 <= AREA_GAP_M {
            b += 1;
        }
        a..b
    };
    let median = |mut v: Vec<f64>| -> f64 {
        v.sort_by(f64::total_cmp);
        v[v.len() / 2]
    };
    let mean = |v: Vec<f64>| -> f64 { v.iter().sum::<f64>() / v.len() as f64 };
    let pass = |v: &[(f64, f64, f64)], f: &dyn Fn(Vec<f64>) -> f64| -> Vec<(f64, f64, f64)> {
        (0..v.len())
            .map(|i| {
                let w = &v[window(v, i)];
                (
                    v[i].0,
                    f(w.iter().map(|x| x.1).collect()),
                    f(w.iter().map(|x| x.2).collect()),
                )
            })
            .collect()
    };
    pass(&pass(raw, &median), &mean)
}

/// The lanes' offsets at `s` spread to the area's outline there: the outer edges on it, the lanes sharing its width
/// as they share the tagged one; fading out beyond where the area was measured
fn fit_into(fits: &[(f64, f64, f64)], s: f64, offs: Vec<f64>) -> Vec<f64> {
    let (Some(&first), Some(&last)) = (offs.first(), offs.last()) else {
        return offs;
    };
    if fits.is_empty() || last - first <= 0.0 {
        return offs;
    }
    let after = fits.partition_point(|f| f.0 < s);
    let (left, right, weight) = match (after.checked_sub(1).map(|i| fits[i]), fits.get(after).copied()) {
        (Some(a), Some(b)) if b.0 - a.0 <= AREA_GAP_M => {
            let t = if b.0 - a.0 > 1e-9 { (s - a.0) / (b.0 - a.0) } else { 0.0 };
            (a.1 + (b.1 - a.1) * t, a.2 + (b.2 - a.2) * t, 1.0)
        }
        (a, b) => {
            // the nearer measured end, fading out over a few metres
            let near = [a, b]
                .into_iter()
                .flatten()
                .min_by(|x, y| (x.0 - s).abs().total_cmp(&(y.0 - s).abs()));
            let Some(n) = near else {
                return offs;
            };
            (n.1, n.2, 1.0 - smoothstep((n.0 - s).abs() / AREA_FADE_M))
        }
    };
    if weight <= 0.0 {
        return offs;
    }
    let scale = (right - left) / (last - first);
    offs.iter()
        .map(|o| o + weight * (left + (o - first) * scale - o))
        .collect()
}

/// How far the carriageway's middle is drawn from where placement puts it, at each end placement fixes (the
/// yardstick's placement check: within 0.1 m)
pub fn placement_errors(
    sections: &[Section],
    lanes: &[SectionLines],
    line: &ReferenceLine,
    nodes: &[Point],
) -> Vec<Vec<f64>> {
    let (s_line, s_node) = node_positions(&line.points, nodes);
    sections
        .iter()
        .zip(lanes)
        .map(|(sec, lines)| {
            [true, false]
                .into_iter()
                .filter(|&road_start| sec.placed_at(road_start))
                .filter_map(|road_start| {
                    let i = if road_start { sec.from } else { sec.to };
                    let ends = &lines.ends[usize::from(!road_start)];
                    let along = if road_start {
                        sec.along.first()
                    } else {
                        sec.along.last()
                    };
                    let placed = sec.edges_at(*along?);
                    // how far the drawn edges lie from where placement puts them: the median, so that a lane
                    // opening or closing at the join (its edge eased onto its neighbour's) doesn't count
                    let mut off: Vec<f64> = ends.iter().zip(&placed).map(|(d, p)| d - p).collect();
                    if off.is_empty() {
                        return None;
                    }
                    off.sort_by(f64::total_cmp);
                    let m = off.len() / 2;
                    let median = if off.len() % 2 == 1 {
                        off[m]
                    } else {
                        (off[m - 1] + off[m]) / 2.0
                    };
                    let frame = frames(&line.points, &s_line, &line.cusps, s_node[i]);
                    let (p, normal) = if road_start { *frame.last()? } else { *frame.first()? };
                    let drawn = add(p, scale(unit(normal), median));
                    Some(len(sub(drawn, nodes[i])))
                })
                .collect()
        })
        .collect()
}

/// The point at `s` along a line and its right-hand normal, mitred at a vertex
fn frames(line: &[Point], s_line: &[f64], cusps: &[usize], s: f64) -> Vec<(Point, Point)> {
    let n = line.len();
    if n < 2 {
        return vec![];
    }
    let right = |d: Point| -> Point {
        let u = unit(d);
        [u[1], -u[0]]
    };
    let k = s_line.partition_point(|&x| x < s - 1e-9).min(n - 1);
    // at a vertex: between the segments either side
    if (s_line[k] - s).abs() < 1e-6 {
        let p = line[k];
        let before = (k > 0).then(|| right(sub(line[k], line[k - 1])));
        let after = (k + 1 < n).then(|| right(sub(line[k + 1], line[k])));
        return match (before, after) {
            (Some(a), Some(b)) => {
                let m = unit(add(a, b));
                // (lines offset along a bisector stay parallel: lengthen it by the half turn; at a cusp, where the
                // way itself turns sharply, the lane edges turn with it, mitred)
                let c = dot(m, a).max(if cusps.contains(&k) { 0.1 } else { 0.5 });
                vec![(p, scale(m, 1.0 / c))]
            }
            (Some(a), None) | (None, Some(a)) => vec![(p, a)],
            (None, None) => vec![],
        };
    }
    let i = k.max(1) - 1;
    let (a, b) = (line[i], line[i + 1]);
    let l = s_line[i + 1] - s_line[i];
    let t = if l > 0.0 { (s - s_line[i]) / l } else { 0.0 };
    vec![(add(a, scale(sub(b, a), t)), right(sub(b, a)))]
}

#[cfg(test)]
mod tests {
    use crate::roads::Roads;
    use crate::store::{Node, Store, Tags, Way};

    fn tags(pairs: &[(&str, &str)]) -> Tags {
        pairs.iter().map(|(k, v)| (k.to_string(), v.to_string())).collect()
    }

    /// a straight road east along 51°N, a way per section of 100 m
    fn road(ways: &[&[(&str, &str)]]) -> (Store, Roads) {
        let mut store = Store::new();
        let step = 100.0 / (111_195.0 * 51f64.to_radians().cos());
        for i in 0..=ways.len() {
            store.set_node(
                i as i64 + 1,
                Node {
                    lon: i as f64 * step,
                    lat: 51.0,
                    tags: Tags::new(),
                },
            );
        }
        for (i, t) in ways.iter().enumerate() {
            store.set_way(
                10 + i as i64,
                Way {
                    nodes: vec![i as i64 + 1, i as i64 + 2],
                    tags: tags(t),
                },
            );
        }
        let mut roads = Roads::new();
        let dirty = store.take_dirty();
        roads.update(&store, &dirty);
        (store, roads)
    }

    #[test]
    fn a_lane_gained_for_a_right_turn_opens_on_the_right() {
        let (_, roads) = road(&[
            &[("highway", "primary"), ("oneway", "yes"), ("lanes", "2")],
            &[
                ("highway", "primary"),
                ("oneway", "yes"),
                ("lanes", "3"),
                ("turn:lanes", "||right"),
            ],
        ]);
        let shape = roads.shape(roads.ids()[0]).unwrap();
        let [a, b] = [&shape.sections[0], &shape.sections[1]];
        assert_eq!(a.fitted, 0.0);
        // the wider way moves right by half a lane, so the lanes carrying on line up
        let lane = 3.65;
        assert!((b.fitted - lane / 2.0).abs() < 0.01, "{}", b.fitted);
        assert!(super::guessed(b));
        // and its new lane opens from nothing at the join
        let edges = &shape.lanes[1].edges;
        let at_join = |e: usize| edges[e][0][1];
        assert!((at_join(3) - at_join(2)).abs() < 0.01);
    }

    /// How far apart the lanes of two sections' edges lie where they meet, for pairs of edges
    fn apart(roads: &Roads, pairs: &[(usize, usize)]) -> Vec<f64> {
        let shape = roads.shape(roads.ids()[0]).unwrap();
        let [a, b] = [&shape.lanes[0].edges, &shape.lanes[1].edges];
        pairs
            .iter()
            .map(|&(i, j)| (a[i].last().unwrap()[1] - b[j][0][1]).abs())
            .collect()
    }

    #[test]
    fn a_turn_lane_gained_by_the_middle_line_moves_no_lane_that_carries_on() {
        // Greenwich High Road (w1046625822 into w1192631938): a lane each way, then a right turn lane by the middle
        let two: &[(&str, &str)] = &[("highway", "primary"), ("driving_side", "left"), ("lanes", "2")];
        let three: &[(&str, &str)] = &[
            ("highway", "primary"),
            ("driving_side", "left"),
            ("lanes", "3"),
            ("lanes:forward", "2"),
            ("lanes:backward", "1"),
            ("turn:lanes:forward", "none|right"),
        ];
        let (_, roads) = road(&[two, three]);
        let shape = roads.shape(roads.ids()[0]).unwrap();
        let (pairs, known) = crate::fit::matching(&shape.sections[0], &shape.sections[1]);
        assert_eq!((pairs, known), (vec![(0, 0), (1, 1), (2, 3), (1, 2)], true));
        // the first lane leads into both of its direction's, and the oncoming lane into the oncoming one alone
        let links = crate::leads::worked_out(&shape.sections[0], &shape.sections[1]);
        let mut links: Vec<_> = links.iter().map(|l| (l.a, l.b, l.with_road, l.guessed)).collect();
        links.sort_unstable();
        assert_eq!(
            links,
            vec![(0, 0, true, false), (0, 1, true, false), (1, 2, false, false)]
        );
        // both kerbs meet, and the new lane opens from nothing at the middle line
        assert!(
            apart(&roads, &[(0, 0), (1, 1), (1, 2), (2, 3)])
                .iter()
                .all(|d| *d < 0.01)
        );
        // the other way round too, where the three lanes are too short to ease in
        let (_, roads) = road(&[three, two]);
        assert!(
            apart(&roads, &[(0, 0), (1, 1), (2, 1), (3, 2)])
                .iter()
                .all(|d| *d < 0.01)
        );
    }

    #[test]
    fn a_two_way_road_gains_a_lane_where_its_arrows_say() {
        let matched_on = |side: &str, tags: &[(&str, &str)]| {
            let mut wide = vec![("highway", "primary"), ("driving_side", side), ("lanes", "3")];
            wide.extend(tags);
            let (_, roads) = road(&[&[("highway", "primary"), ("driving_side", side), ("lanes", "2")], &wide]);
            let shape = roads.shape(roads.ids()[0]).unwrap();
            crate::fit::matching(&shape.sections[0], &shape.sections[1])
        };
        let matched = |tags: &[(&str, &str)]| matched_on("left", tags);
        let forward = [("lanes:forward", "2"), ("lanes:backward", "1")];
        let backward = [("lanes:forward", "1"), ("lanes:backward", "2")];
        // a left turn lane at the kerb
        let left = matched(&[forward[0], forward[1], ("turn:lanes:forward", "left|through")]);
        assert_eq!(left, (vec![(0, 1), (2, 3), (1, 2)], true));
        // no arrows: by the middle line, as a guess
        assert_eq!(matched(&forward), (vec![(0, 0), (1, 1), (2, 3), (1, 2)], false));
        // the other way's right turn lane
        let right = matched(&[backward[0], backward[1], ("turn:lanes:backward", "through|right")]);
        assert_eq!(right, (vec![(0, 0), (1, 2), (2, 3), (1, 1)], true));
        // where traffic keeps right, a right turn lane is at the kerb
        let kerb = matched_on(
            "right",
            &[forward[0], forward[1], ("turn:lanes:forward", "through|right")],
        );
        assert_eq!(kerb, (vec![(0, 0), (2, 2), (1, 1)], true));
    }

    #[test]
    fn placement_is_kept_and_its_neighbours_line_up() {
        let (_, roads) = road(&[
            &[("highway", "motorway"), ("lanes", "3"), ("placement", "right_of:1")],
            &[("highway", "motorway"), ("lanes", "3")],
        ]);
        let shape = roads.shape(roads.ids()[0]).unwrap();
        assert_eq!(shape.sections[0].fitted, 0.0);
        // the way line on the edge right of lane 1: the carriageway's middle is half a lane right of it
        assert!((shape.sections[0].layout.shift_start - 3.65 / 2.0).abs() < 1e-9);
        assert!(
            (shape.sections[1].fitted - 3.65 / 2.0).abs() < 0.01,
            "{}",
            shape.sections[1].fitted
        );
    }

    #[test]
    fn lanes_that_carry_on_are_not_moved() {
        let (_, roads) = road(&[
            &[("highway", "primary"), ("lanes", "2")],
            &[("highway", "primary"), ("lanes", "2"), ("maxspeed", "30 mph")],
        ]);
        let shape = roads.shape(roads.ids()[0]).unwrap();
        assert!(shape.sections.iter().all(|s| s.fitted == 0.0));
    }

    #[test]
    fn painted_lines_stop_short_of_their_ends() {
        let line = vec![[0.0, 0.0], [5.0, 0.0], [10.0, 0.0]];
        assert_eq!(
            crate::fit::cut_ends(&line, 1.0, 2.0),
            vec![[1.0, 0.0], [5.0, 0.0], [8.0, 0.0]]
        );
        assert_eq!(crate::fit::cut_ends(&line, 0.0, 0.0), line);
        assert!(crate::fit::cut_ends(&line, 6.0, 5.0).is_empty());
    }
}
