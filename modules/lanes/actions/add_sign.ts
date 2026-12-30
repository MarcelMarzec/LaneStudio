import type { coreGraph } from '../../core/graph';
import type { Action } from '../../core/history';
import type { Vec2 } from '../../geo/vector';
import type { NodeId } from '../../osm';
import { osmNode } from '../../osm/node';
import { osmRelation } from '../../osm/relation';
import type { osmWay } from '../../osm/way';
import { laneDriveSide } from '../core/drive_side';
import { add, metricFrame, pointAlong, rightNormal, scale } from '../geometry/frame';
import { laneLayout } from '../geometry/layout';
import { offsetFromWay } from '../geometry/way_offset';
import { laneOneway } from '../model';
import { needsNumber, restricts, type SignRule } from '../model/sign_rules';
import { signTags, type SignChoice } from '../model/signs';
import { actionApplySign, signRoad } from './apply_sign';

/**
 * Puts a sign, message sign or camera beside a road, level with `loc`: on the near side of the traffic
 * travelling `direction` (the left in left-hand traffic), just beyond the kerb and any pavement, and
 * facing that traffic (`direction=*` is the bearing the sign faces).
 */
export function actionAddSign(wayID: osmWay['id'], loc: Vec2, travel: 'forward' | 'backward', choice: SignChoice, graph: coreGraph, tags?: Tags): { action: Action; nodeID: NodeId } {
    const way = graph.entity(wayID) as osmWay;
    const frame = metricFrame(loc);
    const points = way.nodes.map(id => frame.toMetres((graph.entity(id) as osmNode).loc));
    const { along, total } = offsetFromWay(way, graph, loc);
    const at = pointAlong(points, along);
    const layout = laneLayout(way, graph);
    const shift = layout.shiftStart + (layout.shiftEnd - layout.shiftStart) * (total ? along / total : 0);

    // the near side of that traffic, in the way's frame
    const leftHand = laneDriveSide(way, graph) === 'left';
    const wayLeft = leftHand === (travel === 'forward');
    const side = wayLeft ? 'left' : 'right';
    const verge = layout.roadside[side].reduce((sum, strip) => sum + strip.width, 0);
    const edge = (wayLeft ? layout.edges[0] : layout.edges[layout.edges.length - 1]) + shift;
    const across = edge + (wayLeft ? -1 : 1) * (verge + 0.8);
    const position = frame.toLoc(add(at.point, scale(rightNormal(at.direction), across)));

    // facing the traffic: against its direction of travel
    const heading = travel === 'forward' ? at.direction : scale(at.direction, -1);
    const facing = Math.round(((Math.atan2(-heading[0], -heading[1]) * 180 / Math.PI) + 360) % 360);

    // a surveillance camera's bearing is camera:direction (the key iD's preset edits)
    const directionKey = choice === 'camera:red_light' ? 'camera:direction' : 'direction';
    const node = new osmNode({ loc: position, tags: { ...(tags ?? signTags(choice, way.tags.maxspeed)), [directionKey]: String(facing) } });
    if (choice !== 'camera:red_light') {
        return { action: (g: coreGraph) => g.replace(node), nodeID: node.id };
    }
    // a red light camera belongs to an enforcement relation, as its device
    const relation = new osmRelation({
        tags: { type: 'enforcement', enforcement: 'traffic_signals' },
        members: [{ id: node.id, type: 'node', role: 'device' }]
    });
    return { action: (g: coreGraph) => g.replace(node).replace(relation), nodeID: node.id };
}

/** Where a sign's restriction is written: on the road from the sign on, on the whole of its way, or nowhere */
export type SignWritesTo = 'from' | 'whole' | 'none';

/** What placing a sign did, beside the edit that does it */
export interface PlacedSign {
    action: Action;
    nodeID: NodeId;
    /** the tags written for the road; empty when the sign says nothing new for it */
    road: Tags;
    /** the turn restriction added */
    relation: Tags;
    /** the restriction couldn't be put on the road: there is no junction ahead for the turn it bans */
    noJunction: boolean;
}

/**
 * Places a sign beside a road and writes what it restricts there, in one edit: a 7.5 t weight limit sign adds
 * `maxweightrating=7.5` from the sign on, a No right turn sign a turn restriction at the junction ahead. `value` is the number
 * on the sign.
 */
export function actionPlaceSign(wayID: osmWay['id'], loc: Vec2, travel: 'forward' | 'backward', choice: SignChoice, graph: coreGraph, options: {
    tags: Tags;
    rule?: SignRule;
    value: string;
    to: SignWritesTo;
}): PlacedSign {
    const { rule, value, to } = options;
    const way = graph.entity(wayID) as osmWay;
    // (No entry on a one-way road faces the traffic that would drive in against it)
    if (rule?.tags.some(([key, v]) => key === 'oneway' && v === '-1') && laneOneway(way.tags)) travel = laneOneway(way.tags) === 'forward' ? 'backward' : 'forward';
    const { action, nodeID } = actionAddSign(wayID, loc, travel, choice, graph, options.tags);
    const only = { action, nodeID, road: {}, relation: {}, noJunction: false };
    if (!rule || to === 'none' || !restricts(rule) || (needsNumber(rule) && !value)) return only;

    const placed = action(graph);
    const sign = placed.entity(nodeID) as osmNode;
    const forward = travel === 'forward';
    const whole = actionApplySign(sign, way, forward, rule, value, placed);
    if (!whole) return { ...only, noJunction: true };
    const { writes } = whole;
    if (!Object.keys(writes.relation).length && !writes.reverse && Object.entries(writes.way).every(([key, v]) => way.tags[key] === v)) return only;
    // (a turn banned at the junction ahead already, by a relation from this road)
    if (Object.keys(writes.relation).length && graph.parentRelations(way).some(r => r.tags.type === 'restriction' && r.tags.restriction === writes.relation.restriction &&
        r.members.some(m => m.id === way.id && m.role === 'from') && r.members.some(m => m.role === 'via' && m.id === (forward ? way.last() : way.first())))) return only;
    const from = to === 'from' ? actionApplySign(sign, way, forward, rule, value, placed, signRoad(sign, [way], placed) ?? undefined) : null;
    const write = (from ?? whole).action;
    return { ...only, action: g => write(action(g)), road: writes.way, relation: writes.relation };
}
