/*
 * What the yardstick measures: a drawing of the streets round one test junction, in metres from its centre (x east,
 * y north). Today's engine is turned into one by today.ts; the new engine will give the same, so the ten checks
 * (checks.ts) read both alike.
 */

export type Vec = [number, number];
export type Travel = 'forward' | 'backward' | 'both';

export interface DrawnLane {
    /** the lane as the tags count it: its direction and index (`forward:0`) */
    ref: string;
    /** which way its traffic goes along the road's way */
    travel: Travel;
    /** general traffic, bus, bicycle… */
    kind: string;
    /** its `turn:lanes` values (none for a lane with no arrows) */
    turns: string[];
    polygon: Vec[];
}

/** A stretch of road between junctions (or a junction and a join), its lanes left to right in its way's order */
export interface DrawnRoad {
    id: string;
    way: string;
    /** the nodes at its ends, in the way's order */
    from: string;
    to: string;
    /** its way's nodes from `from` to `to`, and their positions */
    nodes: string[];
    centre: Vec[];
    lanes: DrawnLane[];
    /** lane boundaries left to right: the left kerb first, the right kerb last */
    edges: Vec[][];
    /** lane lines as painted (not the kerbs) */
    paint: Vec[][];
    /** turn and direction arrows: the lane, a point and a point 1 m on in the direction of travel */
    arrows: { lane: number; at: Vec; ahead: Vec }[];
    /** drawn over a junction (between traffic islands), so its paint is meant to be there */
    inJunction: boolean;
    /** part of a roundabout's ring */
    onRing: boolean;
    middle: Vec;
}

export interface DrawnJunction {
    id: string;
    /** the OSM nodes it covers */
    nodes: string[];
    polygons: Vec[][];
}

/** a lane at a road's end: the road and the lane's place in it (left to right in the way's order) */
export interface LaneEnd {
    road: string;
    lane: number;
}

/** A movement through a junction, from the end of a lane arriving to the start of a lane leaving */
export interface DrawnMovement {
    junction: string;
    from: LaneEnd;
    to: LaneEnd;
    line: Vec[];
    /** the new engine found no curve that fits without folding, so drew it straight and flagged it */
    flagged?: boolean;
}

export interface DrawnStopLine {
    id: string;
    node: string;
    /** stop, give way or signals */
    kind: string;
    line: Vec[];
}

export interface Drawing {
    roads: DrawnRoad[];
    junctions: DrawnJunction[];
    movements: DrawnMovement[];
    /** the lines drawn through junctions (guide lines, connectivity relations) */
    connectors: Vec[][];
    stopLines: DrawnStopLine[];
    /** every node's position */
    nodes: Map<string, Vec>;
}

/* ---------- geometry in metres ---------- */

export const sub = (a: Vec, b: Vec): Vec => [a[0] - b[0], a[1] - b[1]];
export const add = (a: Vec, b: Vec): Vec => [a[0] + b[0], a[1] + b[1]];
export const scale = (a: Vec, k: number): Vec => [a[0] * k, a[1] * k];
export const dot = (a: Vec, b: Vec) => a[0] * b[0] + a[1] * b[1];
export const cross = (a: Vec, b: Vec) => a[0] * b[1] - a[1] * b[0];
export const len = (a: Vec) => Math.hypot(a[0], a[1]);
export const dist = (a: Vec, b: Vec) => len(sub(a, b));
export const unit = (a: Vec): Vec => {
    const l = len(a);
    return l ? [a[0] / l, a[1] / l] : [0, 0];
};

/** a frame turning [lon, lat] into metres from a centre (equirectangular: plenty within a kilometre) */
export function metresFrom(centre: [number, number]) {
    const k = Math.PI / 180 * 6371008.8;
    const kx = k * Math.cos(centre[1] * Math.PI / 180);
    return (loc: [number, number] | number[]): Vec => [(loc[0] - centre[0]) * kx, (loc[1] - centre[1]) * k];
}

export function lineLength(line: Vec[]) {
    let total = 0;
    for (let i = 1; i < line.length; i++) total += dist(line[i - 1], line[i]);
    return total;
}

/** points every `step` metres along a line, its ends included */
export function resample(line: Vec[], step: number): Vec[] {
    if (line.length < 2) return [...line];
    const out: Vec[] = [line[0]];
    let carry = 0;
    for (let i = 1; i < line.length; i++) {
        const a = line[i - 1];
        const d = dist(a, line[i]);
        let t = step - carry;
        while (t <= d) {
            out.push(add(a, scale(sub(line[i], a), t / d)));
            t += step;
        }
        carry = d - (t - step);
    }
    const last = line[line.length - 1];
    if (dist(out[out.length - 1], last) > 1e-6) out.push(last);
    return out;
}

/** where segments ab and cd cross, as fractions along each, or null (touching ends count) */
export function crossing(a: Vec, b: Vec, c: Vec, d: Vec): { t: number; u: number } | null {
    const r = sub(b, a);
    const s = sub(d, c);
    const denominator = cross(r, s);
    if (Math.abs(denominator) < 1e-12) return null;
    const ca = sub(c, a);
    const t = cross(ca, s) / denominator;
    const u = cross(ca, r) / denominator;
    return t >= 0 && t <= 1 && u >= 0 && u <= 1 ? { t, u } : null;
}

