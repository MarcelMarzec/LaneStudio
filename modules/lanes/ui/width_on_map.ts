import { t } from '../../core/localizer';
import { actionChangeTags } from '../../actions/change_tags';
import type { Action } from '../../core/history';
import type { osmWay } from '../../osm/way';
import type { WayId } from '../../osm';
import { actionChangeLanes } from '../actions/change_lanes';
import { actionPaintLane } from '../actions/paint_lane';
import { laneLayout, placementKey } from '../geometry/layout';
import { laneEngineCanvasStats, laneEnginePick } from '../engine/canvas';
import { laneEngineWayEdges } from '../engine/bridge';
import type { WayEdges } from '../engine/protocol';
import { laneTools } from '../core/lane_tools';
import { parseLanes, setLaneValue } from '../model';
import type { LaneDirection, LaneRef } from '../model/types';
import { alongWay } from './place_on_map';
import { placementPicks, withPlacement, type PlacementPick } from './placement';

type Vec = [number, number];
type Tags = Record<string, string>;

const NAMESPACE = 'lanes-width-map';
/** iD's Earth radius, as its projection measures metres */
const EARTH_RADIUS_M = 6378137;
/** the narrowest a lane can be dragged to, in metres */
export const NARROWEST_M = 1;
/** a kerb handle snaps to a mapped kerb this close, in metres */
export const SNAP_M = 0.5;
/** the way line counts as on a lane edge or middle this close to it, in metres (the engine's SUGGEST_M) */
export const ON_M = 0.3;
/** how far a key press moves a handle, in metres */
const STEP_M = 0.1;

/** `forward:0` as a lane ref */
export function laneRefOf(text: string): LaneRef {
    const [direction, index] = text.split(':');
    return { direction: direction as LaneDirection, index: Number(index) };
}

/**
 * The lane edges after edge `k` is dragged to `p` (metres across the road from the way line, right positive): an edge
 * between lanes trades width between them; a kerb widens or narrows its lane, the other kerb staying where it is.
 * Widths are kept to tenths of a metre; null where a lane would be narrower than `NARROWEST_M`.
 */
export function edgesAfterDrag(edges: number[], k: number, p: number): number[] | null {
    const next = [...edges];
    next[k] = p;
    // (widths to tenths, measured from the edge that stays put)
    const widths = next.slice(1).map((e, i) => Math.round((e - next[i]) * 10) / 10);
    if (widths.some(w => w < NARROWEST_M)) return null;
    const out = [k === edges.length - 1 ? edges[0] : k === 0 ? edges[edges.length - 1] - widths.reduce((a, b) => a + b, 0) : edges[0]];
    for (const w of widths) out.push(out[out.length - 1] + w);
    return out;
}

/** Where a pick's lane edge or middle is across the road, given the edges */
const slotAt = (edges: number[], slot: number) => (Number.isInteger(slot) ? edges[slot] : (edges[Math.floor(slot)] + edges[Math.ceil(slot)]) / 2);

/**
 * What the way's `placement` should say once its lanes are `edges` across the road (the way line at 0): left as it is
 * (`undefined`) where it still holds, or where a lane edge was dragged and nothing fits; else the pick the way line
 * is on (within `ON_M`), or `null` for none, the carriageway's middle. A dragged kerb moves the middle, so then the
 * nearest of the picks and the middle is taken. Placement split at the way's ends, or `transition`, is left alone.
 * A way with no placement is judged without the fit's move (`fitted`), as its tags alone place it: the fit moves it
 * again.
 */
export function placementAfterDrag(tags: Tags, picks: PlacementPick[], drawn: number[], kerb: boolean, fitted = 0): PlacementPick | null | undefined {
    const keys = Object.keys(tags).filter(key => placementKey.test(key));
    if (keys.some(key => /:(start|end)$/.test(key) || tags[key].trim() === 'transition')) return undefined;
    const current = picks.find(p => tags[p.key] === p.value);
    const edges = current ? drawn : drawn.map(e => e - fitted);
    const middle = Math.abs((edges[0] + edges[edges.length - 1]) / 2);
    if (current ? Math.abs(slotAt(edges, current.slot)) <= ON_M : middle <= ON_M) return undefined;
    let best: PlacementPick | undefined;
    for (const p of picks) {
        if (!best || Math.abs(slotAt(edges, p.slot)) < Math.abs(slotAt(edges, best.slot))) best = p;
    }
    const off = best ? Math.abs(slotAt(edges, best.slot)) : Infinity;
    if (off <= ON_M && off <= middle) return best;
    if (middle <= ON_M) return current ? null : undefined;
    if (!kerb) return undefined;
    if (middle < off) return current ? null : undefined;
    return best;
}

