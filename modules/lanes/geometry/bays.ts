import type { Vec2 } from '../../geo/vector';
import { geoPointInPolygon } from '../../geo/geom';
import { add, len, pointAlong, polylineLength, rightNormal, scale, sub } from './frame';
import { isCorner, segmentsCross } from './shapes';

/*
 * Rows of parking spaces (rework step 8d), in metres in a flat frame (x east, y north). A row runs along a line, the
 * edge of an aisle or a kerb, each space open to it; neighbours share the painted line between them.
 */

/** The angle spaces stand at to the line they are driven into from: 0 is parallel parking */
export const bayAngles = [90, 60, 45, 0] as const;
export type BayAngle = typeof bayAngles[number];

/** A space's own width and length in metres, whichever way it stands */
export interface BaySize {
    width: number;
    length: number;
}

const FEET = 0.3048;

/** A space for an articulated HGV, in metres: the least Thurrock Council asks for (Parking Strategy and Standards 2022) */
const HGV_BAY: BaySize = { width: 3.5, length: 17 };

/**
 * The size of a space where none is given. UK: 2.4 × 4.8 m, and 2.0 × 6.0 m along a kerb (Manual for Streets, 8.3.48);
 * United States and Canada: 9 × 18 ft, and 8 × 22 ft; elsewhere 2.5 × 5.0 m, and 2.0 × 5.7 m. One for HGVs is the same everywhere.
 */
export function regionBaySize(country: string, angle: BayAngle, hgv = false): BaySize {
    if (hgv) return { ...HGV_BAY };
    const parallel = angle === 0;
    if (country === 'GB' || country === 'IE') return parallel ? { width: 2, length: 6 } : { width: 2.4, length: 4.8 };
    if (country === 'US' || country === 'CA') return parallel ? { width: 8 * FEET, length: 22 * FEET } : { width: 9 * FEET, length: 18 * FEET };
    return parallel ? { width: 2, length: 5.7 } : { width: 2.5, length: 5 };
}

export interface BayRow {
    size: BaySize;
    angle: BayAngle;
    /** the side of the line, looking along it, the spaces are on */
    side: 'left' | 'right';
    /** angled spaces lean back against the line's direction */
    leanBack?: boolean;
    /** how many there would be with no gaps; as many as fit without it */
    count?: number;
}

/** How much of the line each space takes up */
export const frontage = ({ width, length }: BaySize, angle: BayAngle) => (angle ? width / Math.sin(angle * Math.PI / 180) : length);

/** Drawn this much smaller to test for overlaps, so neighbours that touch don't count, nor do slips of the pointer */
const SLACK_M = 0.2;

const middleOf = (ring: Vec2[]): Vec2 => scale(ring.reduce((sum, p) => add(sum, p), [0, 0] as Vec2), 1 / ring.length);

const shrunk = (ring: Vec2[]): Vec2[] => {
    const middle = middleOf(ring);
    return ring.map(p => {
        const out = sub(p, middle);
        const l = len(out);
        return l > SLACK_M * 2 ? add(middle, scale(out, 1 - SLACK_M / l)) : p;
    });
};

/** Whether a line crosses a ring's sides, or runs inside it */
export function lineMeetsRing(line: Vec2[], ring: Vec2[]): boolean {
    if (line.some(p => geoPointInPolygon(p, ring))) return true;
    return line.slice(1).some((b, i) => ring.some((c, k) => !!segmentsCross(line[i], b, c, ring[(k + 1) % ring.length])));
}

/** Whether two rings (their first point not repeated) overlap by more than a slip */
export function ringsOverlap(a: Vec2[], b: Vec2[]): boolean {
    const small = shrunk(a);
    return lineMeetsRing([...small, small[0]], b) || geoPointInPolygon(b[0], small);
}

/** Whether a ring is inside another, but for a slip */
export const ringInside = (ring: Vec2[], outer: Vec2[]) => {
    const small = shrunk(ring);
    return small.every(p => geoPointInPolygon(p, outer)) && !small.some((p, i) => outer.some((c, k) => !!segmentsCross(p, small[(i + 1) % small.length], c, outer[(k + 1) % outer.length])));
};

