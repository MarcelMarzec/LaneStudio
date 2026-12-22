import type { Vec2 } from '../../geo/vector';
import { add, dot, len, pointAlong, polylineLength, scale, sub, unit } from './frame';

/*
 * The shapes the shape tools draw (rework step 8c), in metres in a flat frame (x east, y north): rectangles, arcs,
 * circles, smooth curves, rounded corners, extruded sides and strips. No map, no OpenStreetMap data.
 */

/** How far a chord may run off its curve, in metres: finer than imagery shows, without crowding nodes */
const CHORD_M = 0.1;
/** Nodes along a curve are never closer than this, in metres */
const STEP_M = 0.5;

const cross = (a: Vec2, b: Vec2) => a[0] * b[1] - a[1] * b[0];
const turnedBy = (v: Vec2, angle: number): Vec2 =>
    [v[0] * Math.cos(angle) - v[1] * Math.sin(angle), v[0] * Math.sin(angle) + v[1] * Math.cos(angle)];
const between = (a: Vec2, b: Vec2, t: number): Vec2 => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];

/** The nearest point of a segment, as its share along it and how far off the segment is */
export function nearestOnSegment(p: Vec2, a: Vec2, b: Vec2): { t: number; point: Vec2; distance: number } {
    const d = sub(b, a);
    const l2 = dot(d, d);
    const t = l2 > 0 ? Math.min(1, Math.max(0, dot(sub(p, a), d) / l2)) : 0;
    const point = between(a, b, t);
    return { t, point, distance: len(sub(p, point)) };
}

/** Where two segments cross, inside both, or null */
export function segmentsCross(a: Vec2, b: Vec2, c: Vec2, d: Vec2): Vec2 | null {
    const [r, s] = [sub(b, a), sub(d, c)];
    const den = cross(r, s);
    if (Math.abs(den) < 1e-12) return null;
    const t = cross(sub(c, a), s) / den;
    const u = cross(sub(c, a), r) / den;
    return t > 0 && t < 1 && u > 0 && u < 1 ? between(a, b, t) : null;
}

/** The direction of the line nearest a point, as an angle from east, or 0 (square to north) with none within `within` metres */
export function angleOfNearest(p: Vec2, lines: Vec2[][], within = 60): number {
    let best = within;
    let angle = 0;
    for (const line of lines) {
        for (let i = 1; i < line.length; i++) {
            const { distance } = nearestOnSegment(p, line[i - 1], line[i]);
            const d = sub(line[i], line[i - 1]);
            if (distance >= best || len(d) < 0.5) continue;
            best = distance;
            angle = Math.atan2(d[1], d[0]);
        }
    }
    return angle;
}

/** The rectangle with two opposite corners and a side at an angle, its corners in turn */
export function rectangle(a: Vec2, c: Vec2, angle: number): Vec2[] {
    const u: Vec2 = [Math.cos(angle), Math.sin(angle)];
    const along = scale(u, dot(sub(c, a), u));
    return [a, add(a, along), c, sub(c, along)];
}

/** How many equal steps an arc needs for its chords to stay near it */
function arcSteps(radius: number, sweep: number): number {
    const step = radius > CHORD_M ? 2 * Math.acos(1 - CHORD_M / radius) : Math.PI / 2;
    const most = Math.max(1, Math.floor(radius * Math.abs(sweep) / STEP_M));
    return Math.max(2, Math.min(most, Math.ceil(Math.abs(sweep) / step)));
}

/** The arc from `a` to `b` through `m`, ends included; a straight line where the three are in line */
export function arcThrough(a: Vec2, b: Vec2, m: Vec2, steps?: number): Vec2[] {
    const [p, q] = [sub(b, a), sub(m, a)];
    const d = 2 * cross(p, q);
    const chord = len(p);
    // (bent by less than a chord may be off it: straight)
    if (chord < 1e-6 || Math.abs(d) / 2 / chord < CHORD_M / 2) return [a, b];
    const centre = add(a, [
        (q[1] * dot(p, p) - p[1] * dot(q, q)) / d,
        (p[0] * dot(q, q) - q[0] * dot(p, p)) / d
    ]);
    const from = sub(a, centre);
    const angleTo = (v: Vec2) => (Math.atan2(cross(from, v), dot(from, v)) + 2 * Math.PI) % (2 * Math.PI);
    const [end, mid] = [angleTo(sub(b, centre)), angleTo(sub(m, centre))];
    const sweep = mid <= end ? end : end - 2 * Math.PI;
    const n = steps ?? arcSteps(len(from), sweep);
    return [a, ...Array.from({ length: n - 1 }, (_, i) => add(centre, turnedBy(from, sweep * (i + 1) / n))), b];
}

/** A circle's nodes, evenly spaced, the first where the radius was drawn to */
export function circle(centre: Vec2, edge: Vec2, count: number): Vec2[] {
    const from = sub(edge, centre);
    return Array.from({ length: count }, (_, i) => add(centre, turnedBy(from, 2 * Math.PI * i / count)));
}

/** A point a smooth curve passes through, and how it leaves it where that was set by hand */
export interface CurvePoint {
    at: Vec2;
    /** the way the curve leaves it: a third of the tangent, as a drawing program's handle */
    handle?: Vec2;
}

/**
 * A smooth curve through points: at each, it runs the way from the point before to the point after (a Catmull-Rom
 * curve), or along the handle set there. Every point clicked is on it; `on` says which of the result they are.
 */
