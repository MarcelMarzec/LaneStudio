import { t, localizer } from '../../core/localizer';
import { displayLength } from '../../util/units';
import type { Vec2 } from '../../geo/vector';
import { geoExtent } from '../../geo';
import { presetManager } from '../../presets';
import type { osmNode } from '../../osm/node';
import type { osmWay } from '../../osm/way';
import { actionDrawShape, type ShapePoint } from '../actions/draw_shape';
import { len, metricFrame, sub, type MetricFrame } from '../geometry/frame';
import { angleOfNearest, arcThrough, circle, rectangle, smoothCurve, type CurvePoint } from '../geometry/shapes';
import { laneField } from '../ui/lane_fields';
import { NEAR_PX, pixels, type Gesture, type GestureTools, type Pointer } from './shape_mode';
import type { Sketch } from './sketch';

/*
 * The shared drawing tools (rework step 8c): Building, Arc, Circle and Smooth curve. Each draws one way, joined to what
 * it is started or ended on.
 */

const hint = (key: string, replacements: Record<string, string | number> = {}) => t(`_lanes.shape.hint.${key}`, replacements);
/** A length to show beside a sketch, to 10 cm, in metres or feet as iD's scale has them */
export const shownLength = (m: number) => displayLength(Math.round(m * 10) / 10, !localizer.usesMetric());

/** a point of the sketch as the way's: joined to the node or way it was put on, if that is still there */
function joined(context: iD.Context, p: Pointer): ShapePoint {
    const graph = context.graph();
    if (p.free) return { loc: p.loc };
    if (p.node && graph.hasEntity(p.node)) return { loc: p.loc, node: p.node };
    return p.edge?.every(id => graph.hasEntity(id)) ? { loc: p.loc, edge: p.edge } : { loc: p.loc };
}

/** a building's corner as the way's: joined to what it was put on, but never to a road or railway */
function joinedCorner(context: iD.Context, p: Pointer): ShapePoint {
    const graph = context.graph();
    const point = joined(context, p);
    const on = (point.node ? [point.node] : point.edge ?? []).flatMap(id => graph.parentWays(graph.entity(id) as osmNode) as osmWay[]);
    return on.some(way => way.tags.highway || way.tags.railway) ? { loc: p.loc } : point;
}

/** The lines of the roads and buildings near a place, in a frame's metres, for a building to line up with */
export function linesNear(context: iD.Context, loc: Vec2, frame: MetricFrame, within = 60): Vec2[][] {
    const graph = context.graph();
    return context.history().intersects(geoExtent(loc, loc).padByMeters(within))
        .filter(e => e.type === 'way' && (e.tags.building || e.tags.highway))
        .map(way => graph.childNodes(way as osmWay).map(node => frame.toMetres((node as osmNode).loc as Vec2)));
}

/** The tags a building is drawn with: those of the building preset used last, else `building=yes` */
export function buildingTags(): Tags {
    const recent = (presetManager.getRecents() as { preset: { tags?: Tags; addTags?: Tags } }[])
        .map(item => item.preset).find(preset => preset.tags?.building);
    const { building } = { ...recent?.tags, ...recent?.addTags } as Tags;
    return { building: building && building !== '*' ? building : 'yes' };
}

