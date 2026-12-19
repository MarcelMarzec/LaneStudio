import { actionChangeTags } from '../../actions/change_tags';
import { actionReverse } from '../../actions/reverse';
import type { coreGraph } from '../../core/graph';
import type { Action } from '../../core/history';
import type { Vec2 } from '../../geo/vector';
import type { NodeId } from '../../osm';
import { osmNode } from '../../osm/node';
import { osmRelation } from '../../osm/relation';
import type { osmWay } from '../../osm/way';
import { metricFrame, sub } from '../geometry/frame';
import type { SignRule, SignWrites } from '../model/sign_rules';
import { signWrites } from '../model/sign_rules';

const points = ['N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE', 'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW'];

/** A `direction=*` value as a compass bearing in degrees (a number, or N, NNE…), or undefined */
export function bearingOf(value: string | undefined): number | undefined {
    const v = (value ?? '').trim().toUpperCase();
    if (/^\d+(\.\d+)?$/.test(v)) return parseFloat(v) % 360;
    const at = points.indexOf(v);
    return at >= 0 ? at * 22.5 : undefined;
}

const bearing = (d: Vec2) => (Math.atan2(d[0], d[1]) * 180 / Math.PI + 360) % 360;
const turnOf = (a: number, b: number) => ((b - a + 540) % 360) - 180;

/** The road a sign stands by: the nearest of `ways` to it, how far, and the segment there (metres, from `loc`) */
export function signRoad(node: osmNode, ways: osmWay[], graph: coreGraph): { way: osmWay; distance: number; along: number } | null {
    const frame = metricFrame(node.loc as Vec2);
    let best: { way: osmWay; distance: number; along: number } | null = null;
    for (const way of ways) {
        const at = way.nodes.map(id => frame.toMetres((graph.entity(id) as osmNode).loc as Vec2));
        for (let i = 0; i + 1 < at.length; i++) {
            const [a, b] = [at[i], at[i + 1]];
            const d = sub(b, a);
            const l2 = d[0] * d[0] + d[1] * d[1];
            const k = l2 ? Math.max(0, Math.min(1, -(a[0] * d[0] + a[1] * d[1]) / l2)) : 0;
            const distance = Math.hypot(a[0] + d[0] * k, a[1] + d[1] * k);
            if (!best || distance < best.distance) best = { way, distance, along: bearing(d) };
        }
    }
    return best;
}

/**
 * Whether the traffic a sign faces travels along its road's way: the sign faces `direction=*` (a bearing, or
 * forward/backward on a sign on the way), so its traffic travels the opposite bearing. Undefined when it isn't tagged.
 */
export function signTravel(node: osmNode, wayBearing: number): boolean | undefined {
    const raw = node.tags.direction ?? node.tags['traffic_sign:direction'];
    if (raw === 'forward') return true;
    if (raw === 'backward') return false;
    const facing = bearingOf(raw);
    if (facing === undefined) return undefined;
    return Math.abs(turnOf(wayBearing, (facing + 180) % 360)) < 90;
}

/** The roads at a junction node other than `from`, each with the bearing it leaves the node on */
function exits(graph: coreGraph, via: NodeId, from: osmWay | null): { way: osmWay; bearing: number }[] {
    const node = graph.entity(via) as osmNode;
    const frame = metricFrame(node.loc as Vec2);
    const out: { way: osmWay; bearing: number }[] = [];
    for (const way of graph.parentWays(node) as osmWay[]) {
        if (!way.tags.highway || way === from) continue;
        const i = way.nodes.indexOf(via);
        for (const j of [i + 1, i - 1]) {
            if (j < 0 || j >= way.nodes.length) continue;
            if (way.tags.oneway === 'yes' && j < i) continue;
            out.push({ way, bearing: bearing(frame.toMetres((graph.entity(way.nodes[j]) as osmNode).loc as Vec2)) });
        }
    }
    return out;
}

/**
 * The turn a restriction sign bans, from `way` (travelled `forward` or not) through the junction at its end: the road
 * leaving furthest to the right (no_right_turn) or left (no_left_turn), or the road itself (no_u_turn)
 */
export function bannedTurn(way: osmWay, forward: boolean, restriction: string, graph: coreGraph): { via: NodeId; to: osmWay } | null {
    const via = forward ? way.last() : way.first();
    if (restriction === 'no_u_turn') return { via, to: way };
    const before = way.nodes[forward ? way.nodes.length - 2 : 1];
    const frame = metricFrame((graph.entity(via) as osmNode).loc as Vec2);
    const arriving = bearing(sub([0, 0], frame.toMetres((graph.entity(before) as osmNode).loc as Vec2)));
    const right = restriction === 'no_right_turn';
    let best: { way: osmWay; turn: number } | null = null;
    for (const exit of exits(graph, via, way)) {
        const turn = turnOf(arriving, exit.bearing) * (right ? 1 : -1);
        if (turn < 20 || turn > 170) continue;
        if (!best || turn > best.turn) best = { way: exit.way, turn };
    }
    return best ? { via, to: best.way } : null;
}

/**
 * Writes what a sign means (its row of the region's sign table) for the road it stands by: tags on the road (reversed
 * first when it becomes one-way against its drawing), a type=restriction relation for a turn ban, or a feature of its
 * own beside the sign. Null when the sign needs a number, a way it faces or a junction it doesn't have.
 */
export function actionApplySign(sign: osmNode, way: osmWay, forward: boolean | undefined, rule: SignRule, value: string, graph: coreGraph): { action: Action; writes: SignWrites } | null {
    const writes = signWrites(rule, value, forward);
    if (!writes) return null;
    let turn: { via: NodeId; to: osmWay } | null = null;
    if (Object.keys(writes.relation).length) {
        turn = bannedTurn(way, forward !== false, writes.relation.restriction ?? '', graph);
        if (!turn) return null;
    }
    const action: Action = (g: coreGraph) => {
        if (Object.keys(writes.way).length) {
            if (writes.reverse) g = actionReverse(way.id)(g);
            const now = g.entity(way.id) as osmWay;
            g = actionChangeTags(way.id, { ...now.tags, ...writes.way })(g);
        }
        if (turn) {
            g = g.replace(new osmRelation({
                tags: writes.relation,
                members: [
                    { id: way.id, type: 'way', role: 'from' },
                    { id: turn.via, type: 'node', role: 'via' },
                    { id: turn.to.id, type: 'way', role: 'to' }
                ]
            }));
        }
        if (Object.keys(writes.node).length) {
            // a few metres from the sign, so the two points don't sit on each other
            const frame = metricFrame(sign.loc as Vec2);
            g = g.replace(new osmNode({ loc: frame.toLoc([0, -3]), tags: writes.node }));
        }
        return g;
    };
    return { action, writes };
}
