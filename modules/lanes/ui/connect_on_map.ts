import { t } from '../../core/localizer';
import type { WayId } from '../../osm';
import type { osmWay } from '../../osm/way';
import { utilDisplayLabel } from '../../util/utilDisplayLabel';
import { actionConnectPlan } from '../actions/connect_on_model';
import { laneEndOf } from '../core/lane_connectivity';
import { laneEngineConnectPlan, laneEngineCrossingAt, laneEngineDisconnectPlan, laneEngineRestrictPlan } from '../engine/bridge';
import { laneEngineCanvasStats } from '../engine/canvas';
import type { ConnectPlan, JunctionHandles, TurnRule } from '../engine/protocol';
import { laneStudio } from '../studio/studio';

type Vec = [number, number];
type End = JunctionHandles['laneEnds'][number];
type Connector = JunctionHandles['connectors'][number];

const NAMESPACE = 'lanes-connect';
const SVG = 'http://www.w3.org/2000/svg';
/** how near (in pixels) the pointer must come to a ring to snap to it */
const SNAP_PX = 40;
/** a touch held this long starts a drag, so a quick swipe still pans */
const LONG_PRESS_MS = 350;
/** hit targets: 44 px across at every zoom */
const HIT_RADIUS = 22;

let enabled = true;
let redraw: (() => void) | null = null;

/**
 * Connect's sub tools (plan #connect): Lane connections (drag lane to lane), Turn restrictions (ban or allow each
 * turn from a road) and Via ways (the same, for the turns across a junction of several nodes, which go through the
 * ways inside it)
 */
export type ConnectSubTool = 'lanes' | 'turns' | 'via';
let subTool: ConnectSubTool = 'lanes';
export const connectSubTool = () => subTool;

export function setConnectSubTool(tool: ConnectSubTool) {
    subTool = tool;
    redraw?.();
}

/** a turn from one road into another at a junction, for Turn restrictions */
export interface JunctionTurn {
    from: number;
    to: number;
    /** what the turn restrictions say of it: `only` is the one turn an `only_*` restriction allows from its road */
    state: 'allowed' | 'banned' | 'only';
    /** a turn restriction bans it */
    banned: boolean;
    /** what bans it is another turn's `only_*` restriction */
    implied: boolean;
    /** the restriction from this road into that one, if there is one */
    relation?: number;
    value?: string;
    /** a U-turn, which the engine never draws, banned or not */
    uTurn: boolean;
    /** from one node of the junction to another, through the ways inside it */
    via: boolean;
}

/** Every turn from a road into a road at a junction that its roads allow (one-way roads, the ways inside it) */
export function junctionTurns(junction: JunctionHandles): JunctionTurn[] {
    const approaches = new Set(junction.laneEnds.filter(e => !e.leaving).map(e => e.arm));
    const exits = new Set(junction.laneEnds.filter(e => e.leaving).map(e => e.arm));
    const out: JunctionTurn[] = [];
    for (const a of [...approaches].sort((x, y) => x - y)) {
        for (const e of [...exits].sort((x, y) => x - y)) {
            const reason = junction.refused.find(r => r[0] === a && r[1] === e)?.[2];
            if (reason === 'unreachable' || reason === 'no_lane') continue;
            const said = (start: string) => junction.restrictions.find(r => r[0] === a && r[1] === e && r[3].startsWith(start));
            const only = said('only_');
            const restriction = said('no_') ?? only;
            const banned = reason === 'banned' || (!!restriction && restriction !== only);
            out.push({
                from: a, to: e, state: banned ? 'banned' : only ? 'only' : 'allowed', banned, implied: banned && (!restriction || restriction === only),
                relation: restriction?.[2], value: restriction?.[3],
                uTurn: reason === 'u_turn', via: junction.arms[a].node !== junction.arms[e].node
            });
        }
    }
    return out;
}

/** What pressing a turn makes it: allowed, then banned, then the only turn from its road, then allowed again */
export function nextRule(turn: JunctionTurn): Exclude<TurnRule, 'toggle'> {
    if (turn.implied || turn.state === 'only') return 'allow';
    if (turn.state === 'allowed') return 'ban';
    // (only a U-turn being allowed is nothing anyone signs)
    return turn.uTurn ? 'allow' : 'only';
}

/**
 * Allows a turn, bans it or makes it the only one from its road (`no_*`, `only_*` turn restrictions), as one undo step;
 * says why where it can't be. Whether anything changed
 */
export async function changeTurn(context: iD.Context, junction: JunctionHandles, turn: JunctionTurn, rule: Exclude<TurnRule, 'toggle'>): Promise<boolean> {
    const road = (arm: number) => ({ way: junction.arms[arm].way, node: junction.arms[arm].node, next: junction.arms[arm].next });
    const ask = () => laneEngineRestrictPlan(road(turn.from), road(turn.to), rule);
    const plan = await ask();
    const action = plan && actionConnectPlan(plan);
    if (!action) {
        if (plan?.kind !== 'already') (context.ui() as any).flash.iconName('#iD-icon-no').label(describePlan(context.graph(), plan))();
        return false;
    }
    const annotation = t(`_lanes.connect_map.annotation_${rule}`);
    context.perform(action, annotation);
    // another turn was the only one: its restriction is gone, and now this turn's own is written
    if (rule === 'only' && plan.kind === 'restriction' && !plan.value) {
        await new Promise<void>(resolve => {
            setTimeout(resolve, 0);
        });
        const second = await ask();
        const own = second && actionConnectPlan(second);
        if (own) context.replace((graph: iD.Graph) => own(graph), annotation);
    }
    return true;
}

/** Connect on the map: the lane connector's nodes and rings at the selected junction, while the new engine draws lanes */
export const connectOnMapEnabled = () => enabled;

