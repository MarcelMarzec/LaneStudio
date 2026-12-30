import type { Vec2 } from '../../geo/vector';
import type { OsmEntity } from '../../osm';
import type { osmNode } from '../../osm/node';
import type { osmWay } from '../../osm/way';
import type { coreGraph } from '../../core/graph';
import { utilEntityAndDeepMemberIDs } from '../../util';
import { drawSketch, sketchOverlay } from './sketch';

/*
 * What is being drawn, dragged or moved, as a line that keeps up with the pointer. The engine's drawing follows a moment
 * after an edit (it works in a worker of its own, longer for a road at a busy junction), so in iD's modes that move
 * something its sides are drawn over the map at once, where they are now.
 */

/** iD's modes that move one node, and those that move what is selected */
const NODE_MODES = new Set(['draw-line', 'draw-area', 'drag-node']);
const FEATURE_MODES = new Set(['move', 'rotate']);
/** the most points drawn: past that (a whole selection moved) the engine's drawing alone follows */
const MOST_POINTS = 2000;

const locOf = (graph: coreGraph, id: string) => (graph.hasEntity(id as osmNode['id']) as osmNode | undefined)?.loc as Vec2 | undefined;

/** The sides of its ways a node is an end of, a line for each way and place it is in it: the points beside it and itself */
export function sidesAt(graph: coreGraph, nodeID: osmNode['id']): Vec2[][] {
    const node = graph.hasEntity(nodeID) as osmNode | undefined;
    if (!node) return [];
    return (graph.parentWays(node) as osmWay[]).flatMap(way => {
        const nodes = way.isClosed() ? way.nodes.slice(0, -1) : way.nodes;
        return nodes.flatMap((id, i) => {
            if (id !== nodeID) return [];
            const beside = (by: number) => (way.isClosed() ? nodes[(i + by + nodes.length) % nodes.length] : nodes[i + by]);
            const line = [beside(-1), id, beside(1)].flatMap(at => { const loc = at && locOf(graph, at); return loc ? [loc] : []; });
            return line.length > 1 ? [line] : [];
        });
    });
}

/** The ways among some features and their members, whole; none when that is too many points to draw as they move */
export function linesOf(graph: coreGraph, ids: string[]): Vec2[][] {
    const lines = (utilEntityAndDeepMemberIDs(ids as OsmEntity['id'][], graph) as string[]).flatMap(id => {
        const way = id[0] === 'w' ? graph.hasEntity(id as osmWay['id']) as osmWay | undefined : undefined;
        const line = way?.nodes.flatMap(node => { const loc = locOf(graph, node); return loc ? [loc] : []; }) ?? [];
        return line.length > 1 ? [line] : [];
    });
    return lines.reduce((sum, line) => sum + line.length, 0) > MOST_POINTS ? [] : lines;
}

/** Draws what is being moved as it moves, over the map */
export function laneLiveLine(context: iD.Context) {
    let svg: SVGSVGElement | null = null;
    const clear = () => {
        svg?.remove();
        svg = null;
    };
    const draw = () => {
        const mode = context.mode() as { id: string; activeID?: () => string | undefined } | undefined;
        const active = mode && NODE_MODES.has(mode.id) ? mode.activeID?.() : undefined;
        const lines = active ? sidesAt(context.graph(), active as osmNode['id'])
            : mode && FEATURE_MODES.has(mode.id) ? linesOf(context.graph(), context.selectedIDs() as OsmEntity['id'][]) : [];
        const map = context.container().select<HTMLElement>('.main-map').node();
        if (!lines.length || !map) return clear();
        svg ??= sketchOverlay(map);
        drawSketch(context, svg, lines.map(line => ({ line, look: 'live' })));
    };
    context.map().on('drawn.lanes-live-line', draw).on('move.lanes-live-line', () => { if (svg) draw(); });
    context.on('enter.lanes-live-line', clear);
}
