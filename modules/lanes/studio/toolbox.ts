import { select as d3_select } from 'd3-selection';

import { t } from '../../core/localizer';
import { modeSelect } from '../../modes/select';
import type { EntityId } from '../../osm';
import { uiCmd } from '../../ui/cmd';
import { uiTooltip } from '../../ui/tooltip';
import { utilIsDrawing } from '../../util';
import { shaping } from './shape_mode';
import { selectionTools, stripTools, tagsCopied, type ToolGroup } from './shared';
import { laneStudio, type StudioTool } from './studio';
import { todoList } from './todo';
import { toolIcons } from './tool_icons';

type Selection = d3.Selection<any>;

/*
 * The tools every mode has, as icons: a strip between the editor and the map with those that draw and reshape, always
 * the same and greyed while they can't be used, and a bar over the bottom of the map with those that work on what is
 * selected, which shows only the ones that can.
 */

/** more features than this are many to try an operation on after each selection */
const MANY = 20;

/** Groups of icon buttons, named on hover and to screen readers; the arrow keys step through them as one stop of Tab */
function iconButtons(parent: Selection, groups: ToolGroup[], placement: 'right' | 'top', edges: () => Selection, press: (id: string) => void) {
    // (what a button says follows the tool as it is now, so the buttons stay while the tools change)
    const tools = new Map<string, StudioTool>();
    const why = (id: string) => tools.get(id)?.disabled?.() ?? null;

    parent.selectAll('*').remove();
    for (const group of groups) {
        const part = parent.append('div').attr('class', 'lanes-tool-group').attr('role', 'group').attr('aria-label', group.label);
        for (const { id, label } of group.tools) {
            const node = part.append('button').attr('type', 'button').attr('class', 'lanes-tool-icon').attr('data-tool', id).attr('aria-label', label)
                .on('click', () => {
                    if (!why(id)) press(id);
                });
            const icon = toolIcons[id] ?? '';
            const svg = node.append('svg').attr('class', 'icon').attr('viewBox', '0 0 20 20').attr('aria-hidden', 'true');
            if (icon.startsWith('#')) svg.append('use').attr('xlink:href', icon);
            else svg.html(icon);
            (node as any).call((uiTooltip() as any).placement(placement)
                .heading(() => label)
                .title(() => why(id) ?? tools.get(id)?.tip ?? '')
                .keys(() => (tools.get(id)?.key ? [uiCmd(tools.get(id)!.key!)] : null))
                .scrollContainer(edges));
        }
    }

    const nodes = () => [...(parent.node() as HTMLElement).querySelectorAll<HTMLButtonElement>('button')];
    const stop = (at: HTMLButtonElement | undefined) => nodes().forEach(node => {
        node.tabIndex = node === at ? 0 : -1;
    });
    stop(nodes()[0]);
    parent.on('focusin', (event: FocusEvent) => stop((event.target as HTMLElement).closest('button') ?? undefined));
    parent.on('keydown', (event: KeyboardEvent) => {
        const all = nodes();
        const at = all.indexOf(document.activeElement as HTMLButtonElement);
        const to = { ArrowDown: at + 1, ArrowRight: at + 1, ArrowUp: at - 1, ArrowLeft: at - 1, Home: 0, End: all.length - 1 }[event.key];
        if (to === undefined) return;
        event.preventDefault();
        event.stopPropagation();
        all[(to + all.length) % all.length]?.focus();
    });

    return (now: ToolGroup[]) => {
        tools.clear();
        for (const tool of now.flatMap(group => group.tools)) tools.set(tool.id, tool);
        for (const node of nodes()) {
            const id = node.dataset.tool!;
            const on = !!tools.get(id)?.active?.();
            d3_select(node).classed('active', on).classed('disabled', !!why(id))
                .attr('aria-disabled', why(id) ? true : null)
                .attr('aria-pressed', tools.get(id)?.active ? on : null);
        }
    };
}

