import type { Vec2 } from '../../geo/vector';
import type { OsmEntity } from '../../osm';
import type { osmNode } from '../../osm/node';
import type { osmWay } from '../../osm/way';
import type { coreGraph } from '../../core/graph';
import { localizer, t } from '../../core/localizer';
import { geoSphericalDistance } from '../../geo';
import { uiCmd } from '../../ui/cmd';
import { displayLength } from '../../util/units';
import { utilGetAllNodes } from '../../util/util';
import { utilDisplayLabel } from '../../util/utilDisplayLabel';
import { laneSettings } from '../core/lane_settings';
import { linesOf, sidesAt } from './live_line';
import { drawSketch, sketchOverlay, type Sketch } from './sketch';

/*
 * Asks whether a move was meant, once it is made: when a point or feature went a long way, or when the press that moved
 * it was so short that it was more likely a click, or a try at moving the map. A bar over the map says what moved and how
 * far, with its old place dashed on the map. Nothing waits for an answer: the next edit counts as keeping it.
 */

/** a move of this many metres or more is a large one */
export const LARGE_MOVE_M = 20;
/** a press shorter than this, in ms, is more likely a click or a flick at the map than a move */
export const SHORT_PRESS_MS = 250;

export type MoveDoubt = 'large' | 'quick';

/** Whether to ask about a move of some metres, by a drag held for some time (undefined where nothing was dragged) */
export function moveDoubt(metres: number, heldMs?: number): MoveDoubt | null {
    if (!(metres > 0)) return null;
    if (metres >= LARGE_MOVE_M) return 'large';
    return heldMs !== undefined && heldMs < SHORT_PRESS_MS ? 'quick' : null;
}

export interface Move { from: Vec2; to: Vec2; metres: number }

const nodeIn = (graph: coreGraph, id: string) => graph.hasEntity(id as osmNode['id']) as osmNode | undefined;

/** Where a node is after it was dragged: itself, or the node it was joined to, in its place in one of its ways */
function placeAfter(before: coreGraph, after: coreGraph, node: osmNode): Vec2 | undefined {
    const still = nodeIn(after, node.id);
    if (still) return still.loc as Vec2;
    for (const way of before.parentWays(node) as osmWay[]) {
        const now = after.hasEntity(way.id) as osmWay | undefined;
        if (now?.nodes.length === way.nodes.length) return nodeIn(after, now.nodes[way.nodes.indexOf(node.id)])?.loc as Vec2 | undefined;
    }
    return undefined;
}

/** The furthest any node of some features went between two states of the map; null when none moved */
export function furthestMove(before: coreGraph, after: coreGraph, ids: string[]): Move | null {
    let furthest: Move | null = null;
    for (const node of utilGetAllNodes(ids as OsmEntity['id'][], before) as osmNode[]) {
        const to = placeAfter(before, after, node);
        if (!to) continue;
        const from = node.loc as Vec2;
        const metres = geoSphericalDistance(from, to);
        if (metres > (furthest?.metres ?? 0)) furthest = { from, to, metres };
    }
    return furthest;
}

/** Whether a feature was on the map before this edit session's drawing: what is newly drawn is still being placed */
function wasThere(graph: coreGraph, id: string): boolean {
    if (!id.includes('-')) return true;
    const node = id[0] === 'n' ? nodeIn(graph, id) : undefined;
    // (a new point on a road that was there bends the road)
    return !!node && (graph.parentWays(node) as osmWay[]).some(way => !way.isNew());
}

/** How far, to a round number: whole metres or feet, and tenths for the shortest */
function shownDistance(metres: number): string {
    const imperial = !localizer.usesMetric();
    const unit = imperial ? 1 / 3.28084 : 1;
    const step = metres < 10 * unit ? unit / 10 : unit;
    return displayLength(Math.max(step, Math.round(metres / step) * step), imperial);
}

/** What moved, in words: a feature's name or kind, a point of a road, or how many features */
function nameOf(graph: coreGraph, ids: string[]): string {
    if (ids.length > 1) return t('_lanes.move_check.features', { count: ids.length });
    const entity = graph.entity(ids[0] as OsmEntity['id']);
    const way = entity.type === 'node' && entity.geometry(graph) === 'vertex' ? (graph.parentWays(entity) as osmWay[])[0] : undefined;
    return way ? t('_lanes.move_check.point_of', { feature: utilDisplayLabel(way, graph) }) : utilDisplayLabel(entity, graph);
}

