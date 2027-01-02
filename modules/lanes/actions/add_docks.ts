import type { coreGraph } from '../../core/graph';
import type { Action } from '../../core/history';
import type { Vec2 } from '../../geo/vector';
import { osmNode } from '../../osm/node';
import type { osmWay } from '../../osm/way';
import type { NodeId } from '../../osm';
import { countUp } from '../geometry/bays';
import { cumulativeLengths, metricFrame, pointAlong, type MetricFrame } from '../geometry/frame';
import { isCorner } from '../geometry/shapes';
import { insertOnEdge } from './draw_shape';

/*
 * Loading docks on a building's outline (wiki: Tag:amenity=loading_dock): a node for each, or one for several, with
 * `capacity`. The size and weight a dock takes are the vehicle's (`max*`), the door's and the platform's (`door:*`,
 * `dock:height`), never `width` or `height`.
 */

/** A part of a building's outline docks go on */
export interface Wall {
    nodes: NodeId[];
    points: Vec2[];
    frame: MetricFrame;
    length: number;
}

const wallAlong = (graph: coreGraph, nodes: NodeId[]): Wall => {
    const locs = nodes.map(id => (graph.entity(id) as osmNode).loc as Vec2);
    const frame = metricFrame(locs[0]);
    const points = locs.map(frame.toMetres);
    return { nodes, points, frame, length: cumulativeLengths(points).at(-1)! };
};

/** The wall between two nodes of an outline next to each other: its edge ending at node `index` */
export const stretchOf = (graph: coreGraph, way: osmWay, index: number): Wall => wallAlong(graph, [way.nodes[index - 1], way.nodes[index]]);

/** The whole straight side that edge is in: on past nodes that are in line, to a corner each way */
export function wallOf(graph: coreGraph, way: osmWay, index: number): Wall {
    const closed = way.isClosed();
    const ring = closed ? way.nodes.slice(0, -1) : way.nodes;
    const n = ring.length;
    const idAt = (i: number) => ring[((i % n) + n) % n];
    const frame = metricFrame((graph.entity(ring[0]) as osmNode).loc as Vec2);
    const at = (i: number) => frame.toMetres((graph.entity(idAt(i)) as osmNode).loc as Vec2);
    const inside = (i: number) => closed || (i >= 0 && i < n);
    const straight = (i: number) => inside(i - 1) && inside(i + 1) && !isCorner(at(i - 1), at(i), at(i + 1), 10);
    let [from, to] = [index - 1, index];
    while (to - from < n && straight(from)) from--;
    while (to - from < n && straight(to)) to++;
    return wallAlong(graph, Array.from({ length: to - from + 1 }, (_, i) => idAt(from + i)));
}

/** The place along a wall of its node nearest to one (of those to settle on), where that is within `within` metres, else the place itself */
export function atNode(wall: Wall, along: number, within: number, settles: (id: NodeId) => boolean = () => true): number {
    const nearest = cumulativeLengths(wall.points).filter((_, i) => settles(wall.nodes[i])).reduce((best, reach) => (Math.abs(reach - along) < Math.abs(best - along) ? reach : best), Infinity);
    return Math.abs(nearest - along) <= within ? nearest : along;
}

/** Where `count` docks go, evenly along the wall between two distances along it, half a space in from each end */
export const dockPlaces = (from: number, to: number, count: number): number[] =>
    Array.from({ length: count }, (_, i) => from + (to - from) * (i + 0.5) / count);

export interface Docks {
    /** distances along the wall */
    places: number[];
    tags: Tags;
    /** the first dock's `ref`, counted on along the wall */
    first?: string;
    /** how much each `ref` is more than the last: -1 counts down */
    step?: number;
    /** one node stands for this many (`capacity`) */
    capacity?: number;
}

/** An untagged node of the wall this near a dock is used for it, in metres */
const REUSE_M = 0.3;

export function actionAddDocks(graph: coreGraph, wall: Wall, { places, tags, first, step = 1, capacity }: Docks): { action: Action; ids: NodeId[] } {
    const reach = cumulativeLengths(wall.points);
    const used = new Set<NodeId>();
    // (on a corner that has tags of its own, a dock goes beside it)
    const beside = Math.min(0.05, wall.length / 2);
    const docks = places.map((place, i) => {
        const ref = first && !capacity ? countUp(first, step * i) : first;
        const own: Tags = { ...tags, amenity: 'loading_dock', ...(ref ? { ref } : {}), ...(capacity && capacity > 1 ? { capacity: String(capacity) } : {}) };
        const k = wall.nodes.findIndex((id, j) => !used.has(id) && Math.abs(reach[j] - place) < REUSE_M && !(graph.entity(id) as osmNode).hasInterestingTags());
        const along = Math.min(wall.length - beside, Math.max(beside, place));
        if (k < 0) return { along, node: new osmNode({ loc: wall.frame.toLoc(pointAlong(wall.points, along).point), tags: own }), made: true };
        used.add(wall.nodes[k]);
        return { along, node: (graph.entity(wall.nodes[k]) as osmNode).mergeTags(own) as osmNode, made: false };
    });
    return {
        ids: docks.map(dock => dock.node.id),
        action: g => {
            for (const dock of docks) if (!dock.made) g = g.replace(dock.node);
            for (let i = 1; i < wall.nodes.length; i++) {
                const on = docks.filter(dock => dock.made && dock.along > reach[i - 1] && dock.along <= reach[i]).sort((a, b) => a.along - b.along);
                if (on.length) g = insertOnEdge(g, wall.nodes[i - 1], wall.nodes[i], on.map(dock => dock.node));
            }
            return g;
        }
    };
}
