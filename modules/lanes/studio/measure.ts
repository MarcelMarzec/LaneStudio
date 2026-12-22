import { t } from '../../core/localizer';
import type { Vec2 } from '../../geo/vector';
import type { osmWay } from '../../osm/way';
import type { WayId } from '../../osm';
import { geoExtent, geoLineIntersection } from '../../geo';
import { actionChangeLanes } from '../actions/change_lanes';
import { laneDriveSide } from '../core/drive_side';
import { laneState } from '../core/lane_state';
import { isLaneRoad } from '../core/roads';
import { len, metricFrame, sub } from '../geometry/frame';
import { laneRefsInWayOrder, parseLanes, setLaneValue, type LaneRef } from '../model';
import { applyButton } from './shape_fields';
import type { Gesture, GestureTools } from './shape_mode';
import { shownLength } from './shapes_draw';
import type { Sketch } from './sketch';

/** a lane's width as the tag has it: metres, to 10 cm */
const laneWidth = (m: number) => String(Math.round(m * 10) / 10);
/** no lane is narrower or wider than this, in metres: the measure is of something else */
const LANE_M: [number, number] = [1, 8];

/** the length of a line of places, in metres */
const lengthOf = (points: Vec2[]) => points.slice(1).reduce((sum, p, i) => sum + len(metricFrame(points[i]).toMetres(p)), 0);

/** The road a line across it is drawn over, the one it crosses nearest the line's middle */
export function roadAcross(context: iD.Context, a: Vec2, b: Vec2): osmWay | null {
    const graph = context.graph();
    const frame = metricFrame([(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]);
    let best: osmWay | null = null;
    let nearest = Infinity;
    for (const way of context.history().intersects(geoExtent(a, a).extend(geoExtent(b, b)).padByMeters(5))) {
        if (!isLaneRoad(way) || !graph.hasEntity(way.id)) continue;
        const points = graph.childNodes(way).map(node => node.loc as Vec2);
        for (let i = 1; i < points.length; i++) {
            const at = geoLineIntersection([a, b], [points[i - 1], points[i]]) as Vec2 | null;
            const off = at ? len(frame.toMetres(at)) : Infinity;
            if (off < nearest) [nearest, best] = [off, way];
        }
    }
    return best;
}

/**
 * Measure (⇧U): click the ends of anything on the imagery, and more points for a way round it. A line across a road is a
 * width, which can be written on its lanes (`width:lanes`): on those selected, else shared between them all.
 */
export function measureGesture({ context, changed }: GestureTools): Gesture {
    const picked = laneState(context).selected();
    let points: Vec2[] = [];
    let end: Vec2 | null = null;
    const line = () => (end ? [...points, end] : points);

    /** the lanes the width measured can be given to */
    const lanes = (): { way: osmWay; refs: LaneRef[]; each: number } | null => {
        if (points.length !== 2) return null;
        const way = picked ? context.hasEntity(picked.wayID as WayId) as osmWay | undefined : roadAcross(context, points[0], points[1]);
        if (!way) return null;
        const model = parseLanes(way.tags, { driveSide: laneDriveSide(way, context.graph()) });
        const refs = picked?.refs ?? laneRefsInWayOrder(model);
        const each = lengthOf(points) / Math.max(1, refs.length);
        return refs.length && !model.keys['width:lanes']?.readonly && each >= LANE_M[0] && each <= LANE_M[1] ? { way, refs, each } : null;
    };
    const write = () => {
        const found = lanes();
        if (!found) return;
        const width = laneWidth(found.each);
        context.perform(actionChangeLanes(found.way.id, m => found.refs.reduce((next, ref) => setLaneValue(next, ref, 'width:lanes', width), m)),
            t('_lanes.annotation.width'));
        points = [];
        end = null;
        changed();
    };
    return {
        hint: () => (!points.length ? t('_lanes.shape.hint.measure')
            : t('_lanes.shape.hint.measured', { length: shownLength(lengthOf(line())) })),
        guided: () => [...points].reverse(),
        sketch(): Sketch[] {
            const all = line();
            const sides = all.slice(1).map((p, i): Sketch => ({
                label: shownLength(len(sub(metricFrame(all[i]).toMetres(p), [0, 0]))), at: [(p[0] + all[i][0]) / 2, (p[1] + all[i][1]) / 2]
            }));
            return [
                ...(all.length > 1 ? [{ line: all } as Sketch] : []), ...points.map((dot): Sketch => ({ dot })), ...sides,
                ...(all.length > 2 ? [{ label: `= ${shownLength(lengthOf(all))}`, at: all[all.length - 1] } as Sketch] : [])
            ];
        },
        move(p) {
            // (two points stay as a width until a third is clicked)
            end = points.length === 1 || points.length > 2 ? p.loc : null;
        },
        click(p) {
            points.push(p.loc);
            end = null;
        },
        key(key) {
            if (key === 'Enter' && lanes()) write();
            else if ((key === 'Backspace' || key === 'Delete') && points.length) points.pop();
            else return false;
            return true;
        },
        letGo() {
            const started = points.length > 0;
            points = [];
            end = null;
            return started;
        },
        fields(body) {
            const found = lanes();
            if (!found) return;
            applyButton(body, t('_lanes.shape.measure.write', { n: found.refs.length, width: laneWidth(found.each) }), write);
            body.append('p').attr('class', 'routing-hint').text(t('_lanes.shape.measure.note', {
                road: found.way.tags.name ?? found.way.tags.ref ?? found.way.tags.highway ?? ''
            }));
        }
    };
}
