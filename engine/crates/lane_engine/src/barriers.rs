//! Barriers across a road (`barrier=*` on one of its nodes, wiki: Key:barrier), drawn from above as what they are, in
//! metres: boom arms on their pivots, gates with the way they swing, posts, blocks, chicanes, booths and the rest. A
//! barrier the wiki lists without a shape here, or `barrier=yes`, is a plain bar. (Along a path a barrier has its
//! picture on a badge instead, since a path is too narrow for its drawing: [`crate::signs`].)

use crate::crossings::{Cross, Mark, fill, line, outlined};
use crate::reference::Point;
use crate::regions::tag;
use crate::store::Tags;

type Colour = [u8; 4];
const RED: Colour = [210, 30, 40, 255];
const WHITE: Colour = [250, 250, 250, 255];
const LAMP: Colour = [255, 70, 60, 255];
const YELLOW: Colour = [255, 208, 48, 255];
const BLACK: Colour = [30, 32, 36, 255];
const STEEL: Colour = [204, 210, 218, 255];
const CONCRETE: Colour = [206, 206, 200, 255];
const WOOD: Colour = [150, 108, 66, 255];
const DARK_WOOD: Colour = [92, 62, 36, 255];
const RUST: Colour = [150, 92, 62, 255];
const GREEN: Colour = [92, 150, 80, 255];
const EDGE: Colour = [40, 42, 48, 255];
const SWING: Colour = [235, 235, 235, 150];
const PLAIN: Colour = [200, 90, 30, 255];

/// Barriers that don't cross the carriageway: a kerb, and the way through a wall or fence
const NOT_ACROSS: [&str; 4] = ["no", "kerb", "entrance", "sally_port"];

/// Whether a node's barrier is drawn across the road it is on
pub(crate) fn is_barred(tags: &Tags) -> bool {
    tag(tags, "barrier").is_some_and(|b| !NOT_ACROSS.contains(&b))
}

/// A row of posts or blocks across a road: how far apart, and how big each is, in metres (sizes the wiki's pages give
/// or show)
const POSTS: [(&str, f64, f64); 10] = [
    ("bollard", 1.5, 0.5),
    ("block", 2.0, 0.9),
    ("planter", 2.2, 1.1),
    ("delineators", 1.0, 0.36),
    ("armadillo", 1.2, 0.5),
    ("parking_lock", 2.5, 0.7),
    ("tyres", 1.0, 0.7),
    ("dug-in_tyres", 1.0, 0.6),
    ("tank_trap", 2.0, 1.1),
    ("czech_hedgehog", 2.0, 1.3),
];

/// how many pixels wide a narrow barrier is drawn at least
const SEEN_PX: f64 = 3.0;

/// Draws on the road round a barrier's node: along the road, then across it from left to right
struct Pen<'a> {
    c: &'a Cross,
    out: &'a mut Vec<Mark>,
}

