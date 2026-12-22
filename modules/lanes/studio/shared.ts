import { select as d3_select } from 'd3-selection';

import { t } from '../../core/localizer';
import type { EntityId } from '../../osm';
import { uiCmd } from '../../ui/cmd';
import { actionPasteTags } from '../actions/paste_tags';
import { drawMode } from './mode_draw';
import { micromappingTools, shape } from './shape_tools';
import type { StudioTool } from './studio';
import { studioTool } from './tools';

/*
 * The tools every mode has (rework step 8b), in five drop-downs at the right of the second row: Draw, Shape, Split,
 * Arrange and Tags. iD's operations are iD's own code, asked for the selection as its edit menu asks, with iD's keys
 * and iD's reasons when one can't run.
 */

interface Operation {
    (): void;
    id: string;
    disabled(): string | false;
    tooltip(): ((selection: d3.Selection<any>) => void) | string;
}

/** Each of iD's operations offered, with where its strings are */
const operations = {
    orthogonalize: ['title', 'key'], circularize: ['title', 'key'], straighten: ['title', 'key'],
    split: ['title', 'key'], disconnect: ['title', 'key'], merge: ['title', 'key'], extract: ['title', 'key'],
    move: ['title', 'key'], rotate: ['title', 'key'], 'reflect-long': ['title.long', 'key.long'], 'reflect-short': ['title.short', 'key.short'],
    reverse: ['title', 'key'], continue: ['title', 'key']
} as const;

/** one of iD's operations as a tool: greyed with its reason where it can't run on what is selected */
function operationTool(context: iD.Context, id: keyof typeof operations): StudioTool {
    const name = id.replace(/-.*/, '');
    const [title, key] = operations[id];
    // (asked once for the menu: working out some reasons tries the operation)
    let found: Operation | undefined | null = null;
    const operation = () => {
        if (found === null) found = ((context.mode() as any)?.operations?.() as Operation[] | undefined)?.find(o => o.id === id);
        return found;
    };
    return {
        id: `op-${id}`,
        label: t(`operations.${name}.${title}`),
        key: t(`operations.${name}.${key}`),
        disabled() {
            if (!context.selectedIDs().length) return t('_lanes.studio.select_feature');
            const op = operation();
            if (!op) return t('_lanes.studio.does_not_fit');
            if (!op.disabled()) return null;
            const tip = op.tooltip();
            if (typeof tip === 'string') return tip;
            const text = d3_select(document.createElement('span'));
            tip(text);
            return text.text();
        },
        run: () => operation()?.()
    };
}

/** the tags last copied, for the page */
let copied: Tags | null = null;

export function copyTags(context: iD.Context) {
    const [id] = context.selectedIDs();
    if (!id) return;
    const tags = context.entity(id as EntityId).tags;
    if (Object.keys(tags).length) copied = { ...tags };
}

export function pasteTags(context: iD.Context) {
    const ids = context.selectedIDs() as EntityId[];
    if (copied && ids.length) context.perform(actionPasteTags(ids, copied), t('_lanes.annotation.paste_tags', { n: ids.length }));
}

const nothing = (context: iD.Context) => (context.selectedIDs().length ? null : t('_lanes.studio.select_feature'));

/** The drop-downs beside a mode's own tools */
export function sharedTools(context: iD.Context): StudioTool[] {
    const operation = (id: keyof typeof operations) => operationTool(context, id);
    return [
        studioTool('shared_draw', {
            items: () => [
                ...(drawMode(context).tools?.() ?? []).filter(tool => !tool.items && !tool.more),
                ...micromappingTools(context)
            ]
        }),
        studioTool('shared_shape', {
            items: () => [
                shape(context, 'improve_way'), shape(context, 'fillet'), shape(context, 'extrude'),
                operation('orthogonalize'), operation('circularize'), operation('straighten')
            ]
        }),
        studioTool('shared_split', {
            items: () => [
                shape(context, 'split_here'), shape(context, 'terrace'), shape(context, 'create_junction'),
                operation('split'), operation('disconnect'), operation('merge'), operation('extract')
            ]
        }),
        studioTool('shared_arrange', {
            items: () => [
                operation('move'), operation('rotate'), shape(context, 'scale'), shape(context, 'duplicate'), shape(context, 'align'),
                operation('reflect-long'), operation('reflect-short'), operation('reverse'), operation('continue')
            ]
        }),
        studioTool('shared_tags', {
            items: () => [
                studioTool('copy_tags', { key: uiCmd('⌘⇧C'), disabled: () => nothing(context), run: () => copyTags(context) }),
                studioTool('paste_tags', {
                    key: uiCmd('⌘⇧V'), run: () => pasteTags(context),
                    disabled: () => nothing(context) ?? (copied ? null : t('_lanes.studio.no_tags_copied'))
                })
            ]
        })
    ];
}
