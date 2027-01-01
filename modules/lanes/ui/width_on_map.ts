import { t } from '../../core/localizer';
import { actionChangeTags } from '../../actions/change_tags';
import { behaviorSnapping } from '../../behavior/snapping';
import type { Action } from '../../core/history';
import type { osmWay } from '../../osm/way';
import type { WayId } from '../../osm';
import { actionChangeLanes } from '../actions/change_lanes';
import { laneLayout, laneWidthScale, placementKey, stripOnCarriageway } from '../geometry/layout';
import { laneEngineCanvasStats } from '../engine/canvas';
import { laneEngineWayEdges } from '../engine/bridge';
import { laneEngineOnPieces, laneEnginePieces } from '../engine/pieces';
import type { WayEdges } from '../engine/protocol';
import { laneTools } from '../core/lane_tools';
import { laneRefOf, parseLanes, setLaneValue } from '../model';
import type { LaneRef } from '../model/types';
import { hasWidthEnds, roadWidthKey, widthEnds, withRoadWidth, type WidthEnd } from '../model/widths';
import { alongWay } from './place_on_map';
import { placementPicks, slotAt, withPlacement, type PlacementPick } from './placement';

type Vec = [number, number];
type Tags = Record<string, string>;

/** Where handles are across the road: half way along it, or near its first or last node */
type Rail = 'way' | WidthEnd;
const rails: readonly Rail[] = ['start', 'way', 'end'];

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
/** at an end of the road, a lane dragged narrower than this closes to nothing, in metres */
const CLOSES_M = 0.5;
/** how far from the road's ends their handles are, clear of the junction: in metres, and as shares of its length */
const END_AT = { metres: 15, least: 0.06, most: 0.2 };

/**
 * The lane edges after edge `k` is dragged to `p` (metres across the road from the way line, right positive): an edge
 * between lanes trades width between them; a kerb widens or narrows its lane, the other kerb staying where it is.
 * The lane dragged is kept to tenths of a metre; null where a lane would be narrower than `NARROWEST_M`. At an end of
 * the road (`atEnd`) a lane can close to nothing, so it stops there instead.
 */
export function edgesAfterDrag(edges: number[], k: number, p: number, atEnd = false): number[] | null {
    const [before, after] = [edges[k - 1] ?? -Infinity, edges[k + 1] ?? Infinity];
    const tenths = (m: number) => Math.round(m * 10) / 10;
    const out = [...edges];
    if (atEnd && p - before < CLOSES_M) out[k] = before;
    else if (atEnd && after - p < CLOSES_M) out[k] = after;
    else out[k] = k === 0 ? after - tenths(after - p) : before + tenths(p - before);
    if (!atEnd && out.slice(1).some((e, i) => (i === k - 1 || i === k) && e - out[i] < NARROWEST_M - 1e-9)) return null;
    return out;
}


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

/** The width a road's own `width` says once its lanes add up to `lanes`: with the strips on the carriageway beside them */
function kerbToKerb(way: osmWay, graph: iD.Graph, lanes: number): string {
    const { left, right } = laneLayout(way, graph).roadside;
    const strips = [...left, ...right].reduce((sum, strip) => sum + (stripOnCarriageway(strip) ? strip.width : 0), 0);
    return String(Math.round((lanes + strips) * 10) / 10);
}

const widthsOf = (edges: number[]) => edges.slice(1).map((e, i) => Math.round((e - edges[i]) * 100) / 100);
const sumOf = (widths: number[]) => widths.reduce((sum, w) => sum + w, 0);

/**
 * Width on the model (plan step 3f), as one undo: the lanes' widths from `edges` written to `width:lanes`, the road's
 * own `width` kept in step where a kerb moved, and `placement` as `placementAfterDrag` says
 */