/** Building: two presses at opposite corners, square to the nearest road or building (Alt: to north; Shift: a third press turns it) */
export function buildingGesture({ context, done, changed }: GestureTools): Gesture {
    let from: Vec2 | null = null;
    /** what the two corners pressed are on */
    let first: Pointer | null = null;
    let opposite: Pointer | null = null;
    let frame: MetricFrame = metricFrame([0, 0]);
    let angle = 0;
    let to: Vec2 | null = null;
    let turning = false;

    const corners = () => (to ? rectangle([0, 0], to, angle) : []);
    const sides = () => {
        const [a, b, c] = corners();
        return a ? [len(sub(b, a)), len(sub(c, b))] : [0, 0];
    };
    const bigEnough = () => sides().every(side => side >= 1);
    const finish = () => {
        const points = corners().map((p): ShapePoint => ({ loc: frame.toLoc(p) }));
        if (first) points[0] = joinedCorner(context, first);
        if (opposite) points[2] = joinedCorner(context, opposite);
        const { action, wayID } = actionDrawShape(points, true, buildingTags());
        context.perform(action, t('_lanes.annotation.building'));
        done([wayID]);
    };
    return {
        guided: () => (turning ? undefined : []),
        hint: () => hint(!from ? 'building_from' : turning ? 'building_turn' : 'building_to'),
        sketch(): Sketch[] {
            const points = corners().map(frame.toLoc);
            if (!from || points.length < 4) return from ? [{ dot: from }] : [];
            return [
                { line: points, closed: true, look: 'fill' }, { dot: from },
                { label: sides().map(shownLength).join(' × '), at: points[2] }
            ];
        },
        move(p) {
            if (!from) return;
            if (turning) angle = Math.atan2(...(frame.toMetres(p.loc).reverse() as Vec2));
            else to = frame.toMetres(p.loc);
            if (!turning && p.alt) angle = 0;
            else if (!turning) angle = angleOfNearest([0, 0], linesNear(context, from, frame));
        },
        click(p) {
            if (!from) {
                from = p.loc;
                first = p;
                frame = metricFrame(from);
                return;
            }
            this.move!(p);
            if (!bigEnough()) return;
            if (!turning) opposite = p;
            if (p.shift && !turning) {
                turning = true;
                // (turned, its opposite corner is no longer where it was pressed)
                opposite = null;
            } else {
                finish();
            }
        },
        letGo() {
            const started = !!from;
            if (turning) turning = false;
            else {
                from = null;
                to = null;
            }
            changed();
            return started;
        }
    };
}

/** a count changed by `[` and `]`, the wheel or its field */
function countField(body: d3.Selection<any>, context: iD.Context, id: string, value: () => number, set: (n: number) => void) {
    laneField(context, body, {
        id, label: t('_lanes.shape.nodes'), value: String(value()), present: false, suggestions: [],
        onChange: text => {
            const n = parseInt(text, 10);
            if (!isNaN(n)) set(n);
        }
    });
}

const CIRCLE_MIN = 3;
const CIRCLE_MAX = 360;
/** how many nodes the next circle has: kept from the last one */
let circleNodes = 24;

/** Circle: its centre, then its radius, with a set number of nodes */
export function circleGesture({ context, done, changed }: GestureTools): Gesture {
    let centre: Vec2 | null = null;
    let edge: Vec2 | null = null;
    const set = (n: number) => {
        circleNodes = Math.min(CIRCLE_MAX, Math.max(CIRCLE_MIN, n));
        changed();
    };
    const points = () => {
        const frame = metricFrame(centre!);
        return circle([0, 0], frame.toMetres(edge!), circleNodes).map(frame.toLoc);
    };
    const radius = () => (centre && edge ? len(metricFrame(centre).toMetres(edge)) : 0);
    return {
        guided: () => (centre ? [centre] : []),
        hint: () => (centre ? hint('circle_to', { n: circleNodes }) : hint('circle_from')),
        sketch: () => (!centre ? [] : !edge || radius() < 0.2 ? [{ dot: centre }] : [
            { line: points(), closed: true, look: 'fill' }, { dot: centre }, { line: [centre, edge], look: 'guide' },
            { label: `${shownLength(radius())} · ${circleNodes}`, at: edge }
        ]),
        move(p) {
            if (centre) edge = p.loc;
        },
        click(p) {
            if (!centre) {
                centre = p.loc;
                return;
            }
            edge = p.loc;
            if (radius() < 0.2) return;
            const { action, wayID } = actionDrawShape(points().map(loc => ({ loc })), true);
            context.perform(action, t('_lanes.annotation.circle'));
            done([wayID], true);
        },
        key(key) {
            if (key !== '[' && key !== ']') return false;
            set(circleNodes + (key === ']' ? 1 : -1));
            return true;
        },
        wheel(towards) {
            if (!centre) return false;
            set(circleNodes + towards);
            return true;
        },
        letGo() {
            const started = !!centre;
            centre = null;
            edge = null;
            return started;
        },
        fields: body => countField(body, context, 'shape-nodes', () => circleNodes, set)
    };
}