impl Pen<'_> {
    fn at(&self, [along, across]: [f64; 2]) -> Point {
        self.c.p(along, across)
    }

    fn shape(&mut self, points: &[[f64; 2]], colour: Colour, edge: Option<Colour>) {
        let points = points.iter().map(|p| self.at(*p)).collect();
        self.out.push(match edge {
            Some(edge) => outlined(points, colour, edge),
            None => fill(points, colour),
        });
    }

    /// a rectangle round a point
    fn block(&mut self, [along, across]: [f64; 2], [long, wide]: [f64; 2], colour: Colour, edge: Colour) {
        let corners = |a: f64, b: f64| [[-a, -b], [a, -b], [a, b], [-a, b]].map(|[x, y]| [along + x, across + y]);
        let (a, b) = (long / 2.0, wide / 2.0);
        if a.min(b) < 0.3 {
            // (a pixel's outline would hide something this small)
            self.shape(&corners(a, b), edge, None);
            let inset = a.min(b) * 0.28;
            self.shape(&corners(a - inset, b - inset), colour, None);
        } else {
            self.shape(&corners(a, b), colour, Some(edge));
        }
    }

    fn disc(&mut self, [along, across]: [f64; 2], r: f64, colour: Colour, edge: Option<Colour>) {
        if let Some(edge) = edge.filter(|_| r < 0.4) {
            self.disc([along, across], r, edge, None);
            return self.disc([along, across], r * 0.8, colour, None);
        }
        let ring: Vec<[f64; 2]> = (0..14)
            .map(|k| {
                let (s, c) = (f64::from(k) * std::f64::consts::PI / 7.0).sin_cos();
                [along + r * c, across + r * s]
            })
            .collect();
        self.shape(&ring, colour, edge);
    }

    fn stroke(&mut self, points: &[[f64; 2]], width: f64, colour: Colour) {
        let points = points.iter().map(|p| self.at(*p)).collect();
        self.out.push(line(points, width, 0.0, 0.0, colour, false));
    }

    fn dashes(&mut self, points: &[[f64; 2]], width: f64, [mark, gap]: [f64; 2], colour: Colour) {
        let points = points.iter().map(|p| self.at(*p)).collect();
        self.out.push(line(points, width, mark, gap, colour, false));
    }

    /// A line of a few pixels along a narrow drawing from `l` to `r`, so that it still shows zoomed out, with stripes
    /// `mark` metres long every `mark + gap`
    fn seen(&mut self, along: f64, [l, r]: [f64; 2], colour: Colour, striped: Option<(Colour, f64, f64)>) {
        let points = vec![self.at([along, l]), self.at([along, r])];
        self.out.push(line(points.clone(), -SEEN_PX, 0.0, 0.0, colour, false));
        if let Some((stripe, mark, gap)) = striped {
            self.out.push(line(points, -SEEN_PX, mark, gap, stripe, false));
        }
    }

    /// A striped arm or board from `l` to `r`, its stripes leaning
    fn striped(&mut self, along: f64, l: f64, r: f64, thick: f64, [one, two]: [Colour; 2], lean: f64) {
        let half = thick / 2.0;
        let stripes = (((r - l).abs() / 1.0).round() as usize).max(2);
        let each = (r - l) / stripes as f64;
        if thick < 0.4 {
            let mark = each.abs() / 2.0;
            self.seen(along, [l, r], two, Some((one, mark, mark)));
        }
        self.shape(
            &[
                [along - half, l],
                [along + half, l],
                [along + half, r],
                [along - half, r],
            ],
            two,
            (thick >= 0.4).then_some(EDGE),
        );
        let lean = lean * each.signum();
        for k in 0..stripes {
            let from = l + each * k as f64;
            let to = from + each * 0.5;
            let (low, high) = if l < r { (l, r) } else { (r, l) };
            let within = |x: f64| x.clamp(low, high);
            self.shape(
                &[
                    [along - half, within(from)],
                    [along + half, within(from + lean)],
                    [along + half, within(to + lean)],
                    [along - half, within(to)],
                ],
                one,
                None,
            );
        }
    }

    /// The quarter circle a leaf hung at `hung` and shut at `shut` swings through, dashed, on the side `way` faces
    fn swing(&mut self, hung: f64, shut: f64, way: f64) {
        let across = shut - hung;
        let arc: Vec<[f64; 2]> = (0..=12)
            .map(|k| {
                let (s, c) = (f64::from(k) * 7.5_f64).to_radians().sin_cos();
                [way * s * across.abs(), hung + c * across]
            })
            .collect();
        self.dashes(&arc, 0.08, [0.4, 0.4], SWING);
    }

    /// A gate's leaf from its hinge, framed and braced, with its post
    fn leaf(&mut self, hung: f64, shut: f64, colour: Colour, way: f64) {
        self.swing(hung, shut, way);
        let mid = (hung + shut) / 2.0;
        self.seen(0.0, [hung, shut], colour, None);
        self.block([0.0, mid], [0.3, (shut - hung).abs()], colour, EDGE);
        self.stroke(&[[-0.13, hung], [0.13, shut]], 0.08, EDGE);
        self.post(hung);
    }

    fn post(&mut self, across: f64) {
        self.block([0.0, across], [0.5, 0.5], EDGE, WHITE);
    }

    /// Two leaves meeting in the middle of a wide road, one leaf hung at the kerb of a narrow one
    fn gate(&mut self, l: f64, r: f64, colour: Colour, one_leaf: f64) {
        if r - l > one_leaf {
            let mid = (l + r) / 2.0;
            self.leaf(l, mid - 0.05, colour, 1.0);
            self.leaf(r, mid + 0.05, colour, 1.0);
        } else {
            let (hung, shut) = if self.c.keep_left { (l, r) } else { (r, l) };
            self.leaf(hung, shut, colour, 1.0);
            self.post(shut);
        }
    }

    /// A boom from its machine at one kerb, narrowing towards its end: red and white, with red lamps along it at a
    /// level crossing, or resting on a post where it ends at the other kerb
    fn boom(&mut self, along: f64, hung: f64, end: f64, rest: bool, lamps: bool) {
        let out = (hung - end).signum();
        let length = (end - hung).abs();
        let across = |x: f64| hung - out * x;
        let half = |x: f64| 0.2 - 0.08 * x / length.max(0.1);
        let part = |a: f64, b: f64| {
            [
                [along - half(a), across(a)],
                [along + half(a), across(a)],
                [along + half(b), across(b)],
                [along - half(b), across(b)],
            ]
        };
        let bands = ((length / 0.6).round() as usize).max(2);
        let each = length / bands as f64;
        self.seen(along, [hung, end], WHITE, Some((RED, each, each)));
        self.shape(&part(0.0, length), WHITE, None);
        for k in (0..bands).step_by(2) {
            self.shape(&part(k as f64 * each, (k + 1) as f64 * each), RED, None);
        }
        if lamps {
            // (as strokes, since lines are drawn over shapes, which run past their ends by half their width)
            for x in [0.35, 0.65, 0.95] {
                for (half, colour) in [(0.13, EDGE), (0.09, LAMP)] {
                    let ends = [x * length - 0.01, x * length + 0.01].map(|x| [along, across(x)]);
                    self.stroke(&ends, half * 2.0, colour);
                }
            }
        }
        if rest {
            self.block([along, end], [0.5, 0.25], STEEL, EDGE);
        }
        self.block([along, hung + out * 0.35], [1.0, 0.8], YELLOW, EDGE);
        self.disc([along, hung + out * 0.35], 0.18, BLACK, None);
    }

    /// A tubular hoop across part of a path or road, its feet at both ends
    fn hoop(&mut self, along: f64, l: f64, r: f64) {
        self.stroke(&[[along, l], [along, r]], 0.3, EDGE);
        self.stroke(&[[along, l + 0.06], [along, r - 0.06]], 0.18, STEEL);
        for end in [l, r] {
            self.disc([along, end], 0.2, STEEL, Some(EDGE));
        }
    }
}

