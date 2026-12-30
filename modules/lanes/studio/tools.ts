import { actionChangeTags } from '../../actions/change_tags';
import { t } from '../../core/localizer';
import { modeAddArea } from '../../modes/add_area';
import { modeAddLine } from '../../modes/add_line';
import { modeAddPoint } from '../../modes/add_point';
import { modeBrowse } from '../../modes/browse';
import { presetManager } from '../../presets';
import { utilIsDrawing } from '../../util';
import { applying, applyWithClicks, type ApplyTarget, type Applied } from './apply';
import type { StudioTool } from './studio';

/** What the modes' tools are made with */

/** A tool named and explained by its strings (`_lanes.studio.tools.<id>` and `.tips.<id>`) */
export function studioTool(id: string, rest: Partial<StudioTool> = {}): StudioTool {
    return {
        id,
        label: rest.label ?? t(`_lanes.studio.tools.${id}`),
        tip: 'tip' in rest ? rest.tip : t(`_lanes.studio.tips.${id}`),
        ...rest
    } as StudioTool;
}

/** A tool that applies something to each road clicked until it is let go of */
export function applyTool(context: iD.Context, id: string, apply: (target: ApplyTarget) => Applied, rest: Partial<StudioTool> = {}): StudioTool {
    return studioTool(id, {
        active: () => applying(context)?.id === id,
        run: () => applyWithClicks(context, applying(context)?.id === id ? null : { id, apply }),
        ...rest
    });
}

/** An edit of the clicked road's tags, or nothing where they stay the same */
export function tagsChange(target: ApplyTarget, tags: Tags, annotation: string): Applied {
    return JSON.stringify(tags) === JSON.stringify(target.way.tags) ? null
        : { action: actionChangeTags(target.way.id, tags), annotation };
}

/** which tool's preset is being drawn, and the mode it started (iD's drawing modes don't say) */
const drawn = new WeakMap<iD.Context, { tool: string; mode: unknown }>();

/** A tool that draws a preset (`highway/street_lamp`) with iD's own Point, Line or Area */
export function drawTool(context: iD.Context, id: string, presetID: string, geometry: 'point' | 'line' | 'area', rest: Partial<StudioTool> = {}): StudioTool {
    const add = { point: modeAddPoint, line: modeAddLine, area: modeAddArea }[geometry] as (context: iD.Context, mode: object) => { id: string; preset?: { id: string } };
    const on = () => {
        const now = drawn.get(context);
        return now?.tool === id && (context.mode() === now.mode || utilIsDrawing(context.mode()?.id ?? ''));
    };
    return studioTool(id, {
        active: on,
        disabled: () => (context.editable() ? null : t('_lanes.studio.zoom_in')),
        run: () => {
            if (on()) {
                context.enter(modeBrowse(context) as any);
                return;
            }
            const preset = presetManager.item(presetID);
            const mode = add(context, { title: rest.label ?? t(`_lanes.studio.tools.${id}`), button: geometry, preset });
            drawn.set(context, { tool: id, mode });
            context.enter(mode as any);
        },
        ...rest
    });
}
