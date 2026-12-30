import type { Projection } from '../../geo/raw_mercator';
import type { Vec2 } from '../../geo/vector';
import type { osmWay } from '../../osm/way';
import { svgPickEvent } from '../../svg/pick';
import { actionChangeTags } from '../../actions/change_tags';
import { modeSelect } from '../../modes/select';
import { t } from '../../core/localizer';
import { actionChangeLanes } from '../actions/change_lanes';
import { laneState, type LaneSelection } from '../core/lane_state';
import { laneTools } from '../core/lane_tools';
import { laneEnginePickDrawn, type DrawnDatum } from '../engine/canvas';
import type { PickedLane } from '../engine/gpu';
import { laneEnginePieces } from '../engine/pieces';
import type { WayPiece } from '../engine/protocol';
import { distanceToLine, metricFrame, pointAlong, pointInPolygon, polylineLength } from '../geometry/frame';
import { dividerAt, laneRefOf, nextDivider, parseLanes, setDivider, type LaneRef } from '../model';
import { overtakingBanned, withOvertaking } from '../model/street_features';
import { applying } from '../studio/apply';
import { openRoadsideMenu } from '../ui/roadside_menu';
import { editDrawnSign } from '../ui/sign_builder';
import { attrChanged, pathFor } from './paths';

/*
 * What Lane Studio draws in SVG over the lanes the engine draws: the lanes selected and the one pointed at, the lines
 * between the selected road's lanes to click, and the + at each of its kerbs. Where they are comes from the engine
 * (`engine/pieces.ts`). Lanes themselves need no SVG to be clicked: iD's behaviours ask the pick step (svg/pick.ts),
 * which asks the lane layer, and `followLaneClicks` selects the lane or shoulder clicked with its road.
 */

type Group = d3.Selection<SVGGElement>;

/** A line between two lanes of the selected road, for clicks */
export interface DividerShape {
    key: string;
    /** read by iD's select and hover behaviours, so a click on the line keeps its road */
    properties: { entity: osmWay };
    /** the lanes either side, left to right along the way */
    left: LaneRef;
    right: LaneRef;
    /** the line itself, as `[lon, lat]` along the way */
    line: Vec2[];
}

/**
 * The lines between lanes a click changes: `change:lanes` between two lanes of one direction, and overtaking on the
 * centre line. None on a road with `lane_markings=no`, or either side of a lane shared both ways
 */
export function clickableDividers(way: osmWay, pieces: WayPiece[]): DividerShape[] {
    if (way.tags.lane_markings === 'no') return [];
    return pieces.flatMap(piece => piece.refs.slice(1).flatMap((name, i) => {
        const [left, right] = [laneRefOf(piece.refs[i]), laneRefOf(name)];
        const shared = left.direction === 'both_ways' || right.direction === 'both_ways';
        if (left.direction !== right.direction && shared) return [];
        return [{ key: `${way.id}-${piece.from}-${i}`, properties: { entity: way }, left, right, line: piece.edges[i + 1] as Vec2[] }];
    }));
}

/** Whether a point is left of a line looking along it, by its nearest segment (both in screen pixels) */
export function leftOf(line: Vec2[], p: Vec2): boolean {
    let best = Infinity;
    let left = false;
    for (let i = 1; i < line.length; i++) {
        const [a, b] = [line[i - 1], line[i]];
        const d: Vec2 = [b[0] - a[0], b[1] - a[1]];
        const l2 = d[0] * d[0] + d[1] * d[1];
        const s = l2 ? Math.max(0, Math.min(1, ((p[0] - a[0]) * d[0] + (p[1] - a[1]) * d[1]) / l2)) : 0;
        const distance = Math.hypot(p[0] - a[0] - s * d[0], p[1] - a[1] - s * d[1]);
        if (distance >= best) continue;
        best = distance;
        // (the screen's y runs down)
        left = d[0] * (p[1] - a[1]) - d[1] * (p[0] - a[0]) < 0;
    }
    return left;
}

/** The line between two lanes of a road nearest a point of the map, and the side of it the point is on: what Paint paints a line on */
export function nearestDivider(way: osmWay, projection: Projection, point: Vec2): { divider: DividerShape; side: 'left' | 'right' } | null {
    const lines = clickableDividers(way, laneEnginePieces(way.id)).map(divider => ({ divider, line: divider.line.map(p => projection(p) as Vec2) }));
    const nearest = lines.map(({ divider, line }) => ({ divider, line, distance: distanceToLine(line, point) })).sort((a, b) => a.distance - b.distance)[0];
    return nearest ? { divider: nearest.divider, side: leftOf(nearest.line, point) ? 'left' : 'right' } : null;
}

