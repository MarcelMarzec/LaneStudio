import { select as d3_select } from 'd3-selection';

import { localizer, t } from '../../core/localizer';
import { utilKeybinding } from '../../util/keybinding';
import { laneStudio, studioModeIds, type StudioModeId, type StudioTool } from './studio';

/*
 * Lane Studio's keys (rework step 8b). iD's letters stay as they are: modes and the shared tools use Shift and a letter,
 * caught before iD, which reads Shift and a letter as the plain letter. iD's keys change with its translation, so at
 * start-up each of ours is compared with iD's in the language in use, and one that clashes takes Alt as well.
 */

/** Each mode's letter, with Shift */
export const modeLetters: Record<Exclude<StudioModeId, 'select'>, string> = {
    draw: 'D', lanes: 'L', roadside: 'K', markings: 'M', signs: 'G', speed: 'S', limits: 'H', access: 'A', connect: 'C',
    route: 'R', transit: 'T', relations: 'O'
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

interface StudioKey {
    /** the key wanted, and what it does */
    key: string;
    run: (event: KeyboardEvent) => void;
    /** only when this says so; the key is iD's otherwise */
    when?: () => boolean;
    /** in a text field too */
    typing?: boolean;
}

const keysByContext = new WeakMap<iD.Context, Map<string, string>>();

/** The key a tool of ours has in the language in use, by its id (`mode.speed`): what the rows and shortcuts list show */
export const studioKey = (context: iD.Context, id: string): string => keysByContext.get(context)?.get(id) ?? '';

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

/** Binds Lane Studio's keys: the modes', Esc and the tools' numbers, then those in `more` (by id) */
export function studioKeybinding(context: iD.Context, more: Record<string, StudioKey> = {}) {
    const studio = laneStudio(context);
    const names = new Map<string, string>();
    keysByContext.set(context, names);
    const keybinding = utilKeybinding('lanes-studio');

    const bind = ({ run, when, typing }: StudioKey, key: string) => {
        // capture phase, stopping the key there: iD would take Shift and a letter as the letter alone
        keybinding.on(key, (event: KeyboardEvent) => {
            if ((isTyping(event) && !typing) || (when && !when())) return;
            event.preventDefault();
            event.stopImmediatePropagation();
            run(event);
        }, true);
    };

    localizer.ensureLoaded().then(() => {
        const taken = takenKeys();
        const wanted: Record<string, StudioKey> = {};
        for (const id of studioModeIds) {
            if (id !== 'select') wanted[`mode.${id}`] = { key: `⇧${modeLetters[id]}`, run: () => studio.toggleMode(id) };
        }
        for (const [id, key] of Object.entries({ ...wanted, ...more })) {
            const free = freeKey(key.key, taken);
            taken.add(free);
            names.set(id, free);
            bind(key, free);
        }

        // 1 to 9 pick the mode's own tools (in Select they are iD's: 1, 2 and 3 add a point, a line and an area)
        for (let n = 1; n <= 9; n++) {
            const tool = () => numbered(studio.tools())[n - 1];
            bind({ key: String(n), when: () => studio.mode() !== 'select' && !!tool(), run: () => {
                const picked = tool();
                if (picked && !picked.disabled?.()) studio.press(picked);
            } }, String(n));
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

/** A mode's tools that 1 to 9 pick, in their order: those on the row with no key of their own (`key` empty for none) */
export const numbered = (tools: StudioTool[]) => tools.filter(tool => !tool.more && tool.key === undefined).slice(0, 9);
