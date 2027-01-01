import { dispatch as d3_dispatch } from 'd3-dispatch';

import { modeBrowse } from '../../modes/browse';
import { utilIsDrawing } from '../../util';
import type { Pressable } from './pressable';

type Selection = d3.Selection<any>;

/*
 * Lane Studio's modes (rework step 8b): the thirteen on the top row, one on at a time, each with its own tools on the
 * second row. A mode is Lane Studio's own state beside iD's modes: iD stays in its browse, select or drawing mode, so
 * selecting, the sidebar and the right-click menu work in every one of ours, and the map keeps the mode's look while
 * any tool is in use.
 */

/** The modes, in the order of the top row */
export const studioModeIds = [
    'select', 'draw', 'lanes', 'roadside', 'markings', 'signs', 'speed', 'limits', 'access', 'connect', 'route', 'transit', 'relations'
] as const;
export type StudioModeId = typeof studioModeIds[number];

/** A tool on the second row, or an item of a drop-down there */
export interface StudioTool {
    id: string;
    /** its name, on the button */
    label: string;
    /** what it does and writes, on hover */
    tip?: string;
    /** its key, shown beside its name */
    key?: string;
    /** draws its picture in a 20 pixel box; or an icon of iD's (`#iD-icon-point`) */
    icon?: string | ((svg: Selection) => void);
    /** it stays on until another is picked (else it does its work at once) */
    active?: () => boolean;
    /** a switch left on or off (snapping), not a tool that has the map's clicks while it is on */
    setting?: boolean;
    /** why it can't be used now; null when it can */
    disabled?: () => string | null;
    run?: () => void;
    /** the tools in its drop-down, in place of `run` */
    items?: () => StudioTool[];
    /** in More ▾ rather than on the row, whatever the room */
    more?: boolean;
    /** a heading above it, in a drop-down */
    heading?: string;
}

/** What a mode is: its look on the map (turned on and off by enter and exit), its tools and its panel */
export interface StudioMode {
    id: StudioModeId;
    enter?: () => unknown;
    exit?: () => void;
    /** its button or key pressed while it is on: does its work and says so, or (false) it goes back to Select */
    again?: () => boolean;
    tools?: () => StudioTool[];
    /** Esc with a tool on: lets go of what is picked, and says whether there was anything to let go of */
    escape?: () => boolean;
    /** what the sidebar shows while nothing is selected, in place of the feature search */
    panel?: { render: (selection: Selection) => void; remove?: () => void };
    /** its panel is of what is selected (a junction's connections, a road's widths), so it stays as a feature is picked on the map */
    follows?: boolean;
    /** what a click on the map takes while no tool of its own is in use, where that isn't everything (`pressable.ts`) */
    pressable?: Pressable;
    /** calls the listener whenever the mode's tools or panel may have changed */
    onChange?: (listener: () => void) => void;
}

export interface Studio {
    mode(): StudioModeId;
    current(): StudioMode;
    /** any mode, on or not, for the tools it has */
    modeOf(id: StudioModeId): StudioMode | undefined;
    setMode(id: StudioModeId): void;
    /** turns a mode on; one already on goes back to Select, or does what it does again (`again`) */
    toggleMode(id: StudioModeId): void;
    tools(): StudioTool[];
    /** uses a tool: does its work, or opens its drop-down */
    press(tool: StudioTool): void;
    /** how the row opens a tool's drop-down */
    setOpener(open: ((tool: StudioTool) => void) | null): void;
    /** Esc: lets go of the mode's pick, then goes back to Select; false when there is neither, and Esc is iD's */
    escape(): boolean;
    /** the tools may have changed: the rows and the panel are drawn again */
    changed(): void;
    /** whether the left menu has the mode's panel or the selected feature's editor, while there are both; null when there is one */
    showing(): 'mode' | 'feature' | null;
    /** goes from one to the other */
    show(what: 'mode' | 'feature'): void;
    register(mode: StudioMode): void;
    on(type: `change${string}` | `mode${string}`, listener: (() => void) | null): Studio;
}

const studios = new WeakMap<iD.Context, Studio>();