/** A click on a line between two lanes: who may change lanes across it, or on the centre line who may overtake */
function clickDivider(context: iD.Context, projection: Projection, event: MouseEvent, d: DividerShape) {
    if (laneTools(context).tool() !== 'select') return;
    const way = context.hasEntity(d.properties.entity.id) as osmWay | undefined;
    if (!way) return;
    if (d.left.direction !== d.right.direction) {
        // the traffic on the side clicked may overtake across it, or no longer may, as one undo step
        const line = d.line.map(p => projection(p) as Vec2);
        const { direction } = leftOf(line, context.map().mouse(event) as Vec2) ? d.left : d.right;
        if (direction === 'both_ways') return;
        context.perform(actionChangeTags(way.id, withOvertaking(way.tags, direction, !overtakingBanned(way.tags, direction))),
            t('_lanes.annotation.overtaking'));
        return;
    }
    if (parseLanes(way.tags).keys['change:lanes']?.readonly) return;
    // (backward lanes run against the way, so their drivers' left is the way's right)
    const { direction } = d.left;
    const index = direction === 'backward' ? d.right.index : d.left.index;
    context.perform(actionChangeLanes(way.id, m => setDivider(m, direction, index, nextDivider(dividerAt(m, direction, index)))),
        t('_lanes.annotation.change'));
}

/** The lines between the selected road's lanes, wide enough to click */
export function drawDividers(group: Group, context: iD.Context, projection: Projection, dividers: DividerShape[]) {
    const path = pathFor(projection);
    const lines = group.selectAll<SVGPathElement, DividerShape>('path.divider-target').data(dividers, d => d.key);
    lines.exit().remove();
    const enter = lines.enter().append('path')
        .on('click.lanes', (event: MouseEvent, d) => clickDivider(context, projection, event, d));
    // the centre line says what a click does
    enter.filter(d => d.left.direction !== d.right.direction).append('title').text(t('_lanes.centre_line.click_tip'));
    enter.merge(lines)
        .each(attrChanged('class', d => `divider-target${d.left.direction !== d.right.direction ? ' centre-line-target' : ''}`))
        .each(attrChanged('d', d => path(d.line, false)));
}

/** A side of a road for its +: the outer line of its outermost strip, or its kerb */
export interface RoadsideEdge { wayID: osmWay['id']; side: 'left' | 'right'; outer: Vec2[] }

/** The outer edges of a way's longest piece, one each side (none where it has no lanes drawn) */
export function roadsideEdges(wayID: osmWay['id'], pieces: WayPiece[]): RoadsideEdge[] {
    const length = (piece: WayPiece) => {
        const line = piece.edges[0] as Vec2[];
        return polylineLength(line.map(metricFrame(line[0]).toMetres));
    };
    const drawn = pieces.filter(piece => piece.edges.length > 1 && piece.edges[0].length > 1);
    if (!drawn.length) return [];
    const longest = drawn.reduce((a, b) => (length(b) > length(a) ? b : a));
    return (['left', 'right'] as const).map(side => ({
        wayID, side,
        outer: (longest[side].at(-1)?.outer ?? longest.edges[side === 'left' ? 0 : longest.edges.length - 1]) as Vec2[]
    }));
}