/// A level crossing's boom, `along` the road from its node, from its machine at one kerb to its end
pub(crate) fn crossing_boom(c: &Cross, along: f64, hung: f64, end: f64, out: &mut Vec<Mark>) {
    Pen { c, out }.boom(along, hung, end, false, true);
}

/// A barrier on a road's node, from kerb to kerb
pub(crate) fn barrier(c: &Cross, tags: &Tags, out: &mut Vec<Mark>) {
    let Some(kind) = tag(tags, "barrier").filter(|b| !NOT_ACROSS.contains(b)) else {
        return;
    };
    let (l, r) = (c.kerbs[0].min(c.left()), c.kerbs[1].max(c.right()));
    let (width, mid) = (r - l, (l + r) / 2.0);
    let near = if c.keep_left { l } else { r };
    let far = l + r - near;
    let mut pen = Pen { c, out };
    if let Some((_, spacing, size)) = POSTS.iter().find(|(name, ..)| *name == kind) {
        posts(&mut pen, tags, kind, [l, r], *spacing, *size);
        return;
    }
    match kind {
        "lift_gate" => {
            // (wiki: lift_gate:type; two arms are guessed on a wide road that says neither)
            let two = match tag(tags, "lift_gate:type") {
                Some(kind) => kind == "double",
                None => width > 7.5,
            };
            if two {
                pen.boom(0.0, l, mid - 0.15, false, false);
                pen.boom(0.0, r, mid + 0.15, false, false);
            } else {
                pen.boom(0.0, near, far, true, false);
            }
        }
        "sliding_beam" => {
            pen.striped(0.0, l, r, 0.34, [RED, WHITE], 0.0);
            for side in [l - 0.3, r + 0.3] {
                pen.block([0.0, side], [0.8, 0.7], STEEL, EDGE);
            }
        }
        "swing_gate" => {
            // a tube on a hinge, held up by a stay
            pen.swing(near, far, 1.0);
            pen.striped(0.0, near, far, 0.3, [RED, WHITE], 0.0);
            pen.stroke(&[[-0.6, near], [0.0, near + (far - near) * 0.45]], 0.1, STEEL);
            pen.post(near);
            pen.post(far);
        }
        "gate" | "bump_gate" => pen.gate(l, r, STEEL, 4.5),
        "wicket_gate" | "lych_gate" => {
            pen.gate(l, r, WOOD, 4.5);
            if kind == "lych_gate" {
                // the roof over it, a slope either side of its ridge
                pen.shape(
                    &[[-1.3, l - 0.5], [0.0, l - 0.5], [0.0, r + 0.5], [-1.3, r + 0.5]],
                    [142, 88, 62, 210],
                    None,
                );
                pen.shape(
                    &[[0.0, l - 0.5], [1.3, l - 0.5], [1.3, r + 0.5], [0.0, r + 0.5]],
                    [116, 70, 48, 210],
                    None,
                );
                pen.stroke(&[[0.0, l - 0.5], [0.0, r + 0.5]], 0.14, DARK_WOOD);
            }
        }
        "sliding_gate" => {
            // its leaf shut, and the rail it slides back along beside the road
            let past = far + (far - near).signum() * width.min(6.0);
            pen.dashes(&[[0.0, near], [0.0, past]], 0.1, [0.4, 0.3], SWING);
            pen.seen(0.0, [l, r], STEEL, None);
            pen.block([0.0, mid], [0.34, width], STEEL, EDGE);
            let bars = (width / 0.8).round().max(2.0);
            for k in 1..bars as usize {
                let x = l + width * k as f64 / bars;
                pen.stroke(&[[-0.15, x], [0.15, x]], 0.07, EDGE);
            }
            pen.post(l);
            pen.post(r);
        }
        "hampshire_gate" => {
            // wires on loose sticks
            for along in [-0.18, 0.0, 0.18] {
                pen.stroke(&[[along, l], [along, r]], 0.06, STEEL);
            }
            for k in 0..=4 {
                pen.block([0.0, l + width * f64::from(k) / 4.0], [0.6, 0.18], WOOD, DARK_WOOD);
            }
        }
        "height_restrictor" => {
            // a beam overhead on a post either side
            pen.striped(0.0, l - 0.4, r + 0.4, 0.55, [BLACK, YELLOW], 0.35);
            for side in [l - 0.5, r + 0.5] {
                pen.block([0.0, side], [0.9, 0.5], STEEL, EDGE);
            }
        }
        "bar" => {
            pen.seen(0.0, [l, r], STEEL, None);
            pen.block([0.0, mid], [0.28, width], STEEL, EDGE);
            pen.post(l);
            pen.post(r);
        }
        "chain" | "rope" => {
            // hanging between its posts
            let sag: Vec<[f64; 2]> = (0..=12)
                .map(|k| {
                    let t = f64::from(k) / 12.0;
                    [0.9 * 4.0 * t * (1.0 - t) * (width / 8.0).clamp(0.4, 1.0), l + width * t]
                })
                .collect();
            if kind == "chain" {
                pen.stroke(&sag, 0.24, EDGE);
                pen.dashes(&sag, 0.18, [0.3, 0.15], STEEL);
            } else {
                pen.stroke(&sag, 0.2, [214, 178, 116, 255]);
            }
            pen.post(l);
            pen.post(r);
        }
        "cycle_barrier" => match tag(tags, "cycle_barrier").unwrap_or("double") {
            "single" => {
                pen.hoop(0.0, l, mid - 0.6);
                pen.hoop(0.0, mid + 0.6, r);
            }
            "triple" => {
                pen.hoop(-1.4, l, l + width * 0.58);
                pen.hoop(0.0, r - width * 0.58, r);
                pen.hoop(1.4, l, l + width * 0.58);
            }
            "diagonal" => {
                for [from, to] in [[l, mid - 0.5], [r, mid + 0.5]] {
                    pen.stroke(&[[-0.8, from], [0.8, to]], 0.3, EDGE);
                    pen.stroke(&[[-0.8, from], [0.8, to]], 0.18, STEEL);
                }
            }
            "tilted" => motorcycles(&mut pen, l, r, mid),
            _ => {
                pen.hoop(-0.8, l, l + width * 0.58);
                pen.hoop(0.8, r - width * 0.58, r);
            }
        },
        "motorcycle_barrier" => motorcycles(&mut pen, l, r, mid),
        "kissing_gate" => {
            // the rails to it, its half round enclosure and the leaf that swings inside
            pen.stroke(&[[0.0, l], [0.0, mid - 1.0]], 0.2, WOOD);
            pen.stroke(&[[0.0, mid + 1.0], [0.0, r]], 0.2, WOOD);
            let round: Vec<[f64; 2]> = (0..=10)
                .map(|k| {
                    let (s, c) = (f64::from(k) * 18.0_f64).to_radians().sin_cos();
                    [1.2 * s, mid - c]
                })
                .collect();
            pen.stroke(&round, 0.2, STEEL);
            pen.stroke(&[[0.0, mid - 1.0], [1.0, mid + 0.3]], 0.2, WHITE);
            for side in [mid - 1.0, mid + 1.0] {
                pen.post(side);
            }
        }
        "stile" | "horse_stile" => {
            // the fence either side, and the boards over it
            pen.stroke(&[[0.0, l], [0.0, r]], 0.2, WOOD);
            let steps: &[f64] = if kind == "stile" { &[0.0] } else { &[-0.7, 0.7] };
            for along in steps {
                let [long, wide] = if kind == "stile" { [1.8, 0.45] } else { [0.35, 1.6] };
                pen.block([*along, mid], [long, wide], [196, 156, 108, 255], DARK_WOOD);
            }
            for side in [mid - 0.9, mid + 0.9] {
                pen.block([0.0, side], [0.3, 0.3], DARK_WOOD, WOOD);
            }
        }
        "turnstile" | "full-height_turnstile" => {
            pen.stroke(&[[0.0, l], [0.0, mid - 0.9]], 0.2, STEEL);
            pen.stroke(&[[0.0, mid + 0.9], [0.0, r]], 0.2, STEEL);
            let tall = kind == "full-height_turnstile";
            pen.disc(
                [0.0, mid],
                0.95,
                if tall { [120, 130, 142, 255] } else { [70, 76, 86, 255] },
                Some(STEEL),
            );
            let arms = if tall { 4 } else { 3 };
            for k in 0..arms {
                let (s, c) = (f64::from(k) * std::f64::consts::TAU / f64::from(arms)).sin_cos();
                pen.stroke(&[[0.0, mid], [0.85 * c, mid + 0.85 * s]], 0.14, WHITE);
            }
        }
        "barrier_board" | "barricade" | "collision_protection" => {
            let colours = if kind == "collision_protection" {
                [BLACK, YELLOW]
            } else {
                [RED, WHITE]
            };
            pen.striped(0.0, l, r, 0.5, colours, 0.4);
            for side in [l + 0.5, r - 0.5] {
                pen.block([0.0, side], [1.3, 0.2], EDGE, STEEL);
            }
        }
        "jersey_barrier" => {
            // end to end, each with its narrow top
            let count = (width / 2.0).round().max(1.0);
            for k in 0..count as usize {
                let at = [0.0, l + width * (k as f64 + 0.5) / count];
                pen.block(at, [0.7, width / count - 0.12], CONCRETE, EDGE);
                pen.block(at, [0.18, width / count - 0.4], WHITE, [150, 150, 146, 255]);
            }
        }
        "cattle_grid" => {
            pen.shape(
                &[[-1.25, l], [1.25, l], [1.25, r], [-1.25, r]],
                [40, 42, 46, 230],
                Some([200, 200, 200, 230]),
            );
            for k in 0..6 {
                let a = -1.0 + f64::from(k) * 0.4;
                pen.stroke(&[[a, l], [a, r]], 0.18, [190, 192, 196, 240]);
            }
        }
        "toll_booth" | "border_control" => {
            // a booth on an island beside each lane or two, and the roof over them all
            pen.shape(
                &[[-2.6, l - 1.6], [2.6, l - 1.6], [2.6, r + 1.6], [-2.6, r + 1.6]],
                [206, 214, 224, 90],
                Some([230, 236, 244, 220]),
            );
            let mut places = vec![l - 0.7, r + 0.7];
            if c.range(true).is_some() && c.range(false).is_some() {
                places = vec![c.centre()];
            }
            for x in places {
                pen.block([0.0, x], [4.2, 1.1], CONCRETE, EDGE);
                pen.block([0.0, x], [2.0, 0.9], [58, 110, 168, 255], WHITE);
            }
            for along in [true, false] {
                let Some((from, to)) = c.range(along) else { continue };
                let at = if along { 1.6 } else { -1.6 };
                pen.striped(at, from + 0.6, to - 0.6, 0.3, [RED, WHITE], 0.0);
            }
        }
        "spikes" => {
            pen.block([0.0, mid], [0.9, width], BLACK, STEEL);
            let count = (width / 0.45).round().max(3.0);
            for k in 0..count as usize {
                let x = l + width * (k as f64 + 0.5) / count;
                pen.shape(&[[-0.35, x - 0.16], [0.4, x], [-0.35, x + 0.16]], STEEL, None);
            }
        }
        "bus_trap" => {
            // a pit a bus's wheels pass either side of, in the middle of each lane
            for k in 0..c.with.len() {
                let x = (c.edges[k] + c.edges[k + 1]) / 2.0;
                pen.block([0.0, x], [3.0, 1.4], [16, 17, 20, 255], WHITE);
                pen.striped(-1.7, x - 0.7, x + 0.7, 0.3, [BLACK, YELLOW], 0.2);
                pen.striped(1.7, x - 0.7, x + 0.7, 0.3, [BLACK, YELLOW], 0.2);
            }
        }
        "sump_buster" => {
            for k in 0..c.with.len() {
                let x = (c.edges[k] + c.edges[k + 1]) / 2.0;
                pen.block([0.0, x], [1.8, 0.9], CONCRETE, EDGE);
                pen.block([0.0, x], [1.2, 0.4], WHITE, [150, 150, 146, 255]);
            }
        }
        "wedge" => {
            // a plate hinged at the back, its raised front striped
            pen.shape(
                &[[-0.9, l], [0.9, l], [0.9, r], [-0.9, r]],
                [96, 102, 112, 255],
                Some(STEEL),
            );
            pen.striped(-0.7, l, r, 0.45, [BLACK, YELLOW], 0.35);
        }
        "log" => {
            pen.block([0.0, mid], [0.6, width], WOOD, DARK_WOOD);
            for (along, from, to) in [(-0.12, 0.08, 0.55), (0.1, 0.35, 0.92)] {
                pen.stroke(&[[along, l + width * from], [along, l + width * to]], 0.06, DARK_WOOD);
            }
            for end in [l, r] {
                pen.disc([0.0, end], 0.32, [206, 168, 118, 255], Some(DARK_WOOD));
            }
        }
        "debris" => {
            // rubble heaped across, the same each time
            let count = (width / 0.7).round().max(4.0) as usize;
            for k in 0..count {
                let (turn, size) = (k as f64 * 2.4, 0.42 + 0.16 * (k as f64 * 1.7).sin());
                let place = [
                    0.55 * (k as f64 * 2.1).sin(),
                    l + width * (k as f64 + 0.5) / count as f64,
                ];
                let stone: Vec<[f64; 2]> = (0..5)
                    .map(|i| {
                        let (s, c) = (turn + f64::from(i) * 1.257).sin_cos();
                        let r = size * (1.0 + 0.25 * f64::from(i % 2));
                        [place[0] + r * c, place[1] + r * s]
                    })
                    .collect();
                let colour = [CONCRETE, [160, 152, 140, 255], RUST][k % 3];
                pen.shape(&stone, colour, Some(EDGE));
            }
        }
        "step" => {
            for along in [-0.35, 0.0, 0.35] {
                pen.stroke(&[[along, l], [along, r]], 0.12, WHITE);
            }
        }
        "coupure" => {
            // the walls either side, and the slots its boards are let down into
            for (side, out) in [(l, -1.0), (r, 1.0)] {
                pen.block([0.0, side + out * 0.7], [3.0, 1.4], CONCRETE, EDGE);
            }
            for along in [-0.5, 0.5] {
                pen.stroke(&[[along, l - 0.4], [along, r + 0.4]], 0.16, STEEL);
            }
        }
        "delineator_kerb" | "parking_bumper" => pen.striped(0.0, l, r, 0.3, [YELLOW, CONCRETE], 0.0),
        _ => {
            pen.block([0.0, mid], [0.35, width], PLAIN, EDGE);
            pen.post(l);
            pen.post(r);
        }
    }
}