export function pointInPolygon(p: Vec, ring: Vec[]) {
    let inside = false;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
        const [xi, yi] = ring[i];
        const [xj, yj] = ring[j];
        if ((yi > p[1]) !== (yj > p[1]) && p[0] < (xj - xi) * (p[1] - yi) / (yj - yi) + xi) inside = !inside;
    }
    return inside;
}

export function distToSegment(p: Vec, a: Vec, b: Vec) {
    const ab = sub(b, a);
    const l2 = dot(ab, ab);
    const t = l2 ? Math.max(0, Math.min(1, dot(sub(p, a), ab) / l2)) : 0;
    return dist(p, add(a, scale(ab, t)));
}

export function distToLine(p: Vec, line: Vec[]) {
    let best = Infinity;
    for (let i = 1; i < line.length; i++) best = Math.min(best, distToSegment(p, line[i - 1], line[i]));
    return line.length === 1 ? dist(p, line[0]) : best;
}

/** how far a point is outside a polygon: 0 inside */
export function distOutside(p: Vec, ring: Vec[]) {
    return pointInPolygon(p, ring) ? 0 : distToLine(p, [...ring, ring[0]]);
}

/** how far a point is inside a polygon (from its edge): 0 outside */
export function depthInside(p: Vec, ring: Vec[]) {
    return pointInPolygon(p, ring) ? distToLine(p, [...ring, ring[0]]) : 0;
}

/** Whether a ring's edges cross each other anywhere but at the corners they share */
export function selfCrossing(ring: Vec[]) {
    const n = ring.length;
    if (n < 4) return false;
    for (let i = 0; i < n; i++) {
        const a = ring[i];
        const b = ring[(i + 1) % n];
        for (let j = i + 2; j < n; j++) {
            if (i === 0 && j === n - 1) continue;   // neighbours through the closing edge
            const c = ring[j];
            const d = ring[(j + 1) % n];
            const hit = crossing(a, b, c, d);
            // (a crossing at the very ends of both edges is a corner touching, not a crossing)
            if (hit && hit.t > 1e-6 && hit.t < 1 - 1e-6 && hit.u > 1e-6 && hit.u < 1 - 1e-6) return true;
        }
    }
    return false;
}

export function ringArea(ring: Vec[]) {
    let area = 0;
    for (let i = 0; i < ring.length; i++) area += cross(ring[i], ring[(i + 1) % ring.length]);
    return Math.abs(area) / 2;
}

export interface Box { minX: number; minY: number; maxX: number; maxY: number }
export function boxOf(points: Vec[], pad = 0): Box {
    let [minX, minY, maxX, maxY] = [Infinity, Infinity, -Infinity, -Infinity];
    for (const [x, y] of points) {
        minX = Math.min(minX, x);
        minY = Math.min(minY, y);
        maxX = Math.max(maxX, x);
        maxY = Math.max(maxY, y);
    }
    return { minX: minX - pad, minY: minY - pad, maxX: maxX + pad, maxY: maxY + pad };
}
export const inBox = (p: Vec, b: Box) => p[0] >= b.minX && p[0] <= b.maxX && p[1] >= b.minY && p[1] <= b.maxY;
export const boxesMeet = (a: Box, b: Box) => a.minX <= b.maxX && b.minX <= a.maxX && a.minY <= b.maxY && b.minY <= a.maxY;

/** the length of segment ab inside a polygon */
export function lengthInside(a: Vec, b: Vec, ring: Vec[]) {
    const ts = [0, 1];
    for (let i = 0; i < ring.length; i++) {
        const hit = crossing(a, b, ring[i], ring[(i + 1) % ring.length]);
        if (hit) ts.push(hit.t);
    }
    ts.sort((x, y) => x - y);
    let inside = 0;
    for (let i = 1; i < ts.length; i++) {
        const mid = (ts[i - 1] + ts[i]) / 2;
        if (pointInPolygon(add(a, scale(sub(b, a), mid)), ring)) inside += ts[i] - ts[i - 1];
    }
    return inside * dist(a, b);
}

/**
 * A line's direction at one end, over its last `reach` metres: at its end pointing on out of it, at its start pointing
 * into it
 */
export function directionAt(line: Vec[], atEnd: boolean, reach = 3): Vec {
    const points = atEnd ? [...line].reverse() : line;
    const tip = points[0];
    let far = points[points.length - 1];
    let walked = 0;
    for (let i = 1; i < points.length; i++) {
        walked += dist(points[i - 1], points[i]);
        far = points[i];
        if (walked >= reach) break;
    }
    return atEnd ? unit(sub(tip, far)) : unit(sub(far, tip));
}

/** the angle between two directions, 0 to 180° */
export function angleBetween(u: Vec, v: Vec) {
    return Math.acos(Math.max(-1, Math.min(1, dot(unit(u), unit(v))))) * 180 / Math.PI;
}

/** the turn from direction u to v, −180 to 180°, left (anticlockwise) positive */
export function turnFrom(u: Vec, v: Vec) {
    return Math.atan2(cross(u, v), dot(u, v)) * 180 / Math.PI;
}