/** The + at each kerb of the selected road, just outside its outermost strip: it opens the roadside menu for that side */
export function drawRoadsideAdd(target: Group, context: iD.Context, projection: Projection, edges: RoadsideEdge[]) {
    const data = edges.filter(edge => edge.outer.length > 1).map(({ wayID, side, outer }) => {
        const frame = metricFrame(outer[0]);
        const metres = outer.map(frame.toMetres);
        const middle = pointAlong(metres, polylineLength(metres) / 2);
        const p = projection(frame.toLoc(middle.point));
        const q = projection(frame.toLoc([middle.point[0] + middle.direction[0], middle.point[1] + middle.direction[1]]));
        const dx = q[0] - p[0];
        const dy = q[1] - p[1];
        const length = Math.hypot(dx, dy) || 1;
        // outwards on the screen: the left of the way's direction for its left side (the screen's y runs down)
        const nx = (side === 'left' ? dy : -dy) / length;
        const ny = (side === 'left' ? -dx : dx) / length;
        return { key: `${wayID}-${side}`, wayID, side, x: p[0] + nx * 18, y: p[1] + ny * 18 };
    });
    const open = (event: Event, d: typeof data[number]) => {
        event.preventDefault();
        event.stopPropagation();
        const rect = (event.currentTarget as Element).getBoundingClientRect();
        openRoadsideMenu(context, { wayID: d.wayID, side: d.side, at: [rect.right, rect.top + rect.height / 2] });
    };
    const buttons = target.selectAll<SVGGElement, typeof data[number]>('g.roadside-add-button').data(data, d => d.key);
    buttons.exit().remove();
    const enter = buttons.enter().append('g')
        .attr('class', 'roadside-add-button')
        .attr('role', 'button')
        .attr('tabindex', 0)
        .attr('aria-label', t('_lanes.add_menu.plus_tip'))
        // (iD's map would take the press as panning or as a click on empty map)
        .on('pointerdown.lanes', (event: PointerEvent) => event.stopPropagation())
        .on('mousedown.lanes', (event: MouseEvent) => event.stopPropagation())
        .on('click.lanes', open)
        .on('keydown.lanes', (event: KeyboardEvent, d) => {
            if (event.key === 'Enter' || event.key === ' ') open(event, d);
        });
    enter.append('title').text(t('_lanes.add_menu.plus_tip'));
    enter.append('circle').attr('r', 11);
    enter.append('path').attr('d', 'M-5.5 0H5.5M0 -5.5V5.5');
    enter.merge(buttons)
        .each(attrChanged('transform', d => `translate(${d.x.toFixed(1)},${d.y.toFixed(1)})`));
}

/** The outlines of some of a way's lanes, by the engine's pieces: a closed ring for each lane of each piece (or of the one that starts at the node `from`) */
export function laneRings(wayID: string, wants: (ref: string) => boolean, from?: number): { key: string; ring: Vec2[] }[] {
    return laneEnginePieces(wayID).filter(piece => from === undefined || piece.from === from).flatMap(piece => piece.refs.flatMap((ref, i) => (wants(ref) ?
        [{ key: `${wayID}-${piece.from}-${ref}`, ring: [...piece.edges[i], ...piece.edges[i + 1].slice().reverse()] as Vec2[] }] : [])));
}

/** Lanes filled and outlined in a class's look */
export function drawLaneRings(group: Group, projection: Projection, cls: string, rings: { key: string; ring: Vec2[] }[]) {
    const path = pathFor(projection);
    const lanes = group.selectAll<SVGPathElement, typeof rings[number]>(`path.${cls}`).data(rings, d => d.key);
    lanes.exit().remove();
    lanes.enter().append('path').attr('class', cls).merge(lanes).each(attrChanged('d', d => path(d.ring, true)));
}

/** The line between two lanes a click would paint, lit */
export function drawPaintLine(group: Group, projection: Projection, line: DividerShape | undefined) {
    const path = pathFor(projection);
    const lines = group.selectAll<SVGPathElement, DividerShape>('path.paint-line-hover').data(line ? [line] : [], d => d.key);
    lines.exit().remove();
    lines.enter().append('path').attr('class', 'paint-line-hover').merge(lines).each(attrChanged('d', d => path(d.line, false)));
}

/** What the lane layer draws under a pointer event, where a click would act on it rather than on something over it */
function drawnUnder(event: Event) {
    const picked = svgPickEvent(event);
    return picked?.rank === 'drawn' ? (picked.datum as DrawnDatum).drawn : null;
}

/** clicks on lanes and shoulders select only while browsing or selecting, not while drawing or with a mode's pick on */
const selecting = (context: iD.Context) => ['browse', 'select'].includes(context.mode()?.id ?? '');

/**
 * Follows clicks on the lanes the engine draws. iD has already selected the road, when the button came up: a click on
 * a lane of the one road selected selects that lane, shift-click adds or removes it, and a click on a hard shoulder
 * opens it in the sidebar, as one on a road's direction sign does its field.
 */
