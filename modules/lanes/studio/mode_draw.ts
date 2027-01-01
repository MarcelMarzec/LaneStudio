import { t } from '../../core/localizer';
import { modeAddNote } from '../../modes/add_note';
import { presetManager } from '../../presets';
import { modeSelect } from '../../modes/select';
import type { osmWay } from '../../osm/way';
import type { WayId } from '../../osm';
import { actionTraceRoadArea } from '../actions/trace_road_area';
import { isLaneRoad } from '../core/roads';
import { laneEngineRunning, laneEngineWayOutline } from '../engine/bridge';
import { micromappingTools, pressTool, shape } from './shape_tools';
import type { StudioMode, StudioTool } from './studio';
import { drawTool, studioTool } from './tools';
import { toolsPanel } from './tools_panel';

/** the one road selected, or null */
export function selectedRoad(context: iD.Context): osmWay | null {
    const ids = context.selectedIDs();
    const entity = ids.length === 1 ? context.hasEntity(ids[0] as WayId) : undefined;
    return isLaneRoad(entity) ? entity : null;
}

/** Adds the selected road's carriageway as an `area:highway` area and selects it, for the mapper to check */
export async function traceRoadArea(context: iD.Context) {
    const way = selectedRoad(context);
    if (!way?.tags.highway) return;
    const rings = await laneEngineWayOutline(way.id);
    if (!rings.length || context.graph().hasEntity(way.id) !== way) return;
    const { action, wayIDs } = actionTraceRoadArea(rings, way.tags.highway);
    context.perform(action, t('_lanes.annotation.trace_road_area'));
    context.enter(modeSelect(context, wayIDs));
}

/** Trace road area, for the bar of what is selected */
export const traceAreaTool = (context: iD.Context): StudioTool => studioTool('trace_area', {
    disabled: () => (!laneEngineRunning() ? t('_lanes.studio.needs_engine') : selectedRoad(context) ? null : t('_lanes.studio.select_road')),
    run: () => { traceRoadArea(context); }
});

/** iD's favourite and recent presets, as tools that draw them with the first of Point, Line and Area they can be */
export function presetTools(context: iD.Context): StudioTool[] {
    const geometries = ['point', 'line', 'area'] as const;
    const recents = (presetManager.getRecents() as { preset: { id: string; name: () => string; geometry: string[]; isFallback: () => boolean } }[])
        .map(item => item.preset).filter(preset => !preset.isFallback());
    return recents.flatMap(preset => {
        const geometry = geometries.find(g => preset.geometry.includes(g) || (g === 'point' && preset.geometry.includes('vertex')));
        return geometry ? [drawTool(context, `recent-${preset.id}`, preset.id, geometry, { label: preset.name(), tip: undefined })] : [];
    }).slice(0, 12);
}

/** Notes shown and the map close enough in to add one, as iD's own button asks */
const noteProblem = (context: iD.Context): string | null => (context.layers().layer('notes')?.enabled?.()
    ? (context.map() as any).notesEditable() ? null : t('_lanes.studio.zoom_in')
    : t('_lanes.studio.notes_hidden'));

/** iD's own drawing tools, on iD's keys in every mode */
export const drawKeys = { point: '1', line: '2', area: '3' } as const;

export const basicTool = (context: iD.Context, id: keyof typeof drawKeys) => drawTool(context, id, id, id, { key: drawKeys[id] });

/** Draw (A): iD's Point, Line, Area and Note, the presets used last, and what Lane Studio draws. It starts with Line on */

export function drawMode(context: iD.Context): StudioMode {
    /** Line is on, unless it was already */
    const startLine = () => {
        const line = basicTool(context, 'line');
        if (line.active?.()) return false;
        pressTool(context, line);
        return true;
    };
    return {
        id: 'draw',
        enter: startLine,
        again: startLine,
        panel: toolsPanel(context, 'draw'),
        tools: () => [
            basicTool(context, 'point'),
            basicTool(context, 'line'),
            basicTool(context, 'area'),
            shape(context, 'building'),
            shape(context, 'arc'),
            shape(context, 'circle'),
            shape(context, 'curve'),
            studioTool('note', {
                key: t('modes.add_note.key'),
                active: () => context.mode()?.id === 'add-note',
                disabled: () => noteProblem(context),
                run: () => context.enter(modeAddNote(context) as any)
            }),
            studioTool('recent', {
                key: '',
                items: () => presetTools(context),
                disabled: () => (presetTools(context).length ? null : t('_lanes.studio.no_recent'))
            }),
            studioTool('car_parks', { key: '', items: () => micromappingTools(context).map(tool => ({ ...tool, heading: undefined })) }),
            drawTool(context, 'traffic_island', 'area/highway/traffic_island', 'area', { more: true })
        ]
    };
}
