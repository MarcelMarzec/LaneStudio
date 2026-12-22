import { actionAddMidpoint } from '../../actions/add_midpoint';
import { actionSplit } from '../../actions/split';
import type { coreGraph } from '../../core/graph';
import type { Action } from '../../core/history';
import { osmNode } from '../../osm/node';
import type { osmWay } from '../../osm/way';
import type { NodeId, WayId } from '../../osm';
import type { Vec2 } from '../../geo/vector';
import { cumulativeLengths, metricFrame, pointAlong } from '../geometry/frame';
import { offsetFromWay } from '../geometry/way_offset';

/** A node this close to where a road is to be split is used as it is, in metres */
export const SPLIT_NEAR_M = 2;

/**
 * Splits a road level with `loc`, at a node there already when one is close, else at a new one on its line. The first
 * part keeps the way's id; the new way's is `newWayID` where given. Null at the road's ends, where there is nothing to split.
 */
export function actionSplitAt(graph: coreGraph, wayID: WayId, loc: Vec2, newWayID?: WayId): { action: Action; nodeID: NodeId } | null {
    const way = graph.entity(wayID) as osmWay;
    const frame = metricFrame((graph.entity(way.first()) as osmNode).loc as Vec2);
    const points = way.nodes.map(id => frame.toMetres((graph.entity(id) as osmNode).loc as Vec2));
    const cumulative = cumulativeLengths(points);
    const { along, total } = offsetFromWay(way, graph, loc);
    if (along < SPLIT_NEAR_M || total - along < SPLIT_NEAR_M) return null;
    // the nearest node, but for the ends
    let near = -1;
    for (let i = 1; i < way.nodes.length - 1; i++) {
        const d = Math.abs(cumulative[i] - along);
        if (d < SPLIT_NEAR_M && (near < 0 || d < Math.abs(cumulative[near] - along))) near = i;
    }
    const split = (nodeID: NodeId) => (actionSplit([nodeID], newWayID ? [newWayID] : undefined).limitWays([wayID]) as ReturnType<typeof actionSplit>)
        .keepHistoryOn('first') as Action;
    if (near > 0) return { action: split(way.nodes[near]), nodeID: way.nodes[near] };
    const after = Math.max(1, cumulative.findIndex(s => s > along));
    const node = new osmNode({});
    const add = actionAddMidpoint({ loc: frame.toLoc(pointAlong(points, along).point), edge: [way.nodes[after - 1], way.nodes[after]] }, node);
    return { action: g => split(node.id)(add(g)), nodeID: node.id };
}