/** Lane Studio's modes and the one that is on, one set per iD context */
export function laneStudio(context: iD.Context): Studio {
    const existing = studios.get(context);
    if (existing) return existing;

    const dispatch = d3_dispatch('change', 'mode');
    const modes = new Map<StudioModeId, StudioMode>([['select', { id: 'select' }]]);
    let _mode: StudioModeId = 'select';
    let _panel: StudioMode['panel'] | undefined;
    let _frame = 0;
    /** the left menu is of what was picked last: a mode or its tool, or a feature on the map */
    let _shows: 'mode' | 'feature' = 'mode';
    /** the feature whose own editor was asked for in a mode that follows the selection */
    let _aside = '';
    let _open: ((tool: StudioTool) => void) | null = null;

    const container = () => context.container();
    const current = () => modes.get(_mode)!;
    /** the shape tool in use, as iD's mode (`shape_mode.ts`) */
    const shapeMode = () => {
        const mode = context.mode() as { id: string; panel?: StudioMode['panel']; escape?: () => void } | undefined;
        return mode?.id === 'lanes-shape' ? mode : null;
    };

    /** iD's modes in which the left menu is the mode's: nothing is selected, or a tool has the map's clicks */
    const panelModes = ['browse', 'add-point', 'add-line', 'add-area', 'add-note', 'lanes-apply', 'lanes-routing', 'lanes-connectivity'];

    /** the panel wanted now: the mode's until a feature is picked, and again once the mode or one of its tools is */
    function panelWanted(): StudioMode['panel'] {
        const iDs = context.mode()?.id ?? '';
        const mode = current();
        // (a shape tool with choices of its own has them there)
        if (iDs === 'lanes-shape') return shapeMode()?.panel ?? mode.panel;
        if (iDs === 'select') return (mode.follows && _aside !== context.selectedIDs().join()) || _shows === 'mode' ? mode.panel : undefined;
        return panelModes.includes(iDs) ? mode.panel : undefined;
    }

    function showPanel() {
        const iDs = context.mode()?.id ?? '';
        const wanted = panelWanted();
        const sidebar = (context.ui() as any)?.sidebar;
        if (!sidebar) return;
        const shown = () => !container().select('.sidebar-component').empty();
        if (_panel && _panel !== wanted) {
            _panel.remove?.();
            // (selecting a feature, or adding to a relation, has already put the inspector in its place)
            if (!wanted && iDs === 'select' && shown()) sidebar.select(context.selectedIDs());
            else if (!wanted && !['select', 'save', 'lanes-members'].includes(iDs)) sidebar.hide();
        }
        if (wanted && (wanted !== _panel || !shown())) sidebar.show(wanted.render);
        _panel = wanted;
    }

    const studio: Studio = {
        mode: () => _mode,
        current,
        modeOf: id => modes.get(id),
        setMode(id) {
            if (id === _mode || !modes.has(id)) return;
            // (a line being drawn is finished or let go of first, by iD's own keys)
            if (utilIsDrawing(context.mode()?.id ?? '')) return;
            current().exit?.();
            // a tool of the old mode that took the map's clicks gives them back
            if (!['browse', 'select'].includes(context.mode()?.id ?? '')) context.enter(modeBrowse(context) as any);
            container().classed(`lanes-studio-${_mode}`, false);
            _mode = id;
            container().classed(`lanes-studio-${_mode}`, true);
            _shows = 'mode';
            current().enter?.();
            showPanel();
            if (current().panel) (context.ui() as any)?.sidebar?.expand?.();
            dispatch.call('mode', studio);
            dispatch.call('change', studio);
        },
        toggleMode(id) {
            if (id !== _mode) studio.setMode(id);
            else if (!current().again?.()) studio.setMode('select');
        },
        tools: () => current().tools?.() ?? [],
        press(tool) {
            if (tool.items) _open?.(tool);
            else tool.run?.();
            // (one that stays on has the left menu; one that does its work at once leaves the feature it was done to there)
            if (tool.active && !tool.items && !shapeMode() && studio.tools().some(own => own.id === tool.id || own.items?.().some(item => item.id === tool.id))) _shows = 'mode';
            studio.changed();
        },
        setOpener(open) {
            _open = open;
        },
        escape() {
            if (utilIsDrawing(context.mode()?.id ?? '')) return false;
            const shape = shapeMode();
            if (shape) {
                shape.escape?.();
                studio.changed();
                return true;
            }
            if (current().escape?.()) {
                studio.changed();
                return true;
            }
            if (_mode === 'select') return false;
            studio.setMode('select');
            return true;
        },
        changed() {
            cancelAnimationFrame(_frame);
            _frame = requestAnimationFrame(() => {
                // (a mode can have a panel for some of its picks alone)
                showPanel();
                dispatch.call('change', studio);
            });
        },
        showing() {
            if (context.mode()?.id !== 'select' || !current().panel) return null;
            return panelWanted() ? 'mode' : 'feature';
        },
        show(what) {
            _shows = what;
            if (what === 'feature' && current().follows) _aside = context.selectedIDs().join();
            else _aside = '';
            showPanel();
            studio.changed();
        },
        register(mode) {
            modes.set(mode.id, mode);
            mode.onChange?.(studio.changed);
        },
        on(type, listener) {
            dispatch.on(type as 'change', listener as () => void);
            return studio;
        }
    };

    // the panel follows iD's own mode: away once a feature is picked, back once it is let go
    context.on('enter.lane-studio', () => {
        _shows = context.mode()?.id === 'select' ? 'feature' : 'mode';
        if (_shows === 'mode') _aside = '';
        showPanel();
        studio.changed();
    });

    studios.set(context, studio);
    return studio;
}
