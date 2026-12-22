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
 * Loading docks along a building's side (wiki: Tag:amenity=loading_dock): a node on the outline for each, or one for
 * several, with `capacity`. The size and weight a dock takes are the vehicle's (`max*`), the door's and the platform's
 * (`door:*`, `dock:height`), never `width` or `height`.
 */

/** What every dock of the row is tagged with, empty values left out */
export const dockKeys = ['door', 'door:height', 'door:width', 'dock:height', 'maxheight', 'maxlength', 'maxweight'] as const;
export type DockKey = typeof dockKeys[number];

/** One straight side of a building, from corner to corner */
export interface Wall {
    nodes: NodeId[];
    points: Vec2[];
    frame: MetricFrame;
    length: number;
}

/** The side of a closed way its edge ending at node `index` is in: on past nodes that are in line, to a corner each way */
export function wallOf(graph: coreGraph, way: osmWay, index: number): Wall {
    const ring = way.nodes.slice(0, -1);
    const n = ring.length;
    const loc = (i: number) => (graph.entity(ring[(i + n) % n]) as osmNode).loc as Vec2;
    const frame = metricFrame(loc(index - 1));
    const at = (i: number) => frame.toMetres(loc(i));
    let [from, to] = [index - 1, index];
    while (to - from < n && !isCorner(at(from - 1), at(from), at(from + 1), 10)) from--;
    while (to - from < n && !isCorner(at(to - 1), at(to), at(to + 1), 10)) to++;
    const span = Array.from({ length: to - from + 1 }, (_, i) => from + i);
    const points = span.map(at);
    return { nodes: span.map(i => ring[(i + n) % n]), points, frame, length: cumulativeLengths(points).at(-1)! };
}

/** Where `count` docks go, evenly along the wall between two distances along it, half a space in from each end */
export const dockPlaces = (from: number, to: number, count: number): number[] =>
    Array.from({ length: count }, (_, i) => from + (to - from) * (i + 0.5) / count);

export interface Docks {
    /** distances along the wall */
    places: number[];
    tags: Tags;
    /** the first dock's `ref`, counted up along the wall */
    first?: string;
    /** one node stands for this many (`capacity`) */
    capacity?: number;
}

/** An untagged node of the wall this near a dock is used for it, in metres */
const REUSE_M = 0.3;

export function actionAddDocks(graph: coreGraph, wall: Wall, { places, tags, first, capacity }: Docks): { action: Action; ids: NodeId[] } {
    const reach = cumulativeLengths(wall.points);
    const used = new Set<NodeId>();
    const docks = places.map((along, i) => {
        const ref = first && !capacity ? countUp(first, i) : first;
        const own: Tags = { amenity: 'loading_dock', ...tags, ...(ref ? { ref } : {}), ...(capacity && capacity > 1 ? { capacity: String(capacity) } : {}) };
        const k = wall.nodes.findIndex((id, j) => j > 0 && j < wall.nodes.length - 1 && !used.has(id) && Math.abs(reach[j] - along) < REUSE_M
            && !(graph.entity(id) as osmNode).hasInterestingTags());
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
