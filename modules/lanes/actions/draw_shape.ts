import { actionAddMidpoint, type Edge } from '../../actions/add_midpoint';
import type { coreGraph } from '../../core/graph';
import type { Action } from '../../core/history';
import type { Vec2 } from '../../geo/vector';
import { osmNode } from '../../osm/node';
import { osmWay } from '../../osm/way';
import type { NodeId, WayId } from '../../osm';

/** A node of a shape: a new one at `loc`, a node there already, or a new one on another way's edge, joined to it */
export interface ShapePoint {
    loc: Vec2;
    node?: NodeId;
    edge?: Edge;
}

/** Puts nodes, in order from `a` to `b`, on the edge between two neighbouring nodes of every way that has it */
export function insertOnEdge(graph: coreGraph, a: NodeId, b: NodeId, nodes: osmNode[]): coreGraph {
    for (const node of nodes) graph = graph.replace(node);
    for (const parent of graph.parentWays(graph.entity(a) as osmNode)) {
        const ids: NodeId[] = [];
        parent.nodes.forEach((id, i) => {
            const before = parent.nodes[i - 1];
            if (before === a && id === b) ids.push(...nodes.map(n => n.id));
            else if (before === b && id === a) ids.push(...nodes.map(n => n.id).reverse());
            ids.push(id);
        });
        if (ids.length > parent.nodes.length) graph = graph.replace(parent.update({ nodes: ids }) as osmWay);
    }
    return graph;
}

/** Draws a way through points; returns the action and the new way's id, to select it */
export function actionDrawShape(points: ShapePoint[], closed: boolean, tags: Tags = {}): { action: Action; wayID: WayId } {
    const nodes = points.map(p => (p.node ? null : new osmNode({ loc: p.loc })));
    const ids = points.map((p, i) => p.node ?? nodes[i]!.id);
    const way = new osmWay({ tags, nodes: closed ? [...ids, ids[0]] : ids });
    return {
        wayID: way.id,
        action: graph => {
            points.forEach((p, i) => {
                const node = nodes[i];
                if (node) graph = p.edge ? actionAddMidpoint({ loc: p.loc, edge: p.edge }, node)(graph) : graph.replace(node);
            });
            return graph.replace(way);
        }
    };
}