export function actionWidthOnModel(wayID: WayId, refs: LaneRef[], edges: number[], kerb: boolean, fitted = 0): Action {
    return graph => {
        const way = graph.entity(wayID) as osmWay;
        const picks = placementPicks(laneLayout(way, graph));
        const widths = widthsOf(edges);
        let next = actionChangeLanes(wayID, m => refs.reduce((acc, ref, i) => setLaneValue(acc, ref, 'width:lanes', String(widths[i])), m))(graph);
        let tags = (next.entity(wayID) as osmWay).tags;
        if (kerb && tags[roadWidthKey(tags)]) tags = withRoadWidth(tags, kerbToKerb(way, graph, sumOf(widths)));
        const placed = placementAfterDrag(way.tags, picks, edges, kerb, fitted);
        if (placed !== undefined) tags = withPlacement(tags, placed ?? undefined, placed ?? undefined);
        next = actionChangeTags(wayID, tags)(next);
        return next;
    };
}

/**
 * What the way's `placement` should say once its lanes are `drawn` across the road at each end, one of them (`end`)
 * dragged there: `undefined` where it still holds, else the pick for each end. One pick that both ends are on is
 * the whole way's (a lane opening beside the ones that carry on), before a pick of each end's own.
 */
export function placementAfterEndDrag(tags: Tags, picks: PlacementPick[], drawn: Record<WidthEnd, number[]>, end: WidthEnd, kerb: boolean,
    fitted = 0): Record<WidthEnd, PlacementPick> | undefined {
    const keys = Object.keys(tags).filter(key => placementKey.test(key));
    if (keys.some(key => tags[key].trim() === 'transition')) return undefined;
    const tagged = (at: WidthEnd) => picks.find(p => tags[`${p.key}:${at}`] === p.value) ?? picks.find(p => tags[p.key] === p.value);
    const edgesAt = (at: WidthEnd) => (keys.length ? drawn[at] : drawn[at].map(e => e - fitted));
    const off = (at: WidthEnd, pick?: PlacementPick) => {
        const edges = edgesAt(at);
        return Math.abs(pick ? slotAt(edges, pick.slot) : (edges[0] + edges[edges.length - 1]) / 2);
    };
    if (off(end, tagged(end)) <= ON_M) return undefined;
    const nearest = (far: (pick: PlacementPick) => number) => picks.reduce<PlacementPick | undefined>((best, p) => (!best || far(p) < far(best) ? p : best), undefined);
    const both = nearest(p => Math.max(off('start', p), off('end', p)));
    if (both && Math.max(off('start', both), off('end', both)) <= ON_M) return { start: both, end: both };
    const other: WidthEnd = end === 'start' ? 'end' : 'start';
    const here = nearest(p => off(end, p));
    const there = tagged(other) ?? nearest(p => off(other, p));
    // (a line between lanes dragged where nothing fits leaves the way where it is, as half way along)
    if (!here || !there || (!kerb && off(end, here) > ON_M)) return undefined;
    return { [end]: here, [other]: there } as Record<WidthEnd, PlacementPick>;
}

/**
 * A width at one end of the road on the model, as one undo: `width:lanes:start` (or `:end`) for the lanes that are not as
 * wide there as along the rest of the road, as the wiki's examples leave the others out (`||0`: the third lane opens
 * from nothing), and `placement` as `placementAfterEndDrag` says. A road with a `width:start` of its own has every lane
 * given and its own kept in step.
 */
export function actionWidthAtEnd(wayID: WayId, refs: LaneRef[], drawn: Record<WidthEnd, number[]>, end: WidthEnd, kerb: boolean, fitted = 0): Action {
    return graph => {
        const way = graph.entity(wayID) as osmWay;
        const layout = laneLayout(way, graph);
        const scale = laneWidthScale();
        const widths = widthsOf(drawn[end]);
        const own = way.tags[roadWidthKey(way.tags, end)];
        const values = widths.map((w, i) => (!own && Math.abs(w - layout.lanes[i].width / scale) < 0.02 ? '' : String(w)));
        const next = actionChangeLanes(wayID, m => refs.reduce((acc, ref, i) => setLaneValue(acc, ref, `width:lanes:${end}`, values[i]), m))(graph);
        let tags = (next.entity(wayID) as osmWay).tags;
        if (own) tags = withRoadWidth(tags, kerbToKerb(way, graph, sumOf(widths)), end);
        const placed = placementAfterEndDrag(way.tags, placementPicks(layout), drawn, end, kerb, fitted);
        if (placed) tags = withPlacement(tags, placed.start, placed.end);
        return actionChangeTags(wayID, tags)(next);
    };
}

