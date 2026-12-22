import type { coreGraph } from '../../core/graph';
import type { Action } from '../../core/history';
import type { Vec2 } from '../../geo/vector';
import { osmNode } from '../../osm/node';
import { osmWay } from '../../osm/way';
import type { NodeId, WayId } from '../../osm';
import { add, dot, len, metricFrame, rightNormal, scale, sub, unit } from '../geometry/frame';
import { inLine } from '../geometry/shapes';

/** How a side is dragged: out into new corners, moved as it is, or into a new way of its own */
export type ExtrudeKind = 'extrude' | 'move' | 'new';

export interface Side {
    way: WayId;
    /** the side runs from the way's node `index - 1` to its node `index` */
    index: number;
    /** the part dragged, as shares of the side: 0 to 1 for all of it */
    part: [number, number];
}

/** The part of a side to drag, from where it is pressed: all of it from its middle, else from the nearer corner to there */
export function partPressed(t: number): [number, number] {
    return t < 1 / 3 ? [0, t] : t > 2 / 3 ? [t, 1] : [0, 1];
}

/** How far a side is dragged, square to it, with the pointer at `to` (metres; right of the way's direction positive) */
export function dragDistance(graph: coreGraph, side: Side, from: Vec2, to: Vec2): number {
    const { frame, a, b } = ends(graph, side);
    return dot(sub(frame.toMetres(to), frame.toMetres(from)), rightNormal(unit(sub(b, a))));
}

function ends(graph: coreGraph, { way, index }: Side) {
    const nodes = (graph.entity(way) as osmWay).nodes;
    const [na, nb] = [graph.entity(nodes[index - 1]) as osmNode, graph.entity(nodes[index]) as osmNode];
    const frame = metricFrame(na.loc as Vec2);
    return { nodes, na, nb, frame, a: [0, 0] as Vec2, b: frame.toMetres(nb.loc as Vec2) };
}

/**
 * Drags a side of a way (or part of it) `distance` metres square to it. Extruding adds the new corners an L, a notch or
 * a bump needs; a corner whose other side runs the way of the drag slides along it instead, so a building grown by a
 * wall keeps four corners. Returns the outline of what is added, to draw, and null for a side with no length.
 */
export function actionExtrudeSide(graph: coreGraph, side: Side, distance: number, kind: ExtrudeKind): { action: Action; outline: Vec2[]; wayID?: WayId } | null {
    const { nodes, na, nb, frame, a, b } = ends(graph, side);
    const way = graph.entity(side.way) as osmWay;
    if (len(sub(b, a)) < 0.1) return null;
    const push = scale(rightNormal(unit(sub(b, a))), distance);
    const at = (t: number) => scale(b, t);
    const [t0, t1] = kind === 'move' ? [0, 1] : side.part;
    const base = [at(t0), at(t1)];
    const outline = [base[0], add(base[0], push), add(base[1], push), base[1]].map(frame.toLoc);

    if (kind === 'move') {
        return {
            outline,
            action: g => {
                for (const node of [na, nb]) g = g.replace((g.entity(node.id) as osmNode).move(frame.toLoc(add(frame.toMetres(node.loc as Vec2), push))) as osmNode);
                return g;
            }
        };
    }

    const make = (p: Vec2) => new osmNode({ loc: frame.toLoc(p) });
    if (kind === 'new') {
        const [p, q, r, s] = [t0 > 0 ? make(base[0]) : na, make(add(base[0], push)), make(add(base[1], push)), t1 < 1 ? make(base[1]) : nb];
        const added = new osmWay({ nodes: [p, q, r, s, p].map(n => n.id) });
        return {
            outline, wayID: added.id,
            action: g => {
                for (const node of [p, q, r, s]) if (!g.hasEntity(node.id)) g = g.replace(node);
                g = g.replace(added);
                // the way dragged from keeps its line, with the new way's corners on it
                const on = [t0 > 0 ? p.id : null, t1 < 1 ? s.id : null].filter((id): id is NodeId => !!id);
                return on.length ? g.replace((g.entity(way.id) as osmWay).update({ nodes: [...nodes.slice(0, side.index), ...on, ...nodes.slice(side.index)] }) as osmWay) : g;
            }
        };
    }

    // a corner slides along its other side when that runs the way of the drag, has the length and nothing else is there
    const last = nodes.length - 1;
    const other = (i: number, step: -1 | 1): NodeId | undefined =>
        nodes[i + step] ?? (way.isClosed() ? nodes[step < 0 ? last - 1 : 1] : undefined);
    const slides = (node: osmNode, beyond: NodeId | undefined): boolean => {
        if (!beyond || node.hasInterestingTags() || graph.parentWays(node).length > 1) return false;
        const back = sub(frame.toMetres((graph.entity(beyond) as osmNode).loc as Vec2), frame.toMetres(node.loc as Vec2));
        return inLine(back, push) && (dot(back, push) < 0 || Math.abs(distance) < len(back) - 0.1);
    };
    const slideA = t0 === 0 && slides(na, other(side.index - 1, -1));
    const slideB = t1 === 1 && slides(nb, other(side.index, 1));
    const added: osmNode[] = [];
    if (t0 > 0) added.push(make(base[0]));
    if (!slideA) added.push(make(add(base[0], push)));
    if (!slideB) added.push(make(add(base[1], push)));
    if (t1 < 1) added.push(make(base[1]));
    return {
        outline,
        action: g => {
            for (const node of added) g = g.replace(node);
            if (slideA) g = g.replace((g.entity(na.id) as osmNode).move(frame.toLoc(push)) as osmNode);
            if (slideB) g = g.replace((g.entity(nb.id) as osmNode).move(frame.toLoc(add(b, push))) as osmNode);
            return g.replace((g.entity(way.id) as osmWay).update({
                nodes: [...nodes.slice(0, side.index), ...added.map(n => n.id), ...nodes.slice(side.index)]
            }) as osmWay);
        }
    };
}
