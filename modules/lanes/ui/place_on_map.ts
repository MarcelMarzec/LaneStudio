import { t } from '../../core/localizer';
import { actionChangeTags } from '../../actions/change_tags';
import type { osmWay } from '../../osm/way';
import { edgesOf, laneLayout, placementKey, placementShiftOf } from '../geometry/layout';
import { laneEngineCanvasStats } from '../engine/canvas';
import { laneTools } from '../core/lane_tools';
import { pickAt, placementPicks, slotAt, withPlacement, type PlacementPick } from './placement';

type Handle = 'way' | 'start' | 'end';
type Vec = [number, number];

const NAMESPACE = 'lanes-place';
/** iD's Earth radius, as its projection measures metres */
const EARTH_RADIUS_M = 6378137;
/** where along the way the start and end handles sit, as a share of its length */
const ENDS = { way: 0.5, start: 0.2, end: 0.8 };

let enabled = true;
let redraw: (() => void) | null = null;

/** Lanes › Place on the map: shown on the selected way while the new engine draws its lanes, unless turned off */
export const placeOnMapEnabled = () => enabled;

export function enablePlaceOnMap(on: boolean) {
    enabled = on;
    redraw?.();
}

/**
 * The point `share` of the way along it on screen, and the way's direction there (a unit vector, screen y down)
 */
export function alongWay(points: Vec[], share: number): { at: Vec; direction: Vec } | null {
    const lengths = [0];
    for (let i = 1; i < points.length; i++) lengths.push(lengths[i - 1] + Math.hypot(points[i][0] - points[i - 1][0], points[i][1] - points[i - 1][1]));
    const total = lengths[lengths.length - 1];
    if (!(total > 0)) return null;
    const s = share * total;
    let i = 1;
    while (i < points.length - 1 && lengths[i] < s) i++;
    const [a, b] = [points[i - 1], points[i]];
    const l = lengths[i] - lengths[i - 1] || 1;
    const u = (s - lengths[i - 1]) / l;
    return { at: [a[0] + (b[0] - a[0]) * u, a[1] + (b[1] - a[1]) * u], direction: [(b[0] - a[0]) / l, (b[1] - a[1]) / l] };
}

/**
 * Lanes › Place on the GPU map (plan step 2e): main's placement handle, across the selected way where the new engine
 * draws its lanes. A rail runs across the road from kerb to kerb, with a tick at every lane edge and middle the way
 * line can be on; drag the handle along it (it snaps to each), or use the arrow keys, Home and End; Delete takes the
 * tag off. Ways tagged differently at each end get a start and an end handle. It writes through placement.ts, as the
 * Position of the way field does, so both always write the same tags.
 */
