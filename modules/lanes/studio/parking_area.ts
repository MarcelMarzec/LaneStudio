import { t } from '../../core/localizer';
import type { Vec2 } from '../../geo/vector';
import { actionDrawShape, type ShapePoint } from '../actions/draw_shape';
import { Counter } from '../model/numbering';
import { countFields } from './count_fields';
import { pickChoice } from './shape_fields';
import { eitherGesture, NEAR_PX, pixels, type Gesture, type GestureTools, type Pointer } from './shape_mode';
import { boxGesture, joined } from './shapes_draw';
import type { Sketch } from './sketch';
import { accessValues, surfaceValues, tagSet, tagSetFields, vehicleValues, yesNo } from './tag_set';

/*
 * A parking area (wiki: Tag:amenity=parking), drawn as a box or corner by corner with the tags it is to have: who may
 * park there, its operator and which vehicles. Its spaces go inside it (spaces.ts).
 */

const hint = (key: string) => t(`_lanes.shape.hint.${key}`);

/** how the next area is drawn, its tags and its number: kept from the last one */
let drawing: 'box' | 'corners' = 'box';
export const areaTags = tagSet('parking-area', [
    { key: 'parking', usual: true, values: ['surface', 'street_side', 'layby', 'lane', 'multi-storey', 'underground', 'rooftop', 'carports', 'garage_boxes', 'sheds'] },
    { key: 'operator', usual: true }, { key: 'access', usual: true, values: accessValues },
    { key: 'hgv', usual: true, values: vehicleValues }, { key: 'goods', usual: true, values: vehicleValues },
    { key: 'motorcar', values: vehicleValues }, { key: 'trailer', values: vehicleValues }, { key: 'bus', values: vehicleValues },
    { key: 'motorcycle', values: vehicleValues },
    { key: 'capacity', values: ['10', '20', '50'] }, { key: 'capacity:disabled', values: ['1', '2', '4'] }, { key: 'capacity:hgv', values: ['5', '10', '20'] },
    { key: 'surface', values: surfaceValues }, { key: 'lit', values: yesNo }, { key: 'covered', values: yesNo }, { key: 'fee', values: yesNo },
    { key: 'maxstay', values: ['30 minutes', '1 hour', '2 hours', '24 hours'] }, { key: 'layer', values: ['-1', '1'] }
], { parking: 'surface' });
const areaCount = new Counter('name');

const tagsNow = (context: iD.Context): Tags => {
    const number = areaCount.next(context.graph());
    return { ...areaTags.tags, amenity: 'parking', ...(number ? { [areaCount.key]: number } : {}) };
};

/** Corner by corner, settling square to the last side; the first corner again, or Enter, closes it */
function cornersGesture({ context, done }: GestureTools): Gesture {
    let corners: Pointer[] = [];
    let at: Pointer | null = null;
    const first = (p: Pointer) => corners.length > 2 && pixels(context, corners[0].loc, p.loc) < NEAR_PX * 0.75;
    const finish = () => {
        if (corners.length < 3) return;
        const points = corners.map((p): ShapePoint => joined(context, p));
        // (two corners on one node, or one on the same edge twice, are fine; the way's own nodes are its corners)
        const { action, wayID } = actionDrawShape(points, true, tagsNow(context));
        context.perform(action, t('_lanes.annotation.parking_area'));
        areaCount.take(context.graph(), 1, graph => !!graph.hasEntity(wayID));
        done([wayID]);
    };
    return {
        guided: () => [...corners].reverse().map(p => p.loc),
        hint: () => hint(corners.length < 3 ? corners.length ? 'area_next' : 'area_from' : 'area_more'),
        sketch(): Sketch[] {
            if (!corners.length) return [];
            const line: Vec2[] = [...corners.map(p => p.loc), ...(at && !first(at) ? [at.loc] : [])];
            return [{ line, closed: line.length > 2, look: 'fill' }, ...corners.map((p, i): Sketch => ({ dot: p.loc, look: i === 0 && corners.length > 2 ? 'target' : undefined }))];
        },
        move(p) {
            at = p;
        },
        click(p) {
            at = p;
            if (first(p)) return finish();
            const last = corners[corners.length - 1];
            // (a double click is the last corner twice)
            if (last && pixels(context, last.loc, p.loc) < 4) finish();
            else corners.push(p);
        },
        key(key) {
            if (key === 'Enter') finish();
            else if (key === 'Backspace' && corners.length) corners.pop();
            else return false;
            return true;
        },
        letGo() {
            const started = corners.length > 0;
            corners = [];
            return started;
        }
    };
}

const box = (tools: GestureTools): Gesture => boxGesture(tools, {
    tags: () => tagsNow(tools.context), annotation: '_lanes.annotation.parking_area', hints: ['area_box_from', 'area_box_to', 'building_turn'],
    drawn: id => areaCount.take(tools.context.graph(), 1, graph => !!graph.hasEntity(id))
});

/** Parking area: a box, or any shape by its corners */
export const parkingAreaGesture = (tools: GestureTools): Gesture => eitherGesture(tools, () => drawing, {
    box: inner => withTags(inner, box(inner)), corners: inner => withTags(inner, cornersGesture(inner))
}, body => {
    pickChoice(body, 'area-as', t('_lanes.shape.area.draw'), (['box', 'corners'] as const).map(value => ({ value, label: t(`_lanes.shape.area.as.${value}`) })), drawing, value => {
        drawing = value;
        tools.changed();
    });
});

const withTags = ({ context, changed }: GestureTools, gesture: Gesture): Gesture => Object.assign(gesture, {
    fields(body: d3.Selection<any>) {
        tagSetFields(context, body, areaTags, changed);
        countFields(context, body, 'area', areaCount, changed, { keys: true });
    }
});
