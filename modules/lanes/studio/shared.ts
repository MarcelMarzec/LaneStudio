import { select as d3_select } from 'd3-selection';

import { t } from '../../core/localizer';
import type { EntityId } from '../../osm';
import { uiCmd } from '../../ui/cmd';
import { actionPasteTags } from '../actions/paste_tags';
import { drawMode } from './mode_draw';
import { micromappingTools, shape } from './shape_tools';
import type { StudioTool } from './studio';
import { todoTools } from './todo';
import { studioTool } from './tools';

/*
 * The tools every mode has (rework step 8b), in five drop-downs at the right of the second row: Draw, Shape, Split,
 * Arrange and Tags. iD's operations are iD's own code, asked for the selection as its edit menu asks, with iD's keys
 * and iD's reasons when one can't run.
 */

type Words = ((selection: d3.Selection<any>) => void) | string;

/** One of iD's operations, as its modes give them for what is selected (modules/operations) */
export interface IDOperation {
    (): void;
    id: string;
    keys: string[];
    title: Words;
    disabled(): string | boolean;
    tooltip(): Words;
    annotation(): string;
    available(): boolean;
    /** what it does instead, for a reason it can't run that has a way round it */
    interrupts?: Record<string, (() => void) | undefined>;
    relatedEntityIds?(): string[];
    getAuxiliaryGeometry?(): unknown[];
    point?(point: [number, number]): unknown;
    mouseOnly?: boolean;
}

/** iD's words as text: its operations give some as functions that write them into an element */
export function plainWords(words: Words): string {
    if (typeof words === 'string') return words;
    const text = d3_select(document.createElement('span'));
    words(text);
    return text.text();
}

/** Why one of iD's operations can't run now, in iD's words; null when it can, or iD has a way round it */
export function operationProblem(operation: IDOperation): string | null {
    const why = operation.disabled();
    return why && !operation.interrupts?.[String(why)] ? plainWords(operation.tooltip()) : null;
}

/** Runs one of iD's operations, or what iD does instead where it can't */
export function runOperation(operation: IDOperation) {
    const why = operation.disabled();
    if (!why) operation();
    else operation.interrupts?.[String(why)]?.();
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
    let found: IDOperation | undefined | null = null;
    const operation = () => {
        if (found === null) found = ((context.mode() as any)?.operations?.() as IDOperation[] | undefined)?.find(o => o.id === id);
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
            return operationProblem(op);
        },
        run() {
            const op = operation();
            if (op) runOperation(op);
        }
    };
}

/** the tags last copied, for the page */
let copied: Tags | null = null;
export const tagsCopied = () => !!copied;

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
                shape(context, 'measure'),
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
                }),
                ...todoTools(context)
            ]
        })
    ];
}