/**
 * Width on the model (plan step 3f), as one undo: the lanes' widths from `edges` written to `width:lanes`, and
 * `placement` as `placementAfterDrag` says
 */
export function actionWidthOnModel(wayID: WayId, refs: LaneRef[], edges: number[], kerb: boolean, fitted = 0): Action {
    return graph => {
        const way = graph.entity(wayID) as osmWay;
        const picks = placementPicks(laneLayout(way, graph));
        const values = refs.map((_, i) => String(Math.round((edges[i + 1] - edges[i]) * 10) / 10));
        let next = actionChangeLanes(wayID, m => refs.reduce((acc, ref, i) => setLaneValue(acc, ref, 'width:lanes', values[i]), m))(graph);
        const placed = placementAfterDrag(way.tags, picks, edges, kerb, fitted);
        if (placed !== undefined) {
            const tags = (next.entity(wayID) as osmWay).tags;
            next = actionChangeTags(wayID, placed ? withPlacement(tags, placed, placed) : withPlacement(tags, undefined, undefined))(next);
        }
        return next;
    };
}

/** Where mapped kerbs (`barrier=kerb` ways, `area:highway` outlines) cross a line on screen, as shares along it */
export function kerbsCrossing(lines: Vec[][], a: Vec, b: Vec): number[] {
    const out: number[] = [];
    const d: Vec = [b[0] - a[0], b[1] - a[1]];
    for (const line of lines) {
        for (let i = 1; i < line.length; i++) {
            const [p, q] = [line[i - 1], line[i]];
            const e: Vec = [q[0] - p[0], q[1] - p[1]];
            const den = d[0] * e[1] - d[1] * e[0];
            if (Math.abs(den) < 1e-12) continue;
            const s = ((p[0] - a[0]) * e[1] - (p[1] - a[1]) * e[0]) / den;
            const u = ((p[0] - a[0]) * d[1] - (p[1] - a[1]) * d[0]) / den;
            if (s >= 0 && s <= 1 && u >= 0 && u <= 1) out.push(s);
        }
    }
    return out;
}

/**
 * Paint and Width on the model (plan step 3f), while the new engine draws lanes. Paint: a click paints the lane the
 * engine draws under the pointer (the lane layer's pick), not today's drawing under it. Width: handles across the
 * selected way half way along it, on each lane edge where the engine draws it; drag one (or focus it and use the arrow
 * keys) to trade width between the lanes either side, or drag a kerb to widen or narrow its lane, the other kerb
 * staying put and snapping to mapped kerbs. It writes `width:lanes`, and `placement` where the way line now sits on
 * another lane edge or middle.
 */
