import { laneStudio, type StudioTool } from './studio';
import { flash } from './apply';
import { studioKeyNow, type WantedKey } from './keys';
import { measureGesture } from './measure';
import { shapeTool, type StartGesture } from './shape_mode';
import { alignGesture, alignNeeds, duplicateGesture, duplicateNeeds } from './arrange_tools';
import { docksGesture } from './docks';
import { parkingAreaGesture } from './parking_area';
import { arcGesture, buildingGesture, circleGesture, curveGesture } from './shapes_draw';
import {
    createJunctions, extrudeGesture, filletGesture, improveGesture, junctionNeeds, scaleGesture, scaleNeeds, splitGesture,
    terraceGesture, terraceNeeds
} from './shapes_edit';
import { capacityNeeds, countCapacity, fillGesture, fillNeeds, markGesture, spacesGesture } from './spaces';
import { studioTool } from './tools';
import { t } from '../../core/localizer';
import type { osmWay } from '../../osm/way';
import type { WayId } from '../../osm';

/** The shape tools with a key, each the letter of iD's operation nearest to it (`keys.ts`) */
export const shapeKeys = {
    improve_way: { shares: 'follow' }, split_here: { shares: 'split' }, extrude: { shares: 'extract' }, circle: { shares: 'circularize' },
    building: { shares: 'orthogonalize' }, curve: { shares: 'merge' }, measure: { shares: 'move' }
} as const satisfies Record<string, WantedKey>;
export type ShapeKeyID = keyof typeof shapeKeys;

/** The shape tools (rework step 8c), the same in every mode */
type ShapeToolID = ShapeKeyID | 'arc' | 'fillet' | 'terrace' | 'create_junction' | 'scale';

/** The micromapping tools (rework step 8d): in the drop-downs, the right-click menu and the command palette, with no keys */
export type ToolID = ShapeToolID | 'parking_area' | 'parking_spaces' | 'fill_spaces' | 'mark_spaces' | 'count_capacity' | 'docks' | 'duplicate' | 'align';

const gestures: Partial<Record<ToolID, StartGesture>> = {
    building: buildingGesture, arc: arcGesture, circle: circleGesture, curve: curveGesture, improve_way: improveGesture,
    fillet: filletGesture, extrude: extrudeGesture, split_here: splitGesture, terrace: terraceGesture, scale: scaleGesture,
    parking_area: parkingAreaGesture, parking_spaces: spacesGesture, fill_spaces: fillGesture, mark_spaces: markGesture, docks: docksGesture, duplicate: duplicateGesture,
    align: alignGesture, measure: measureGesture
};

/** why a tool can't start on what is selected, in words, or null */
const needs: Partial<Record<ToolID, (context: iD.Context) => string | null>> = {
    improve_way(context) {
        const ids = context.selectedIDs();
        const way = ids.length === 1 ? context.hasEntity(ids[0] as WayId) as osmWay | undefined : undefined;
        return way?.type === 'way' ? null : t('_lanes.shape.needs_way');
    },
    terrace: terraceNeeds,
    scale: scaleNeeds,
    create_junction: junctionNeeds,
    fill_spaces: fillNeeds,
    count_capacity: capacityNeeds,
    duplicate: duplicateNeeds,
    align: alignNeeds
};

/** the tools that do their work at once */
const atOnce: Partial<Record<ToolID, (context: iD.Context) => void>> = { create_junction: createJunctions, count_capacity: countCapacity };

/** One of the shape tools, for a mode's row or a drop-down */
export function shape(context: iD.Context, id: ToolID, rest: Partial<StudioTool> = {}): StudioTool {
    const key = id in shapeKeys ? studioKeyNow(context, `shape.${id}`, shapeKeys[id as ShapeKeyID]) : undefined;
    const gesture = gestures[id];
    if (gesture) return shapeTool(context, id, gesture, { key, needs: () => needs[id]?.(context) ?? null, ...rest });
    return studioTool(id, {
        key, disabled: () => (context.editable() ? needs[id]?.(context) ?? null : t('_lanes.studio.zoom_in')),
        run: () => atOnce[id]?.(context), ...rest
    });
}

/** Parking and loading docks, under a heading of their own in a drop-down */
export function micromappingTools(context: iD.Context): StudioTool[] {
    return (['parking_area', 'parking_spaces', 'fill_spaces', 'mark_spaces', 'count_capacity', 'docks'] as const)
        .map((id, i) => shape(context, id, i ? {} : { heading: t('_lanes.studio.micromapping') }));
}

/** Uses a tool from its key: says why where it can't be used now */
export function pressTool(context: iD.Context, tool: StudioTool) {
    const why = tool.disabled?.();
    if (why) flash(context, why);
    else laneStudio(context).press(tool);
}
