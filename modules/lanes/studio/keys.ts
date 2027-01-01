import { select as d3_select } from 'd3-selection';

import { localizer, t } from '../../core/localizer';
import { uiCmd } from '../../ui/cmd';
import { utilIsDrawing } from '../../util';
import { utilKeybinding } from '../../util/keybinding';
import { laneStudio, studioModeIds, type StudioModeId } from './studio';

/*
 * Lane Studio's keys. iD's stay as they are: 1, 2 and 3 draw a point, a line and an area from any mode, and the other
 * digits turn on the modes in the order of the top bar. A tool with a letter shares it with iD's operation of the same
 * kind: the letter does iD's job where that fits what is selected, and starts the tool where it doesn't. iD's keys
 * change with its translation: a shared letter goes with iD's, and any other of ours that clashes takes Alt as well.
 */

/** iD's operations that share their letter with a tool or mode of ours (modules/operations) */
type SharedOperation = 'continue' | 'rotate' | 'split' | 'extract' | 'circularize' | 'orthogonalize' | 'merge' | 'move' | 'follow';

/** A key of ours: one of its own, or the letter of an iD operation */
export type WantedKey = { key: string } | { shares: SharedOperation };

/** Each mode's key; the rest are on the top bar and in the command palette */
export const modeKeys: Partial<Record<StudioModeId, WantedKey>> = {
    draw: { shares: 'continue' },
    lanes: { key: '4' }, roadside: { key: '5' }, markings: { key: '6' }, signs: { key: '7' }, speed: { key: '8' }, limits: { key: '9' }, access: { key: '0' },
    connect: { key: 'J' }, route: { shares: 'rotate' }
};

/** The keys iD binds with Shift, as its strings name them: iD's own letters never carry it */
export const idKeyStrings = [
    'sidebar.key', 'info_panels.key', 'info_panels.background.key', 'info_panels.history.key', 'info_panels.location.key',
    'info_panels.measurement.key', 'background.key', 'background.minimap.key', 'map_data.key', 'map_data.highlight_edits.key',
    'area_fill.wireframe.key', 'preferences.key', 'help.key', 'issues.key', 'inspector.zoom_to.key', 'shortcuts.toggle.key',
    'operations.continue.key', 'operations.circularize.key', 'operations.orthogonalize.key',
    'operations.straighten.key', 'operations.disconnect.key', 'operations.merge.key', 'operations.move.key', 'operations.follow.key',
    'operations.reflect.key.long', 'operations.reflect.key.short', 'operations.rotate.key', 'operations.reverse.key', 'operations.split.key',
    'operations.extract.key', 'modes.add_note.key'
];

/** Keys iD binds with Shift itself, whatever the language */
export const idShiftKeys = ['⇧P'];

/**
 * The key a wanted one gets, given those taken: itself, or the same with Alt too (`⌥⇧P` for `⇧P`), which iD uses for
 * the arrow keys alone.
 */
export const freeKey = (wanted: string, taken: ReadonlySet<string>) => (taken.has(wanted) ? `⌥${wanted}` : wanted);

/** Whether a key press is text being typed, which no shortcut may take */
export function isTyping(event: KeyboardEvent): boolean {
    const target = event.target as HTMLElement | null;
    return !!target && (/^(INPUT|SELECT|TEXTAREA)$/.test(target.tagName) || target.isContentEditable);
}

/** The preset search iD puts the cursor in after something is drawn, with nothing typed: a digit there is still a key */
const isEmptyPresetSearch = (target: EventTarget | null) => target instanceof HTMLInputElement && target.classList.contains('preset-search-input') && !target.value;

/** iD's modes that are in the middle of something: a key that starts another tool would lose it */
const busyModes = ['move', 'rotate', 'save', 'drag-node', 'drag-note'];
export const isBusy = (context: iD.Context) => {
    const id = context.mode()?.id ?? '';
    return utilIsDrawing(id) || busyModes.includes(id);
};

/** Whether one of iD's operations takes its key now: it fits what is selected */
function operationFits(context: iD.Context, id: SharedOperation): boolean {
    const operations = (context.mode() as { operations?(): { id: string; disabled(): string | boolean }[] } | undefined)?.operations?.() ?? [];
    const operation = operations.find(other => other.id === id);
    // (a point in the middle of a line has nothing to continue)
    return !!operation && !(id === 'continue' && operation.disabled() === 'not_eligible');
}

