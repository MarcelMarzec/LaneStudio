import { actionMoveNode } from '../../actions/move_node';
import type { coreGraph } from '../../core/graph';
import type { Action } from '../../core/history';
import type { Vec2 } from '../../geo/vector';
import type { osmNode } from '../../osm/node';
import type { osmWay } from '../../osm/way';
import type { EntityId, NodeId } from '../../osm';
import { arrange, type LineUp, type Spread } from '../geometry/arrange';
import { add, len, metricFrame } from '../geometry/frame';

/** The nodes of a point or way, once each */
const nodesOf = (graph: coreGraph, id: EntityId): NodeId[] => {
    const entity = graph.entity(id);
    return entity.type === 'node' ? [entity.id] : entity.type === 'way' ? [...new Set((entity as osmWay).nodes)] : [];
};

/**
 * Why features can't be lined up, or null: roads, railways and paths never are, nor is anything joined to something
 * else (a crossing on its road, a house in a terrace), which would move with it
 */
export function arrangeProblem(graph: coreGraph, ids: EntityId[]): 'few' | 'road' | 'joined' | null {
    if (ids.length < 2 || ids.some(id => id.startsWith('r'))) return 'few';
    if (ids.some(id => graph.entity(id).tags.highway && id.startsWith('w') || graph.entity(id).tags.railway && id.startsWith('w'))) return 'road';
    const joined = ids.some(id => nodesOf(graph, id).some(node => graph.parentWays(graph.entity(node) as osmNode).some(way => way.id !== id)));
    return joined ? 'joined' : null;
}

/** Each feature's outline as it is, and as it would be lined up and spread out */
export function arranged(graph: coreGraph, ids: EntityId[], lineUp: LineUp, spread: Spread): { id: EntityId; move: Vec2; line: Vec2[] }[] {
    const loc = (node: NodeId) => (graph.entity(node) as osmNode).loc as Vec2;
    const frame = metricFrame(loc(nodesOf(graph, ids[0])[0]));
    const shapes = ids.map(id => (id.startsWith('w') ? (graph.entity(id) as osmWay).nodes : nodesOf(graph, id)).map(node => frame.toMetres(loc(node))));
    return arrange(shapes, lineUp, spread).map((move, i) => ({ id: ids[i], move, line: shapes[i].map(p => frame.toLoc(add(p, move))) }));
}

/** Moves features to line up and be evenly spread; null where nothing would move */
export function actionArrange(graph: coreGraph, ids: EntityId[], lineUp: LineUp, spread: Spread): Action | null {
    const moves = arranged(graph, ids, lineUp, spread).filter(({ move }) => len(move) > 0.005);
    if (!moves.length) return null;
    return g => {
        for (const { id, move } of moves) {
            for (const node of nodesOf(g, id)) {
                const loc = (g.entity(node) as osmNode).loc as Vec2;
                const frame = metricFrame(loc);
                g = actionMoveNode(node, frame.toLoc(move))(g);
            }
        }
        return g;
    };
}