/** where two segments cross, strictly inside both, or null */
function segmentsCross(a: Vec, b: Vec, c: Vec, d: Vec): Vec | null {
    const r: Vec = [b[0] - a[0], b[1] - a[1]];
    const q: Vec = [d[0] - c[0], d[1] - c[1]];
    const den = r[0] * q[1] - r[1] * q[0];
    if (Math.abs(den) < 1e-12) return null;
    const w: Vec = [c[0] - a[0], c[1] - a[1]];
    const t = (w[0] * q[1] - w[1] * q[0]) / den;
    const u = (w[0] * r[1] - w[1] * r[0]) / den;
    return t > 0 && t < 1 && u > 0 && u < 1 ? [a[0] + r[0] * t, a[1] + r[1] * t] : null;
}

const mean = (list: { at: Vec }[]): Vec => [list.reduce((s, e) => s + e.at[0], 0) / list.length, list.reduce((s, e) => s + e.at[1], 0) / list.length];

/** the middle of a road's lanes in (or, `leaving`, out) at a junction's edge */
function mouth(ends: (End & { at: Vec })[], arm: number, leaving: boolean): Vec | null {
    const list = ends.filter(e => e.arm === arm && e.leaving === leaving);
    return list.length ? mean(list) : null;
}

/** a U-turn's line: in along its road, round and out again */
function uTurnLoop(a: Vec, b: Vec, out: Vec): string {
    const h = Math.max(30, Math.hypot(b[0] - a[0], b[1] - a[1]) * 1.2);
    return `M${a[0]},${a[1]}C${a[0] - out[0] * h},${a[1] - out[1] * h} ${b[0] - out[0] * h},${b[1] - out[1] * h} ${b[0]},${b[1]}`;
}

