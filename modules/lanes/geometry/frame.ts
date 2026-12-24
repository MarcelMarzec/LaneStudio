import type { Vec2 } from '../../geo/vector';

// metres per degree of latitude on the WGS84 sphere iD uses for its geometry
const metresPerDegree = 6378137 * Math.PI / 180;

/**
 * A local flat frame in metres around `origin` (x east, y north), accurate to well under 1%
 * across a few kilometres: enough to lay out lanes along one road in real metres.
 */
export interface MetricFrame {
    toMetres(loc: Vec2): Vec2;
    toLoc(p: Vec2): Vec2;
}

export function metricFrame(origin: Vec2): MetricFrame {
    const [lon0, lat0] = origin;
    const kx = metresPerDegree * Math.cos(lat0 * Math.PI / 180);
    const ky = metresPerDegree;
    return {
        toMetres: ([lon, lat]) => [(lon - lon0) * kx, (lat - lat0) * ky],
        toLoc: ([x, y]) => [lon0 + x / kx, lat0 + y / ky]
    };
}


/* Small vector helpers in metres */

export const sub = (a: Vec2, b: Vec2): Vec2 => [a[0] - b[0], a[1] - b[1]];
export const add = (a: Vec2, b: Vec2): Vec2 => [a[0] + b[0], a[1] + b[1]];
export const scale = (a: Vec2, k: number): Vec2 => [a[0] * k, a[1] * k];
export const len = (a: Vec2) => Math.hypot(a[0], a[1]);
export const dot = (a: Vec2, b: Vec2) => a[0] * b[0] + a[1] * b[1];
export const unit = (a: Vec2): Vec2 => {
    const l = len(a);
    return l > 0 ? [a[0] / l, a[1] / l] : [0, 0];
};
/** the normal pointing to the right of direction `d` (x east, y north) */
export const rightNormal = (d: Vec2): Vec2 => [d[1], -d[0]];


export function polylineLength(points: Vec2[]): number {
    let total = 0;
    for (let i = 1; i < points.length; i++) total += len(sub(points[i], points[i - 1]));
    return total;
}

/** The point at distance `s` along a polyline, and the direction of travel there */
export function pointAlong(points: Vec2[], s: number): { point: Vec2; direction: Vec2 } {
    let remaining = Math.max(0, s);
    for (let i = 1; i < points.length; i++) {
        const seg = sub(points[i], points[i - 1]);
        const l = len(seg);
        if (remaining <= l || i === points.length - 1) {
            const t = l > 0 ? Math.min(1, remaining / l) : 0;
            return { point: add(points[i - 1], scale(seg, t)), direction: unit(seg) };
        }
        remaining -= l;
    }
    return { point: points[0], direction: [0, 1] };
}

/** Cuts a polyline down to the part between distances `from` and `to` */
export function slicePolyline(points: Vec2[], from: number, to: number): Vec2[] {
    const result: Vec2[] = [pointAlong(points, from).point];
    let walked = 0;
    for (let i = 1; i < points.length; i++) {
        walked += len(sub(points[i], points[i - 1]));
        // vertices within a centimetre of either end would make a near-zero segment with no direction
        if (walked > from + 0.01 && walked < to - 0.01) result.push(points[i]);
    }
    result.push(pointAlong(points, to).point);
    return result;
}

/**
 * Offsets a polyline sideways by a distance per vertex (positive = right of travel).
 * Corners use mitre joins capped at twice the offset, so sharp bends do not spike.
 */
export function offsetPolyline(points: Vec2[], distances: number[], ends: { into?: Vec2; outOf?: Vec2 } = {}): Vec2[] {
    const n = points.length;
    // each vertex's offset for one metre: along the mitre of its two segments, as far as keeps each segment's offsets a
    // metre off it
    const unitOffset = (i: number): Vec2 => {
        // `into` and `outOf`: the directions the line continues in beyond its ends (another way carrying
        // on), so its ends are cut on the bisector and meet that line's offsets exactly
        const before = i > 0 ? unit(sub(points[i], points[i - 1])) : (ends.into ?? null);
        const after = i < n - 1 ? unit(sub(points[i + 1], points[i])) : (ends.outOf ?? null);
        const n1 = rightNormal(before ?? after!);
        const n2 = rightNormal(after ?? before!);
        const mitre = unit(add(n1, n2));
        const cos = dot(mitre, n1);
        return scale(len(mitre) > 0 ? mitre : n1, cos > 0.5 ? 1 / cos : 2);
    };
    const result: Vec2[] = [];
    for (let i = 0; i < n; i++) result.push(add(points[i], scale(unitOffset(i), distances[i])));
    // on the inside of a bend into another way, the end cut on the bisector lies past the next few offset points: the
    // line would fold back on itself (a spike in the kerb), so those points close up onto the end
    if (n > 2 && ends.into) {
        const along = unit(sub(points[1], points[0]));
        for (let i = 1; i < n - 1 && dot(sub(result[i], result[0]), along) <= 0; i++) result[i] = result[0];
    }
    if (n > 2 && ends.outOf) {
        const along = unit(sub(points[n - 1], points[n - 2]));
        for (let i = n - 2; i > 0 && dot(sub(result[n - 1], result[i]), along) <= 0; i--) result[i] = result[n - 1];
    }
    return result;
}

