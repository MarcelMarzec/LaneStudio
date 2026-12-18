import { actionAddEntity } from '../../actions/add_entity';
import { actionChangeTags } from '../../actions/change_tags';
import { actionDeleteRelation } from '../../actions/delete_relation';
import { actionSplit } from '../../actions/split';
import type { coreGraph } from '../../core/graph';
import type { Action } from '../../core/history';
import type { NodeId, RelationId, WayId } from '../../osm';
import { osmRelation } from '../../osm/relation';
import type { osmWay } from '../../osm/way';
import type { ConnectPlan } from '../engine/protocol';
import { setLaneValue } from '../model';
import { actionChangeLanes } from './change_lanes';

/**
 * Splits a way running on through `nodeID` there, keeping the half that runs on to `nextID`; the way that ends at the
 * node (a relation's from and to ways end at its via, as the wiki's Relation:connectivity draws them)
 */
function endAt(graph: coreGraph, wayID: WayId, nodeID: NodeId, nextID: NodeId): { graph: coreGraph; wayID: WayId } {
    const way = graph.entity(wayID) as osmWay;
    if (way.first() === nodeID || way.last() === nodeID || !way.nodes.includes(nodeID)) return { graph, wayID };
    const split = actionSplit([nodeID]).limitWays([wayID]);
    if (split.disabled?.(graph)) return { graph, wayID };
    const next = split(graph);
    const halves = [wayID, ...(split.getCreatedWayIDs?.() ?? [])].map(id => next.entity(id) as osmWay);
    const half = halves.find(w => w.nodes.includes(nextID) && (w.first() === nodeID || w.last() === nodeID)) ?? halves[0];
    return { graph: next, wayID: half.id };
}

/**
 * Writes what the engine worked out a drop should (`laneEngineConnectPlan`), as one action, so one undo takes it back:
 * the approach's arrows (`turn:lanes`, through the lane model, so its key and direction are written as the road's other
 * lane keys are), or a `type=connectivity` relation from the approach's way through the junction's node (or the ways
 * inside it) to the exit's way, or a change to the relation there is (deleting it when no lane is left in its value).
 * Taking a connection away (`laneEngineDisconnectPlan`) writes the same way, and so does banning a turn or allowing it
 * again (`laneEngineRestrictPlan`: a `type=restriction` relation added or deleted). Null when there is nothing to write.
 */
export function actionConnectPlan(plan: ConnectPlan): Action | null {
    if (plan.kind === 'arrows') {
        return actionChangeLanes(`w${plan.way}`, model => plan.arrows.reduce(
            (m, arrows, index) => setLaneValue(m, { direction: plan.direction, index }, 'turn:lanes', arrows.join(';')), model));
    }
    if (plan.kind !== 'connectivity' && plan.kind !== 'restriction') return null;
    const key = plan.kind === 'connectivity' ? 'connectivity' : 'restriction';
    return function(graph) {
        if (plan.relation !== undefined) {
            const relation = graph.entity(`r${plan.relation}` as RelationId);
            // (a relation left with no lanes says nothing, and a turn allowed again needs no restriction: it goes)
            if (!plan.value) return actionDeleteRelation(relation.id)(graph);
            return actionChangeTags(relation.id, { ...relation.tags, [key]: plan.value })(graph);
        }
        const [[fromNode, fromNext], [toNode, toNext]] = plan.ends;
        const from = endAt(graph, `w${plan.from}`, `n${fromNode}`, `n${fromNext}`);
        // (a U-turn goes from and to the same half)
        const uTurn = plan.from === plan.to && fromNode === toNode && fromNext === toNext;
        const to = uTurn ? from : endAt(from.graph, `w${plan.to}`, `n${toNode}`, `n${toNext}`);
        const via = plan.viaNode !== undefined
            ? [{ id: `n${plan.viaNode}` as NodeId, type: 'node' as const, role: 'via' }]
            : plan.viaWays.map(id => ({ id: `w${id}` as WayId, type: 'way' as const, role: 'via' }));
        const relation = new osmRelation({
            tags: { type: key, [key]: plan.value },
            members: [{ id: from.wayID, type: 'way', role: 'from' }, ...via, { id: to.wayID, type: 'way', role: 'to' }]
        });
        return actionAddEntity(relation)(to.graph);
    };
}
