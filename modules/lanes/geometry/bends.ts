import type { Vec2 } from '../../geo/vector';
import { dot, len, metricFrame, sub, unit } from './frame';

/*
 * How tight a road's bends are and the angles it meets others at, from its way, for the scale helper. Speeds are those of
 * the United Kingdom's design standard (CD 109, table 2.10): a radius is the one it asks for where V²/R is 14.14, and two
 * steps below that, the least it allows, where it is 28.28. Under the 50 km/h its table starts at, drivers go round
 * tighter bends for their speed: both rise to about what the United States' Green Book allows on slow streets.
 */

const COMFORTABLE = 14.14;
const POSSIBLE = 28.28;
const SLOW_KMH = 50;
/** how much V²/R may rise for each km/h under that, as a share of it at that speed */
const RISE = 0.0195;
/** how far a smooth bend may lie from a corner of the way that stands for it, in metres */
const CUT_M = 2;
/** a way that turns less than this at a node is straight there (radians) */
const STRAIGHT = 0.5 * Math.PI / 180;
/** how far along a road its direction at a junction is taken, in metres */
const ARM_M = 15;

/** the speed at which V²/R is `most`, or what that has risen to */
function speedAt(radius: number, most: number): number {
    const fast = Math.sqrt(most * radius);
    if (fast >= SLOW_KMH) return fast;
    // V² = R · most · (1 + RISE · (50 - V)), for V
    const [b, c] = [radius * most * RISE, radius * most * (1 + RISE * SLOW_KMH)];
    return (Math.sqrt(b * b + 4 * c) - b) / 2;
}
/** The speeds (km/h) a bend of a radius in metres is comfortable and possible at */
export const speedsFor = (radius: number) => ({ comfortable: speedAt(radius, COMFORTABLE), possible: speedAt(radius, POSSIBLE) });

export interface Bend {
    /** which of the way's points it is at */
    index: number;
    /** of the road's middle, in metres */
    radius: number;
}

/** The tightest bend in a line of places: the largest circle that goes round each corner and stays by it; null where it is straight */
export function tightestBend(points: Vec2[]): Bend | null {
    const closed = points.length > 3 && len(sub(points[0], points[points.length - 1])) === 0;
    const ring = closed ? points.slice(0, -1) : points;
    let tightest: Bend | null = null;
    for (let i = closed ? 0 : 1; i < ring.length - (closed ? 0 : 1); i++) {
        const { toMetres } = metricFrame(ring[i]);
        const before = toMetres(ring[(i - 1 + ring.length) % ring.length]);
        const after = toMetres(ring[(i + 1) % ring.length]);
        const room = Math.min(len(before), len(after)) / 2;
        if (!room) continue;
        const half = Math.acos(Math.max(-1, Math.min(1, -dot(unit(before), unit(after))))) / 2;
        if (half < STRAIGHT / 2) continue;
        const radius = Math.min(room / Math.tan(half), CUT_M / (1 / Math.cos(half) - 1));
        if (!tightest || radius < tightest.radius) tightest = { index: i, radius };
    }
    return tightest;
}

/** The direction a road leaves a place in, from its points starting there: where it is a little way along, past a flared end */
export function leaves(points: Vec2[]): Vec2 | null {
    const { toMetres } = metricFrame(points[0]);
    let last: Vec2 | null = null;
    for (const point of points.slice(1)) {
        const now = toMetres(point);
        if (len(now) >= ARM_M) {
            const from = last ?? [0, 0];
            const length = len(sub(now, from));
            const share = Math.max(0, Math.min(1, (ARM_M - len(from)) / length));
            return unit([from[0] + (now[0] - from[0]) * share, from[1] + (now[1] - from[1]) * share]);
        }
        last = now;
    }
    return last && len(last) > 0 ? unit(last) : null;
}

/** The angles between roads next to each other round a junction, in degrees, each with the direction half way between them */
export function anglesBetween(directions: Vec2[]): { degrees: number; middle: Vec2; arms: [number, number] }[] {
    const turns = directions.map((d, arm) => ({ arm, angle: Math.atan2(d[1], d[0]) })).sort((a, b) => a.angle - b.angle);
    if (turns.length < 2) return [];
    return turns.map(({ arm, angle }, i) => {
        const next = turns[(i + 1) % turns.length];
        const between = (next.angle - angle + 2 * Math.PI) % (2 * Math.PI);
        const middle = angle + between / 2;
        return { degrees: between * 180 / Math.PI, middle: [Math.cos(middle), Math.sin(middle)] as Vec2, arms: [arm, next.arm] as [number, number] };
    });
}