export function followLaneClicks(context: iD.Context) {
    const state = laneState(context);
    // (what the press was on: by the click, the road selected has its own targets over its lanes)
    let pressed: { drawn: ReturnType<typeof drawnUnder>; x: number; y: number; lanes: LaneSelection | null } | null = null;
    const map = context.container().select<HTMLElement>('.main-map');
    map.on('pointerdown.lanes-overlay', (event: PointerEvent) => {
        pressed = event.button === 0 ? { drawn: drawnUnder(event), x: event.clientX, y: event.clientY, lanes: state.selected() } : null;
    }, true);
    map.on('click.lanes-overlay', (event: MouseEvent) => {
        const press = pressed;
        pressed = null;
        if (!press?.drawn || !selecting(context) || Math.hypot(event.clientX - press.x, event.clientY - press.y) > 4) return;
        const { drawn } = press;
        if (drawn.kind === 'node') {
            if (drawn.sign && drawn.node.startsWith('w')) editDrawnSign(context, drawn.node as osmWay['id'], drawn.sign);
            return;
        }
        const wayID = drawn.way as osmWay['id'];
        const ids = context.selectedIDs();
        const alone = ids.length === 1 && ids[0] === wayID;
        if (drawn.kind === 'shoulder') {
            if (laneTools(context).tool() !== 'select') return;
            if (!alone) context.enter(modeSelect(context, [wayID]));
            state.selectShoulder(wayID, drawn.side);
        } else if (event.shiftKey) {
            // iD's select behaviour toggles the road on shift-click, letting go of its lanes; the lane is added to them instead
            if (!alone) context.enter(modeSelect(context, [wayID]));
            if (press.lanes?.wayID === wayID) state.select(wayID, press.lanes.refs);
            state.toggle(wayID, laneRefOf(drawn.ref));
        } else if (alone) {
            state.select(wayID, [laneRefOf(drawn.ref)]);
        }
    });
}

/** What is pointed at: a lane, and with Paint's lines picked the line a click would paint, with the lane on the side clicked */
export interface LaneHover { way: string; ref: string; line?: { shape: DividerShape; side: 'left' | 'right' } }

/** Whether clicks paint lines between lanes, rather than lanes */
const paintingLines = (context: iD.Context) => context.container().classed('lanes-applying') && applying(context)?.id === 'paint' && laneTools(context).paint().key === 'line';

/** The lane or shoulder's road pointed at, redrawn as the pointer moves: `redraw` is called when it changes */
export function followLaneHover(context: iD.Context, redraw: () => void) {
    let over: LaneHover | null = null;
    const set = (next: typeof over) => {
        if (next?.way === over?.way && next?.ref === over?.ref && next?.line?.shape.key === over?.line?.shape.key && next?.line?.side === over?.line?.side) return;
        over = next;
        context.container().classed('lanes-over-lane', !!over);
        redraw();
    };
    context.container().select<HTMLElement>('.main-map')
        .on('pointermove.lanes-overlay', (event: PointerEvent) => {
            if (event.buttons || event.pointerType === 'touch') return set(null);
            const drawn = drawnUnder(event);
            if (drawn?.kind !== 'lane') return set(null);
            const next: LaneHover = { way: drawn.way, ref: drawn.ref };
            const way = paintingLines(context) && context.hasEntity(drawn.way as osmWay['id']) as osmWay | undefined;
            const line = way && nearestDivider(way, context.projection, context.map().mouse(event) as Vec2);
            if (line) next.line = { shape: line.divider, side: line.side };
            set(next);
        })
        .on('pointerleave.lanes-overlay', () => set(null));
    return () => over;
}

/** How far from a lane (in pixels) a point still finds it */
const NEAR_PX = 8;
/** Where round a point a lane is looked for when none is drawn at it: nearest first */
const around: Vec2[] = [NEAR_PX / 2, NEAR_PX].flatMap(r => Array.from({ length: 8 }, (_, i): Vec2 => [r * Math.cos(i * Math.PI / 4), r * Math.sin(i * Math.PI / 4)]));

/**
 * The lane drawn at a point of the map or a few pixels from it, for the tools that start from a lane; given a way, its
 * lane nearest the point (over the way's line where none of its lanes are drawn, as in a junction's mouth)
 */
export function laneDrawnAt(point: Vec2, projection: Projection, wayID?: string): PickedLane | null {
    if (wayID) {
        const lanes = laneEnginePieces(wayID).flatMap(piece => {
            const edges = piece.edges.map(edge => (edge as Vec2[]).map(p => projection(p) as Vec2));
            return piece.refs.map((ref, i) => {
                const ring = [...edges[i], ...edges[i + 1].slice().reverse()];
                const distance = pointInPolygon(point, ring) ? 0 : distanceToLine([...ring, ring[0]], point);
                return { lane: { way: wayID, ref, from: piece.from, to: piece.to }, distance };
            });
        });
        return lanes.sort((a, b) => a.distance - b.distance)[0]?.lane ?? null;
    }
    for (const [dx, dy] of [[0, 0] as Vec2, ...around]) {
        const drawn = laneEnginePickDrawn(point[0] + dx, point[1] + dy);
        if (drawn?.kind === 'lane') return drawn;
        // (a shoulder or a turning head is what it is, not the lane beside it)
        if (drawn && !dx && !dy) return null;
    }
    return null;
}
