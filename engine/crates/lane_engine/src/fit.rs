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
    /// how long it is, in metres
    pub length: f64,
    /// how far along its way each of its nodes is (0 at the way's first node, 1 at its last), in road order
    pub along: Vec<f64>,
    /// whether placement fixes it
    pub placed: bool,
    /// the fit's move across the road, in the way's own frame (right positive looking along the way)
    pub fitted: f64,
    /// the move that would line it up with its neighbours where the fit leaves it on the middle (a few metres with more
    /// lanes), else `fitted`: what a `placement` tag could say
    pub lined_up: f64,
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

/// How far along each way its nodes are, by length, and its length in metres
fn way_fractions(store: &Store, way: Id) -> (Vec<f64>, f64) {
    let Some(w) = store.way(way) else {
        return (vec![], 0.0);
    };
    let mut along = vec![0.0];
    for pair in w.nodes.windows(2) {
        let d = match (store.node(pair[0]), store.node(pair[1])) {
            (Some(a), Some(b)) => distance_m((a.lon, a.lat), (b.lon, b.lat)),
            _ => 0.0,
        };
        along.push(along[along.len() - 1] + d);
    }
    let total = along[along.len() - 1];
    let shares = along.iter().map(|d| if total > 0.0 { d / total } else { 0.0 });
    (shares.collect(), total)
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
        let (fractions, way_length) = way_fractions(store, piece.way);
        let along: Vec<f64> = (0..=span)
            .map(|k| {
                let i = if piece.reversed { piece.to - k } else { piece.from + k };
                fractions.get(i).copied().unwrap_or(0.0)
            })
            .collect();
        let placed = layout.placed.0 || layout.placed.1;
        let length = way_length * (along.last().unwrap_or(&0.0) - along.first().unwrap_or(&0.0)).abs();
        out.push(Section {
            way: piece.way,
            length,
            layout,
            reversed: piece.reversed,
            from: at,
            to: at + span,
            span: (piece.from.min(piece.to), piece.from.max(piece.to)),
            along,
            placed,
            fitted: 0.0,
            lined_up: 0.0,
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
    let mut lined_up = out.clone();
    if fit(&mut out, false) {
        fit(&mut lined_up, true);
        for (s, l) in out.iter_mut().zip(lined_up) {
            s.lined_up = l.fitted;
        }
    } else {
        out.iter_mut().for_each(|s| s.lined_up = s.fitted);
    }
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
    let one = gained_left != gained_right;
    // (where the arrows don't say, on the right of its traffic, whichever way the road is looked along)
    let on_left = if one {
        gained_left
    } else {
        wide.with_road(0) == Some(false)
    };
    // (a merge arrow says where its lane ends, and only hints at where it began)
    let k = if on_left { 0 } else { n - 1 };
    let ends_here = wide.with_road(k) == Some(wide_is_a);
    let known = one && (ends_here || !wide.turns(k).iter().any(|v| v.starts_with("merge")));
    let shift = if on_left { d } else { 0 };
    let pairs = (0..=narrow)
        .map(|i| if wide_is_a { (i + shift, i) } else { (i, i + shift) })
        .collect();
    (pairs, known)
}

/// Whether a lane's arrows say it is the one gained or lost on the left of its traffic: every one turns off that way, or
/// it merges away from there
fn leftish(turns: &[String]) -> bool {
    let off = |v: &String| matches!(v.as_str(), "left" | "slight_left" | "sharp_left" | "reverse");
    !turns.is_empty() && (turns.iter().all(off) || turns.iter().all(|v| v == "merge_to_right"))
}

/// The same on the right
fn rightish(turns: &[String]) -> bool {
    let off = |v: &String| matches!(v.as_str(), "right" | "slight_right" | "sharp_right");
    !turns.is_empty() && (turns.iter().all(off) || turns.iter().all(|v| v == "merge_to_left"))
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
/// either side: a tridiagonal system, solved along the road. `pockets`: whether a few metres with more lanes count too;
/// returns whether there were any
fn fit(sections: &mut [Section], pockets: bool) -> bool {
    let n = sections.len();
    let mut found = false;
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
        // (a few metres with more lanes by a junction are a road widening to both sides, not one the way keeps off)
        let (na, nb) = (a.layout.refs.len(), b.layout.refs.len());
        let pocket = (na != nb && !a.placed && !b.placed) && {
            let (k, wide) = if na > nb { (k, na) } else { (k + 1, nb) };
            let as_wide = |s: &&Section| s.layout.refs.len() == wide;
            let on = sections[k..].iter().take_while(as_wide).map(|s| s.length).sum::<f64>();
            let back = sections[..k]
                .iter()
                .rev()
                .take_while(as_wide)
                .map(|s| s.length)
                .sum::<f64>();
            on + back < LOOSE_M
        };
        found |= known && pocket;
        if !known || (pocket && !pockets) {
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
    found
}

/// The fit's guess: a section moved off the middle to line up with its neighbours
pub fn guessed(section: &Section) -> bool {
    !section.placed && section.fitted.abs() > GUESS_M
}

/// The move off the middle that lines a section up with its neighbours, where a `placement` tag could say so
pub fn suggested(section: &Section) -> Option<f64> {
    (!section.placed && section.lined_up.abs() > GUESS_M).then_some(section.lined_up)
}

/// A section's lane edges along the reference line: one line per edge, left kerb first looking along the road
#[derive(Clone, Debug, PartialEq)]
pub struct SectionLines {
    pub edges: Vec<Vec<Point>>,
    /// the reference line along the section: the way line as drawn
    pub centre: Vec<Point>,
    /// the lane edges' offsets at the section's first and last node, before any trim
    pub ends: [Vec<f64>; 2],
    /// and where it is cut to there, as placed: the same, but where they still ease between a node and the mouth
    pub cuts: [Vec<f64>; 2],
    /// the roadside strips' outer lines on the road's left and right, kerb outwards ([`Section::road_strips`])
    pub sides: [Vec<Vec<Point>>; 2],
    /// where a mapped carriageway area disagrees with the section ([`disagreement`]): `area_narrow` or `area_drift`,
    /// and the first place it does
    pub disagrees: Option<(&'static str, Point)>,
    /// how far its painted lines stop short of its first and last sample: [`PAINT_BACK_M`] where it meets a junction's
    /// mouth; `None` where the junctions at its ends take more than its whole length, so none of it is road of its own
    pub paint_cut: Option<[f64; 2]>,
}

/// The most of a road's first or last section a junction there may take, in metres: half of the only one, and nearly all
/// of one the road runs on from
pub fn end_room(length: f64, sections: usize) -> f64 {
    let half = length / 2.0;
    if sections > 1 { half.max(length - 0.5) } else { half }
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

/// Takes the small steps back out of an offset line, where it is laid round the inside of a bend a little tighter than
/// the offset: such a point waits where the line was, while the road's middle (a point for each of the line's) goes on
fn unfold(line: &mut [Point], centre: &[Point]) {
    let back = |from: Point, to: Point, i: usize| {
        let step = sub(to, from);
        len(step) < BACK_STEP_M && dot(step, sub(centre[i + 1], centre[i])) < 0.0
    };
    let last = line.len().min(centre.len()).saturating_sub(1);
    for i in 1..last {
        if back(line[i - 1], line[i], i - 1) {
            line[i] = line[i - 1];
        }
    }
    // (its end stays where the road ends: the points before it wait there instead)
    for i in (1..last).rev() {
        if !back(line[i], line[last], i) {
            break;
        }
        line[i] = line[last];
    }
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

/// Places along a road nearer together than this are drawn as one
const SAMPLE_M: f64 = 0.05;
/// A step back along a lane edge up to this long is a fold, not a bend
const BACK_STEP_M: f64 = 0.3;
/// How long a lane edge takes to move across the road, for each metre it moves: no kerb bulges out or pinches in faster
const TAPER_RATE: f64 = 8.0;
/// A road shorter than this between two junctions, in metres, moves across whole to line up with the road it carries on
const LOOSE_M: f64 = 30.0;

/// What one side of a join does to meet the other: how far each of its edges moves there, along an S that starts
/// `lead` metres before the join (on the other side) and is `length` long in all (infinite: the whole of it moves)
#[derive(Clone, Debug, PartialEq)]
pub struct Meeting {
    pub delta: Vec<f64>,
    pub lead: f64,
    pub length: f64,
}

/// One side of a join, as [`meet`] weighs it up
#[derive(Clone, Copy, Debug)]
pub struct Side<'a> {
    /// its lane edges at the join, looking along both
    pub edges: &'a [f64],
    /// whether placement fixes it there
    pub fixed: bool,
    /// how long it runs on with as many lanes, in metres
    pub run: f64,
    /// whether that run ends at a junction, where nothing holds it
    pub open: bool,
}

impl Side<'_> {
    /// How much of it can go to easing
    fn room(&self) -> f64 {
        (self.run * if self.open { 0.9 } else { 0.45 }).min(TAPER_M)
    }
}

/// What each of two sides does at a join, if anything: its moves add up
pub type Meetings = [Vec<Meeting>; 2];

/// Shares a move between the side that makes it, `mover`, and the other: over the mover alone where it has the room,
/// else over both as one S. Gives how the mover's move goes, and the other's (none: it stays), as lead and length.
fn share(most: f64, mover: Side, other: Side, other_moves: bool) -> [Option<(f64, f64)>; 2] {
    let want = (most * TAPER_RATE).min(TAPER_M);
    let room = mover.room();
    if room >= want || !other_moves || other.room() < 1.0 {
        return [Some((0.0, room)), None];
    }
    let rest = other.room().min(want - room);
    let length = room + rest;
    [Some((rest, length)), Some((room, length))]
}

/// How two pieces of a road meet where one runs on into the other, given which of their edges carry on (`pairs`). The
/// lanes that carry on line up: the piece placement doesn't fix moves, else the one gaining lanes, else the later one.
/// Lanes gained open from nothing in the piece that has them, beside those that carry on. Neither goes faster than
/// [`TAPER_RATE`]: a piece too short for that shares it with the other, and where both are too short the narrower is as
/// wide as the other all along, as the road widens in the junction before it.
pub fn meet(a: Side, b: Side, pairs: &[(usize, usize)]) -> Meetings {
    let (ea, eb) = (a.edges, b.edges);
    let mut out: Meetings = [vec![], vec![]];
    if ea.len() == eb.len() && ea.iter().zip(eb).all(|(x, y)| (x - y).abs() < 0.01) {
        return out;
    }
    let mut add = |side: usize, delta: Vec<f64>, how: Option<(f64, f64)>| {
        if let Some((lead, length)) = how
            && delta.iter().any(|d| d.abs() >= 0.005)
        {
            out[side].push(Meeting { delta, lead, length });
        }
    };
    let most = |delta: &[f64]| delta.iter().fold(0.0_f64, |m, d| m.max(d.abs()));
    let b_moves = if a.fixed != b.fixed {
        a.fixed
    } else if a.run.min(b.run) < 2.0 * SHORT_M && a.run.max(b.run) >= 2.0 * SHORT_M {
        // a section too short to ease in leaves it to the other
        b.run > a.run
    } else if ea.len() != eb.len() {
        eb.len() > ea.len()
    } else {
        true
    };
    let (mover, other) = if b_moves { (b, a) } else { (a, b) };
    let (m, o) = if b_moves { (1, 0) } else { (0, 1) };
    if ea.len() == eb.len() {
        // (the same lanes, wider or further over: each edge its own move)
        let mut delta = vec![0.0; ea.len()];
        for &(i, j) in pairs {
            if i < ea.len() && j < eb.len() {
                delta[if b_moves { j } else { i }] = if b_moves { ea[i] - eb[j] } else { eb[j] - ea[i] };
            }
        }
        let back = match pairs.iter().all(|(i, j)| i == j) {
            true => delta.iter().map(|d| -d).collect(),
            false => vec![],
        };
        let [mine, theirs] = share(most(&delta), mover, other, !other.fixed && !back.is_empty());
        add(m, delta, mine);
        add(o, back, theirs);
        return out;
    }
    // the lanes gained are in the wider piece (`w`): how far the narrower one's edges are from the wider's
    let b_wide = eb.len() > ea.len();
    let (wide, narrow) = if b_wide { (b, a) } else { (a, b) };
    let (w, n) = if b_wide { (1, 0) } else { (0, 1) };
    let mut from: Vec<Option<f64>> = vec![None; wide.edges.len()];
    let mut to: Vec<f64> = vec![0.0; narrow.edges.len()];
    let mut off: Vec<f64> = vec![];
    for &(i, j) in pairs {
        let (wi, ni) = if b_wide { (j, i) } else { (i, j) };
        if wi < from.len() && ni < to.len() {
            from[wi] = Some(narrow.edges[ni]);
            to[ni] = wide.edges[wi] - narrow.edges[ni];
            off.push(to[ni]);
        }
    }
    // (its outer lanes go by the kerbs, as wide as the lanes that open from them)
    let (wl, nl) = (wide.edges.len() - 1, narrow.edges.len() - 1);
    to[0] = wide.edges[0] - narrow.edges[0];
    to[nl] = wide.edges[wl] - narrow.edges[nl];
    off.sort_by(f64::total_cmp);
    // (what placement holds stays where it is: the lane edge the way's line runs along, or either side of it; where that
    // edge is new, the one beside it that moves least)
    let mut apart = off.get(off.len() / 2).copied().unwrap_or(0.0);
    if wide.fixed || narrow.fixed {
        let edges = if wide.fixed { wide.edges } else { narrow.edges };
        let of = |e: usize| -> Option<f64> {
            let pair = pairs.iter().map(|&(i, j)| if b_wide { (j, i) } else { (i, j) });
            pair.filter(|&(wi, ni)| (if wide.fixed { wi } else { ni }) == e)
                .map(|(wi, ni)| wide.edges[wi] - narrow.edges[ni])
                .next()
        };
        let mut at: Vec<f64> = vec![];
        for e in on_the_line(edges) {
            let beside = [e.checked_sub(1), Some(e + 1)].into_iter().flatten().filter_map(of);
            at.extend(of(e).or_else(|| beside.min_by(|a, b| a.abs().total_cmp(&b.abs()))));
        }
        if !at.is_empty() {
            apart = at.iter().sum::<f64>() / at.len() as f64;
        }
    }
    let opened = (wide.edges[wl] - wide.edges[0]) - (narrow.edges[nl] - narrow.edges[0]);
    let want = (opened * TAPER_RATE).min(TAPER_M);
    if narrow.open && !narrow.fixed && wide.room() + narrow.room() < 0.6 * want {
        add(n, to, Some((0.0, f64::INFINITY)));
        return out;
    }
    let matched: Vec<usize> = (0..from.len()).filter(|&e| from[e].is_some()).collect();
    // where the wider one's edges go: a lane gained opens from the nearest edge that carries on
    let mut opening: Vec<f64> = (0..from.len())
        .map(|e| {
            let nearest = matched.iter().min_by_key(|&&m| m.abs_diff(e)).copied().unwrap_or(e);
            from[e].or(from[nearest]).map_or(0.0, |x| x - wide.edges[e])
        })
        .collect();
    // where placement holds one of them, the lanes that carry on line up first, and what it holds only opens
    if wide.fixed || narrow.fixed {
        let shift = if m == n { apart } else { -apart };
        let [mine, theirs] = share(shift.abs(), mover, other, !other.fixed);
        add(m, vec![shift; mover.edges.len()], mine);
        add(o, vec![-shift; other.edges.len()], theirs);
        opening.iter_mut().for_each(|d| *d += apart);
        to.iter_mut().for_each(|d| *d -= apart);
    }
    let [mine, theirs] = share(most(&opening), wide, narrow, true);
    add(w, opening, mine);
    add(n, to, theirs);
    out
}

/// The lane edges a placed way's own line runs along: one, or those either side of it
fn on_the_line(edges: &[f64]) -> Vec<usize> {
    let near = edges.iter().fold(f64::INFINITY, |m, e| m.min(e.abs()));
    (0..edges.len()).filter(|&e| edges[e].abs() < near + 0.1).collect()
}

/// A section as it is looking the other way along its road
pub fn turned(section: &Section) -> Section {
    let mut out = section.clone();
    out.reversed = !section.reversed;
    out.along.reverse();
    out.leads = vec![];
    out
}

/// How long a road's lanes run on from one of its ends with as many lanes, in metres, and whether that is all of it
fn end_run(sections: &[Section], lengths: &[f64], at_end: bool) -> (f64, bool) {
    let n = sections.len();
    let at = |k: usize| if at_end { n - 1 - k } else { k };
    let lanes = sections[at(0)].layout.refs.len();
    let mut run = 0.0;
    for k in 0..n {
        if sections[at(k)].layout.refs.len() != lanes {
            return (run, false);
        }
        run += lengths[at(k)];
    }
    (run, true)
}

/// A road's end, as a road carrying on from it past a junction sees it
#[derive(Clone, Copy, Debug)]
pub struct RoadEnd<'a> {
    pub sections: &'a [Section],
    /// each section's length in metres
    pub lengths: &'a [f64],
    /// whether this is the road's last end, or its first
    pub at_end: bool,
    /// whether another road carries it on past its other end too
    pub held: bool,
}

impl<'a> RoadEnd<'a> {
    /// Its section there
    pub fn section(&self) -> Option<&'a Section> {
        if self.at_end {
            self.sections.last()
        } else {
            self.sections.first()
        }
    }
}

/// How two roads meet where one carries the other on past a node others join it at (`a` arriving, `b` leaving): what
/// each does at its end there, looking along itself. Past a driveway (`through`) they meet as pieces of one road do.
/// Past a junction, where lanes come and go, only the lanes known to carry on line up, each road moving as a whole (the
/// others only where `placement` would leave them outside the road).
pub fn carry(a: RoadEnd, b: RoadEnd, through: bool) -> Meetings {
    let (Some(sa), Some(sb)) = (a.section(), b.section()) else {
        return [vec![], vec![]];
    };
    // both looking from a through the node into b
    let sa = if a.at_end { sa.clone() } else { turned(sa) };
    let sb = if b.at_end { turned(sb) } else { sb.clone() };
    let (pairs, known) = matching(&sa, &sb);
    let ea = sa.edges_at(*sa.along.last().unwrap_or(&1.0));
    let eb = sb.edges_at(*sb.along.first().unwrap_or(&0.0));
    let (fixed_a, fixed_b) = (sa.placed_at(false), sb.placed_at(true));
    let mut out = if through {
        let (run_a, whole_a) = end_run(a.sections, a.lengths, a.at_end);
        let (run_b, whole_b) = end_run(b.sections, b.lengths, b.at_end);
        meet(
            Side {
                edges: &ea,
                fixed: fixed_a,
                run: run_a,
                open: whole_a && !a.held,
            },
            Side {
                edges: &eb,
                fixed: fixed_b,
                run: run_b,
                open: whole_b && !b.held,
            },
            &pairs,
        )
    } else {
        if fixed_a && fixed_b {
            return [vec![], vec![]];
        }
        let mut off: Vec<f64> = pairs.iter().map(|&(i, j)| eb[j] - ea[i]).collect();
        off.sort_by(f64::total_cmp);
        let move_a = if known {
            off[off.len() / 2]
        } else if fixed_a || fixed_b {
            // (which lanes go where isn't known, but placement holds one of the roads: the narrower goes just far
            // enough to lie within the wider)
            let ends = (eb[0] - ea[0], eb[eb.len() - 1] - ea[ea.len() - 1]);
            0.0_f64.clamp(ends.0.min(ends.1), ends.0.max(ends.1))
        } else {
            0.0
        };
        if move_a.abs() < 0.01 {
            return [vec![], vec![]];
        }
        // how far each can move: up to what placement fixes on it
        let reach = |e: &RoadEnd| -> (f64, bool) {
            let n = e.sections.len();
            let mut free = 0.0;
            for k in 0..n {
                let k = if e.at_end { n - 1 - k } else { k };
                if e.sections[k].placed {
                    return (free, false);
                }
                free += e.lengths[k];
            }
            (free, true)
        };
        let ((free_a, all_a), (free_b, all_b)) = (reach(&a), reach(&b));
        let loose = |free: f64, all: bool, held: bool| all && !held && free < LOOSE_M;
        let (loose_a, loose_b) = (loose(free_a, all_a, a.held), loose(free_b, all_b, b.held));
        let uniform = |shift: f64, lead: f64, length: f64| {
            vec![Meeting {
                delta: vec![shift],
                lead,
                length,
            }]
        };
        let room = |free: f64, held: bool, all: bool| room_across(free, held && all);
        let (room_a, room_b) = (room(free_a, a.held, all_a), room(free_b, b.held, all_b));
        if fixed_b || (loose_a && (!loose_b || free_a < free_b) && !fixed_a) {
            let length = if loose_a { f64::INFINITY } else { room_a };
            [uniform(move_a, 0.0, length), vec![]]
        } else if fixed_a || loose_b {
            let length = if loose_b { f64::INFINITY } else { room_b };
            [vec![], uniform(-move_a, 0.0, length)]
        } else {
            let length = room_a + room_b;
            [uniform(move_a, room_b, length), uniform(-move_a, room_a, length)]
        }
    };
    // back to each road's own way along
    let flip = |m: &mut Vec<Meeting>| {
        for m in m {
            m.delta.reverse();
            m.delta.iter_mut().for_each(|d| *d = -*d);
        }
    };
    if !a.at_end {
        flip(&mut out[0]);
    }
    if b.at_end {
        flip(&mut out[1]);
    }
    out
}

/// A road's lane edges at one of its ends (looking along the road), moved as its meetings at both its ends move them
pub fn edges_at_end(end: RoadEnd, meetings: &Meetings) -> Vec<f64> {
    let Some(section) = (if end.at_end {
        end.sections.last()
    } else {
        end.sections.first()
    }) else {
        return vec![];
    };
    let along = if end.at_end {
        section.along.last()
    } else {
        section.along.first()
    };
    let mut edges = section.edges_at(along.copied().unwrap_or(0.0));
    let here = usize::from(end.at_end);
    let length: f64 = end.lengths.iter().sum();
    for (at, m) in [(here, 0.0), (1 - here, length)]
        .into_iter()
        .flat_map(|(side, at)| meetings[side].iter().map(move |m| (at, m)))
    {
        let keep = m.keep(at);
        for (k, e) in edges.iter_mut().enumerate() {
            *e += match m.delta[..] {
                [shift] => keep * shift,
                _ if m.delta.len() == section.layout.refs.len() + 1 && at == 0.0 => keep * m.delta[k],
                _ => 0.0,
            };
        }
    }
    edges
}

/// How far a carriageway moves across where a two-way road splits into two, for its outer kerb to run on from the
/// road's (`road`: the road's edges at the split, looking into it, `own` the carriageway's), never in towards the other
/// one: `None` where it stays
pub fn split(road: &[f64], own: &[f64], on_left: bool, free: f64, held: bool) -> Option<Meeting> {
    let shift = if on_left {
        (road.first()? - own.first()?).min(0.0)
    } else {
        (road.last()? - own.last()?).max(0.0)
    };
    (shift.abs() > 0.01).then(|| Meeting {
        delta: vec![shift],
        lead: 0.0,
        length: room_across(free, held),
    })
}

/// How much of a road's end goes to moving across, of `free` metres of it: a short road held at its other end too goes
/// from the one place to the other over all its length
fn room_across(free: f64, held: bool) -> f64 {
    if held && free < 2.0 * TAPER_M {
        free
    } else {
        (free * 0.9).min(TAPER_M)
    }
}

impl Meeting {
    /// How much of its move an edge keeps `d` metres from the join
    fn keep(&self, d: f64) -> f64 {
        if self.length > 1e-9 {
            1.0 - smoothstep((d + self.lead) / self.length)
        } else {
            0.0
        }
    }
}

/// Each section's lane edges along the reference line, eased into each other where they differ at a join
///
/// `trim`: how far the lanes stop short of the road's first and last node, where it ends at a junction (until
/// junctions are drawn, phase 3, so that roads meeting there don't overlap). Gives how far short they stop as drawn too:
/// further where a mapped area opens out into the junction
pub fn lay(
    sections: &[Section],
    line: &ReferenceLine,
    nodes: &[Point],
    stops: [Stop; 2],
    meetings: &Meetings,
    mapped: &Mapped,
) -> (Vec<SectionLines>, [f64; 2]) {
    let mut trim = (stops[0].mouth, stops[1].mouth);
    let trims = [trim.0, trim.1];
    let (s_line, s_node) = node_positions(&line.points, nodes);
    let total = *s_line.last().unwrap_or(&0.0);
    let length_of = |s: &Section| s_node[s.to] - s_node[s.from];
    // the sections on from one with as many lanes, as far as an ease reaches, how long they are, and whether they are
    // the last on to the road's end
    let run_from = |section: usize, onwards: bool, wanted: f64| -> (Vec<usize>, f64, bool) {
        let lanes = sections[section].layout.refs.len();
        let mut run = vec![section];
        let mut length = length_of(&sections[section]);
        loop {
            let last = *run.last().unwrap_or(&section);
            let next = if onwards { last + 1 } else { last.wrapping_sub(1) };
            let Some(n) = sections.get(next) else {
                return (run, length, true);
            };
            let joined = if onwards {
                sections[last].to == n.from
            } else {
                n.to == sections[last].from
            };
            if length >= wanted || !joined || n.layout.refs.len() != lanes {
                return (run, length, false);
            }
            run.push(next);
            length += length_of(n);
        }
    };
    let mut eases: Vec<Ease> = Vec::new();
    for k in 0..sections.len().saturating_sub(1) {
        let (a, b) = (&sections[k], &sections[k + 1]);
        if a.to != b.from {
            continue;
        }
        let ea = a.edges_at(*a.along.last().unwrap_or(&1.0));
        let eb = b.edges_at(*b.along.first().unwrap_or(&0.0));
        let (pairs, _) = matching(a, b);
        let (run_a, length_a, end_a) = run_from(k, false, TAPER_M / 0.45);
        let (run_b, length_b, end_b) = run_from(k + 1, true, TAPER_M / 0.45);
        // (a run on to a junction is free there, unless the road carries on lined up with the next)
        let open = |end: bool, at: usize| end && meetings[at].is_empty() && trims[at] > 0.0;
        let sides = [
            Side {
                edges: &ea,
                fixed: a.placed_at(false),
                run: length_a,
                open: open(end_a, 0),
            },
            Side {
                edges: &eb,
                fixed: b.placed_at(true),
                run: length_b,
                open: open(end_b, 1),
            },
        ];
        let [ma, mb] = meet(sides[0], sides[1], &pairs);
        for (meeting, run, onwards) in [(ma, run_a, false), (mb, run_b, true)] {
            for meeting in meeting {
                eases.push(Ease {
                    sections: run.clone(),
                    s_join: s_node[a.to],
                    onwards,
                    meeting,
                });
            }
        }
    }
    // and into the roads it carries on into past its ends
    let past = |at: usize| meetings[at].iter().map(move |meeting| (at, meeting));
    for (at, meeting) in past(0).chain(past(1)) {
        let first = if at == 0 { 0 } else { sections.len().saturating_sub(1) };
        if sections.is_empty() {
            break;
        }
        eases.push(Ease {
            // (moving across whole, it is all of the road that does)
            sections: if meeting.delta.len() == 1 {
                (0..sections.len()).collect()
            } else {
                run_from(first, at == 0, f64::INFINITY).0
            },
            s_join: if at == 0 { 0.0 } else { total },
            onwards: at == 0,
            meeting: meeting.clone(),
        });
    }

    // the road's outline where mapped carriageway areas hold it, measured along the whole road so sections fitted
    // to one area meet at their joins
    let mut raw = vec![];
    let mut disagrees: Vec<Option<(&'static str, Point)>> = vec![None; sections.len()];
    if !mapped.areas.is_empty() {
        for (k, sec) in sections.iter().enumerate() {
            let mine: Vec<&Ease> = eases.iter().filter(|e| e.sections.contains(&k)).collect();
            let (s0, s1) = (s_node[sec.from], s_node[sec.to]);
            // (on one grid along the whole road, so a join between sections is no different from anywhere else)
            let mut s = (s0 / AREA_STEP_M).ceil() * AREA_STEP_M;
            let mut measured = vec![];
            while s <= s1 {
                let offs = offsets_at(sec, &mine, &s_node, s);
                let at = s.clamp(0.0, total);
                let measure = frames(&line.points, &s_line, &line.cusps, at)
                    .first()
                    .map_or(Measure::Outside, |&frame| area_measure(&offs, frame, mapped));
                // (an edge further out than the line's tightest arc would fold round it)
                let most = 0.9 * line.tightest;
                if let Some((left, right)) = measure.outline() {
                    raw.push((s, left.max(-most), right.min(most)));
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
    // (where an area opens out into a junction, the junction starts there)
    for (at, mouth) in [(0, &mut trim.0), (1, &mut trim.1)] {
        if stops[at].region.is_some() && *mouth > 0.0 {
            *mouth += flare(&raw, |d| if at == 0 { d } else { total - d }, *mouth);
        }
    }
    let fits = smoothed(&raw);
    let bends = bends(&fits);
    // a short road between two nodes of one junction has nothing of its own to show between their mouths
    let covered =
        stops[0].region.is_some() && stops[0].region == stops[1].region && total - trim.0 - trim.1 < COVERED_M;
    let lines = sections
        .iter()
        .enumerate()
        .map(|(k, sec)| {
            let (s0, s1) = (s_node[sec.from], s_node[sec.to]);
            // the part drawn: short of the road's ends at a junction, keeping some of the section
            let most = end_room(s1 - s0, sections.len());
            let short = if sections.len() > 1 { most - 1.5 } else { most };
            let squeezed = covered || (k == 0 && trim.0 > short) || (k + 1 == sections.len() && trim.1 > short);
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
            let from = if k == 0 { s0 + trim.0.min(most) } else { s0 };
            let to = if k + 1 == sections.len() {
                s1 - trim.1.min(most)
            } else {
                s1
            };
            let mine: Vec<&Ease> = eases.iter().filter(|e| e.sections.contains(&k)).collect();
            let offsets = |s: f64| offsets_at(sec, &mine, &s_node, s);
            // where to sample: the line's points within, the ends, and every 2 m where it eases
            let mut samples: Vec<f64> = vec![from, to];
            samples.extend(s_line.iter().copied().filter(|&s| s > from + 1e-6 && s < to - 1e-6));
            for e in &mine {
                let length = e.meeting.length - e.meeting.lead;
                if !length.is_finite() {
                    continue;
                }
                let steps = ((length / 2.0).ceil() as usize).max(8);
                for i in 1..=steps {
                    let d = length * i as f64 / steps as f64;
                    samples.push(if e.onwards { e.s_join + d } else { e.s_join - d });
                }
            }
            // and where a mapped carriageway area's outline bends
            samples.extend(&bends);
            // and where its lanes move across or change width along the way
            let l = &sec.layout;
            if l.widths_along.is_some() || (l.shift_start - l.shift_end).abs() > 0.01 {
                let steps = (((to - from) / 2.0).ceil() as usize).clamp(8, 60);
                samples.extend((1..steps).map(|i| from + (to - from) * i as f64 / steps as f64));
            }
            samples.retain(|&s| s >= from - 1e-9 && s <= to + 1e-9);
            samples.sort_by(f64::total_cmp);
            // (none crowded together, but the last there)
            samples.dedup_by(|a, b| (*a - *b).abs() < SAMPLE_M);
            if let Some(last) = samples.last_mut() {
                *last = to;
            }
            let fitted = |s: f64, offs: Vec<f64>| fit_into(&fits, s, offs);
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
                unfold(edge, &centre);
                untangle(edge);
            }
            SectionLines {
                edges,
                centre,
                ends: [offsets(s0), offsets(s1)],
                cuts: [fitted(from, offsets(from)), fitted(to, offsets(to))],
                sides,
                disagrees: disagrees[k],
                paint_cut,
            }
        })
        .collect();
    (lines, [trim.0, trim.1])
}

/// A run of sections easing from a join
struct Ease {
    /// the sections easing: the one at the join, and those after it with as many lanes, up to the ease's length
    sections: Vec<usize>,
    /// where the join is along the line, and whether the ease runs on from it (towards the road's end)
    s_join: f64,
    onwards: bool,
    /// how far each edge moves (one for all of them where the road moves across whole), and how
    meeting: Meeting,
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
        let (keep, delta) = (e.meeting.keep(from_join), &e.meeting.delta);
        if keep <= 0.0 {
            continue;
        }
        if let [shift] = delta[..] {
            edges.iter_mut().for_each(|edge| *edge += keep * shift);
        } else if delta.len() == edges.len() {
            for (edge, delta) in edges.iter_mut().zip(delta) {
                *edge += keep * delta;
            }
        }
    }
    edges
}

/// Samples along a road where a carriageway area is sampled for its outline (step 5f)
const AREA_STEP_M: f64 = 1.0;
/// How far a road's kerb may stray from a carriageway area's outline between the places it is drawn at
const AREA_TOLERANCE_M: f64 = 0.02;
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

/// What is mapped round a road, in its frame
#[derive(Debug, Default)]
pub struct Mapped {
    /// the carriageway areas (`area:highway=<road>`, wiki: Key:area:highway) near it: each a way's ring, or a
    /// multipolygon's outer and inner ones
    pub areas: Vec<Vec<Vec<Point>>>,
    /// the lines of the other roads near them: an area with another road beside this one in it is both's
    pub others: Vec<[Point; 2]>,
}

/// What a mapped carriageway area says of the road at a point
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Measure {
    /// no area there
    Outside,
    /// its outline straight across: the nearest edge to the left and to the right, in the lanes' offsets
    Holds(f64, f64),
    /// the same, but narrower than 0.6 times the lanes: they hardly fit in it
    Narrow(f64, f64),
    /// the same, but its middle further off the lanes' than half their width (at least 1.5 m): it drifts away from
    /// the way
    Off(f64, f64),
    /// it says nothing of this road: wider than [`AREA_WIDEST`] times the lanes (a junction or a plaza), a sliver, with
    /// another road beside this one in it, or its outline running across the road (the area's own end)
    Wide,
}

impl Measure {
    /// The outline the road takes there
    fn outline(self) -> Option<(f64, f64)> {
        match self {
            Measure::Holds(l, r) | Measure::Narrow(l, r) | Measure::Off(l, r) => Some((l, r)),
            Measure::Outside | Measure::Wide => None,
        }
    }
}

/// An area is a road's own up to this many times as wide as its lanes, and from this share of them
const AREA_WIDEST: f64 = 3.0;
const AREA_NARROWEST: f64 = 0.3;
/// An area's edge at more than this angle to the road runs across it, in degrees
const AREA_ACROSS_DEG: f64 = 60.0;

/// An area opens out into a junction where its outline leaves the road's line by more than this, over this far, and no
/// further from the junction than this
const FLARE_DEG: f64 = 12.0;
const FLARE_OVER_M: f64 = 5.0;
const FLARE_MOST_M: f64 = 30.0;

/// Where the mapped carriageway areas hold the road at a point (`at` it and its normal there), their outline straight
/// across: the narrowest area's, where more than one does
fn area_measure(offs: &[f64], (at, normal): (Point, Point), mapped: &Mapped) -> Measure {
    let (Some(&first), Some(&last)) = (offs.first(), offs.last()) else {
        return Measure::Outside;
    };
    let band = last - first;
    // how far along the normal it crosses from `a` to `b`
    let hit = |a: Point, b: Point| -> Option<f64> {
        let e = sub(b, a);
        let denom = normal[0] * e[1] - normal[1] * e[0];
        if denom.abs() < 1e-9 {
            return None;
        }
        let d = sub(a, at);
        let u = (d[0] * normal[1] - d[1] * normal[0]) / denom;
        (0.0..=1.0).contains(&u).then(|| (d[0] * e[1] - d[1] * e[0]) / denom)
    };
    // the nearest edge each way: how far, and whether it runs across the road
    let outline = |rings: &Vec<Vec<Point>>| -> Option<[(f64, bool); 2]> {
        let round: Vec<usize> = (0..rings.len()).filter(|&k| inside(at, &rings[k])).collect();
        // (in a hole of a multipolygon, an island the way runs through, the road goes past it both sides)
        let hole = match round.len() {
            0 => return None,
            n if n % 2 == 1 => None,
            _ => round.last().copied(),
        };
        let mut sides = [(f64::NEG_INFINITY, true), (f64::INFINITY, true)];
        for ring in (0..rings.len()).filter(|k| Some(*k) != hole).map(|k| &rings[k]) {
            for w in ring.windows(2) {
                let Some(t) = hit(w[0], w[1]) else { continue };
                let side = usize::from(t >= 0.0);
                if t.abs() < sides[side].0.abs() {
                    let e = sub(w[1], w[0]);
                    let across = dot(e, normal).abs() > len(e) * AREA_ACROSS_DEG.to_radians().sin();
                    sides[side] = (t, across);
                }
            }
        }
        Some(sides)
    };
    let narrowest = mapped
        .areas
        .iter()
        .filter_map(outline)
        .min_by(|a, b| (a[1].0 - a[0].0).total_cmp(&(b[1].0 - b[0].0)));
    let Some([(left, ends_left), (right, ends_right)]) = narrowest else {
        return Measure::Outside;
    };
    let width = right - left;
    if !width.is_finite()
        || band <= 0.0
        || width > band * AREA_WIDEST
        || width < band * AREA_NARROWEST
        || ends_left
        || ends_right
    {
        return Measure::Wide;
    }
    let shared = |s: &[Point; 2]| hit(s[0], s[1]).is_some_and(|t| t.abs() > 0.5 && left < t && t < right);
    if mapped.others.iter().any(shared) {
        return Measure::Wide;
    }
    if width < band * 0.6 {
        return Measure::Narrow(left, right);
    }
    if ((left + right) / 2.0 - (first + last) / 2.0).abs() > (band / 2.0).max(1.5) {
        return Measure::Off(left, right);
    }
    Measure::Holds(left, right)
}

/// How much further from a junction than its `mouth` a mapped area stops opening out into it: where its outline is as
/// good as straight from there on (`place`: how far along the road a distance from the junction is)
fn flare(raw: &[(f64, f64, f64)], place: impl Fn(f64) -> f64, mouth: f64) -> f64 {
    let outline = |d: f64| -> Option<(f64, f64)> {
        let s = place(d);
        let after = raw.partition_point(|r| r.0 < s);
        [after.checked_sub(1), Some(after)]
            .into_iter()
            .flatten()
            .filter_map(|i| raw.get(i))
            .find(|r| (r.0 - s).abs() <= AREA_STEP_M)
            .map(|r| (r.1, r.2))
    };
    let steps = (FLARE_MOST_M / AREA_STEP_M) as usize;
    (0..=steps)
        .map(|k| k as f64 * AREA_STEP_M)
        .find(|d| match (outline(mouth + d), outline(mouth + d + FLARE_OVER_M)) {
            (Some(here), Some(on)) => {
                let opens = (on.0 - here.0).max(here.1 - on.1);
                opens < FLARE_OVER_M * FLARE_DEG.to_radians().tan()
            }
            _ => false,
        })
        .unwrap_or(0.0)
}

/// The places along a road where the outline measured there bends, for its kerbs to be drawn at
fn bends(fits: &[(f64, f64, f64)]) -> Vec<f64> {
    let mut out = vec![];
    let mut from = 0;
    while let Some(&a) = fits.get(from) {
        out.push(a.0);
        // as far on as a straight line from here stays by every measure between
        let straight = |to: usize| {
            let b = fits[to];
            b.0 - a.0 <= 40.0
                && fits[from..=to].windows(2).all(|w| w[1].0 - w[0].0 <= AREA_STEP_M * 1.5)
                && fits[from + 1..to].iter().all(|f| {
                    let t = (f.0 - a.0) / (b.0 - a.0);
                    (a.1 + (b.1 - a.1) * t - f.1).abs() < AREA_TOLERANCE_M
                        && (a.2 + (b.2 - a.2) * t - f.2).abs() < AREA_TOLERANCE_M
                })
        };
        let mut to = from + 1;
        while to + 1 < fits.len() && straight(to + 1) {
            to += 1;
        }
        from = to;
    }
    // (and where it fades out beyond the measures, and in before them)
    let steps = |s: f64, sign: f64| (1..=5).map(move |k| s + sign * AREA_FADE_M * f64::from(k) / 5.0);
    let mut fades = vec![];
    for (k, f) in fits.iter().enumerate() {
        if k == 0 || f.0 - fits[k - 1].0 > AREA_GAP_M {
            fades.extend(steps(f.0, -1.0));
        }
        if fits.get(k + 1).is_none_or(|n| n.0 - f.0 > AREA_GAP_M) {
            fades.extend(steps(f.0, 1.0));
        }
    }
    out.extend(fades);
    out
}

/// How many measures in a row (every [`AREA_STEP_M`]) make a disagreement, so a corner of the area or a kink in the
/// way isn't one
const DISAGREE_RUN: usize = 10;

/// Whether a carriageway area disagrees with a section measured along it (plan step 5f's check): `area_narrow` where
/// the lanes don't fit in it, `area_drift` where it drifts away from the way (off its middle, or the way leaving it
/// between places it holds the road), each for [`DISAGREE_RUN`] measures in a row, with where the run starts. A
/// section the area never reaches is none of its business.
pub fn disagreement(measured: &[(f64, Measure)]) -> Option<(&'static str, f64)> {
    let holds = |m: &Measure| m.outline().is_some();
    let first_hold = measured.iter().position(|(_, m)| holds(m))?;
    let last_hold = measured.iter().rposition(|(_, m)| holds(m))?;
    let mut run: Option<(usize, &'static str)> = None;
    for (i, (_, m)) in measured.iter().enumerate() {
        let code = match m {
            Measure::Narrow(..) => Some("area_narrow"),
            Measure::Off(..) => Some("area_drift"),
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

/// Measured outlines smoothed so the area's corners don't kink the lanes: a running median of three drops a
/// spike, then a running mean of three eases what is left (each over the measures next to it, a gap ending the run)
fn smoothed(raw: &[(f64, f64, f64)]) -> Vec<(f64, f64, f64)> {
    let window = |v: &[(f64, f64, f64)], i: usize| -> std::ops::Range<usize> {
        let (mut a, mut b) = (i, i + 1);
        while a > 0 && i - a < 1 && v[a].0 - v[a - 1].0 <= AREA_GAP_M {
            a -= 1;
        }
        while b < v.len() && b - i < 2 && v[b].0 - v[b - 1].0 <= AREA_GAP_M {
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

/// How far a placed road's lanes are drawn from where placement puts them, at each end placement fixes (the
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
                    // how far the lane edges the way's line runs along are drawn from it (a lane opening beside them
                    // doesn't count)
                    let on = on_the_line(&placed);
                    let (&first, &last) = (on.first()?, on.last()?);
                    // (and the lane it runs along the middle of, where that lane is still opening, has no place yet)
                    if ends.len() != placed.len() || ends[last] - ends[first] < (placed[last] - placed[first]) / 2.0 {
                        return None;
                    }
                    let off = on.iter().map(|&e| ends[e] - placed[e]).sum::<f64>() / on.len() as f64;
                    let frame = frames(&line.points, &s_line, &line.cusps, s_node[i]);
                    let (p, normal) = if road_start { *frame.last()? } else { *frame.first()? };
                    let drawn = add(p, scale(unit(normal), off));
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
