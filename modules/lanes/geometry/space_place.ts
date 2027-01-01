import type { Vec2 } from '../../geo/vector';
import { geoPointInPolygon } from '../../geo/geom';
import { sideOf } from './bay_room';
import { bayRow, frontage, ringsOverlap, type BayAngle, type BaySize } from './bays';
import { add, len, rightNormal, scale, sub, unit } from './frame';
import { angleOfNearest, nearestOnSegment } from './shapes';

/*
 * Where one parking space goes (wiki: Tag:amenity=parking_space), in metres in a flat frame: beside a space there
 * already, against the edge of a road, a wall or the car park's outline, else square to what is near.
 */

/** What a space settles against: a line, and the side of it spaces are on where there is only one (a road's edge) */
export interface SpaceLine {
    line: Vec2[];
    side?: 'left' | 'right';
}

export interface SpaceShape {
    size: BaySize;
    angle: BayAngle;
    leanBack?: boolean;
    /** turned by this much by hand, in degrees: it then settles on nothing */
    turn?: number;
}

const middle = (ring: Vec2[]): Vec2 => scale(ring.reduce((sum, p) => add(sum, p), [0, 0] as Vec2), 1 / ring.length);

/** A space as a ring from its front (front, front, back, back): the middle of its front, which way back is, and its size */
export function spaceRing(front: Vec2, back: Vec2, { width, length }: BaySize): Vec2[] {
    const deep = scale(back, length);
    const half = scale(rightNormal(back), -width / 2);
    const [a, b] = [sub(front, half), add(front, half)];
    return [a, b, add(b, deep), add(a, deep)];
}

/** Whether a space of this ring is about as large as one of this size, whichever way round its sides come */
function alike(ring: Vec2[], size: BaySize, front: number): boolean {
    const sides = [len(sub(ring[1], ring[0])), len(sub(ring[2], ring[1]))].sort((a, b) => a - b);
    const near = (a: number, b: number) => Math.abs(a - b) < b * 0.25;
    return [size.width, front].some(width => near(sides[0], Math.min(width, size.length)) && near(sides[1], Math.max(width, size.length)));
}

/**
 * Whether the pointer picks a space put beside another by `by`: in it, or up to half a space past it (2 m at most),
 * where what is left over is too narrow for one
 */
function picks(p: Vec2, moved: Vec2[], by: Vec2): boolean {
    if (geoPointInPolygon(p, moved)) return true;
    const past = scale(unit(by), Math.min(len(by) / 2, 2));
    return geoPointInPolygon(sub(p, past), moved);
}

/** The space at a place, with the pointer in it: `free` puts it there just as it is turned */
export function placeSpace(p: Vec2, { size, angle, leanBack, turn = 0 }: SpaceShape, spaces: Vec2[][], lines: SpaceLine[], free = false): Vec2[] {
    const front = frontage(size, angle);
    if (!free && !turn) {
        // beside, in front of or behind one that is there, the same shape as it
        let best = Infinity;
        let beside: Vec2[] | null = null;
        for (const ring of spaces) {
            if (ring.length !== 4 || !alike(ring, size, front)) continue;
            for (const by of [sub(ring[1], ring[0]), sub(ring[0], ring[1]), sub(ring[2], ring[1]), sub(ring[1], ring[2])]) {
                const moved = ring.map(q => add(q, by));
                const off = len(sub(middle(moved), p));
                if (off < best && picks(p, moved, by) && !spaces.some(other => ringsOverlap(moved, other))) [best, beside] = [off, moved];
            }
        }
        if (beside) return beside;
        // against the nearest line, where the pointer is no further from it than a space is deep
        const deep = angle ? size.length * Math.sin(angle * Math.PI / 180) : size.width;
        let nearest = deep;
        let against: Vec2[] | null = null;
        for (const { line, side } of lines) {
            for (let i = 1; i < line.length; i++) {
                const { point, distance } = nearestOnSegment(p, line[i - 1], line[i]);
                if (distance >= nearest || len(sub(line[i], line[i - 1])) < 0.01) continue;
                const along = scale(unit(sub(line[i], line[i - 1])), front / 2);
                const [ring] = bayRow([sub(point, along), add(point, along)], { size, angle, leanBack, side: side ?? sideOf([line[i - 1], line[i]], p), count: 1 });
                if (ring) [nearest, against] = [distance, ring];
            }
        }
        if (against) return against;
    }
    const way = angleOfNearest(p, lines.map(({ line }) => line)) + turn * Math.PI / 180 + Math.PI / 2;
    const back: Vec2 = [Math.cos(way), Math.sin(way)];
    return spaceRing(sub(p, scale(back, size.length / 2)), back, size);
}
