import { select as d3_select } from 'd3-selection';

import { t } from '../../core/localizer';
import type { EntityId } from '../../osm';
import { uiCmd } from '../../ui/cmd';
import { actionCountNumbers } from '../actions/count_numbers';
import { actionPasteTags } from '../actions/paste_tags';
import { drawMode, traceAreaTool } from './mode_draw';
import { micromappingTools, shape } from './shape_tools';
import type { StudioTool } from './studio';
import { todoTools } from './todo';
import { studioTool } from './tools';

/*
 * The tools every mode has (rework step 8b), in five groups: Draw, Shape, Split, Arrange and Tags. `toolbox.ts` shows
 * them as icons, on the strip beside the map and the bar for what is selected. iD's operations are iD's own code, asked for the selection as its edit menu asks, with iD's keys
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
    // (asked once for each showing: working out some reasons tries the operation)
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
/** Forgets them, as a page loaded anew has none (the specs share one page) */
export const forgetCopiedTags = () => {
    copied = null;
};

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

/** Counts the numbers of the docks and parking spaces selected up or down by one */
function numberTool(context: iD.Context, id: 'number_up' | 'number_down'): StudioTool {
    const action = () => actionCountNumbers(context.graph(), context.selectedIDs() as EntityId[], id === 'number_up' ? 1 : -1);
    return studioTool(id, {
        disabled: () => nothing(context) ?? (action() ? null : t('_lanes.shape.no_numbers')),
        run() {
            const counted = action();
            if (counted) context.perform(counted, t('_lanes.annotation.count_numbers'));
        }
    });
}

const nothing = (context: iD.Context) => (context.selectedIDs().length ? null : t('_lanes.studio.select_feature'));

/** Tools of one kind, beside each other under one name */
export interface ToolGroup {
    id: 'draw' | 'shape' | 'split' | 'arrange' | 'tags';
    label: string;
    tools: StudioTool[];
}

const group = (id: ToolGroup['id'], tools: StudioTool[]): ToolGroup => ({ id, label: t(`_lanes.studio.groups.${id}`), tools });

/** The strip beside the map: what draws something new, and what reshapes the way it is pointed at */
export const stripTools = (context: iD.Context): ToolGroup[] => [
    group('draw', [
        ...(drawMode(context).tools?.() ?? []).filter(tool => !tool.items && !tool.more),
        shape(context, 'measure'),
        ...micromappingTools(context)
    ]),
    group('shape', [shape(context, 'improve_way'), shape(context, 'fillet'), shape(context, 'extrude')]),
    group('split', [shape(context, 'split_here')])
];

/** The bar over the map: what is done to the features selected */
export function selectionTools(context: iD.Context): ToolGroup[] {
    const operation = (id: keyof typeof operations) => operationTool(context, id);
    return [
        group('shape', [operation('orthogonalize'), operation('circularize'), operation('straighten'), traceAreaTool(context)]),
        group('split', [
            shape(context, 'terrace'), shape(context, 'create_junction'),
            operation('split'), operation('disconnect'), operation('merge'), operation('extract')
        ]),
        group('arrange', [
            operation('move'), operation('rotate'), shape(context, 'scale'), shape(context, 'duplicate'), shape(context, 'align'),
            operation('reflect-long'), operation('reflect-short'), operation('reverse'), operation('continue')
        ]),
        group('tags', [
            numberTool(context, 'number_down'), numberTool(context, 'number_up'),
            studioTool('copy_tags', { key: uiCmd('⌘⇧C'), disabled: () => nothing(context), run: () => copyTags(context) }),
            studioTool('paste_tags', {
                key: uiCmd('⌘⇧V'), run: () => pasteTags(context),
                disabled: () => nothing(context) ?? (copied ? null : t('_lanes.studio.no_tags_copied'))
            }),
            ...todoTools(context)
        ])
    ];
}

/** Every tool that all modes have */
export const sharedTools = (context: iD.Context): StudioTool[] => [...stripTools(context), ...selectionTools(context)].flatMap(({ tools }) => tools);
