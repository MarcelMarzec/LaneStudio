import { actionCopyEntities } from '../../actions/copy_entities';
import type { coreGraph } from '../../core/graph';
import type { Action } from '../../core/history';
import type { Vec2 } from '../../geo/vector';
import type { osmNode } from '../../osm/node';
import type { osmWay } from '../../osm/way';
import type { EntityId, NodeId, OsmEntity } from '../../osm';
import { countUp } from '../geometry/bays';
import { add, len, metricFrame, scale, sub } from '../geometry/frame';
import { nearestOnSegment } from '../geometry/shapes';
import { insertOnEdge } from './draw_shape';

export interface CopyRow {
    count: number;
    /** from one copy to the next, in metres (east, north) */
    step: Vec2;
    /** `name`, `ref` and `addr:housenumber` count up from copy to copy */
    countUp?: boolean;
}

/** Copies touching the last share its corners; a copy this near the line its original is on is put on it, in metres */
const SHARED_M = 0.05;
const ON_LINE_M = 0.3;

/** The keys copies count up in, where they end in a number; else copies have no `ref` or house number of their own */
export const countedKeys = ['name', 'ref', 'addr:housenumber'] as const;

/**
 * Copies features along a line, tags and all, but for what is one feature's own (`wikidata`, survey dates, and numbers
 * that aren't counted up). Copies that touch share nodes. A point on a wall or a kerb is copied along it, onto the same
 * line.
 */
export function actionDuplicateRow(graph: coreGraph, ids: EntityId[], { count, step, countUp: counting }: CopyRow): { action: Action; ids: EntityId[] } {
    const top = new Set<string>(ids);
    const rows = Array.from({ length: count }, () => actionCopyEntities(ids, graph));
    const made: EntityId[] = [];
    const action: Action = g => {
        made.length = 0;
        // the last copy's outline corners, for the next to share
        let last: { at: Vec2; id: NodeId }[] = [];
        let frame: ReturnType<typeof metricFrame> | null = null;
        const corner = (node: osmNode) => ({ at: frame!.toMetres(node.loc as Vec2), id: node.id });
        rows.forEach((copy, i) => {
            g = copy(g);
            const pairs = Object.entries(copy.copies()) as [EntityId, OsmEntity][];
            const nodes = pairs.filter(([, e]) => e.type === 'node');
            frame ??= metricFrame((graph.entity(nodes[0][0]) as osmNode).loc as Vec2);
            if (!i) last = nodes.map(([id]) => corner(graph.entity(id) as osmNode));
            for (const [from, entity] of pairs) {
                if (!top.has(from)) continue;
                const tags = { ...entity.tags };
                for (const key of Object.keys(tags)) if (/^(wikidata|wikipedia|check_date|survey:date)(:|$)/.test(key)) delete tags[key];
                for (const key of countedKeys) {
                    const next = counting && tags[key] ? countUp(tags[key]!, i + 1) : null;
                    if (next) tags[key] = next;
                    // (a number is one feature's alone; a name can be all of theirs)
                    else if (key !== 'name') delete tags[key];
                }
                g = g.replace(g.entity(entity.id).update({ tags }));
                made.push(entity.id);
            }
            const now: typeof last = [];
            for (const [from, entity] of nodes) {
                const original = graph.entity(from) as osmNode;
                const at = add(frame.toMetres(original.loc as Vec2), scale(step, i + 1));
                const moved = (g.entity(entity.id) as osmNode).move(frame.toLoc(at)) as osmNode;
                g = g.replace(moved);
                const parents = g.parentWays(moved);
                const shared = !top.has(from) && !moved.hasInterestingTags() && last.find(n => len(sub(n.at, at)) < SHARED_M);
                if (shared && parents.length) {
                    for (const way of parents) g = g.replace(way.replaceNode(moved.id, shared.id));
                    g = g.remove(moved);
                    now.push({ at, id: shared.id });
                    continue;
                }
                now.push({ at, id: moved.id });
                if (top.has(from)) g = ontoLine(g, original, moved, frame.toMetres);
            }
            last = now;
        });
        return g;
    };
    // (the ids are known once the copies are made)
    action(graph);
    return { action, ids: [...made] };
}

/** Puts a copied point on the way its original is on, where it lands beside it */
function ontoLine(g: coreGraph, original: osmNode, copy: osmNode, toMetres: (loc: Vec2) => Vec2): coreGraph {
    const p = toMetres(copy.loc as Vec2);
    for (const { id } of g.parentWays(original)) {
        const way = g.entity(id) as osmWay;
        const points = way.nodes.map(n => toMetres((g.entity(n) as osmNode).loc as Vec2));
        for (let i = 1; i < points.length; i++) {
            const { distance, t } = nearestOnSegment(p, points[i - 1], points[i]);
            if (distance < ON_LINE_M && t > 0 && t < 1) return insertOnEdge(g, way.nodes[i - 1], way.nodes[i], [copy]);
        }
    }
    return g;
}
