import { t } from '../../core/localizer';
import { uiCmd } from '../../ui/cmd';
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

/** A key as the shortcuts list draws it: the modifiers (`⌥⇧`) and the letter */
export function splitKey(key: string): { modifiers: string[]; shortcuts: string[] } {
    const [, modifiers, letter] = key.match(/^([⌘⌃⌥⇧]*)(.+)$/) ?? ['', '', key];
    return { modifiers: [...modifiers], shortcuts: [letter] };
}

/** Lane Studio's tab of the shortcuts list (?), with the keys as they are in the language in use */
export function laneShortcutsTab(context: iD.Context) {
    const keys = studioKeys(context);
    const row = (id: string, label: string): Row[] => {
        const key = keys.get(id);
        return key ? [{ label, ...splitKey(uiCmd(key)) }] : [];
    };
    const heading = (id: string): Row => ({ section: id, label: t(`_lanes.shortcuts.${id}`) });
    const tool = (key: string) => key.replace(/^shape\./, '');
    return {
        tab: 'lane-studio',
        label: 'Lane Studio',
        columns: [
            { rows: [
                heading('modes'),
                ...studioModeIds.flatMap(id => row(`mode.${id}`, t(`_lanes.studio.modes.${id}`))),
                { label: t('_lanes.studio.modes.select'), modifiers: [], shortcuts: ['⎋'] },
                { label: t('_lanes.shortcuts.numbers'), modifiers: [], shortcuts: ['1', '9'], separator: '–' }
            ] },
            { rows: [
                heading('tools'),
                ...[...keys.keys()].filter(id => id.startsWith('shape.')).flatMap(id => row(id, t(`_lanes.studio.tools.${tool(id)}`))),
                ...row('copy_tags', t('_lanes.studio.tools.copy_tags')),
                ...row('paste_tags', t('_lanes.studio.tools.paste_tags')),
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
                ...row('next_junction', t('_lanes.shortcuts.next_junction')),
                ...row('previous_junction', t('_lanes.shortcuts.previous_junction')),
                heading('panes'),
                { label: t('_lanes.layers.title'), modifiers: [], shortcuts: ['background.key', 'map_data.key'], separator: ',' },
                { label: t('_lanes.key.title'), modifiers: [], shortcuts: [t('_lanes.key.key')] },
                { label: t('_lanes.settings.title'), modifiers: [], shortcuts: [t('_lanes.settings.key')] },
                { label: t('_lanes.report.title'), ...splitKey(uiCmd(t('_lanes.report.key'))) },
                { label: t('_lanes.layers.originals'), modifiers: ['⇧'], shortcuts: ['W'] }
            ] }
        ]
    };
}