export function uiPlaceOnMap(context: iD.Context) {
    let svg: SVGSVGElement | null = null;
    let focus: Handle | null = null;

    const way = (): osmWay | null => {
        const ids = context.selectedIDs();
        if (ids.length !== 1 || !ids[0].startsWith('w')) return null;
        const entity = context.hasEntity(ids[0]) as osmWay | undefined;
        return entity?.type === 'way' ? entity : null;
    };

    function draw() {
        const map = context.container().select<HTMLElement>('.main-map').node();
        // (with the Lanes mode's Place on)
        const road = enabled && laneEngineCanvasStats().layer === 'lanes' && laneTools(context).tool() === 'place' ? way() : null;
        const layout = road ? laneLayout(road, context.graph()) : null;
        const picks = layout ? placementPicks(layout) : [];
        if (!map || !road || !layout || !picks.length || context.map().zoom() < 17) {
            svg?.remove();
            svg = null;
            return;
        }
        if (!svg || svg.parentNode !== map) {
            svg?.remove();
            svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
            svg.setAttribute('class', 'lanes-place-overlay');
            map.appendChild(svg);
        }
        svg.replaceChildren();
        const overlay = svg;

        const graph = context.graph();
        const points = graph.childNodes(road).map(node => context.projection(node.loc) as Vec);
        // metres to pixels at the way's latitude
        const latitude = graph.childNodes(road)[0].loc[1];
        const pxPerMetre = context.projection.scale() / (EARTH_RADIUS_M * Math.cos(latitude * Math.PI / 180));
        const tags = road.tags;
        const start = pickAt(picks, placementShiftOf(tags, 'start', layout));
        const end = pickAt(picks, placementShiftOf(tags, 'end', layout));
        const handles: Handle[] = start !== end ? ['start', 'end'] : ['way'];

        const write = (handle: Handle, to: number | undefined) => {
            const pick: PlacementPick | undefined = to === undefined ? undefined : picks[to];
            const pickOf = (i: number) => (i >= 0 ? picks[i] : undefined);
            const next = handle === 'way' ? withPlacement(tags, pick, pick)
                : withPlacement(tags, handle === 'start' ? pick : pickOf(start), handle === 'end' ? pick : pickOf(end));
            focus = handle;
            context.perform(actionChangeTags(road.id, next), t('_lanes.annotation.placement'));
        };

        for (const handle of handles) {
            const place = alongWay(points, ENDS[handle]);
            if (!place) continue;
            // the lanes as wide as they are there, on a road that changes width along it
            const { start: s, end: e } = layout.widthsAlong ?? {};
            const edges = !s || !e ? layout.edges : edgesOf(handle === 'way' ? s.map((w, i) => (w + e[i]) / 2) : handle === 'end' ? e : s);
            // (the shift is where the middle of the carriageway is from the way line, right positive)
            const shift = handle === 'way' ? (layout.shiftStart + layout.shiftEnd) / 2 : handle === 'end' ? layout.shiftEnd : layout.shiftStart;
            const current = handle === 'end' ? end : start;
            // right of the way on screen (y down), and a pick's place across the road from the way line
            const right: Vec = [-place.direction[1], place.direction[0]];
            const across = (metres: number): Vec => [place.at[0] + right[0] * metres * pxPerMetre, place.at[1] + right[1] * metres * pxPerMetre];
            const [left, rightKerb] = [across(edges[0] + shift), across(edges[edges.length - 1] + shift)];

            const group = document.createElementNS('http://www.w3.org/2000/svg', 'g');
            group.setAttribute('class', `lanes-place-handle lanes-place-${handle}`);
            const rail = document.createElementNS('http://www.w3.org/2000/svg', 'line');
            rail.setAttribute('class', 'lanes-place-rail');
            rail.setAttribute('x1', String(left[0]));
            rail.setAttribute('y1', String(left[1]));
            rail.setAttribute('x2', String(rightKerb[0]));
            rail.setAttribute('y2', String(rightKerb[1]));
            group.appendChild(rail);
            const spots = picks.map(p => across(slotAt(edges, p.slot) + shift));
            spots.forEach((spot, i) => {
                const tick = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
                tick.setAttribute('class', `lanes-place-tick${i === current ? ' current' : ''}`);
                tick.setAttribute('cx', String(spot[0]));
                tick.setAttribute('cy', String(spot[1]));
                tick.setAttribute('r', '3.5');
                const title = document.createElementNS('http://www.w3.org/2000/svg', 'title');
                title.textContent = `${picks[i].key}=${picks[i].value}`;
                tick.appendChild(title);
                tick.addEventListener('click', event => {
                    event.stopPropagation();
                    if (i !== current) write(handle, i);
                });
                group.appendChild(tick);
            });

            // the handle: on the way line, dragged along the rail to the nearest pick
            const knob = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
            knob.setAttribute('class', 'lanes-place-knob');
            knob.setAttribute('cx', String(place.at[0]));
            knob.setAttribute('cy', String(place.at[1]));
            knob.setAttribute('r', '7');
            knob.setAttribute('tabindex', '0');
            knob.setAttribute('role', 'slider');
            knob.setAttribute('aria-label', t(`_lanes.placement.rail.${handle}_label`));
            knob.setAttribute('aria-valuetext', current >= 0 ? picks[current].label : t('_lanes.placement.none'));
            const nearest = (x: number, y: number) => {
                let best = 0;
                spots.forEach((spot, i) => {
                    if (Math.hypot(spot[0] - x, spot[1] - y) < Math.hypot(spots[best][0] - x, spots[best][1] - y)) best = i;
                });
                return best;
            };
            knob.addEventListener('pointerdown', down => {
                down.preventDefault();
                down.stopPropagation();
                knob.setPointerCapture(down.pointerId);
                const box = overlay.getBoundingClientRect();
                let to = current;
                const drag = (event: PointerEvent) => {
                    to = nearest(event.clientX - box.left, event.clientY - box.top);
                    knob.setAttribute('cx', String(spots[to][0]));
                    knob.setAttribute('cy', String(spots[to][1]));
                };
                const up = () => {
                    knob.removeEventListener('pointermove', drag);
                    knob.removeEventListener('pointerup', up);
                    if (to !== current && to >= 0) write(handle, to);
                };
                knob.addEventListener('pointermove', drag);
                knob.addEventListener('pointerup', up);
            });
            knob.addEventListener('keydown', event => {
                const from = current >= 0 ? current : nearest(place.at[0], place.at[1]);
                const to = event.key === 'ArrowLeft' || event.key === 'ArrowDown' ? Math.max(0, from - 1)
                    : event.key === 'ArrowRight' || event.key === 'ArrowUp' ? Math.min(picks.length - 1, from + 1)
                        : event.key === 'Home' ? 0
                            : event.key === 'End' ? picks.length - 1
                                : null;
                if (event.key === 'Delete' || event.key === 'Backspace') {
                    if (Object.keys(tags).some(key => placementKey.test(key))) write(handle, undefined);
                } else if (to === null) {
                    return;
                } else if (to !== current) {
                    write(handle, to);
                }
                event.preventDefault();
                event.stopPropagation();
            });
            group.appendChild(knob);
            if (handle !== 'way') {
                const letter = document.createElementNS('http://www.w3.org/2000/svg', 'text');
                letter.setAttribute('class', 'lanes-place-letter');
                letter.setAttribute('x', String(place.at[0]));
                letter.setAttribute('y', String(place.at[1] + 3.5));
                letter.textContent = t(`_lanes.placement.rail.${handle}_letter`);
                group.appendChild(letter);
            }
            overlay.appendChild(group);
            if (focus === handle) {
                knob.focus();
                focus = null;
            }
        }
    }

    context.map().on(`drawn.${NAMESPACE}`, draw).on(`move.${NAMESPACE}`, draw);
    context.on(`enter.${NAMESPACE}`, draw);
    context.history().on(`change.${NAMESPACE}`, draw);
    laneTools(context).on(`change.${NAMESPACE}`, draw);
    redraw = draw;
}