/** half way along a line drawn (between its ends where it can't be measured) */
function middleOf(line: SVGPathElement, a: Vec, b: Vec): Vec {
    const p = line.getPointAtLength?.(line.getTotalLength() / 2);
    return p ? [p.x, p.y] : [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
}

/** a line without the first and last `trim` of its length (where connections from one lane or into one lane meet) */
function trimmed(line: Vec[], trim: number): Vec[] {
    const steps = line.slice(1).map((p, k) => Math.hypot(p[0] - line[k][0], p[1] - line[k][1]));
    const total = steps.reduce((s, d) => s + d, 0);
    if (total <= 2 * trim) return [];
    const at = (d: number): Vec => {
        let walked = 0;
        for (let k = 0; k < steps.length; k++) {
            if (walked + steps[k] >= d) {
                const f = steps[k] ? (d - walked) / steps[k] : 0;
                return [line[k][0] + (line[k + 1][0] - line[k][0]) * f, line[k][1] + (line[k + 1][1] - line[k][1]) * f];
            }
            walked += steps[k];
        }
        return line[line.length - 1];
    };
    const out: Vec[] = [at(trim)];
    let walked = 0;
    for (let k = 0; k < steps.length; k++) {
        walked += steps[k];
        if (walked > trim && walked < total - trim) out.push(line[k + 1]);
    }
    out.push(at(total - trim));
    return out;
}

/**
 * the pairs of connections from different lanes of one road that cross (`[a, b, where]`, by index), on lines in any
 * units; their first and last `trim` left out, as the yardstick's check 5 leaves out a metre
 */
export function crossingConnectors(connectors: { from: [number, number] }[], lines: Vec[][], trim = 2): [number, number, Vec][] {
    const cut = lines.map(l => trimmed(l, trim));
    const out: [number, number, Vec][] = [];
    for (let a = 0; a < connectors.length; a++) {
        for (let b = a + 1; b < connectors.length; b++) {
            if (connectors[a].from[0] !== connectors[b].from[0] || connectors[a].from[1] === connectors[b].from[1]) continue;
            let hit: Vec | null = null;
            for (let i = 1; i < cut[a].length && !hit; i++) {
                for (let k = 1; k < cut[b].length && !hit; k++) hit = segmentsCross(cut[a][i - 1], cut[a][i], cut[b][k - 1], cut[b][k]);
            }
            if (hit) out.push([a, b, hit]);
        }
    }
    return out;
}

export function enableConnectOnMap(on: boolean) {
    enabled = on;
    redraw?.();
}

/** where a road comes from, as one of the eight compass points (its direction out of the junction, `out`) */
export function compassPoint(out: number): string {
    const bearing = ((90 - out) % 360 + 360) % 360;
    return ['north', 'north_east', 'east', 'south_east', 'south', 'south_west', 'west', 'north_west'][Math.round(bearing / 45) % 8];
}

/** the exits an approach can't lead into, and why, by exit arm */
export function refusalsFrom(junction: JunctionHandles, arm: number): Map<number, string> {
    return new Map(junction.refused.filter(r => r[0] === arm).map(r => [r[1], r[2]]));
}

/**
 * What a plan writes, in a line for the tooltip and the screen reader: the arrows (`turn:lanes…=`), the connectivity
 * relation's value, nothing, or why it can't be done
 */
export function describePlan(graph: iD.Graph, plan: ConnectPlan | null): string {
    if (!plan) return t('_lanes.connect_map.no_engine');
    if (plan.kind === 'already') return t('_lanes.connect_map.already');
    if (plan.kind === 'refused') return t(`_lanes.connect_map.refused.${plan.reason}`);
    if (plan.kind === 'arrows') {
        const way = graph.hasEntity(`w${plan.way}` as WayId) as osmWay | undefined;
        const key = plan.direction === 'both_ways' ? 'turn:lanes:both_ways'
            : way?.isOneWay() ? 'turn:lanes' : `turn:lanes:${plan.direction}`;
        return t('_lanes.connect_map.writes', { tag: `${key}=${plan.arrows.map(a => a.join(';')).join('|')}` });
    }
    if (plan.kind === 'restriction') {
        return plan.value ? t('_lanes.connect_map.adds_restriction', { tag: `restriction=${plan.value}` })
            : t('_lanes.connect_map.deletes_restriction');
    }
    if (plan.relation !== undefined && plan.value === '') return t('_lanes.connect_map.deletes_relation');
    return t(plan.relation !== undefined ? '_lanes.connect_map.changes_relation' : '_lanes.connect_map.adds_relation',
        { tag: `connectivity=${plan.value}` });
}

/**
 * Connect on the map (plan step 3e): the lane connector of city-building games, at the junction selected while the
 * new engine draws its lanes. A filled node sits at each approach lane's stop line and a ring at each exit lane's start,
 * on the junction region's edge; drag a node to a ring (or Tab to a node, Enter, the arrow keys and Enter again) and
 * the tooltip says what the drop will write before it is written through `actionConnectPlan`, as one undo. Rings it
 * can't reach are dimmed with why. Pressing a connection bans the turn it makes, then makes it the only one from its
 * road, then allows it again; Shift and a press picks it, to take away (Delete) or lead elsewhere (its end's handle).
 * Click a node to see only its connections. Touch: a long press on a node starts the drag.
 */
export function uiConnectOnMap(context: iD.Context) {
    let svg: SVGSVGElement | null = null;
    let tip: HTMLDivElement | null = null;
    let junction: JunctionHandles | null = null;
    let junctionNode: string | null = null;
    let asked = 0;
    /** the approach node whose connections alone are shown, and the connection picked to delete */
    let only: string | null = null;
    let picked: number | null = null;
    /** the node or connection to focus after the next draw (a keyboard edit redraws everything) */
    let focusKey: string | null = null;
    /** the lines each turn's connections took while it was allowed, so a ban is drawn along them, under the pointer that banned it */
    const allowedLines = new Map<string, { ends: string; lines: Vec[][] }>();
    let dragging = false;
    /** Turn restrictions: the road whose turns are shown */
    let turnFrom: number | null = null;

    const selectedNode = (): string | null => {
        const ids = context.selectedIDs();
        return ids.length === 1 && ids[0].startsWith('n') ? ids[0] : null;
    };
    const shown = () => enabled && laneStudio(context).mode() === 'connect' && laneEngineCanvasStats().layer === 'lanes' && context.map().zoom() >= 17;
    const roadName = (way: number) => {
        const entity = context.hasEntity(`w${way}` as WayId);
        return entity ? utilDisplayLabel(entity, context.graph()) || t('_lanes.connect_map.unnamed') : `w${way}`;
    };
    const endKey = (e: { arm: number; lane: number; leaving: boolean }) => `${e.leaving ? 'x' : 'a'}${e.arm}-${e.lane}`;
    const endLabel = (e: End) => t(e.leaving ? '_lanes.connect_map.ring_label' : '_lanes.connect_map.node_label',
        { n: e.lane + 1, road: roadName(junction!.arms[e.arm].way) });

    /** asks the engine for the junction, or the join of two ways, at the selected node (after any batch the change queued has gone) */
    function refresh() {
        const node = shown() ? selectedNode() : null;
        if (node !== junctionNode) {
            only = null;
            picked = null;
            turnFrom = null;
            allowedLines.clear();
        }
        junctionNode = node;
        if (!node) {
            junction = null;
            draw();
            return;
        }
        const id = ++asked;
        setTimeout(() => {
            if (id !== asked) return;
            laneEngineCrossingAt(node).then(answer => {
                if (id !== asked) return;
                junction = answer;
                draw();
            });
        }, 0);
    }

    function hideTip() {
        tip?.remove();
        tip = null;
    }

    function showTip(at: Vec, text: string) {
        const map = context.container().select<HTMLElement>('.main-map').node();
        if (!map) return;
        if (!tip || tip.parentNode !== map) {
            tip?.remove();
            tip = document.createElement('div');
            tip.className = 'lanes-connect-tip';
            tip.setAttribute('role', 'status');
            map.appendChild(tip);
        }
        tip.textContent = text;
        tip.style.left = `${at[0] + 14}px`;
        tip.style.top = `${at[1] + 14}px`;
    }

    function flash(text: string) {
        (context.ui() as any).flash.iconName('#iD-icon-no').label(text)();
    }

    async function connect(from: End, to: End) {
        const j = junction;
        if (!j) return;
        const plan = await laneEngineConnectPlan(laneEndOf(j, from), laneEndOf(j, to));
        const action = plan && actionConnectPlan(plan);
        if (!action) {
            if (plan?.kind !== 'already') flash(describePlan(context.graph(), plan));
            return;
        }
        focusKey = endKey(from);
        context.perform(action, t('_lanes.connect_map.annotation'));
    }

    async function disconnect(c: Connector) {
        const j = junction;
        if (!j) return;
        const from = { arm: c.from[0], lane: c.from[1] };
        const to = { arm: c.to[0], lane: c.to[1] };
        const plan = await laneEngineDisconnectPlan(laneEndOf(j, from), laneEndOf(j, to));
        const action = plan && actionConnectPlan(plan);
        if (!action) {
            flash(describePlan(context.graph(), plan));
            return;
        }
        picked = null;
        context.perform(action, t('_lanes.connect_map.annotation_remove'));
    }

    /** a press on a turn: to the next of allowed, banned and the only one */
    function pressTurn(turn: JunctionTurn) {
        if (!junction) return;
        picked = null;
        hideTip();
        focusKey = `t${turn.from}-${turn.to}`;
        changeTurn(context, junction, turn, nextRule(turn));
    }

    /** a turn's state and what a press does, for its tip and the screen reader */
    function turnWords(j: JunctionHandles, turn: JunctionTurn): string {
        const name = (arm: number) => `${roadName(j.arms[arm].way)} (${t(`_lanes.junction_panel.side.${compassPoint(j.arms[arm].out)}`)})`;
        const state = turn.implied ? 'implied' : turn.state === 'allowed' && turn.uTurn ? 'u_turn' : turn.state;
        return `${t(`_lanes.connect_map.turn_${state}`, { from: name(turn.from), to: name(turn.to), tag: turn.value ? `restriction=${turn.value}` : '' })}. ${
            t(`_lanes.connect_map.press_${nextRule(turn)}`)}`;
    }

    /** makes a line press its turn on: `pick`, where it is a connection, is what Shift and a press does */
    function pressable(hit: SVGPathElement, j: JunctionHandles, turn: JunctionTurn, words: string, pick?: () => void, tipWords = words) {
        hit.setAttribute('tabindex', '0');
        hit.setAttribute('role', 'button');
        hit.setAttribute('aria-label', words);
        const light = (on: boolean) => svg?.querySelectorAll(`[data-turn="${turn.from}-${turn.to}"]`).forEach(e => e.classList.toggle('hover', on));
        const press = (event: MouseEvent | KeyboardEvent) => {
            event.preventDefault();
            event.stopPropagation();
            if (pick && event.shiftKey) pick();
            else pressTurn(turn);
        };
        hit.addEventListener('click', press);
        hit.addEventListener('keydown', event => {
            if (event.key === 'Enter' || event.key === ' ') press(event);
        });
        hit.addEventListener('pointerenter', () => light(true));
        hit.addEventListener('pointermove', event => {
            const box = svg?.getBoundingClientRect();
            if (box && !dragging) showTip([event.clientX - box.left, event.clientY - box.top], tipWords);
        });
        hit.addEventListener('pointerleave', () => {
            light(false);
            if (!dragging) hideTip();
        });
    }

    /** the sign on a turn's line that isn't simply allowed: a red ring with a bar where it is banned, a blue disc with an arrow where it is the only one */
    function badge(parent: Element, state: 'banned' | 'only', [x, y]: Vec, towards: Vec,
        el: <K extends keyof SVGElementTagNameMap>(name: K, cls: string, parent?: Element) => SVGElementTagNameMap[K]) {
        const group = el('g', `lanes-connect-sign ${state}`, parent);
        const angle = Math.atan2(towards[1], towards[0]) * 180 / Math.PI;
        group.setAttribute('transform', `translate(${x},${y})${state === 'only' ? ` rotate(${angle})` : ''}`);
        el('circle', 'lanes-connect-sign-disc', group).setAttribute('r', '9');
        el('path', 'lanes-connect-sign-mark', group).setAttribute('d', state === 'banned' ? 'M-5.5,-5.5L5.5,5.5' : 'M-5,0H4M0.5,-4L4.5,0L0.5,4');
    }

    /** moves a connection's far end: connects the lane to the new exit lane, then takes the old one away, in one edit */
    async function move(c: Connector, to: End) {
        const j = junction;
        if (!j) return;
        const from = { arm: c.from[0], lane: c.from[1], leaving: false };
        const plan = await laneEngineConnectPlan(laneEndOf(j, from), laneEndOf(j, to));
        const action = plan && actionConnectPlan(plan);
        // (a lane that already leads there only loses its old connection)
        if (!action && plan?.kind !== 'already') {
            flash(describePlan(context.graph(), plan));
            return;
        }
        if (action) {
            context.perform(action, t('_lanes.connect_map.annotation_move'));
            // the engine sees the edit before it plans the second half
            await new Promise<void>(resolve => {
                setTimeout(resolve, 0);
            });
        }
        const old = { arm: c.to[0], lane: c.to[1], leaving: true };
        const second = await laneEngineDisconnectPlan(laneEndOf(j, from), laneEndOf(j, old));
        const remove = second && actionConnectPlan(second);
        if (remove && action) context.replace((graph: iD.Graph) => remove(graph), t('_lanes.connect_map.annotation_move'));
        else if (remove) context.perform(remove, t('_lanes.connect_map.annotation_move'));
        else flash(describePlan(context.graph(), second));
        picked = null;
        focusKey = endKey(from);
    }

    /** the picked connection's far end as a handle: drag it (or Tab to it, Enter, the arrow keys and Enter) to another ring */
    function moveHandle(j: JunctionHandles, c: Connector, ends: (End & { at: Vec })[], ringEls: Map<string, SVGGElement>,
        el: <K extends keyof SVGElementTagNameMap>(name: K, cls: string, parent?: Element) => SVGElementTagNameMap[K],
        curve: (a: Vec, b: Vec, fromArm: number, toArm: number | null) => string) {
        const start = ends.find(e => !e.leaving && e.arm === c.from[0] && e.lane === c.from[1]);
        const end = ends.find(e => e.leaving && e.arm === c.to[0] && e.lane === c.to[1]);
        if (!start || !end || !svg) return;
        const overlay = svg;
        const refusals = refusalsFrom(j, c.from[0]);
        const reachable = ends.filter(e => e.leaving && !refusals.has(e.arm) && !(e.arm === c.to[0] && e.lane === c.to[1]));
        const handle = el('g', 'lanes-connect-move');
        el('circle', 'lanes-connect-hit', handle).setAttribute('r', String(HIT_RADIUS));
        el('circle', 'lanes-connect-mark', handle).setAttribute('r', '7');
        handle.setAttribute('transform', `translate(${end.at[0]},${end.at[1]})`);
        handle.setAttribute('tabindex', '0');
        handle.setAttribute('role', 'button');
        const label = `${t('_lanes.connect_map.move_label', { n: c.to[1] + 1, road: roadName(j.arms[c.to[0]].way) })}. ${t('_lanes.connect_map.move_hint')}`;
        handle.setAttribute('aria-label', label);
        el('title', '', handle).textContent = label;
        let target: (End & { at: Vec }) | null = null;
        const mark = (on: boolean) => {
            for (const e of ends.filter(x => x.leaving)) {
                const ring = ringEls.get(endKey(e));
                ring?.classList.toggle('reachable', on && reachable.includes(e));
                ring?.classList.toggle('refused', on && refusals.has(e.arm));
                if (!on) ring?.classList.remove('snapped');
            }
        };
        const snap = (to: (End & { at: Vec }) | null, tipAt: Vec) => {
            for (const ring of ringEls.values()) ring.classList.remove('snapped');
            target = to;
            if (to) ringEls.get(endKey(to))?.classList.add('snapped');
            showTip(tipAt, to ? endLabel(to) : t('_lanes.connect_map.move_hint'));
        };
        handle.addEventListener('pointerdown', down => {
            if (down.button !== 0) return;
            down.stopPropagation();
            down.preventDefault();
            const box = overlay.getBoundingClientRect();
            dragging = true;
            handle.setPointerCapture(down.pointerId);
            mark(true);
            const line = el('path', 'lanes-connect-drag');
            const onMove = (event: PointerEvent) => {
                const at: Vec = [event.clientX - box.left, event.clientY - box.top];
                let best: (End & { at: Vec }) | null = null;
                for (const e of reachable) {
                    const d = Math.hypot(e.at[0] - at[0], e.at[1] - at[1]);
                    if (d < SNAP_PX && (!best || d < Math.hypot(best.at[0] - at[0], best.at[1] - at[1]))) best = e;
                }
                line.setAttribute('d', curve(start.at, best ? best.at : at, start.arm, best ? best.arm : null));
                handle.setAttribute('transform', `translate(${at[0]},${at[1]})`);
                if (best !== target) snap(best, at);
            };
            const onUp = () => {
                handle.removeEventListener('pointermove', onMove);
                handle.removeEventListener('pointerup', onUp);
                handle.removeEventListener('pointercancel', onUp);
                dragging = false;
                hideTip();
                line.remove();
                mark(false);
                const to = target;
                target = null;
                if (to) move(c, to);
                else draw();
            };
            handle.addEventListener('pointermove', onMove);
            handle.addEventListener('pointerup', onUp);
            handle.addEventListener('pointercancel', onUp);
        });
        let stepping = -1;
        handle.addEventListener('keydown', event => {
            const step = (by: number) => {
                if (!reachable.length) return;
                stepping = (stepping + by + reachable.length) % reachable.length;
                snap(reachable[stepping], reachable[stepping].at);
            };
            if (stepping < 0 && (event.key === 'Enter' || event.key === ' ')) {
                mark(true);
                if (reachable.length) step(1);
                else flash(t('_lanes.connect_map.nowhere'));
            } else if (stepping >= 0 && ['ArrowRight', 'ArrowDown'].includes(event.key)) {
                step(1);
            } else if (stepping >= 0 && ['ArrowLeft', 'ArrowUp'].includes(event.key)) {
                step(-1);
            } else if (stepping >= 0 && event.key === 'Enter') {
                const to = reachable[stepping];
                stepping = -1;
                hideTip();
                mark(false);
                move(c, to);
            } else if (event.key === 'Escape') {
                stepping = -1;
                mark(false);
                hideTip();
            } else {
                return;
            }
            event.preventDefault();
            event.stopPropagation();
        });
        handle.dataset.key = 'move';
    }

    function draw() {
        if (shown() && selectedNode() !== junctionNode) {
            refresh();
            return;
        }
        const map = context.container().select<HTMLElement>('.main-map').node();
        const j = shown() && junctionNode === selectedNode() ? junction : null;
        if (!map || !j || dragging) {
            if (!j) {
                svg?.remove();
                svg = null;
                hideTip();
            }
            return;
        }
        if (!svg || svg.parentNode !== map) {
            svg?.remove();
            svg = document.createElementNS(SVG, 'svg');
            svg.setAttribute('class', 'lanes-connect-overlay');
            map.appendChild(svg);
        }
        // (a redraw keeps the focus where it was)
        if (!focusKey && svg.contains(document.activeElement)) focusKey = (document.activeElement as SVGElement).dataset.key ?? null;
        svg.replaceChildren();
        const overlay = svg;
        const project = (p: Vec) => context.projection(p) as Vec;
        const ends = j.laneEnds.map(e => ({ ...e, at: project(e.point) }));
        const centre: Vec = ends.length
            ? [ends.reduce((s, e) => s + e.at[0], 0) / ends.length, ends.reduce((s, e) => s + e.at[1], 0) / ends.length]
            : [0, 0];
        const el = <K extends keyof SVGElementTagNameMap>(name: K, cls: string, parent: Element = overlay) => {
            const e = document.createElementNS(SVG, name);
            e.setAttribute('class', cls);
            parent.appendChild(e);
            return e;
        };
        /** a road's direction on screen, leaving the junction (`out` is anticlockwise from east, y runs down) */
        const outOf = (arm: number): Vec => {
            const a = (j.arms[arm]?.out ?? 0) * Math.PI / 180;
            return [Math.cos(a), -Math.sin(a)];
        };
        /**
         * the preview of a connection, as the engine draws a plain one: a cubic curve whose handles run a third of the
         * way along the approach's heading in and the exit's heading out; to the pointer, towards the junction's middle
         */
        const curve = (a: Vec, b: Vec, fromArm: number, toArm: number | null) => {
            const h = Math.hypot(b[0] - a[0], b[1] - a[1]) / 3;
            const inward = outOf(fromArm);
            const c1: Vec = [a[0] - inward[0] * h, a[1] - inward[1] * h];
            const out = toArm === null ? null : outOf(toArm);
            const c2: Vec = out ? [b[0] - out[0] * h, b[1] - out[1] * h]
                : [b[0] + (centre[0] - b[0]) * 0.3, b[1] + (centre[1] - b[1]) * 0.3];
            return `M${a[0]},${a[1]}C${c1[0]},${c1[1]} ${c2[0]},${c2[1]} ${b[0]},${b[1]}`;
        };

        if (subTool !== 'lanes') {
            drawTurns(j, ends, outOf, el);
            if (focusKey) {
                const next = overlay.querySelector<SVGElement>(`[data-key="${focusKey}"]`);
                focusKey = null;
                next?.focus();
            }
            return;
        }

        // the connections: each a solid orange line, paler where it is worked out rather than tagged. A press goes for the
        // turn it makes, with every other lane's connection on it
        const connections = el('g', 'lanes-connect-links');
        const turns = junctionTurns(j);
        const signed = new Set<string>();
        /** where a turn's roads meet the junction: its lines are kept while these stay as they are */
        const endsOf = (turn: { from: number; to: number }) => j.laneEnds.filter(e => e.arm === (e.leaving ? turn.to : turn.from))
            .map(e => e.point.map(v => v.toFixed(6)).join()).join(' ');
        const waysOf = (turn: { from: number; to: number }) => [turn.from, turn.to].map(arm => `${j.arms[arm].way}/${Math.round(j.arms[arm].out)}`).join('-');
        for (const turn of turns) {
            const lines = j.connectors.filter(c => c.from[0] === turn.from && c.to[0] === turn.to).map(c => c.line);
            if (lines.length) allowedLines.set(waysOf(turn), { ends: endsOf(turn), lines });
        }
        const pathOf = (line: Vec[]) => line.map((p, k) => `${k ? 'L' : 'M'}${p.join(',')}`).join('');
        j.connectors.forEach((c, i) => {
            const from = `a${c.from[0]}-${c.from[1]}`;
            const turn = turns.find(x => x.from === c.from[0] && x.to === c.to[0])
                ?? { from: c.from[0], to: c.to[0], state: 'allowed' as const, banned: false, implied: false, uTurn: false, via: false };
            const id = `${turn.from}-${turn.to}`;
            const group = el('g', `lanes-connect-link${c.guessed ? ' guessed' : ''}`
                + `${only && only !== from ? ' faded' : ''}${picked === i ? ' picked' : ''}`, connections);
            group.dataset.turn = id;
            const line = c.line.map(project);
            const d = pathOf(line);
            el('path', 'lanes-connect-link-line', group).setAttribute('d', d);
            const hit = el('path', 'lanes-connect-link-hit', group);
            hit.setAttribute('d', d);
            const label = t('_lanes.connect_map.link_label', {
                from: c.from[1] + 1, fromRoad: roadName(j.arms[c.from[0]].way),
                to: c.to[1] + 1, toRoad: roadName(j.arms[c.to[0]].way)
            });
            const first = !signed.has(id);
            const key = first ? `t${id}` : `l${i}`;
            pressable(hit, j, turn, `${label}. ${turnWords(j, turn)} ${t('_lanes.connect_map.link_hint')}`, () => {
                picked = picked === i ? null : i;
                hideTip();
                focusKey = key;
                draw();
            }, `${turnWords(j, turn)} ${t('_lanes.connect_map.link_tip')}`);
            hit.addEventListener('keydown', event => {
                if (event.key !== 'Delete' && event.key !== 'Backspace') return;
                event.preventDefault();
                event.stopPropagation();
                disconnect(c);
            });
            hit.dataset.key = key;
            signed.add(id);
            if (first && turn.state === 'only') {
                const k = Math.max(1, Math.floor(line.length / 2));
                badge(group, 'only', line[k], [line[k][0] - line[k - 1][0], line[k][1] - line[k - 1][1]], el);
            }
        });
        // the turns banned here, which the engine leads no lane into: red, along the lines they took (or, not seen allowed,
        // from road to road), so the next press on the same spot goes on
        for (const turn of turns.filter(x => x.banned && !(x.uTurn && x.implied))) {
            const [a, b] = [mouth(ends, turn.from, false), mouth(ends, turn.to, true)];
            if (!a || !b) continue;
            const id = `${turn.from}-${turn.to}`;
            const group = el('g', `lanes-connect-link banned${turn.implied ? ' implied' : ''}${only && !only.startsWith(`a${turn.from}-`) ? ' faded' : ''}`, connections);
            group.dataset.turn = id;
            const kept = allowedLines.get(waysOf(turn));
            const paths = kept?.ends === endsOf(turn) ? kept.lines.map(line => pathOf(line.map(project)))
                : [turn.uTurn ? uTurnLoop(a, b, outOf(turn.from)) : curve(a, b, turn.from, turn.to)];
            const drawn = paths.map((d, i) => {
                const line = el('path', 'lanes-connect-link-line', group);
                const hit = el('path', 'lanes-connect-link-hit', group);
                line.setAttribute('d', d);
                hit.setAttribute('d', d);
                hit.dataset.key = i ? `t${id}/${i}` : `t${id}`;
                pressable(hit, j, turn, turnWords(j, turn));
                return line;
            });
            const line = drawn[drawn.length >> 1];
            if (!turn.implied) badge(group, 'banned', middleOf(line, a, b), [1, 0], el);
        }

        // connections from one road's lanes that cross: a mark where they do (lanes from one approach never cross; the
        // yardstick's check 5)
        const lines = j.connectors.map(c => c.line.map(project));
        const crossMarks = el('g', 'lanes-connect-crossings');
        for (const [a, b, at] of crossingConnectors(j.connectors, lines)) {
            const mark = el('circle', 'lanes-connect-cross', crossMarks);
            mark.setAttribute('cx', String(at[0]));
            mark.setAttribute('cy', String(at[1]));
            mark.setAttribute('r', '5');
            el('title', '', mark).textContent = t('_lanes.connect_map.crossing', {
                a: j.connectors[a].from[1] + 1, b: j.connectors[b].from[1] + 1, road: roadName(j.arms[j.connectors[a].from[0]].way)
            });
        }

        // the rings first (beneath), then the nodes
        const rings = el('g', 'lanes-connect-rings');
        const nodes = el('g', 'lanes-connect-nodes');
        const ringEls = new Map<string, SVGGElement>();
        for (const e of ends.filter(e => e.leaving)) {
            const group = el('g', 'lanes-connect-ring', rings);
            group.dataset.key = endKey(e);
            el('circle', 'lanes-connect-hit', group).setAttribute('r', String(HIT_RADIUS));
            el('circle', 'lanes-connect-mark', group).setAttribute('r', '6');
            group.setAttribute('transform', `translate(${e.at[0]},${e.at[1]})`);
            el('title', '', group).textContent = endLabel(e);
            ringEls.set(endKey(e), group);
        }

        if (picked !== null && j.connectors[picked]) moveHandle(j, j.connectors[picked], ends, ringEls, el, curve);

        ends.filter(e => !e.leaving).forEach(from => {
            const key = endKey(from);
            const group = el('g', `lanes-connect-node${only === key ? ' only' : ''}`, nodes);
            group.dataset.key = key;
            el('circle', 'lanes-connect-hit', group).setAttribute('r', String(HIT_RADIUS));
            el('circle', 'lanes-connect-mark', group).setAttribute('r', '6');
            group.setAttribute('transform', `translate(${from.at[0]},${from.at[1]})`);
            group.setAttribute('tabindex', '0');
            group.setAttribute('role', 'button');
            group.setAttribute('aria-label', `${endLabel(from)}. ${t('_lanes.connect_map.node_hint')}`);
            el('title', '', group).textContent = `${endLabel(from)}. ${t('_lanes.connect_map.node_hint')}`;

            const refusals = refusalsFrom(j, from.arm);
            const targets = ends.filter(e => e.leaving);
            const reachable = targets.filter(e => !refusals.has(e.arm));
            /** dims the rings this node can't reach, each saying why; or clears them */
            const markRings = (on: boolean) => {
                for (const e of targets) {
                    const ring = ringEls.get(endKey(e))!;
                    const reason = refusals.get(e.arm);
                    ring.classList.toggle('refused', on && !!reason);
                    ring.classList.toggle('reachable', on && !reason);
                    ring.classList.remove('snapped');
                    ring.querySelector('title')!.textContent = on && reason
                        ? `${endLabel(e)}: ${t(`_lanes.connect_map.refused.${reason}`)}` : endLabel(e);
                }
            };
            // what dropping on a ring writes, asked once per ring while the drag lasts
            const plans = new Map<string, Promise<ConnectPlan | null>>();
            const planFor = (to: End) => {
                const k = endKey(to);
                if (!plans.has(k)) plans.set(k, laneEngineConnectPlan(laneEndOf(j, from), laneEndOf(j, to)));
                return plans.get(k)!;
            };
            let target: (typeof ends)[number] | null = null;
            const snapTo = (to: (typeof ends)[number] | null, tipAt: Vec) => {
                for (const ring of ringEls.values()) ring.classList.remove('snapped');
                target = to;
                if (!to) {
                    showTip(tipAt, t('_lanes.connect_map.drag_hint'));
                    return;
                }
                ringEls.get(endKey(to))!.classList.add('snapped');
                const asking = to;
                planFor(to).then(plan => {
                    if (target === asking) showTip(tipAt, `${endLabel(to)}: ${describePlan(context.graph(), plan)}`);
                });
            };

            // dragging: the curve follows the pointer and snaps to the nearest ring it can reach
            group.addEventListener('pointerdown', down => {
                if (down.button !== 0) return;
                down.stopPropagation();
                const box = overlay.getBoundingClientRect();
                const touch = down.pointerType === 'touch';
                let started = false;
                let line: SVGPathElement | null = null;
                const start = () => {
                    started = true;
                    dragging = true;
                    group.setPointerCapture(down.pointerId);
                    markRings(true);
                    line = el('path', 'lanes-connect-drag');
                };
                const timer = touch ? setTimeout(start, LONG_PRESS_MS) : null;
                if (!touch) {
                    down.preventDefault();
                    start();
                }
                const move = (event: PointerEvent) => {
                    const at: Vec = [event.clientX - box.left, event.clientY - box.top];
                    if (!started) {
                        if (Math.hypot(at[0] - from.at[0], at[1] - from.at[1]) > 8 && timer) clearTimeout(timer);
                        return;
                    }
                    let best: (typeof ends)[number] | null = null;
                    for (const e of reachable) {
                        const d = Math.hypot(e.at[0] - at[0], e.at[1] - at[1]);
                        if (d < SNAP_PX && (!best || d < Math.hypot(best.at[0] - at[0], best.at[1] - at[1]))) best = e;
                    }
                    line?.setAttribute('d', curve(from.at, best ? best.at : at, from.arm, best ? best.arm : null));
                    if (best !== target) snapTo(best, at);
                    else if (tip) {
                        tip.style.left = `${at[0] + 14}px`;
                        tip.style.top = `${at[1] + 14}px`;
                    }
                };
                const up = () => {
                    if (timer) clearTimeout(timer);
                    group.removeEventListener('pointermove', move);
                    group.removeEventListener('pointerup', up);
                    group.removeEventListener('pointercancel', cancel);
                    if (!started) return;
                    dragging = false;
                    hideTip();
                    line?.remove();
                    markRings(false);
                    const to = target;
                    target = null;
                    if (to) {
                        connect(from, to);
                    } else if (!touch) {
                        // a click without a drag: show only this node's connections (again: all of them)
                        only = only === key ? null : key;
                        focusKey = key;
                        draw();
                    }
                };
                const cancel = () => {
                    target = null;
                    up();
                };
                group.addEventListener('pointermove', move);
                group.addEventListener('pointerup', up);
                group.addEventListener('pointercancel', cancel);
            });

            // the keyboard: Enter starts, the arrow keys step through the rings it can reach, Enter connects, Esc stops
            let stepping = -1;
            group.addEventListener('keydown', event => {
                const step = (by: number) => {
                    if (!reachable.length) return;
                    stepping = (stepping + by + reachable.length) % reachable.length;
                    const to = reachable[stepping];
                    snapTo(to, to.at);
                };
                if (stepping < 0 && (event.key === 'Enter' || event.key === ' ')) {
                    markRings(true);
                    if (!reachable.length) {
                        flash(t('_lanes.connect_map.nowhere'));
                        markRings(false);
                    } else {
                        step(1);
                    }
                } else if (stepping >= 0 && ['ArrowRight', 'ArrowDown'].includes(event.key)) {
                    step(1);
                } else if (stepping >= 0 && ['ArrowLeft', 'ArrowUp'].includes(event.key)) {
                    step(-1);
                } else if (stepping >= 0 && event.key === 'Enter') {
                    const to = reachable[stepping];
                    stepping = -1;
                    markRings(false);
                    hideTip();
                    connect(from, to);
                } else if (stepping >= 0 && event.key === 'Escape') {
                    stepping = -1;
                    markRings(false);
                    hideTip();
                } else {
                    return;
                }
                event.preventDefault();
                event.stopPropagation();
            });
            group.addEventListener('blur', () => {
                if (stepping >= 0 && !dragging) {
                    stepping = -1;
                    markRings(false);
                    hideTip();
                }
            });
        });

        if (focusKey) {
            const next = overlay.querySelector<SVGElement>(`[data-key="${focusKey}"]`);
            focusKey = null;
            next?.focus();
        }
    }

    /**
     * Turn restrictions and Via ways: a node at each road's mouth; the picked road's turns as lines, orange where
     * allowed, red with a sign where banned, grey for a U-turn nothing says anything of; a press goes from allowed to
     * banned to the only one
     */
    function drawTurns(j: JunctionHandles, ends: (End & { at: Vec })[], outOf: (arm: number) => Vec,
        el: <K extends keyof SVGElementTagNameMap>(name: K, cls: string, parent?: Element) => SVGElementTagNameMap[K]) {
        const turns = junctionTurns(j).filter(x => subTool !== 'via' || x.via);
        const centre = ends.length ? mean(ends) : [0, 0] as Vec;
        const froms = [...new Set(turns.map(x => x.from))];
        if (turnFrom === null || !froms.includes(turnFrom)) turnFrom = froms[0] ?? null;
        const shownTurns = turns.filter(x => x.from === turnFrom);
        const layer = el('g', 'lanes-connect-turns');
        const name = (arm: number) => `${roadName(j.arms[arm].way)} (${t(`_lanes.junction_panel.side.${compassPoint(j.arms[arm].out)}`)})`;
        for (const turn of shownTurns) {
            const a = mouth(ends, turn.from, false);
            const b = mouth(ends, turn.to, true);
            if (!a || !b) continue;
            const c: Vec = [a[0] + (centre[0] - a[0]) * 0.8, a[1] + (centre[1] - a[1]) * 0.8];
            const d = turn.from === turn.to ? uTurnLoop(a, b, outOf(turn.from)) : `M${a[0]},${a[1]}Q${c[0]},${c[1]} ${b[0]},${b[1]}`;
            const group = el('g', `lanes-connect-turn ${turn.state === 'allowed' && turn.uTurn ? 'u-turn' : turn.state}${turn.implied ? ' implied' : ''}`, layer);
            group.dataset.turn = `${turn.from}-${turn.to}`;
            const line = el('path', 'lanes-connect-turn-line', group);
            line.setAttribute('d', d);
            const hit = el('path', 'lanes-connect-link-hit', group);
            hit.setAttribute('d', d);
            hit.dataset.key = `t${turn.from}-${turn.to}`;
            pressable(hit, j, turn, turnWords(j, turn));
            if (turn.state !== 'allowed' && !turn.implied) badge(group, turn.state, middleOf(line, a, b), [b[0] - a[0], b[1] - a[1]], el);
        }
        // the roads in: pick one to see its turns
        const pickRoad = (arm: number, event: Event) => {
            event.preventDefault();
            event.stopPropagation();
            turnFrom = arm;
            focusKey = `r${arm}`;
            draw();
        };
        const nodes = el('g', 'lanes-connect-nodes');
        for (const arm of froms) {
            const at = mouth(ends, arm, false);
            if (!at) continue;
            const group = el('g', `lanes-connect-node${arm === turnFrom ? ' only' : ''}`, nodes);
            group.dataset.key = `r${arm}`;
            el('circle', 'lanes-connect-hit', group).setAttribute('r', String(HIT_RADIUS));
            el('circle', 'lanes-connect-mark', group).setAttribute('r', '7');
            group.setAttribute('transform', `translate(${at[0]},${at[1]})`);
            group.setAttribute('tabindex', '0');
            group.setAttribute('role', 'button');
            group.setAttribute('aria-pressed', String(arm === turnFrom));
            const label = t('_lanes.connect_map.road_label', { road: name(arm) });
            group.setAttribute('aria-label', label);
            el('title', '', group).textContent = label;
            group.addEventListener('click', event => pickRoad(arm, event));
            group.addEventListener('keydown', event => {
                if (event.key === 'Enter' || event.key === ' ') pickRoad(arm, event);
            });
        }
    }

    context.map().on(`drawn.${NAMESPACE}`, draw).on(`move.${NAMESPACE}`, draw);
    context.on(`enter.${NAMESPACE}`, refresh);
    context.history().on(`change.${NAMESPACE}`, refresh);
    laneStudio(context).on('mode.lanes-connect', refresh);
    redraw = refresh;
}