/** Arc: its start, its end, then how far it bends */
export function arcGesture({ context, done }: GestureTools): Gesture {
    let from: Pointer | null = null;
    let to: Pointer | null = null;
    let at: Vec2 | null = null;
    const points = (): Vec2[] => {
        const end = to?.loc ?? at;
        if (!from || !end) return [];
        if (!to || !at) return [from.loc, end];
        const frame = metricFrame(from.loc);
        return arcThrough([0, 0], frame.toMetres(end), frame.toMetres(at)).map(frame.toLoc);
    };
    return {
        guided: () => (to ? undefined : from ? [from.loc] : []),
        hint: () => hint(!from ? 'arc_from' : !to ? 'arc_to' : 'arc_bend'),
        sketch(): Sketch[] {
            const line = points();
            return [{ line }, ...line.map((dot): Sketch => ({ dot }))];
        },
        move(p) {
            at = p.loc;
        },
        click(p) {
            at = p.loc;
            if (!from) {
                from = p;
            } else if (!to) {
                if (pixels(context, from.loc, p.loc) > 3) to = p;
            } else {
                const line = points().map((loc): ShapePoint => ({ loc }));
                line[0] = joined(context, from);
                line[line.length - 1] = joined(context, to);
                const { action, wayID } = actionDrawShape(line, false);
                context.perform(action, t('_lanes.annotation.arc'));
                done([wayID], true);
            }
        },
        letGo() {
            const started = !!from;
            if (to) to = null;
            else from = null;
            return started;
        }
    };
}

/** Smooth curve: points it passes through; dragged from one, how it leaves it; the first point again closes it, the last (or Enter) ends it */
export function curveGesture({ context, done }: GestureTools): Gesture {
    let points: (Pointer & { handle?: Vec2 })[] = [];
    let at: Vec2 | null = null;
    let pressed: Pointer | null = null;
    let closed = false;

    /** the curve through the points clicked, and on to the pointer */
    const curve = (toPointer: boolean) => {
        const frame = metricFrame(points[0].loc);
        const through: CurvePoint[] = points.map(p => ({
            at: frame.toMetres(p.loc), handle: p.handle && sub(frame.toMetres(p.handle), frame.toMetres(p.loc))
        }));
        if (toPointer && at && !closed) through.push({ at: frame.toMetres(at) });
        const { points: line, on } = smoothCurve(through, closed);
        return { line: line.map(frame.toLoc), on };
    };
    const finish = () => {
        if (points.length < 2) return;
        const { line, on } = curve(false);
        const made = line.map((loc): ShapePoint => ({ loc }));
        on.forEach((i, k) => {
            made[i] = joined(context, points[k]);
        });
        const { action, wayID } = actionDrawShape(made, closed);
        context.perform(action, t('_lanes.annotation.curve'));
        done([wayID], true);
    };
    return {
        guided: () => points.slice(-3).reverse().map(p => p.loc),
        hint: () => hint(points.length < 2 ? points.length ? 'curve_next' : 'curve_from' : 'curve_more'),
        sketch(): Sketch[] {
            if (!points.length) return [];
            const { line } = curve(!pressed);
            const last = points[points.length - 1];
            return [
                { line, closed },
                ...(last.handle ? [{ line: [last.handle, [2 * last.loc[0] - last.handle[0], 2 * last.loc[1] - last.handle[1]] as Vec2], look: 'guide' as const }] : []),
                ...points.map((p, i): Sketch => ({ dot: p.loc, look: i === 0 && points.length > 2 ? 'target' : undefined }))
            ];
        },
        move(p) {
            at = p.loc;
        },
        grab(p) {
            pressed = p;
            at = p.loc;
            const near = (q?: Pointer) => !!q && pixels(context, q.loc, p.loc) < NEAR_PX * 0.75;
            if (points.length > 2 && near(points[0])) closed = true;
            else if (points.length > 1 && near(points[points.length - 1])) finish();
            else points.push(p);
            return true;
        },
        drag(p) {
            // (a press that moves a little is a click)
            if (!pressed || Math.hypot(p.px[0] - pressed.px[0], p.px[1] - pressed.px[1]) < 5) return;
            (closed ? points[0] : points[points.length - 1]).handle = p.loc;
        },
        drop() {
            pressed = null;
            if (closed) finish();
        },
        key(key) {
            if (key === 'Enter') finish();
            else if (key === 'Backspace' && points.length) points.pop();
            else return false;
            return true;
        },
        letGo() {
            const started = points.length > 0;
            points = [];
            closed = false;
            return started;
        }
    };
}
