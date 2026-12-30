import type { coreGraph } from '../../core/graph';
import type { Vec2 } from '../../geo/vector';
import type { NodeId, WayId } from '../../osm';
import type { osmNode } from '../../osm/node';
import type { osmWay } from '../../osm/way';
import { isLaneRoad } from '../core/roads';

/** A junction reached along a road: the way it was reached on, and whether that was driven the way it is drawn */
export interface RoadStep {
    node: NodeId;
    way: WayId;
    forward: boolean;
}

const roadsAt = (graph: coreGraph, node: NodeId) => (graph.parentWays(graph.entity(node)) as osmWay[]).filter(way => isLaneRoad(way));

/** A node where roads meet: three or more of their ends or stretches do */
export function isRoadJunction(graph: coreGraph, node: NodeId): boolean {
    return roadsAt(graph, node).reduce((n, way) => n + way.nodes.reduce((k, id, i) => (id !== node ? k
        : k + (i > 0 ? 1 : 0) + (i < way.nodes.length - 1 ? 1 : 0)), 0), 0) > 2;
}

/** The roads that meet at a junction, by name (or number), each once */
export const junctionRoads = (graph: coreGraph, node: NodeId): string[] =>
    [...new Set(roadsAt(graph, node).map(way => way.tags.name ?? way.tags.ref).filter((name): name is string => !!name))];

/** The way that carries a road on past a node it ends at: the straightest of its own name, else the straightest within 60° */
function onward(graph: coreGraph, from: osmWay, before: NodeId, node: NodeId): { way: osmWay; at: number; forward: boolean } | null {
    const loc = (id: NodeId) => (graph.entity(id) as osmNode).loc as Vec2;
    const [x, y] = loc(node);
    const squash = Math.cos(y * Math.PI / 180);
    const heading = (id: NodeId) => Math.atan2(loc(id)[1] - y, (loc(id)[0] - x) * squash);
    const straight = heading(before) + Math.PI;
    const name = from.tags.name ?? from.tags.ref;
    const found = roadsAt(graph, node).flatMap(way => way.nodes.flatMap((id, at) => (id !== node ? [] : [true, false].flatMap(forward => {
        const next = way.nodes[at + (forward ? 1 : -1)];
        if (!next || (way.id === from.id && next === before)) return [];
        const turn = Math.abs(((heading(next) - straight) % (2 * Math.PI) + 3 * Math.PI) % (2 * Math.PI) - Math.PI);
        const same = !!name && (way.tags.name ?? way.tags.ref) === name;
        // (a one-way road is followed the wrong way only where it is the same road)
        return turn < (same ? 2 : Math.PI / 3) ? [{ way, at, forward, score: turn + (same ? 0 : 10) }] : [];
    }))));
    return found.sort((a, b) => a.score - b.score)[0] ?? null;
}

/**
 * The next junction along a road, from a node on it (or from the start of the way, the end when going back along it):
 * straight on where the road's way ends. Null where the road ends, or leaves what is loaded, before another
 */
export function nextJunction(graph: coreGraph, wayID: WayId, forward: boolean, from?: NodeId): RoadStep | null {
    let way = graph.entity(wayID) as osmWay;
    let at = from ? way.nodes.indexOf(from) : forward ? 0 : way.nodes.length - 1;
    if (at < 0) return null;
    for (let steps = 0; steps < 2000; steps++) {
        const next = at + (forward ? 1 : -1);
        if (next < 0 || next >= way.nodes.length) {
            const before = way.nodes[at + (forward ? -1 : 1)];
            const on = before && onward(graph, way, before, way.nodes[at]);
            if (!on) return null;
            ({ way, at, forward } = on);
            continue;
        }
        at = next;
        const node = way.nodes[at];
        if (node === from) return null;
        if (isRoadJunction(graph, node)) return { node, way: way.id, forward };
    }
    return null;
}