/** An SVG element with its attributes */
function svgNode<K extends keyof SVGElementTagNameMap>(name: K, attributes: Record<string, string | number>): SVGElementTagNameMap[K] {
    const node = document.createElementNS('http://www.w3.org/2000/svg', name);
    for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, String(value));
    return node;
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
 * Width on the model (plan step 3f), while the new engine draws lanes: handles across the selected way, on each lane
 * edge where the engine draws it, half way along it and near each end (S and E, its first and last node). Drag one (or
 * focus it and use the arrow keys) to trade width between the lanes either side, or drag a kerb to widen or narrow its
 * lane, the other kerb staying put and snapping to mapped kerbs. The middle ones write `width:lanes`, those at an end
 * `width:lanes:start` or `width:lanes:end` (a lane can close to nothing there), and both `placement` where the way line
 * now sits on another lane edge or middle. A road tagged with a width at an end has the handles at its ends only.
 */
export function uiWidthOnMap(context: iD.Context) {
    const tools = laneTools(context);
    let svg: SVGSVGElement | null = null;
    let edges: WayEdges | null = null;
    let edgesFor: string | null = null;
    let asked = 0;
    let focus: { rail: Rail; k: number } | null = null;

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
        const graph = context.graph();
        const nodes = graph.childNodes(road);
        const points = nodes.map(node => context.projection(node.loc) as Vec);
        const pxPerMetre = context.projection.scale() / (EARTH_RADIUS_M * Math.cos(nodes[0].loc[1] * Math.PI / 180));
        const length = points.slice(1).reduce((sum, p, i) => sum + Math.hypot(p[0] - points[i][0], p[1] - points[i][1]), 0) / pxPerMetre;
        const end = Math.max(END_AT.least, Math.min(END_AT.most, END_AT.metres / length));
        const shares: Record<Rail, number> = { start: end, way: 0.5, end: 1 - end };
        const kerbLines = context.history().intersects(road.extent(graph).padByMeters(30))
            .filter(e => e.type === 'way' && e.id !== road.id && (e.tags.barrier === 'kerb' || !!e.tags['area:highway']))
            .map(e => graph.childNodes(e as osmWay).map(node => context.projection(node.loc) as Vec));
        for (const rail of hasWidthEnds(road.tags) ? widthEnds : rails) {
            const place = alongWay(points, shares[rail]);
            if (place) drawRail({ overlay: svg, road, edges, rail, place, pxPerMetre, kerbLines });
        }
    }

    /** The handles across the road at one place along it, with each lane's width between them */
    function drawRail({ overlay, road, edges, rail, place, pxPerMetre, kerbLines }: {
        overlay: SVGSVGElement; road: osmWay; edges: WayEdges; rail: Rail; place: { at: Vec; direction: Vec }; pxPerMetre: number; kerbLines: Vec[][];
    }) {
        const right: Vec = [-place.direction[1], place.direction[0]];
        const across = (m: number): Vec => [place.at[0] + right[0] * m * pxPerMetre, place.at[1] + right[1] * m * pxPerMetre];
        const metresAt = (x: number, y: number) => ((x - place.at[0]) * right[0] + (y - place.at[1]) * right[1]) / pxPerMetre;
        const now = rail === 'way' ? edges.edges : edges[rail];
        const n = now.length - 1;
        const atEnd = rail !== 'way';
        const refs = edges.refs.map(laneRefOf);
        const fitted = edges.fitted;
        // (the Lane width setting draws lanes wider or narrower than they are: what is written and said is as they are)
        const scale = laneWidthScale();
        const metres = (list: number[]) => list.slice(1).map((x, i) => String(Math.round((x - list[i]) / scale * 100) / 100));

        // mapped kerbs crossing the rail, out to 15 m beyond each kerb
        const [railFrom, railTo] = [now[0] - 15, now[n] + 15];
        const kerbs = kerbsCrossing(kerbLines, across(railFrom), across(railTo)).map(s => railFrom + s * (railTo - railFrom));

        // each handle is on its edge as drawn there: near an end the lanes are already on their way to the other end's
        // widths, and what is dragged is how wide they are at the end itself
        const [far, wide] = [now[0] - 40, now[n] - now[0] + 80];
        const lines = laneEnginePieces(road.id).filter(piece => piece.edges.length === n + 1).map(piece => piece.edges.map(edge => edge.map(p => context.projection(p) as Vec)));
        const shown = now.map((e, k) => kerbsCrossing(lines.map(edgeLines => edgeLines[k]), across(far), across(far + wide))
            .map(s => far + s * wide).sort((x, y) => Math.abs(x - e) - Math.abs(y - e))[0] ?? e);
        const drawnAt = (list: number[]) => list.map((e, k) => e + shown[k] - now[k]);

        const group = overlay.appendChild(svgNode('g', { class: `lanes-width-rail lanes-width-${rail}` }));
        const [a, b] = [across(shown[0]), across(shown[n])];
        group.appendChild(svgNode('line', { class: 'lanes-place-rail', x1: a[0], y1: a[1], x2: b[0], y2: b[1] }));
        for (const k of kerbs) {
            const at = across(k);
            group.appendChild(svgNode('circle', { class: 'lanes-width-kerb', cx: at[0], cy: at[1], r: 3 }));
        }
        // which end it is, beyond the left kerb
        if (atEnd) {
            const [x, y] = across(shown[0] - 16 / pxPerMetre);
            const badge = group.appendChild(svgNode('g', { class: 'lanes-width-end' }));
            badge.appendChild(svgNode('circle', { cx: x, cy: y, r: 8 }));
            badge.appendChild(svgNode('text', { class: 'lanes-place-letter', x, y: y + 3.5 })).textContent = t(`_lanes.placement.rail.${rail}_letter`);
            badge.appendChild(svgNode('title', {})).textContent = t(`_lanes.width_map.at_${rail}`);
        }
        // each lane's width, in the lane, where it has room for it
        const said = group.appendChild(svgNode('g', { class: 'lanes-width-said' }));
        const say = (list: number[]) => {
            said.replaceChildren();
            const widths = metres(list);
            const at = drawnAt(list);
            for (let i = 0; i < n; i++) {
                if ((list[i + 1] - list[i]) * pxPerMetre < 26) continue;
                // (beside the rail, clear of its dashes)
                const [x, y] = across((at[i] + at[i + 1]) / 2);
                said.appendChild(svgNode('text', {
                    class: 'lanes-width-label', x: x + place.direction[0] * 16, y: y + place.direction[1] * 16 + 4
                })).textContent = widths[i];
            }
        };
        say(now);

        const write = (k: number, to: number[]) => {
            const kerb = k === 0 || k === n;
            const real = (list: number[]) => list.map(e => e / scale);
            context.perform(atEnd
                ? actionWidthAtEnd(road.id, refs, { start: real(edges.start), end: real(edges.end), [rail]: real(to) }, rail, kerb, fitted / scale)
                : actionWidthOnModel(road.id, refs, real(to), kerb, fitted / scale), t(`_lanes.annotation.width${atEnd ? `_${rail}` : ''}`));
        };
        const focusNext = (k: number) => { focus = { rail, k }; };
        const target = (k: number, m: number) => {
            let p = m;
            if ((k === 0 || k === n) && behaviorSnapping()) {
                const near = kerbs.filter(c => Math.abs(c - m) <= SNAP_M).sort((x, y) => Math.abs(x - m) - Math.abs(y - m))[0];
                if (near !== undefined) p = near;
            }
            return edgesAfterDrag(now, k, p, atEnd);
        };

        // (edges closed onto each other are one under the other: the outer one is on top, to open the lane again)
        const order = now.map((_, k) => k).sort((x, y) => Math.abs(x - n / 2) - Math.abs(y - n / 2));
        for (const k of order) {
            const at = across(shown[k]);
            const kerb = k === 0 || k === n;
            const label = k === 0 ? t('_lanes.width_map.left_kerb') : k === n ? t('_lanes.width_map.right_kerb')
                : t('_lanes.width_map.edge', { a: k, b: k + 1 });
            const name = atEnd ? `${label}, ${t(`_lanes.width_map.at_${rail}`)}` : label;
            const knob = svgNode('rect', {
                class: `lanes-width-knob${kerb ? ' kerb' : ''}`, x: at[0] - 5, y: at[1] - 5, width: 10, height: 10, rx: 2,
                tabindex: 0, role: 'slider', 'aria-label': name, 'aria-valuetext': t('_lanes.width_map.widths', { widths: metres(now).join(' | ') })
            });
            knob.appendChild(svgNode('title', {})).textContent = `${name}: ${metres(now).join(' | ')} m`;

            knob.addEventListener('pointerdown', down => {
                down.preventDefault();
                down.stopPropagation();
                knob.setPointerCapture(down.pointerId);
                const box = overlay.getBoundingClientRect();
                const off = now[k] - shown[k];
                // (the knob and the widths follow the pointer; the tags are written once, on letting go)
                let to: number[] | null = null;
                const drag = (event: PointerEvent) => {
                    const next = target(k, metresAt(event.clientX - box.left, event.clientY - box.top) + off);
                    if (!next) return;
                    to = next;
                    const p = across(next[k] - off);
                    knob.setAttribute('x', String(p[0] - 5));
                    knob.setAttribute('y', String(p[1] - 5));
                    say(next);
                };
                const up = () => {
                    knob.removeEventListener('pointermove', drag);
                    knob.removeEventListener('pointerup', up);
                    knob.removeEventListener('pointercancel', up);
                    if (to) write(k, to);
                };
                knob.addEventListener('pointermove', drag);
                knob.addEventListener('pointerup', up);
                knob.addEventListener('pointercancel', up);
            });
            knob.addEventListener('keydown', event => {
                // (towards the way's right on screen for ArrowRight and ArrowUp)
                const step = event.key === 'ArrowRight' || event.key === 'ArrowUp' ? 1
                    : event.key === 'ArrowLeft' || event.key === 'ArrowDown' ? -1 : 0;
                if (!step) return;
                event.preventDefault();
                event.stopPropagation();
                // (a lane closed at an end opens by the least it can be)
                const to = edgesAfterDrag(now, k, now[k] + step * STEP_M, atEnd);
                const moved = to?.[k] === now[k] ? edgesAfterDrag(now, k, now[k] + step * CLOSES_M, atEnd) : to;
                if (!moved || moved[k] === now[k]) return;
                focusNext(k);
                write(k, moved);
            });
            group.appendChild(knob);
            if (focus?.rail === rail && focus.k === k) {
                knob.focus();
                focus = null;
            }
        }
    }

    laneEngineOnPieces(NAMESPACE, draw);
    context.map().on(`drawn.${NAMESPACE}`, draw).on(`move.${NAMESPACE}`, draw);
    context.on(`enter.${NAMESPACE}`, ask);
    context.history().on(`change.${NAMESPACE}`, ask);
    tools.on(`change.${NAMESPACE}`, ask);
}
