import { actionAddMidpoint } from '../../actions/add_midpoint';
import type { coreGraph } from '../../core/graph';
import type { Action } from '../../core/history';
import type { Vec2 } from '../../geo/vector';
import { osmNode } from '../../osm/node';
import type { osmWay } from '../../osm/way';
import type { NodeId, WayId } from '../../osm';
import { len, metricFrame, sub } from '../geometry/frame';
import { segmentsCross } from '../geometry/shapes';

/** A node this near a crossing is used for it rather than a new one, in metres */
const NEAR_M = 0.5;

/** Whether two ways are on the level with each other: neither on a bridge or in a tunnel, both on the same layer */
export function sameLevel(a: Tags, b: Tags): boolean {
    const over = (tags: Tags) => ['bridge', 'tunnel'].some(key => tags[key] !== undefined && tags[key] !== 'no');
    return !over(a) && !over(b) && (Number(a.layer) || 0) === (Number(b.layer) || 0);
}

/** the first place two ways cross with no node of both there, and what makes one */
function firstCrossing(graph: coreGraph, a: osmWay, b: osmWay): Action | null {
    const loc = (id: NodeId) => (graph.entity(id) as osmNode).loc as Vec2;
    const frame = metricFrame(loc(a.nodes[0]));
    const [pa, pb] = [a, b].map(way => way.nodes.map(id => frame.toMetres(loc(id))));
    for (let i = 1; i < pa.length; i++) {
        for (let j = 1; j < pb.length; j++) {
            const [ea, eb] = [[a.nodes[i - 1], a.nodes[i]], [b.nodes[j - 1], b.nodes[j]]] as [NodeId, NodeId][];
            // (edges that share a node meet there already)
            if (ea.some(id => eb.includes(id))) continue;
            const at = segmentsCross(pa[i - 1], pa[i], pb[j - 1], pb[j]);
            if (!at) continue;
            // a node of one of them just there joins the other way
            const near = (ids: NodeId[]) => ids.find(id => len(sub(frame.toMetres(loc(id)), at)) < NEAR_M);
            const [na, nb] = [near(ea), near(eb)];
            if (na && nb) continue;
            const node = na || nb ? graph.entity((na ?? nb)!) as osmNode : new osmNode({});
            const spot = na || nb ? node.loc as Vec2 : frame.toLoc(at);
            return g => {
                if (!na) g = actionAddMidpoint({ loc: spot, edge: ea }, node)(g);
                return nb ? g : actionAddMidpoint({ loc: spot, edge: eb }, node)(g);
            };
        }
    }
    return null;
}

/**
 * Adds a node of both wherever two of the ways cross without one, leaving bridges, tunnels and ways on other layers
 * alone. Returns the action and how many junctions it makes; null where there is none to make.
 */
export function actionCreateJunctions(graph: coreGraph, ids: WayId[]): { action: Action; count: number } | null {
    const steps: Action[] = [];
    let g = graph;
    for (let i = 0; i < ids.length; i++) {
        for (let j = i + 1; j < ids.length; j++) {
            for (;;) {
                const [a, b] = [g.entity(ids[i]) as osmWay, g.entity(ids[j]) as osmWay];
                const step = sameLevel(a.tags, b.tags) ? firstCrossing(g, a, b) : null;
                if (!step || steps.length > 500) break;
                steps.push(step);
                g = step(g);
            }
        }
    }
    return steps.length ? { action: start => steps.reduce((now, step) => step(now), start), count: steps.length } : null;
}
