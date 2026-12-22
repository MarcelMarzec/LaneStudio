import { t } from '../../core/localizer';
import type { WayId } from '../../osm';
import type { osmWay } from '../../osm/way';
import { utilDisplayLabel } from '../../util/utilDisplayLabel';
import { actionConnectPlan } from '../actions/connect_on_model';
import { laneEngineConnectPlan, laneEngineDisconnectPlan, laneEngineJunctionAt, laneEngineRestrictPlan } from '../engine/bridge';
import { laneEngineCanvasStats } from '../engine/canvas';
import type { ConnectPlan, JunctionHandles, LaneEnd } from '../engine/protocol';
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
    /** a turn restriction bans it */
    banned: boolean;
    /** the `no_*` restriction from this road into that one, if there is one */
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
            const restriction = junction.restrictions.find(r => r[0] === a && r[1] === e && r[3].startsWith('no_'));
            out.push({
                from: a, to: e, banned: reason === 'banned' || !!restriction,
                relation: restriction?.[2], value: restriction?.[3],
                uTurn: reason === 'u_turn', via: junction.arms[a].node !== junction.arms[e].node
            });
        }
    }
    return out;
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

/** the engine's lane end for a node or ring: its way, the junction node the way reaches, its place from the left */
export function laneEndOf(junction: JunctionHandles, end: { arm: number; lane: number }): LaneEnd {
    const arm = junction.arms[end.arm];
    return { way: arm.way, node: arm.node, next: arm.next, lane: end.lane };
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
 * can't reach are dimmed with why. Click a connection and press Delete to take it away; click a node to see only its
 * connections. Touch: a long press on a node starts the drag.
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

    /** asks the engine for the selected node's junction (after any batch the change queued has gone) */
    function refresh() {
        const node = shown() ? selectedNode() : null;
        if (node !== junctionNode) {
            only = null;
            picked = null;
            turnFrom = null;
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
            laneEngineJunctionAt(node).then(answer => {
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
        (context.ui() as any).flash.iconName('#iD-icon-no').label(() => text)();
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

    async function toggleTurn(turn: JunctionTurn) {
        const j = junction;
        if (!j) return;
        const road = (arm: number) => ({ way: j.arms[arm].way, node: j.arms[arm].node, next: j.arms[arm].next });
        const plan = await laneEngineRestrictPlan(road(turn.from), road(turn.to));
        const action = plan && actionConnectPlan(plan);
        if (!action) {
            flash(describePlan(context.graph(), plan));
            return;
        }
        focusKey = `t${turn.from}-${turn.to}`;
        context.perform(action, t(plan.kind === 'restriction' && !plan.value
            ? '_lanes.connect_map.annotation_allow' : '_lanes.connect_map.annotation_ban'));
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
            drawTurns(j, ends, el);
            if (focusKey) {
                const next = overlay.querySelector<SVGElement>(`[data-key="${focusKey}"]`);
                focusKey = null;
                next?.focus();
            }
            return;
        }

        // the connections: each a ribbon, dashed where guessed, red where it folds and is drawn straight
        const connections = el('g', 'lanes-connect-links');
        j.connectors.forEach((c, i) => {
            const from = `a${c.from[0]}-${c.from[1]}`;
            const group = el('g', `lanes-connect-link${c.guessed ? ' guessed' : ''}${c.flagged ? ' flagged' : ''}`
                + `${only && only !== from ? ' faded' : ''}${picked === i ? ' picked' : ''}`, connections);
            const d = c.line.map((p, k) => `${k ? 'L' : 'M'}${project(p).join(',')}`).join('');
            el('path', 'lanes-connect-link-line', group).setAttribute('d', d);
            const hit = el('path', 'lanes-connect-link-hit', group);
            hit.setAttribute('d', d);
            hit.setAttribute('tabindex', '0');
            hit.setAttribute('role', 'button');
            const label = t('_lanes.connect_map.link_label', {
                from: c.from[1] + 1, fromRoad: roadName(j.arms[c.from[0]].way),
                to: c.to[1] + 1, toRoad: roadName(j.arms[c.to[0]].way)
            });
            hit.setAttribute('aria-label', label);
            el('title', '', hit).textContent = `${label}. ${t('_lanes.connect_map.link_hint')}`;
            hit.addEventListener('click', event => {
                event.stopPropagation();
                picked = picked === i ? null : i;
                focusKey = `l${i}`;
                draw();
            });
            hit.addEventListener('keydown', event => {
                if (event.key === 'Delete' || event.key === 'Backspace') {
                    event.preventDefault();
                    event.stopPropagation();
                    disconnect(c);
                } else if (event.key === 'Enter' || event.key === ' ') {
                    event.preventDefault();
                    event.stopPropagation();
                    picked = picked === i ? null : i;
                    focusKey = `l${i}`;
                    draw();
                }
            });
            hit.dataset.key = `l${i}`;
        });

        // connections from one road's lanes that cross: red, with a mark where they do (lanes from one approach
        // never cross; the yardstick's check 5)
        const lines = j.connectors.map(c => c.line.map(project));
        const crossMarks = el('g', 'lanes-connect-crossings');
        const crossing = new Set<number>();
        for (const [a, b, at] of crossingConnectors(j.connectors, lines)) {
            crossing.add(a);
            crossing.add(b);
            const mark = el('circle', 'lanes-connect-cross', crossMarks);
            mark.setAttribute('cx', String(at[0]));
            mark.setAttribute('cy', String(at[1]));
            mark.setAttribute('r', '5');
            el('title', '', mark).textContent = t('_lanes.connect_map.crossing', {
                a: j.connectors[a].from[1] + 1, b: j.connectors[b].from[1] + 1, road: roadName(j.arms[j.connectors[a].from[0]].way)
            });
        }
        connections.querySelectorAll<SVGGElement>(':scope > g').forEach((group, i) => group.classList.toggle('crossing', crossing.has(i)));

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
     * Turn restrictions and Via ways: a node at each road's mouth; the picked road's turns as arrows, green where
     * allowed, red and crossed where a restriction bans them, grey for a U-turn; click or Enter bans or allows one
     */
    function drawTurns(j: JunctionHandles, ends: (End & { at: Vec })[],
        el: <K extends keyof SVGElementTagNameMap>(name: K, cls: string, parent?: Element) => SVGElementTagNameMap[K]) {
        const turns = junctionTurns(j).filter(x => subTool !== 'via' || x.via);
        const mean = (list: { at: Vec }[]): Vec => [list.reduce((s, e) => s + e.at[0], 0) / list.length,
            list.reduce((s, e) => s + e.at[1], 0) / list.length];
        const mouth = (arm: number, leaving: boolean): Vec | null => {
            const list = ends.filter(e => e.arm === arm && e.leaving === leaving);
            return list.length ? mean(list) : null;
        };
        const centre = ends.length ? mean(ends) : [0, 0] as Vec;
        const froms = [...new Set(turns.map(x => x.from))];
        if (turnFrom === null || !froms.includes(turnFrom)) turnFrom = froms[0] ?? null;
        const shownTurns = turns.filter(x => x.from === turnFrom);
        const layer = el('g', 'lanes-connect-turns');
        const name = (arm: number) => `${roadName(j.arms[arm].way)} (${t(`_lanes.junction_panel.side.${compassPoint(j.arms[arm].out)}`)})`;
        for (const turn of shownTurns) {
            const a = mouth(turn.from, false);
            const b = mouth(turn.to, true);
            if (!a || !b) continue;
            const c: Vec = turn.from === turn.to
                ? [a[0] + (centre[0] - a[0]) * 1.2, a[1] + (centre[1] - a[1]) * 1.2]
                : [a[0] + (centre[0] - a[0]) * 0.8, a[1] + (centre[1] - a[1]) * 0.8];
            const d = `M${a[0]},${a[1]}Q${c[0]},${c[1]} ${b[0]},${b[1]}`;
            const state = turn.banned ? 'banned' : turn.uTurn ? 'u-turn' : 'allowed';
            const group = el('g', `lanes-connect-turn ${state}`, layer);
            el('path', 'lanes-connect-turn-line', group).setAttribute('d', d);
            if (turn.banned) {
                // a cross half way along
                const m: Vec = [(a[0] + 2 * c[0] + b[0]) / 4, (a[1] + 2 * c[1] + b[1]) / 4];
                el('path', 'lanes-connect-turn-ban', group)
                    .setAttribute('d', `M${m[0] - 6},${m[1] - 6}L${m[0] + 6},${m[1] + 6}M${m[0] + 6},${m[1] - 6}L${m[0] - 6},${m[1] + 6}`);
            }
            const hit = el('path', 'lanes-connect-link-hit', group);
            hit.setAttribute('d', d);
            hit.setAttribute('tabindex', '0');
            hit.setAttribute('role', 'button');
            hit.dataset.key = `t${turn.from}-${turn.to}`;
            const label = t(`_lanes.connect_map.turn_${state.replace('-', '_')}`, {
                from: name(turn.from), to: name(turn.to), tag: turn.value ? `restriction=${turn.value}` : ''
            });
            const hint = t(turn.banned ? '_lanes.connect_map.turn_allow_hint' : '_lanes.connect_map.turn_ban_hint');
            hit.setAttribute('aria-label', `${label}. ${hint}`);
            el('title', '', hit).textContent = `${label}. ${hint}`;
            hit.addEventListener('click', event => {
                event.stopPropagation();
                toggleTurn(turn);
            });
            hit.addEventListener('keydown', event => {
                if (event.key === 'Enter' || event.key === ' ') {
                    event.preventDefault();
                    event.stopPropagation();
                    toggleTurn(turn);
                }
            });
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
            const at = mouth(arm, false);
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