/** Watches iD's moves and asks about the ones that look unmeant */
export function laneMoveCheck(context: iD.Context) {
    const settings = laneSettings(context);
    /** the move being made: what moves, and the map before it */
    let moving: { ids: string[]; before: coreGraph; dragged: boolean } | null = null;
    /** the move asked about: the map just after it, and what is drawn for it */
    let asked: { after: coreGraph; sketch: Sketch[]; bar: HTMLElement; svg: SVGSVGElement | null } | null = null;
    /** what was kept once is not asked about again */
    const kept = new Set<string>();
    let down = 0;
    let up = 0;
    let bounced = false;

    const clear = () => {
        asked?.bar.remove();
        asked?.svg?.remove();
        asked = null;
    };
    const draw = () => {
        if (asked?.svg) drawSketch(context, asked.svg, asked.sketch);
    };

    function ask(ids: string[], before: coreGraph, move: Move, doubt: MoveDoubt) {
        clear();
        const after = context.graph();
        const content = context.container().select<HTMLElement>('.main-content').node();
        const map = context.container().select<HTMLElement>('.main-map').node();
        if (!content || !map) return;

        const bar = document.createElement('div');
        bar.className = 'lanes-move-check';
        bar.setAttribute('role', 'group');
        const words = document.createElement('p');
        // (read out when it comes up, while the focus stays on the map)
        words.setAttribute('role', 'status');
        const button = (key: 'back' | 'keep', press: () => void) => {
            const node = document.createElement('button');
            node.className = `lanes-move-${key}${key === 'back' ? ' action' : ' secondary-action'}`;
            node.textContent = t(`_lanes.move_check.${key}`);
            node.title = t(`_lanes.move_check.${key}_tip`, { key: uiCmd('⌘Z') });
            node.addEventListener('click', press);
            return node;
        };
        const text = t(`_lanes.move_check.${doubt}`, { feature: nameOf(before, ids), distance: shownDistance(move.metres) });
        bar.setAttribute('aria-label', text);
        bar.append(
            words,
            button('back', () => { clear(); context.undo(); }),
            button('keep', () => { ids.forEach(id => kept.add(id)); clear(); })
        );
        content.append(bar);
        words.textContent = text;

        const old = ids.length === 1 && ids[0][0] === 'n' ? sidesAt(before, ids[0] as osmNode['id']) : linesOf(before, ids);
        asked = {
            after, bar, svg: sketchOverlay(map),
            sketch: [
                ...old.map((line): Sketch => ({ line, look: 'was' })),
                { line: [move.from, move.to], look: 'moved' },
                { dot: move.from }
            ]
        };
        draw();
    }

    context.on('enter.lanes-move-check', () => {
        const mode = context.mode()?.id;
        if (mode === 'save') clear();
        // (a node being dragged is the one that is selected in its mode)
        const ids = mode === 'drag-node' || mode === 'move' ? context.selectedIDs() as string[] : [];
        moving = ids.length ? { ids: [...ids], before: context.graph(), dragged: mode === 'drag-node' } : null;
    });

    context.on('exit.lanes-move-check', () => {
        const move = moving;
        moving = null;
        if (!move || !settings.askMoves() || context.inIntro() || (move.dragged && bounced)) return;
        const ids = move.ids.filter(id => !kept.has(id) && move.before.hasEntity(id as OsmEntity['id']) && wasThere(move.before, id));
        const furthest = furthestMove(move.before, context.graph(), ids);
        const doubt = furthest && moveDoubt(furthest.metres, move.dragged ? up - down : undefined);
        if (doubt) ask(ids, move.before, furthest, doubt);
    });

    // how long the press was that dragged something, ahead of iD's own listeners
    const stamp = (type: string, set: (at: number) => void) => window.addEventListener(type, event => set(event.timeStamp), { capture: true });
    stamp('pointerdown', at => { down = at; });
    stamp('pointerup', at => {
        up = at;
        // (iD puts back what is let go where it can't be; a map not drawn yet has no surface)
        bounced = context.surface()?.classed('nope') ?? false;
    });

    // the next edit, or an undo, answers it
    context.history().on('change.lanes-move-check', () => {
        if (asked && context.graph() !== asked.after) clear();
    });
    settings.on('change.move-check', () => { if (!settings.askMoves()) clear(); });
    context.map().on('move.lanes-move-check', draw).on('drawn.lanes-move-check', draw);
}
