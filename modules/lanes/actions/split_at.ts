import { actionAddMidpoint } from '../../actions/add_midpoint';
import { actionSplit } from '../../actions/split';
import type { coreGraph } from '../../core/graph';
import type { Action } from '../../core/history';
import { osmNode } from '../../osm/node';
import { osmWay } from '../../osm/way';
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

/** A stretch of a road shorter than this is not split out, in metres */
export const STRETCH_MIN_M = 3;

/**
 * Splits a road at both ends of the stretch between two places on it (at one, where the other is the road's end), and
 * says which way is the stretch then; null where it is too short to split out. The whole road is its own stretch.
 */
export function actionSplitStretch(graph: coreGraph, wayID: WayId, from: Vec2, to: Vec2): { action: Action; stretchID: WayId } | null {
    const way = graph.entity(wayID) as osmWay;
    const along = (loc: Vec2) => offsetFromWay(way, graph, loc).along;
    const [a, b] = along(from) <= along(to) ? [from, to] : [to, from];
    if (along(b) - along(a) < STRETCH_MIN_M) return null;
    const steps: Action[] = [];
    let stretchID = wayID;
    let g = graph;
    const splitAt = (loc: Vec2) => {
        const next = new osmWay({}).id;
        const split = actionSplitAt(g, stretchID, loc, next);
        if (!split) return null;
        steps.push(split.action);
        g = split.action(g);
        return next;
    };
    // (the first part keeps the id: past the first split, the stretch is the new way)
    stretchID = splitAt(a) ?? stretchID;
    splitAt(b);
    return { action: start => steps.reduce((now, step) => step(now), start), stretchID };
}