export function uiWidthOnMap(context: iD.Context) {
    const tools = laneTools(context);
    let svg: SVGSVGElement | null = null;
    let edges: WayEdges | null = null;
    let edgesFor: string | null = null;
    let asked = 0;
    let focus: number | null = null;

    const running = () => laneEngineCanvasStats().layer === 'lanes';
    const way = (): osmWay | null => {
        const ids = context.selectedIDs();
        if (ids.length !== 1 || !ids[0].startsWith('w')) return null;
        const entity = context.hasEntity(ids[0]) as osmWay | undefined;
        return entity?.type === 'way' ? entity : null;
    };

    function ask() {
        const road = running() && tools.tool() === 'width' ? way() : null;
        if (!road) {
            edges = null;
            edgesFor = null;
            draw();
            return;
        }
        const mine = ++asked;
        // (after the batch the last change queued)
        setTimeout(() => {
            laneEngineWayEdges(road.id).then(answer => {
                if (mine !== asked) return;
                edges = answer;
                edgesFor = road.id;
                draw();
            }).catch(() => {});
        }, 0);
    }

    function draw() {
        const map = context.container().select<HTMLElement>('.main-map').node();
        const road = running() && tools.tool() === 'width' ? way() : null;
        const shown = road && edges && edgesFor === road.id && edges.edges.length > 1 && context.map().zoom() >= 18
            && !parseLanes(road.tags).keys['width:lanes']?.readonly;
        if (!map || !road || !edges || !shown) {
            svg?.remove();
            svg = null;
            return;
        }
        if (!svg || svg.parentNode !== map) {
            svg?.remove();
            svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
            svg.setAttribute('class', 'lanes-place-overlay lanes-width-overlay');
            map.appendChild(svg);
        }
        svg.replaceChildren();
        const overlay = svg;
        const graph = context.graph();
        const nodes = graph.childNodes(road);
        const points = nodes.map(node => context.projection(node.loc) as Vec);
        const place = alongWay(points, 0.5);
        if (!place) return;
        const pxPerMetre = context.projection.scale() / (EARTH_RADIUS_M * Math.cos(nodes[0].loc[1] * Math.PI / 180));
        const right: Vec = [-place.direction[1], place.direction[0]];
        const across = (m: number): Vec => [place.at[0] + right[0] * m * pxPerMetre, place.at[1] + right[1] * m * pxPerMetre];
        const metresAt = (x: number, y: number) => ((x - place.at[0]) * right[0] + (y - place.at[1]) * right[1]) / pxPerMetre;
        const now = edges.edges;
        const n = now.length - 1;
        const refs = edges.refs.map(laneRefOf);
        const fitted = edges.fitted;

        // mapped kerbs crossing the rail, out to 15 m beyond each kerb
        const [railFrom, railTo] = [now[0] - 15, now[n] + 15];
        const [a, b] = [across(railFrom), across(railTo)];
        const extent = road.extent(graph).padByMeters(30);
        const kerbLines = context.history().intersects(extent)
            .filter(e => e.type === 'way' && e.id !== road.id && (e.tags.barrier === 'kerb' || !!e.tags['area:highway']))
            .map(e => graph.childNodes(e as osmWay).map(node => context.projection(node.loc) as Vec));
        const kerbs = kerbsCrossing(kerbLines, a, b).map(s => railFrom + s * (railTo - railFrom));

        const line = (cls: string, p: Vec, q: Vec) => {
            const el = document.createElementNS('http://www.w3.org/2000/svg', 'line');
            el.setAttribute('class', cls);
            el.setAttribute('x1', String(p[0]));
            el.setAttribute('y1', String(p[1]));
            el.setAttribute('x2', String(q[0]));
            el.setAttribute('y2', String(q[1]));
            overlay.appendChild(el);
            return el;
        };
        line('lanes-place-rail', across(now[0]), across(now[n]));
        for (const k of kerbs) {
            const at = across(k);
            const tick = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
            tick.setAttribute('class', 'lanes-width-kerb');
            tick.setAttribute('cx', String(at[0]));
            tick.setAttribute('cy', String(at[1]));
            tick.setAttribute('r', '3');
            overlay.appendChild(tick);
        }

        const write = (k: number, to: number[]) => {
            context.perform(actionWidthOnModel(road.id, refs, to, k === 0 || k === n, fitted), t('_lanes.annotation.width'));
        };
        const target = (k: number, m: number) => {
            let p = m;
            if (k === 0 || k === n) {
                const near = kerbs.filter(c => Math.abs(c - m) <= SNAP_M).sort((x, y) => Math.abs(x - m) - Math.abs(y - m))[0];
                if (near !== undefined) p = near;
            }
            return edgesAfterDrag(now, k, p);
        };

        now.forEach((e, k) => {
            const at = across(e);
            const knob = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
            const kerb = k === 0 || k === n;
            knob.setAttribute('class', `lanes-width-knob${kerb ? ' kerb' : ''}`);
            knob.setAttribute('x', String(at[0] - 5));
            knob.setAttribute('y', String(at[1] - 5));
            knob.setAttribute('width', '10');
            knob.setAttribute('height', '10');
            knob.setAttribute('rx', '2');
            knob.setAttribute('tabindex', '0');
            knob.setAttribute('role', 'slider');
            const label = k === 0 ? t('_lanes.width_map.left_kerb') : k === n ? t('_lanes.width_map.right_kerb')
                : t('_lanes.width_map.edge', { a: k, b: k + 1 });
            knob.setAttribute('aria-label', label);
            const widthsText = () => now.slice(1).map((x, i) => (x - now[i]).toFixed(1)).join(' | ');
            knob.setAttribute('aria-valuetext', t('_lanes.width_map.widths', { widths: widthsText() }));
            const title = document.createElementNS('http://www.w3.org/2000/svg', 'title');
            title.textContent = `${label}: ${widthsText()} m`;
            knob.appendChild(title);

            knob.addEventListener('pointerdown', down => {
                down.preventDefault();
                down.stopPropagation();
                knob.setPointerCapture(down.pointerId);
                const box = overlay.getBoundingClientRect();
                // (the knob and the widths follow the pointer; the tags are written once, on letting go)
                let to: number[] | null = null;
                const shown = document.createElementNS('http://www.w3.org/2000/svg', 'text');
                shown.setAttribute('class', 'lanes-width-label');
                overlay.appendChild(shown);
                const drag = (event: PointerEvent) => {
                    const next = target(k, metresAt(event.clientX - box.left, event.clientY - box.top));
                    if (!next) return;
                    to = next;
                    const p = across(next[k]);
                    knob.setAttribute('x', String(p[0] - 5));
                    knob.setAttribute('y', String(p[1] - 5));
                    shown.setAttribute('x', String(p[0]));
                    shown.setAttribute('y', String(p[1] - 10));
                    shown.textContent = `${next.slice(1).map((x, i) => (x - next[i]).toFixed(1)).join(' | ')} m`;
                };
                const up = () => {
                    knob.removeEventListener('pointermove', drag);
                    knob.removeEventListener('pointerup', up);
                    knob.removeEventListener('pointercancel', up);
                    shown.remove();
                    if (to) write(k, to);
                };
                knob.addEventListener('pointermove', drag);
                knob.addEventListener('pointerup', up);
                knob.addEventListener('pointercancel', up);
            });
            knob.addEventListener('keydown', event => {
                // (towards the way's right on screen for ArrowRight and ArrowUp)
                const step = event.key === 'ArrowRight' || event.key === 'ArrowUp' ? STEP_M
                    : event.key === 'ArrowLeft' || event.key === 'ArrowDown' ? -STEP_M : 0;
                if (!step) return;
                event.preventDefault();
                event.stopPropagation();
                const to = edgesAfterDrag(now, k, now[k] + step);
                if (!to) return;
                focus = k;
                write(k, to);
            });
            overlay.appendChild(knob);
            if (focus === k) {
                knob.focus();
                focus = null;
            }
        });
    }

    // Paint on the model: the lane the engine draws under the pointer, before today's drawing under it hears the click
    const paintOnModel = (event: MouseEvent) => {
        if (!running() || tools.tool() !== 'paint') return;
        const map = context.container().select<HTMLElement>('.main-map').node();
        if (!map) return;
        const box = map.getBoundingClientRect();
        const picked = laneEnginePick(event.clientX - box.left, event.clientY - box.top);
        const wayID = picked?.way as WayId | undefined;
        if (!picked || !wayID || !context.hasEntity(wayID)) return;
        const paint = actionPaintLane(context.graph(), wayID, laneRefOf(picked.ref), tools.paint());
        event.preventDefault();
        event.stopPropagation();
        if (paint) context.perform(paint.action, paint.annotation);
    };
    let listening: HTMLElement | null = null;
    const listen = () => {
        const map = context.container().select<HTMLElement>('.main-map').node();
        if (!map || map === listening) return;
        listening?.removeEventListener('click', paintOnModel, true);
        map.addEventListener('click', paintOnModel, true);
        listening = map;
    };

    context.map().on(`drawn.${NAMESPACE}`, () => {
        listen();
        draw();
    }).on(`move.${NAMESPACE}`, draw);
    context.on(`enter.${NAMESPACE}`, ask);
    context.history().on(`change.${NAMESPACE}`, ask);
    tools.on(`change.${NAMESPACE}`, ask);
}