/** A line cut where it turns a corner: a row stops at one and another starts */
function straightRuns(line: Vec2[]): Vec2[][] {
    const runs: Vec2[][] = [[line[0]]];
    for (let i = 1; i < line.length; i++) {
        runs[runs.length - 1].push(line[i]);
        const next = line[i + 1];
        if (next && isCorner(line[i - 1], line[i], next, 20)) runs.push([line[i]]);
    }
    return runs;
}

/** How far a row looks for the next free place after a gap, in metres */
const STEP_M = 0.25;

/**
 * The spaces of a row, as rings from the line outwards: front, front, back, back. `free` says whether a space can be
 * somewhere; where it can't (a driveway, a crossing, a building) the row has a gap and starts again after it. With a
 * count, or nearly a whole number of spaces to the line, they are stretched to end where the line ends.
 */
export function bayRow(line: Vec2[], { size, angle, side, leanBack, count }: BayRow, free: (ring: Vec2[]) => boolean = () => true): Vec2[][] {
    const total = polylineLength(line);
    if (line.length < 2 || total < 0.5) return [];
    const placed: Vec2[][] = [];
    const turn = angle * Math.PI / 180;
    const deep = angle ? size.length : size.width;
    /** the painted line between two spaces, from the line back */
    const division = (run: Vec2[], s: number): [Vec2, Vec2] => {
        const { point, direction } = pointAlong(run, s);
        const out = scale(rightNormal(direction), side === 'right' ? 1 : -1);
        const lean = scale(direction, angle ? Math.cos(turn) * (leanBack ? -1 : 1) : 0);
        return [point, add(point, scale(add(scale(out, angle ? Math.sin(turn) : 1), lean), deep))];
    };
    for (const run of straightRuns(line)) {
        const length = polylineLength(run);
        const each = frontage(size, angle);
        const n = Math.round(count ? count * length / total : length / each);
        const even = n > 0 && (count || Math.abs(length / n / each - 1) < 0.07) ? length / n : each;
        for (let s = 0; s + even <= length + 0.01;) {
            const [[a, back], [b, end]] = [division(run, s), division(run, Math.min(length, s + even))];
            const ring = [a, b, end, back];
            if (free(ring) && !placed.some(other => ringsOverlap(ring, other))) {
                placed.push(ring);
                s += even;
            } else {
                s += STEP_M;
            }
        }
    }
    return placed;
}

/** The strip a row would fill, one ring a straight run: what enters it leaves a gap */
export function rowStrip(line: Vec2[], row: BayRow): Vec2[][] {
    const deep = row.angle ? row.size.length : row.size.width;
    return line.slice(1).map((b, i) => {
        const a = line[i];
        const out = scale(rightNormal(scale(sub(b, a), 1 / Math.max(1e-6, len(sub(b, a))))), deep * (row.side === 'right' ? 1 : -1));
        return [a, b, add(b, out), add(a, out)];
    });
}

/** Counts a number up at the end of a text (`9` to `10`, `L6F-09` to `L6F-10`), or a lone letter (`A` to `B`); null without either */
export function countUp(text: string, by: number): string | null {
    const found = text.match(/^(.*?)(\d+)(\D*)$/);
    if (found) {
        const n = parseInt(found[2], 10) + by;
        return n < 0 ? null : found[1] + String(n).padStart(found[2][0] === '0' ? found[2].length : 0, '0') + found[3];
    }
    const letter = text.match(/^(.*[^A-Za-z])?([A-Za-z])$/);
    if (!letter) return null;
    const code = letter[2].charCodeAt(0) + by;
    const next = String.fromCharCode(code);
    return /[A-Z]/.test(letter[2]) === /[A-Z]/.test(next) && /[A-Za-z]/.test(next) ? (letter[1] ?? '') + next : null;
}