/// Two leaning plates that leave a way through too narrow for a motorcycle's handlebars
fn motorcycles(pen: &mut Pen, l: f64, r: f64, mid: f64) {
    for (side, inner) in [(l, mid - 0.35), (r, mid + 0.35)] {
        let toward = (inner - side).signum();
        pen.stroke(&[[0.0, side], [0.0, inner - toward * 0.8]], 0.24, STEEL);
        pen.shape(
            &[[-0.7, inner - toward * 0.8], [0.0, inner], [0.7, inner - toward * 0.8]],
            YELLOW,
            Some(EDGE),
        );
    }
}

/// Posts and blocks in a row across the road
fn posts(pen: &mut Pen, tags: &Tags, kind: &str, [l, r]: [f64; 2], spacing: f64, size: f64) {
    let count = (((r - l) / spacing).round() as usize).max(2);
    let half = size / 2.0;
    for k in 0..count {
        let at = [0.0, l + (r - l) * (k as f64 + 0.5) / count as f64];
        match kind {
            "block" => {
                pen.block(at, [size, size], CONCRETE, EDGE);
                pen.block(at, [size * 0.55, size * 0.55], WHITE, [150, 150, 146, 255]);
            }
            "planter" => {
                pen.block(at, [size, size], WOOD, DARK_WOOD);
                pen.disc(at, half * 0.78, GREEN, Some([58, 108, 52, 255]));
            }
            "tyres" | "dug-in_tyres" => {
                pen.disc(at, half, [44, 46, 50, 255], Some([153, 153, 153, 255]));
                pen.disc(at, half * 0.45, [110, 112, 116, 255], None);
            }
            "tank_trap" => {
                // a pyramid of concrete
                pen.block(at, [size, size], CONCRETE, EDGE);
                for side in [-half, half] {
                    pen.stroke(&[[-half, at[1] + side], [half, at[1] - side]], 0.08, EDGE);
                }
            }
            "czech_hedgehog" => {
                for turn in [0.4, 1.45, 2.5] {
                    let (s, c) = f64::sin_cos(turn);
                    let ends = [[-half * c, at[1] - half * s], [half * c, at[1] + half * s]];
                    pen.stroke(&ends, 0.3, EDGE);
                    pen.stroke(&ends, 0.18, RUST);
                }
            }
            "armadillo" => {
                pen.block(at, [size * 1.6, size * 0.6], BLACK, WHITE);
                pen.block(at, [size * 0.3, size * 0.6], YELLOW, YELLOW);
            }
            "parking_lock" => {
                let feet = [[-half, at[1] - half], [half, at[1]], [-half, at[1] + half]];
                pen.stroke(&feet, 0.28, EDGE);
                pen.stroke(&feet, 0.16, YELLOW);
            }
            "bollard" => {
                // (one that goes down into the road stands in its collar; wiki: Key:bollard)
                if matches!(tag(tags, "bollard"), Some("rising" | "removable" | "foldable")) {
                    pen.disc(at, half + 0.16, [96, 102, 112, 255], Some(WHITE));
                }
                pen.disc(at, half, YELLOW, Some(EDGE));
                pen.disc(at, half * 0.35, BLACK, None);
            }
            _ => pen.disc(at, half, YELLOW, Some(EDGE)),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn road(width: f64) -> Cross {
        Cross {
            shear: 0.0,
            at: [0.0, 0.0],
            dir: [0.0, 1.0],
            normal: [1.0, 0.0],
            edges: vec![-width / 2.0, 0.0, width / 2.0],
            with: vec![Some(true), Some(false)],
            kerbs: [-width / 2.0, width / 2.0],
            way_forward: true,
            keep_left: true,
        }
    }

    fn drawn(width: f64, pairs: &[(&str, &str)]) -> Vec<Mark> {
        let tags: Tags = pairs.iter().map(|(k, v)| ((*k).to_owned(), (*v).to_owned())).collect();
        let mut out = Vec::new();
        barrier(&road(width), &tags, &mut out);
        out
    }

    fn reach(marks: &[Mark]) -> [f64; 2] {
        let across = || marks.iter().flat_map(|m| m.points.iter().map(|p| p[0]));
        [across().fold(f64::MAX, f64::min), across().fold(f64::MIN, f64::max)]
    }

    #[test]
    fn a_boom_arm_reaches_across_from_its_machine() {
        let machines = |marks: &[Mark]| marks.iter().filter(|m| m.fill == Some(YELLOW)).count();
        let one = drawn(6.0, &[("barrier", "lift_gate")]);
        assert_eq!(machines(&one), 1);
        // the machine stands past the near kerb, on the left where traffic keeps left
        let [left, right] = reach(&one);
        assert!(left < -3.5 && (3.0..3.3).contains(&right), "{left} {right}");
        assert_eq!(
            machines(&drawn(6.0, &[("barrier", "lift_gate"), ("lift_gate:type", "double")])),
            2
        );
        assert_eq!(machines(&drawn(12.0, &[("barrier", "lift_gate")])), 2);
        assert_eq!(
            machines(&drawn(12.0, &[("barrier", "lift_gate"), ("lift_gate:type", "single")])),
            1
        );
    }

    #[test]
    fn a_wide_gate_has_two_leaves() {
        let swings = |width: f64| {
            let marks = drawn(width, &[("barrier", "gate")]);
            marks.iter().filter(|m| m.points.len() == 13).count()
        };
        assert_eq!((swings(4.0), swings(6.0)), (1, 2));
    }

    #[test]
    fn every_barrier_has_a_drawing_of_its_own_across_the_road() {
        const KINDS: [&str; 41] = [
            "lift_gate",
            "sliding_beam",
            "swing_gate",
            "gate",
            "wicket_gate",
            "lych_gate",
            "sliding_gate",
            "hampshire_gate",
            "height_restrictor",
            "bar",
            "chain",
            "rope",
            "cycle_barrier",
            "motorcycle_barrier",
            "kissing_gate",
            "stile",
            "horse_stile",
            "turnstile",
            "full-height_turnstile",
            "barrier_board",
            "collision_protection",
            "jersey_barrier",
            "cattle_grid",
            "toll_booth",
            "spikes",
            "bus_trap",
            "sump_buster",
            "wedge",
            "log",
            "debris",
            "step",
            "coupure",
            "delineator_kerb",
            "bollard",
            "block",
            "planter",
            "tyres",
            "tank_trap",
            "czech_hedgehog",
            "armadillo",
            "parking_lock",
        ];
        let plain = drawn(6.0, &[("barrier", "yes")]);
        let mut seen = vec![plain];
        for kind in KINDS {
            let marks = drawn(6.0, &[("barrier", kind)]);
            assert!(!marks.is_empty() && !seen.contains(&marks), "{kind}");
            // (nothing far off the road, but a sliding gate's rail)
            let [left, right] = reach(&marks);
            assert!(left > -10.0 && right < 10.0, "{kind} {left} {right}");
            seen.push(marks);
        }
        for kind in ["kerb", "entrance", "sally_port", "no"] {
            assert!(drawn(6.0, &[("barrier", kind)]).is_empty(), "{kind}");
        }
    }

    #[test]
    fn a_cycle_barrier_is_drawn_as_tagged() {
        let hoops = |kind: &str| drawn(3.0, &[("barrier", "cycle_barrier"), ("cycle_barrier", kind)]).len() / 6;
        assert_eq!((hoops("single"), hoops("double"), hoops("triple")), (2, 2, 3));
    }
}