type StudioKey = WantedKey & {
    run: (event: KeyboardEvent) => void;
    /** only when this says so; the key is iD's otherwise */
    when?: () => boolean;
    /** in a text field too */
    typing?: boolean;
    /** it starts a tool or a mode, so it does nothing while iD is in the middle of drawing or moving something */
    starts?: boolean;
    /** iD's key does its own work as well */
    passes?: boolean;
};

const keysByContext = new WeakMap<iD.Context, Map<string, string>>();

/** The key a tool of ours has in the language in use, by its id (`mode.speed`), as iD's code writes it (`⌘K`): `uiCmd` shows it as the computer has it */
export const studioKey = (context: iD.Context, id: string): string => keysByContext.get(context)?.get(id) ?? '';

/** The key that starts a tool now: none while iD's operation on what is selected has its letter */
export const studioKeyNow = (context: iD.Context, id: string, wanted: WantedKey): string | undefined =>
    (('shares' in wanted && operationFits(context, wanted.shares)) ? undefined : studioKey(context, id) || undefined);

/** Every key of ours by id, for the shortcuts list and the tests */
export const studioKeys = (context: iD.Context): ReadonlyMap<string, string> => keysByContext.get(context) ?? new Map<string, string>();

/** The keys iD's strings bind, plain or with Shift, in the language in use */
function takenKeys(): Set<string> {
    const taken = new Set(idShiftKeys);
    for (const name of idKeyStrings) {
        const key = t(name, { default: '' });
        if (/^⇧|^shift/i.test(key)) taken.add(`⇧${key.replace(/^(⇧|shift\+?)/i, '').toUpperCase()}`);
        // (its plain letters, for ours without Shift: J; an info panel's letter goes with ⌘⇧)
        else if (key.length === 1 && !/^info_panels\../.test(name.replace(/\.key$/, ''))) taken.add(key.toUpperCase());
    }
    return taken;
}

/** Binds Lane Studio's keys: the modes', those in `more` (by id) and Esc */
export function studioKeybinding(context: iD.Context, more: Record<string, StudioKey> = {}) {
    const studio = laneStudio(context);
    const names = new Map<string, string>();
    keysByContext.set(context, names);
    const keybinding = utilKeybinding('lanes-studio');

    const bind = (wanted: StudioKey, key: string) => {
        const { run, when, typing, starts, passes } = wanted;
        // capture phase, stopping the key there: iD has some of the same ones
        keybinding.on(uiCmd(key), (event: KeyboardEvent) => {
            const digit = /^\d$/.test(key) && isEmptyPresetSearch(event.target);
            if (isTyping(event) && !typing && !digit) return;
            if ((starts && isBusy(context)) || (when && !when())) return;
            if ('shares' in wanted && operationFits(context, wanted.shares)) return;
            if (!passes) {
                event.preventDefault();
                event.stopImmediatePropagation();
            }
            run(event);
        }, true);
    };

    localizer.ensureLoaded().then(() => {
        const taken = takenKeys();
        const wanted: Record<string, StudioKey> = {};
        for (const id of studioModeIds) {
            const key = modeKeys[id];
            if (key) wanted[`mode.${id}`] = { run: () => studio.toggleMode(id), starts: true, ...key };
        }
        for (const [id, key] of Object.entries({ ...wanted, ...more })) {
            // (the letter shared is iD's own, in the language in use)
            const free = 'shares' in key ? t(`operations.${key.shares}.key`).toUpperCase() : key.passes ? key.key : freeKey(key.key, taken);
            taken.add(free);
            names.set(id, free);
            bind(key, free);
        }

        // Esc lets go of the pick, then goes back to Select; then it is iD's
        keybinding.on('⎋', (event: KeyboardEvent) => {
            if (document.querySelector('.ideditor .modal, .ideditor .edit-menu, .lanes-roadside-menu, .lanes-tool-menu, .lanes-command-palette')) return;
            if (!studio.escape()) return;
            event.preventDefault();
            event.stopImmediatePropagation();
        }, true);
        d3_select(document).call(keybinding as any);
        studio.changed();
    }).catch(() => { /* without strings there is no interface to press keys for */ });
}
