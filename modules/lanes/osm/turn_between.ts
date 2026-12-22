import type { coreGraph } from '../../core/graph';
import type { Vec2 } from '../../geo/vector';
import type { NodeId } from '../../osm';
import type { osmNode } from '../../osm/node';
import type { RelationMember } from '../../osm/relation';
import type { osmWay } from '../../osm/way';
import { metricFrame, sub } from '../geometry/frame';

/** The turn from one road to another as a restriction names it: `left_turn`, `right_turn`, `u_turn` or `straight_on` */
export function turnBetween(graph: coreGraph, members: readonly RelationMember[]): string {
    const turn = turnAngle(graph, members);
    if (turn === null) return 'straight_on';
    if (Math.abs(turn) > 165) return 'u_turn';
    return Math.abs(turn) < 30 ? 'straight_on' : turn > 0 ? 'right_turn' : 'left_turn';
}

/** How far the turn is, in degrees, to the right (180 back the way it came); null where the roads and the via don't say */
export function turnAngle(graph: coreGraph, members: readonly RelationMember[]): number | null {
    const way = (role: string) => {
        const member = members.find(m => m.role === role);
        return member && graph.hasEntity(member.id) as osmWay | undefined;
    };
    const [from, to] = [way('from'), way('to')];
    const vias = members.filter(m => m.role === 'via');
    if (!from || !to || !vias.length) return null;
    if (from === to) return 180;
    const between = new Set(vias.flatMap(m => (m.type === 'node' ? [m.id as NodeId] : (graph.entity(m.id) as osmWay).nodes)));
    const loc = (id: NodeId) => (graph.entity(id) as osmNode).loc as Vec2;
    /** the bearing leaving the junction along a road, or (arriving) reaching it */
    const bearing = (road: osmWay, arriving: boolean) => {
        const at = road.nodes.findIndex(node => between.has(node));
        if (at < 0) return 0;
        const next = road.nodes[at === 0 ? 1 : at - 1];
        const [x, y] = sub(metricFrame(loc(road.nodes[at])).toMetres(loc(next)), [0, 0]);
        return Math.atan2(arriving ? -x : x, arriving ? -y : y) * 180 / Math.PI;
    };
    return ((bearing(to, false) - bearing(from, true)) % 360 + 540) % 360 - 180;
}
