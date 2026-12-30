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
    /** its key, shown beside its name (a mode's own tools get their numbers from the row) */
    key?: string;
    /** draws its picture in a 20 pixel box; or an icon of iD's (`#iD-icon-point`) */
    icon?: string | ((svg: Selection) => void);
    /** it stays on until another is picked (else it does its work at once) */
    active?: () => boolean;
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
    enter?: () => void;
    exit?: () => void;
    tools?: () => StudioTool[];
    /** Esc with a tool on: lets go of what is picked, and says whether there was anything to let go of */
    escape?: () => boolean;
    /** what the sidebar shows while nothing is selected, in place of the feature search */
    panel?: {
        render: (selection: Selection) => void;
        remove?: () => void;
        /** stays while a feature is selected too, as the panel is about it (Width: the road selected) */
        follows?: boolean;
    };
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
    /** turns a mode on; one already on goes back to Select */
    setMode(id: StudioModeId): void;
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
    let _open: ((tool: StudioTool) => void) | null = null;

    const container = () => context.container();
    const current = () => modes.get(_mode)!;
    /** the shape tool in use, as iD's mode (`shape_mode.ts`) */
    const shapeMode = () => {
        const mode = context.mode() as { id: string; panel?: StudioMode['panel']; escape?: () => void } | undefined;
        return mode?.id === 'lanes-shape' ? mode : null;
    };

    /** the mode's panel in the sidebar while nothing is selected or drawn; iD's own otherwise */
    function showPanel() {
        const iDs = context.mode()?.id ?? '';
        // (a shape tool with choices of its own has them there)
        const wanted = iDs === 'select' && current().panel?.follows ? current().panel : iDs === 'lanes-shape' ? shapeMode()?.panel ?? current().panel : ['browse', 'add-point', 'add-line', 'add-area', 'add-note', 'lanes-apply', 'lanes-routing', 'lanes-connectivity'].includes(iDs) ? current().panel : undefined;
        const sidebar = (context.ui() as any)?.sidebar;
        if (!sidebar) return;
        if (_panel && _panel !== wanted) {
            _panel.remove?.();
            // (selecting a feature, or adding to a relation, has already put the inspector in its place)
            if (!wanted && !['select', 'save', 'lanes-members'].includes(iDs)) sidebar.hide();
        }
        if (wanted && (wanted !== _panel || container().select('.sidebar-component').empty())) sidebar.show(wanted.render);
        _panel = wanted;
        // (a panel about the feature selected has it for its heading, not under the feature's own)
        container().classed('lanes-panel-follows', !!wanted && iDs === 'select');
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
            current().enter?.();
            showPanel();
            if (current().panel && context.mode()?.id !== 'select') (context.ui() as any)?.sidebar?.expand?.();
            dispatch.call('mode', studio);
            dispatch.call('change', studio);
        },
        toggleMode: id => studio.setMode(id === _mode ? 'select' : id),
        tools: () => current().tools?.() ?? [],
        press(tool) {
            if (tool.items) _open?.(tool);
            else tool.run?.();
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
        register(mode) {
            modes.set(mode.id, mode);
            mode.onChange?.(studio.changed);
        },
        on(type, listener) {
            dispatch.on(type as 'change', listener as () => void);
            return studio;
        }
    };

    // the panel follows iD's own mode: away while a feature is selected, back once it is let go
    context.on('enter.lane-studio', () => {
        showPanel();
        studio.changed();
    });

    studios.set(context, studio);
    return studio;
}
