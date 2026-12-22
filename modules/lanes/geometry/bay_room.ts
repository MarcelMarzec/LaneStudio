import type { coreGraph } from '../../core/graph';
import type { Vec2 } from '../../geo/vector';
import type { OsmEntity } from '../../osm';
import type { osmNode } from '../../osm/node';
import type { osmWay } from '../../osm/way';
import { lineMeetsRing, ringInside, ringsOverlap } from './bays';
import { add, dot, len, offsetPolyline, pointAlong, polylineLength, rightNormal, scale, slicePolyline, sub, unit, type MetricFrame } from './frame';
import { laneLayout } from './layout';
import { nearestOnSegment } from './shapes';

/*
 * Where parking spaces can go (rework step 8d): along the edge of an aisle, and clear of the roads and paths that cross
 * the row, crossings, buildings and the spaces already there.
 */

/** Paths across a row take this much either side of their line, in metres */
const PATH_HALF_M = 1;
const paths = new Set(['footway', 'path', 'cycleway', 'steps', 'pedestrian', 'bridleway', 'corridor']);

const lineOf = (way: osmWay, graph: coreGraph, frame: MetricFrame): Vec2[] => way.nodes.map(id => frame.toMetres((graph.entity(id) as osmNode).loc as Vec2));

/** How far a road's edges are from its line, left and right of it, in metres */
export function roadEdges(way: osmWay, graph: coreGraph): { left: number; right: number } {
    if (paths.has(way.tags.highway ?? '')) return { left: PATH_HALF_M, right: PATH_HALF_M };
    const { edges, shiftStart, shiftEnd } = laneLayout(way, graph);
    const shift = (shiftStart + shiftEnd) / 2;
    return { left: shift - edges[0], right: edges[edges.length - 1] - shift };
}

/** The edge of a road on one side, or the part of it between two distances along the road */
export function roadEdgeLine(way: osmWay, graph: coreGraph, frame: MetricFrame, side: 'left' | 'right', part?: [number, number]): Vec2[] {
    const line = lineOf(way, graph, frame);
    const cut = part ? slicePolyline(line, Math.max(0, part[0]), Math.min(polylineLength(line), part[1])) : line;
    const off = roadEdges(way, graph)[side] * (side === 'left' ? -1 : 1);
    return offsetPolyline(cut, cut.map(() => off));
}

/** How far along a line the point of it nearest a place is */
export function alongLine(line: Vec2[], p: Vec2): number {
    let [walked, best, along] = [0, Infinity, 0];
    for (let i = 1; i < line.length; i++) {
        const { t, distance } = nearestOnSegment(p, line[i - 1], line[i]);
        const length = len(sub(line[i], line[i - 1]));
        if (distance < best) [best, along] = [distance, walked + t * length];
        walked += length;
    }
    return along;
}

/** a band either side of a line, as a ring a side */
const band = (line: Vec2[], left: number, right: number): Vec2[][] => line.slice(1).map((b, i) => {
    const a = line[i];
    const across = rightNormal(unit(sub(b, a)));
    return [add(a, scale(across, -left)), add(b, scale(across, -left)), add(b, scale(across, right)), add(a, scale(across, right))];
});

/** A crossing takes this much of the road, either way along it, and this far to its sides, in metres */
const CROSSING_M = 1.5;
const CROSSING_REACH_M = 9;

/** covered car parks are buildings with spaces in them */
const roofs = new Set(['no', 'carport', 'roof', 'parking', 'garage', 'garages']);

/**
 * Whether a space can go somewhere: not over a building, another space, a crossing, or a road or path that enters the
 * row's strips (one that only runs along them doesn't count), and inside the car park where one is given
 */
export function bayRoom(near: OsmEntity[], graph: coreGraph, frame: MetricFrame, strips: Vec2[][], layer: string,
    park?: { outer: Vec2[]; holes: Vec2[][] } | null): (ring: Vec2[]) => boolean {
    const taken: Vec2[][] = [];
    const here = (entity: OsmEntity) => (entity.tags.layer ?? '0') === layer;
    for (const entity of near) {
        if (entity.type !== 'way') continue;
        const way = entity as osmWay;
        const { tags } = way;
        if (way.isClosed() && ((tags.building && !roofs.has(tags.building) && tags.amenity !== 'parking') || tags.amenity === 'parking_space')) {
            if (here(way) || tags.building) taken.push(lineOf(way, graph, frame).slice(0, -1));
        } else if (tags.highway && !way.isArea() && here(way) && way.nodes.length > 1) {
            const line = lineOf(way, graph, frame);
            if (strips.some(strip => lineMeetsRing(line, strip))) {
                const { left, right } = roadEdges(way, graph);
                taken.push(...band(line, left, right));
            }
            if (paths.has(tags.highway)) continue;
            way.nodes.forEach((id, i) => {
                const node = graph.entity(id) as osmNode;
                if (node.tags.highway !== 'crossing') return;
                const direction = pointAlong(line, polylineLength(line.slice(0, i + 1))).direction;
                const [a, b] = [-1, 1].map(by => add(line[i], scale(direction, by * CROSSING_M)));
                taken.push(...band([a, b], CROSSING_REACH_M, CROSSING_REACH_M));
            });
        }
    }
    // (only what is near a space can be in its way)
    const boxes = taken.map(ring => ({ ring, middle: ring[0], size: Math.max(...ring.map(p => len(sub(p, ring[0])))) }));
    return ring => {
        const size = Math.max(...ring.map(p => len(sub(p, ring[0]))));
        if (boxes.some(box => len(sub(box.middle, ring[0])) <= box.size + size && ringsOverlap(ring, box.ring))) return false;
        return !park || (ringInside(ring, park.outer) && !park.holes.some(hole => ringsOverlap(ring, hole)));
    };
}

/** Which side of a line a point is on, looking along it */
export function sideOf(line: Vec2[], p: Vec2): 'left' | 'right' {
    let best = Infinity;
    let side: 'left' | 'right' = 'right';
    for (let i = 1; i < line.length; i++) {
        const { point, distance } = nearestOnSegment(p, line[i - 1], line[i]);
        if (distance >= best) continue;
        best = distance;
        side = dot(sub(p, point), rightNormal(sub(line[i], line[i - 1]))) >= 0 ? 'right' : 'left';
    }
    return side;
}