/**
 * Curves a line far off its way `centre`, whose end is cut at a slant onto another way's (`into`, `outOf`: see
 * offsetPolyline), round onto that end over the last `blendInto` (or `blendOutOf`) metres, leaving square to the cut,
 * as the other way's lines do, rather than stepping onto it at the last point
 */
export function filletEnds(line: Vec2[], centre: Vec2[], ends: { into?: Vec2; outOf?: Vec2; blendInto?: number; blendOutOf?: number }): Vec2[] {
    const n = centre.length;
    if (line.length !== n || n < 3) return line;
    // the direction square to the cut: the mitre of the way's normal and the one beyond its end, turned forward
    const square = (a: Vec2, b: Vec2): Vec2 => {
        const mitre = unit(add(rightNormal(a), rightNormal(b)));
        return [-mitre[1], mitre[0]];
    };
    let result = line;
    if (ends.into && ends.blendInto) {
        const onward = scale(square(ends.into, unit(sub(centre[1], centre[0]))), -1);
        result = filletEnd(result.slice().reverse(), onward, ends.blendInto).reverse();
    }
    if (ends.outOf && ends.blendOutOf) result = filletEnd(result, square(unit(sub(centre[n - 1], centre[n - 2])), ends.outOf), ends.blendOutOf);
    return result;
}

/**
 * Bends the last points of a line onto a curve from `reach` metres back along it to its end, arriving in direction
 * `onward`
 */
function filletEnd(line: Vec2[], onward: Vec2, reach: number): Vec2[] {
    const n = line.length;
    const end = line[n - 1];
    let k = n - 2;
    for (let walked = 0; k > 0 && walked < reach; k--) walked += len(sub(line[k], line[k + 1]));
    if (k >= n - 2) return line;
    const from = line[k];
    const chord = len(sub(end, from));
    const leaving = unit(sub(from, line[Math.max(0, k - 1)]));
    if (chord === 0 || len(leaving) === 0) return line;
    // a cubic Bézier, tangent to the line where it leaves it and to `onward` at the end
    const c1 = add(from, scale(leaving, chord / 3));
    const c2 = sub(end, scale(onward, chord / 3));
    const result = line.slice();
    for (let i = k + 1; i < n - 1; i++) {
        const t = (i - k) / (n - 1 - k);
        const u = 1 - t;
        result[i] = add(add(scale(from, u * u * u), scale(c1, 3 * u * u * t)), add(scale(c2, 3 * u * t * t), scale(end, t * t * t)));
    }
    return result;
}

/** Distances from the start of a polyline to each vertex */
export function cumulativeLengths(points: Vec2[]): number[] {
    const result = [0];
    for (let i = 1; i < points.length; i++) result.push(result[i - 1] + len(sub(points[i], points[i - 1])));
    return result;
}


/** Whether a point lies inside a polygon (ring of points, closed or not), in any planar coordinates */
export function pointInPolygon(p: Vec2, polygon: Vec2[]): boolean {
    let inside = false;
    for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
        const [xi, yi] = polygon[i];
        const [xj, yj] = polygon[j];
        if ((yi > p[1]) !== (yj > p[1]) && p[0] < (xj - xi) * (p[1] - yi) / (yj - yi) + xi) inside = !inside;
    }
    return inside;
}

/** How far a point is from a line, both on screen */
export function distanceToLine(line: Vec2[], p: Vec2): number {
    let best = Infinity;
    for (let i = 1; i < line.length; i++) {
        const [a, b] = [line[i - 1], line[i]];
        const d: Vec2 = [b[0] - a[0], b[1] - a[1]];
        const l2 = d[0] * d[0] + d[1] * d[1] || 1;
        const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * d[0] + (p[1] - a[1]) * d[1]) / l2));
        best = Math.min(best, Math.hypot(a[0] + d[0] * t - p[0], a[1] + d[1] * t - p[1]));
    }
    return best;
}
