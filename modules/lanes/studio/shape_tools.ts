import type { StudioTool } from './studio';
import { flash } from './apply';
import { studioKey } from './keys';
import { shapeTool, type StartGesture } from './shape_mode';
import { arcGesture, buildingGesture, circleGesture, curveGesture } from './shapes_draw';
import {
    createJunctions, extrudeGesture, filletGesture, improveGesture, junctionNeeds, scaleGesture, scaleNeeds, splitGesture,
    terraceGesture, terraceNeeds
} from './shapes_edit';
import { studioTool } from './tools';
import { t } from '../../core/localizer';
import type { osmWay } from '../../osm/way';
import type { WayId } from '../../osm';

/** The shape tools (rework step 8c), the same in every mode, each with its letter (with Shift) */
export const shapeLetters = {
    building: 'B', arc: 'V', circle: 'Q', curve: 'N', improve_way: 'I', fillet: 'F', extrude: 'E', split_here: 'X',
    terrace: 'Y', create_junction: 'Z', scale: 'P'
} as const;
export type ShapeToolID = keyof typeof shapeLetters;

const gestures: Partial<Record<ShapeToolID, StartGesture>> = {
    building: buildingGesture, arc: arcGesture, circle: circleGesture, curve: curveGesture, improve_way: improveGesture,
    fillet: filletGesture, extrude: extrudeGesture, split_here: splitGesture, terrace: terraceGesture, scale: scaleGesture
};

/** why a tool can't start on what is selected, in words, or null */
const needs: Partial<Record<ShapeToolID, (context: iD.Context) => string | null>> = {
    improve_way(context) {
        const ids = context.selectedIDs();
        const way = ids.length === 1 ? context.hasEntity(ids[0] as WayId) as osmWay | undefined : undefined;
        return way?.type === 'way' ? null : t('_lanes.shape.needs_way');
    },
    terrace: terraceNeeds,
    scale: scaleNeeds,
    create_junction: junctionNeeds
};

/** One of the shape tools, for a mode's row or a drop-down */
export function shape(context: iD.Context, id: ShapeToolID, rest: Partial<StudioTool> = {}): StudioTool {
    const key = studioKey(context, `shape.${id}`);
    const gesture = gestures[id];
    if (gesture) return shapeTool(context, id, gesture, { key, needs: () => needs[id]?.(context) ?? null, ...rest });
    return studioTool(id, {
        key, disabled: () => (context.editable() ? needs[id]?.(context) ?? null : t('_lanes.studio.zoom_in')),
        run: () => createJunctions(context), ...rest
    });
}

/** Uses a shape tool from its key: says why where it can't be used now */
export function pressShape(context: iD.Context, id: ShapeToolID) {
    const tool = shape(context, id);
    const why = tool.disabled?.();
    if (why) flash(context, why);
    else tool.run?.();
}