/** The strip beside the map and the bar over it */
export function uiToolbox(context: iD.Context) {
    const studio = laneStudio(context);
    const map: Selection = context.container().select('.main-content');
    if (map.empty()) return;

    // (the frame puts it beside the map: `ui/frame.ts`)
    const strip = context.container().append('div')
        .attr('class', 'lanes-tool-strip').attr('role', 'toolbar').attr('aria-orientation', 'vertical').attr('aria-label', t('_lanes.studio.strip')) as Selection;
    const groups = () => stripTools(context);
    const showStrip = iconButtons(strip, groups(), 'right', () => strip, id => {
        const tool = groups().flatMap(group => group.tools).find(other => other.id === id);
        if (tool) studio.press(tool);
    });

    const bar = map.append('div').attr('class', 'lanes-selection-bar').attr('role', 'toolbar').attr('aria-label', t('_lanes.studio.selection_bar'));
    /** the selection's tools that can be used now; not Circularize for many features, which iD takes seconds to work out */
    const usable = () => selectionTools(context)
        .map(group => ({
            ...group, tools: group.tools.filter(tool => !(tool.id === 'op-circularize' && context.selectedIDs().length > MANY) && !tool.disabled?.())
        }))
        .filter(group => group.tools.length);
    let shown = '';
    let showBar: ((now: ToolGroup[]) => void) | null = null;
    let was: unknown[] = [];

    function pressOnBar(id: string) {
        const find = () => selectionTools(context).flatMap(group => group.tools).find(tool => tool.id === id);
        const shape = shaping(context);
        // (a shape tool in use gives the selection back first: iD's operations are for its select mode)
        if (shape && shape.tool !== id) context.enter(modeSelect(context, shape.selectedIDs() as EntityId[]) as any);
        const tool = find();
        if (tool && !tool.disabled?.()) studio.press(tool);
    }

    function drawBar() {
        const mode = context.mode()?.id ?? '';
        // (a node being dragged and a shape tool keep the selection, so the bar stays as it was: iD has no operations for
        // it then, but gets the selection back when one is pressed)
        if (mode === 'lanes-shape') {
            showBar?.(selectionTools(context).map(group => ({ ...group, tools: group.tools.map(tool => ({ ...tool, disabled: undefined })) })));
        }
        if (mode === 'drag-node' || (mode === 'lanes-shape' && context.selectedIDs().length)) return;
        // working out what can be done tries some of iD's operations, so it is done again only when the answer may differ
        // (some can't be used on what is mostly out of view)
        const now = [studio.mode(), context.mode(), context.graph(), context.selectedIDs().join(), tagsCopied(context), todoList(context).ids().length, context.map().extent().toParam()];
        if (now.every((value, i) => value === was[i])) return;
        was = now;
        // (Connect opens a junction for its connections, not to move or change it)
        const away = studio.mode() === 'connect' || utilIsDrawing(mode) || ['move', 'rotate', 'save'].includes(mode);
        const tools = away ? [] : usable();
        const ids = tools.flatMap(group => group.tools.map(tool => tool.id)).join();
        bar.classed('shown', !!ids);
        if (ids !== shown) {
            const focused = (bar.node() as HTMLElement).contains(document.activeElement) ? (document.activeElement as HTMLElement).dataset.tool : undefined;
            showBar = iconButtons(bar, tools, 'top', () => map, pressOnBar);
            shown = ids;
            if (focused) (bar.select(`[data-tool="${focused}"]`).node() as HTMLElement | null)?.focus();
        }
        showBar?.(tools);
    }

    // after the frame is drawn, so that a click on the map shows its selection first
    let waiting = false;
    const update = () => {
        showStrip(groups());
        if (waiting) return;
        waiting = true;
        requestAnimationFrame(() => setTimeout(() => {
            waiting = false;
            if ((bar.node() as Element).isConnected) drawBar();
        }));
    };
    studio.on('change.toolbox', update);
    context.history().on('change.lanes-toolbox', update);
    todoList(context).on('change.toolbox', update);
    // (once the map is at rest)
    let moved = 0;
    context.map().on('move.lanes-toolbox', () => {
        window.clearTimeout(moved);
        moved = window.setTimeout(update, 250);
    });
    update();
}
