import { t } from '../../core/localizer';
import { studioKeys } from './keys';
import { studioModeIds } from './studio';

interface Row {
    section?: string;
    text?: string;
    label?: string;
    modifiers?: string[];
    shortcuts?: string[];
    separator?: string;
}

const codes: Record<string, string> = { Ctrl: '⌘', Shift: '⇧', Alt: '⌥' };

/** A key (`⌥⇧P`, or `Alt+Shift+P`) as the shortcuts list draws it: the modifiers and the letter, which it names as the computer has them */
export function splitKey(key: string): { modifiers: string[]; shortcuts: string[] } {
    const [, modifiers, letter] = key.replace(/(Ctrl|Shift|Alt)\+/g, (_all, name: string) => codes[name]).match(/^([⌘⌃⌥⇧]*)(.+)$/) ?? ['', '', key];
    return { modifiers: [...modifiers], shortcuts: [letter] };
}

/** Lane Studio's tab of the shortcuts list (?), with the keys as they are in the language in use */
export function laneShortcutsTab(context: iD.Context) {
    const keys = studioKeys(context);
    const row = (id: string, label: string): Row[] => {
        const key = keys.get(id);
        return key ? [{ label, ...splitKey(key) }] : [];
    };
    const heading = (id: string): Row => ({ section: id, label: t(`_lanes.shortcuts.${id}`) });
    return {
        tab: 'lane-studio',
        label: 'Lane Studio',
        columns: [
            { rows: [
                heading('modes'),
                ...studioModeIds.flatMap(id => row(`mode.${id}`, t(`_lanes.studio.modes.${id}`))),
                { label: t('_lanes.studio.modes.select'), modifiers: [], shortcuts: ['⎋'] }
            ] },
            { rows: [
                heading('tools'),
                ...[...keys.keys()].filter(id => /^(draw|shape)\./.test(id)).flatMap(id => row(id, t(`_lanes.studio.tools.${id.replace(/^.*\./, '')}`))),
                ...row('paste_tags', t('_lanes.studio.tools.paste_tags')),
                ...row('snapping', t('_lanes.shortcuts.snapping')),
                { label: t('_lanes.shortcuts.no_guides'), modifiers: ['⌥'], shortcuts: ['left-click'] }
            ] },
            { rows: [
                heading('find'),
                ...row('palette', t('_lanes.palette.title')),
                ...row('menu', t('_lanes.menu.title')),
                heading('map'),
                ...row('peek', t('_lanes.shortcuts.peek')),
                ...row('view_back', t('_lanes.shortcuts.view_back')),
                heading('lanes'),
                { label: t('_lanes.shortcuts.step_lanes'), modifiers: [], shortcuts: ['[', ']'], separator: ',' },
                ...row('mode.connect', t('_lanes.shortcuts.next_junction')),
                ...row('previous_junction', t('_lanes.shortcuts.previous_junction')),
                heading('panes'),
                { label: t('_lanes.layers.title'), modifiers: [], shortcuts: ['background.key', 'map_data.key'], separator: ',' },
                { label: t('_lanes.key.title'), ...splitKey(t('_lanes.key.key')) },
                { label: t('_lanes.settings.title'), modifiers: [], shortcuts: [t('_lanes.settings.key')] },
                { label: t('_lanes.layers.originals'), modifiers: ['⇧'], shortcuts: ['W'] }
            ] }
        ]
    };
}
