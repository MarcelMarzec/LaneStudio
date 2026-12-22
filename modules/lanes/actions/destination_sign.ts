import { actionAddEntity } from '../../actions/add_entity';
import { osmRelation, type osmWay } from '../../osm';
import type { coreGraph } from '../../core/graph';
import type { NodeId, WayId } from '../../osm';
import { isLaneRoad } from '../core/roads';
import { laneOneway } from '../model';
import { isRingWay } from '../osm/roundabout';

/*
 * The signs of a road out of a junction (plan: Destinations): which node its traffic leaves the junction at, the roads
 * that lead into it, and a `type=destination_sign` relation for a sign seen from one of them (wiki:
 * Relation:destination_sign: one `to`, any `from`, an `intersection`).
 */

/** A road into the junction, and the ways driven inside a roundabout between it and the road out */
export interface SignApproach { way: osmWay; via: WayId[] }

/** The node traffic going `direction` along a way comes onto it at */
export function signNode(way: osmWay, direction: 'forward' | 'backward'): NodeId {
    return (direction === 'forward' ? way.first() : way.last()) as NodeId;
}

const startsAt = (way: osmWay) => (laneOneway(way.tags) === 'backward' ? way.last() : way.first());
const endsAt = (way: osmWay) => (laneOneway(way.tags) === 'backward' ? way.first() : way.last());

/** Whether a way's traffic can reach a node on it */
function reaches(way: osmWay, node: string): boolean {
    if (!way.nodes.includes(node as NodeId)) return false;
    return !laneOneway(way.tags) || startsAt(way) !== node || way.isClosed();
}

/** The roads that lead onto a way at a node, first those that meet it there, then those round a roundabout it leaves */
export function signApproaches(graph: coreGraph, to: osmWay, node: NodeId): SignApproach[] {
    const at = graph.hasEntity(node);
    if (!at) return [];
    const found = new Map<string, SignApproach>();
    const parents = (id: NodeId) => (graph.parentWays(graph.entity(id)) as osmWay[]).filter(w => isLaneRoad(w));
    for (const way of parents(node)) {
        if (way.id !== to.id && !isRingWay(way) && reaches(way, node)) found.set(way.id, { way, via: [] });
    }
    // back round the ring, section by section, against its traffic
    const via: WayId[] = [];
    let ring = parents(node).find(w => isRingWay(w) && (w.isClosed() || startsAt(w) !== node));
    while (ring && !via.includes(ring.id)) {
        via.unshift(ring.id);
        const section = ring;
        for (const id of section.nodes) {
            for (const way of parents(id)) {
                if (way.id !== to.id && !isRingWay(way) && !found.has(way.id) && reaches(way, id)) found.set(way.id, { way, via: [...via] });
            }
        }
        if (section.isClosed()) break;
        const start: NodeId = startsAt(section) as NodeId;
        ring = parents(start).find(w => isRingWay(w) && w.id !== section.id && endsAt(w) === start);
    }
    return [...found.values()];
}

/** A new destination_sign relation for the road out, seen from one road in, with what it says */
export function destinationSign(to: osmWay, node: NodeId, approach: SignApproach, tags: Tags): osmRelation {
    return new osmRelation({
        tags: { type: 'destination_sign', ...tags },
        members: [
            { id: approach.way.id, type: 'way', role: 'from' },
            // (round a roundabout the ring joins the two, as `via` ways: there is no one node both meet)
            ...(approach.via.length
                ? approach.via.map(id => ({ id, type: 'way' as const, role: 'via' }))
                : [{ id: node, type: 'node' as const, role: 'intersection' }]),
            { id: to.id, type: 'way', role: 'to' }
        ]
    });
}

export const actionAddDestinationSign = (relation: osmRelation) => actionAddEntity(relation as any);

/** The destination_sign relations that lead onto a way */
export function signRelations(graph: coreGraph, to: osmWay): osmRelation[] {
    return (graph.parentRelations(to) as osmRelation[])
        .filter(r => r.tags.type === 'destination_sign' && r.members.some(m => m.role === 'to' && m.id === to.id));
}
