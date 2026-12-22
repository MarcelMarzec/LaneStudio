import type { coreGraph } from '../../core/graph';
import type { Action } from '../../core/history';
import type { Vec2 } from '../../geo/vector';
import { osmNode } from '../../osm/node';
import type { NodeId } from '../../osm';
import { metricFrame } from '../geometry/frame';
import { filletCorner } from '../geometry/shapes';
import { insertOnEdge } from './draw_shape';

/** A corner of the map: the node, and the nodes at the far ends of the two sides meeting there */
export interface Corner {
    node: NodeId;
    from: NodeId;
    to: NodeId;
}

/**
 * Rounds a corner into an arc touching both its sides, its middle `depth` metres in from the corner. The corner's node
 * moves to the arc's middle and keeps its id and tags, so what else meets there stays joined to it; the ways either
 * side of it (one, or two meeting there) share the arc. Returns the arc drawn, or null where there is no corner.
 */
export function actionFilletCorner(graph: coreGraph, { node, from, to }: Corner, depth: number): { action: Action; radius: number; arc: Vec2[] } | null {
    const loc = (id: NodeId) => (graph.entity(id) as osmNode).loc as Vec2;
    const frame = metricFrame(loc(node));
    const fillet = filletCorner(frame.toMetres(loc(from)), [0, 0], frame.toMetres(loc(to)), depth);
    if (!fillet) return null;
    const arc = fillet.arc.map(frame.toLoc);
    const middle = (arc.length - 1) / 2;
    const make = (locs: Vec2[]) => locs.map(at => new osmNode({ loc: at }));
    const before = make(arc.slice(fillet.fromEnd ? 1 : 0, middle));
    const after = make(arc.slice(middle + 1, fillet.toEnd ? -1 : undefined));
    return {
        radius: fillet.radius, arc,
        action: g => {
            g = g.replace((g.entity(node) as osmNode).move(arc[middle]) as osmNode);
            g = insertOnEdge(g, from, node, before);
            return insertOnEdge(g, node, to, after);
        }
    };
}
