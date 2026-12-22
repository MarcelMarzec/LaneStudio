import type { Vec2 } from '../../geo/vector';
import { add, dot, len, rightNormal, scale, sub, unit } from './frame';
import { nearestOnSegment } from './shapes';

/*
 * Snapping guides (rework step 8d), in metres in a flat frame: where a point being drawn settles when it is nearly in
 * line with what is around it.
 */

export interface GuideContext {
    /** the point the side being drawn starts at, and those before it, last first */
    from?: Vec2;
    before?: Vec2[];
    /** the way's first two points, to close it square */
    first?: [Vec2, Vec2];
    /** the nearest road's, building's and other lines' sides, to be parallel or square to */
    sides?: [Vec2, Vec2][];
    /** sides whose line carries on past their ends (buildings' outlines) */
    outlines?: [Vec2, Vec2][];
    /** lines to settle on (the lanes' edges) */
    edges?: Vec2[][];
}

export interface Guided {
    point: Vec2;
    /** the guides it settled on, to draw */
    lines: Vec2[][];
}

interface Line {
    /** what the guide is drawn from */
    from: Vec2;
    at: Vec2;
    direction: Vec2;
}

const cross = (a: Vec2, b: Vec2) => a[0] * b[1] - a[1] * b[0];

/** How far past a building's corner its side carries on as a guide, in metres */
const OUTLINE_M = 40;

/** Where a point within `near` metres of a guide settles, or null */
export function snapToGuides(p: Vec2, context: GuideContext, near: number): Guided | null {
    const { from, before = [], first, sides = [], outlines = [], edges = [] } = context;
    const lines: Line[] = [];
    if (from) {
        const previous = before[0] && sub(from, before[0]);
        const directions = [...(previous ? [previous] : []), ...sides.map(([a, b]) => sub(b, a))].filter(d => len(d) > 0.3).map(unit);
        for (const d of directions) for (const direction of [d, rightNormal(d)]) lines.push({ from, at: from, direction });
    }
    // closing square: the last side meets the first at a right angle
    if (first && from && first[0] !== from && len(sub(first[1], first[0])) > 0.3) {
        lines.push({ from: first[0], at: first[0], direction: rightNormal(unit(sub(first[1], first[0]))) });
    }
    for (const [a, b] of outlines) {
        const direction = unit(sub(b, a));
        const along = dot(sub(p, a), direction);
        const length = len(sub(b, a));
        // (beside the side itself the way is on it, not in line with it)
        if (length > 1 && (along < 0 || along > length) && along > -OUTLINE_M && along < length + OUTLINE_M) lines.push({ from: along < 0 ? a : b, at: a, direction });
    }

    const off = (line: Line) => Math.abs(cross(line.direction, sub(p, line.at)));
    const foot = (line: Line) => add(line.at, scale(line.direction, dot(sub(p, line.at), line.direction)));
    const close = lines.map(line => ({ line, off: off(line) })).filter(l => l.off <= near).sort((a, b) => a.off - b.off).map(l => l.line);

    // a lane's edge, close by
    let edge: Vec2 | null = null;
    let nearest = near;
    for (const line of edges) {
        for (let i = 1; i < line.length; i++) {
            const { point, distance } = nearestOnSegment(p, line[i - 1], line[i]);
            if (distance < nearest) [nearest, edge] = [distance, point];
        }
    }
    const [one] = close;
    if (!one) return edge && { point: edge, lines: [] };

    // where two guides cross
    for (const two of close.slice(1)) {
        const den = cross(one.direction, two.direction);
        if (Math.abs(den) < Math.sin(20 * Math.PI / 180)) continue;
        const point = add(one.at, scale(one.direction, cross(sub(two.at, one.at), two.direction) / den));
        if (len(sub(point, p)) <= near * 2) return { point, lines: [[one.from, point], [two.from, point]] };
    }
    // as long as one of the last two sides
    const at = foot(one);
    if (from && one.from === from) {
        const corners = [from, ...before];
        const length = len(sub(at, from));
        for (let i = 1; i < Math.min(3, corners.length); i++) {
            const side = len(sub(corners[i], corners[i - 1]));
            if (side < 0.3 || Math.abs(side - length) > near || length === 0) continue;
            return { point: add(from, scale(sub(at, from), side / length)), lines: [[from, at], [corners[i], corners[i - 1]]] };
        }
    }
    return { point: at, lines: [[one.from, at]] };
}
