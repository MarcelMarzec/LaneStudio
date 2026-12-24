import type { coreGraph } from '../../core/graph';
import type { NodeId, WayId } from '../../osm';
import type { osmRelation } from '../../osm/relation';
import type { osmWay } from '../../osm/way';
import { laneDriveSide } from '../core/drive_side';
import {
    connectivityRef, connectivitySyntaxProblems, parseConnectivity, parseLanes, type ConnectivitySyntaxProblem, type LaneDirection
} from '../model';

/*
 * type=connectivity relations (wiki: Relation:connectivity) as the page reads them: their members, the lanes of their
 * roads, and what is wrong with them. How lanes lead at a junction is the engine's to say (engine/crates/lane_engine/src/
 * movements.rs and leads.rs).
 */

/** The direction lanes travel towards a junction node (`approach`) or away from it, if any */
export function laneDirectionAt(way: osmWay, nodeID: NodeId, approach: boolean): LaneDirection | null {
    const atEnd = way.last() === nodeID;
    const atStart = way.first() === nodeID;
    if (!atEnd && !atStart) return null;
    // arriving at the last node, or leaving the first node, is travelling forward
    return (approach ? atEnd : atStart) ? 'forward' : 'backward';
}

/** A type=connectivity relation's members, read as the wiki defines them */
export interface ResolvedConnectivity {
    relation: osmRelation;
    from: osmWay;
    to: osmWay;
    /** where the from road arrives (its end at the via node, or at the via ways) and where the to road leaves */
    fromNode: NodeId;
    toNode: NodeId;
    fromDirection: Exclude<LaneDirection, 'both_ways'>;
    toDirection: Exclude<LaneDirection, 'both_ways'>;
    viaWays: WayId[];
}

/** What is wrong with a connectivity relation */
export type ConnectivityProblem = ConnectivitySyntaxProblem
    /** not exactly one from way and one to way, and one via node or via ways */
    | 'members'
    /** the from and to roads do not end at the via node (or at an end of the via ways) */
    | 'not_joined'
    /** a lane number beyond the lanes of the from road, or of the to road, in the direction travelled */
    | 'from_lane' | 'to_lane';

/** The members of a connectivity relation, or why they cannot be read */
export function resolveConnectivity(graph: coreGraph, relation: osmRelation): ResolvedConnectivity | { problem: 'members' | 'not_joined' } {
    const froms = relation.members.filter(m => m.role === 'from');
    const tos = relation.members.filter(m => m.role === 'to');
    const vias = relation.members.filter(m => m.role === 'via');
    if (froms.length !== 1 || tos.length !== 1 || froms[0].type !== 'way' || tos[0].type !== 'way' || !vias.length) return { problem: 'members' };
    const viaNodes = vias.filter(m => m.type === 'node');
    if (viaNodes.length > 1 || (viaNodes.length && vias.length > 1) || vias.some(m => m.type === 'relation')) return { problem: 'members' };
    const from = graph.hasEntity(froms[0].id as WayId) as osmWay | undefined;
    const to = graph.hasEntity(tos[0].id as WayId) as osmWay | undefined;
    if (!from || !to) return { problem: 'members' };

    const ends = (way: osmWay) => [way.first(), way.last()];
    let fromNode: NodeId | undefined;
    let toNode: NodeId | undefined;
    const viaWays: WayId[] = [];
    if (viaNodes.length) {
        fromNode = viaNodes[0].id as NodeId;
        toNode = fromNode;
    } else {
        const ways = vias.map(m => graph.hasEntity(m.id as WayId) as osmWay | undefined);
        if (ways.some(w => !w)) return { problem: 'members' };
        const viaEnds = new Set((ways as osmWay[]).flatMap(ends));
        viaWays.push(...(ways as osmWay[]).map(w => w.id));
        fromNode = ends(from).find(id => viaEnds.has(id));
        toNode = ends(to).find(id => viaEnds.has(id) && id !== fromNode);
    }
    if (!fromNode || !toNode) return { problem: 'not_joined' };
    const fromDirection = laneDirectionAt(from, fromNode, true);
    const toDirection = laneDirectionAt(to, toNode, false);
    if (!fromDirection || !toDirection || fromDirection === 'both_ways' || toDirection === 'both_ways') return { problem: 'not_joined' };
    return { relation, from, to, fromNode, toNode, fromDirection, toDirection, viaWays };
}

/** The lanes of a road, by direction */
export const lanesOf = (way: osmWay, graph: coreGraph) => parseLanes(way.tags, { driveSide: laneDriveSide(way, graph) }).lanes;

/** What is wrong with a connectivity relation: its members, its tag's syntax, and lanes its roads do not have */
export function connectivityProblems(graph: coreGraph, relation: osmRelation): ConnectivityProblem[] {
    const problems: ConnectivityProblem[] = [...connectivitySyntaxProblems(relation.tags.connectivity)];
    const r = resolveConnectivity(graph, relation);
    if ('problem' in r) return [r.problem, ...problems];
    const fromLanes = lanesOf(r.from, graph);
    const toLanes = lanesOf(r.to, graph);
    const beyond = (lanes: typeof fromLanes, lane: string, direction: 'forward' | 'backward') => {
        const ref = connectivityRef(lane, direction);
        return !!ref && ref.index >= lanes[ref.direction].length;
    };
    const groups = parseConnectivity(relation.tags.connectivity ?? '');
    if (groups.some(g => beyond(fromLanes, g.from, r.fromDirection))) problems.push('from_lane');
    if (groups.some(g => g.to.some(c => beyond(toLanes, c.to, r.toDirection)))) problems.push('to_lane');
    return problems;
}