export function smoothCurve(points: CurvePoint[], closed = false): { points: Vec2[]; on: number[] } {
    const n = points.length;
    if (n < 2) return { points: points.map(p => p.at), on: points.map((_, i) => i) };
    const at = (i: number): CurvePoint | undefined => (closed ? points[(i + n) % n] : points[i]);
    const handle = (i: number, towards: 1 | -1): Vec2 => {
        const p = at(i)!;
        if (p.handle) return scale(p.handle, towards);
        const [before, after] = [at(i - 1), at(i + 1)];
        const next = towards > 0 ? after : before;
        if (!before || !after || !next) return [0, 0];
        // as long as a third of the side it shapes, so uneven points make no loops
        return scale(unit(sub(after.at, before.at)), towards * len(sub(next.at, p.at)) / 3);
    };
    const out: Vec2[] = [points[0].at];
    const on = [0];
    for (let i = 0; i < (closed ? n : n - 1); i++) {
        const [p, q] = [at(i)!.at, at(i + 1)!.at];
        let c1 = add(p, handle(i, 1));
        let c2 = add(q, handle(i + 1, -1));
        // (an end with no handle leaves straight for the next point's)
        if (len(sub(c1, p)) === 0) c1 = between(p, c2, 1 / 3);
        if (len(sub(c2, q)) === 0) c2 = between(q, c1, 1 / 3);
        const bezier = (t: number): Vec2 => {
            const s = 1 - t;
            return [0, 1].map(k => s * s * s * p[k] + 3 * s * s * t * c1[k] + 3 * s * t * t * c2[k] + t * t * t * q[k]) as Vec2;
        };
        // how far the curve's control polygon is off the chord says how many steps it takes
        const off = Math.max(nearestOnSegment(c1, p, q).distance, nearestOnSegment(c2, p, q).distance);
        const length = polylineLength([p, c1, c2, q]);
        const steps = Math.max(1, Math.min(Math.floor(length / STEP_M), Math.ceil(Math.sqrt(off * 0.75 / CHORD_M))));
        for (let k = 1; k < steps; k++) out.push(bezier(k / steps));
        if (closed && i === n - 1) break;
        out.push(q);
        on.push(out.length - 1);
    }
    return { points: out, on };
}

export interface Fillet {
    radius: number;
    /** the arc from where it leaves the first side to where it meets the second; an odd number, the middle one in the middle */
    arc: Vec2[];
    /** the arc starts (or ends) at the side's far end: the node there is the arc's */
    fromEnd: boolean;
    toEnd: boolean;
}

/** The arc touching both sides of the corner `from`-`corner`-`to` whose middle is `depth` in from the corner; null where there is no corner to round */
export function filletCorner(from: Vec2, corner: Vec2, to: Vec2, depth: number): Fillet | null {
    const [u, v] = [unit(sub(from, corner)), unit(sub(to, corner))];
    const inside = Math.acos(Math.min(1, Math.max(-1, dot(u, v))));
    // (as good as straight on, or folded back on itself)
    if (!isCorner(from, corner, to) || inside < 0.05 || depth <= 0) return null;
    const half = inside / 2;
    // never past the shorter side
    const shortest = Math.min(len(sub(from, corner)), len(sub(to, corner)));
    const radius = Math.min(depth / (1 / Math.sin(half) - 1), shortest * Math.tan(half));
    const reach = radius / Math.tan(half);
    const [start, end] = [add(corner, scale(u, reach)), add(corner, scale(v, reach))];
    const middle = add(corner, scale(unit(add(u, v)), radius / Math.sin(half) - radius));
    const steps = Math.max(2, 2 * Math.ceil(arcSteps(radius, Math.PI - inside) / 2));
    return {
        radius, arc: arcThrough(start, end, middle, steps),
        fromEnd: len(sub(from, start)) < 0.05, toEnd: len(sub(to, end)) < 0.05
    };
}

/** Whether a line turns by more than 5 degrees (or `degrees`) at a point */
export function isCorner(from: Vec2, corner: Vec2, to: Vec2, degrees = 5): boolean {
    const [u, v] = [sub(corner, from), sub(to, corner)];
    return len(u) > 0 && len(v) > 0 && Math.abs(Math.atan2(cross(u, v), dot(u, v))) > degrees * Math.PI / 180;
}

/** Whether two directions run along the same line, to within 3 degrees */
export const inLine = (a: Vec2, b: Vec2) => Math.abs(cross(unit(a), unit(b))) < Math.sin(3 * Math.PI / 180);

/** The indexes of a closed line's corners (its last point is not its first again) */
export function cornersOf(ring: Vec2[]): number[] {
    const n = ring.length;
    return ring.map((_, i) => i).filter(i => {
        const [u, v] = [sub(ring[i], ring[(i + n - 1) % n]), sub(ring[(i + 1) % n], ring[i])];
        return Math.abs(Math.atan2(cross(u, v), dot(u, v))) > 20 * Math.PI / 180;
    });
}

/** Points cutting a line into `count` equal parts, its ends left out, each with how far along the line it is */
export function evenCuts(line: Vec2[], count: number): { point: Vec2; along: number }[] {
    const total = polylineLength(line);
    return Array.from({ length: count - 1 }, (_, i) => {
        const along = total * (i + 1) / count;
        return { point: pointAlong(line, along).point, along };
    });
}
