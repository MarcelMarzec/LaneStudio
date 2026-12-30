import { t } from '../../core/localizer';
import { firstNumber, numbersFor } from '../studio/limit_numbers';
import { foldedPart, pickTiles, type PickTile } from '../studio/pick_panel';
import { ukSignCodes } from '../model/signs';
import { speedLimits, type SpeedUnit } from '../model/speed_limits';
import { entryFace, findSigns, isCamera, signGroups, type SignEntry } from './sign_catalogue';

type Selection = d3.Selection<any>;

/*
 * Picking a sign, camera or message sign by its picture: the same list where one is put up (the Signs mode) and where one
 * on the map is changed (its editor), so both read alike.
 */

/** how many of a country's signs are shown before its groups: those met most */
const FIRST = 16;

/** The numbers offered for a sign: its limit's, or the speeds signed where it is */
export const signNumbers = (entry: SignEntry, unit: SpeedUnit): string[] => (entry.rule && !isCamera(entry.code) ? numbersFor(entry.rule)
    : entry.group === 'speed' || isCamera(entry.code) ? speedLimits[unit].map(String)
        : numbersFor({ code: '', variant: '', name: '', unit: 't', tags: [['maxweight', 'N']] }));

/** The number a sign's picture has until one is picked, so weight and speed limits can be told apart */
export const exampleNumber = (entry: SignEntry, unit: SpeedUnit): string => (!entry.numbered || isCamera(entry.code) ? ''
    : entry.group === 'speed' ? (unit === 'mph' ? '30' : '50') : entry.rule ? firstNumber(entry.rule) : '7.5');

/** A sign as a picture to pick, named with its number on hover */
export const signTile = (entry: SignEntry, value: string, active: boolean, onPick: () => void): PickTile => ({
    id: entry.code, label: entry.name, active, onPick, face: entryFace(entry.code, value),
    tip: isCamera(entry.code) || entry.code === 'message' ? entry.name : `${entry.name} (${entry.code})`
});

/** The search box, the signs met most, and every sign in its group, folded. `filter` is kept by the caller, so it stays as the panel redraws */
export function signList(context: iD.Context, parent: Selection, options: {
    /** tells the folded groups of one list from another's */
    id: string;
    all: SignEntry[];
    tile: (entry: SignEntry) => PickTile;
    filter: { text: string };
}) {
    const { all, tile, filter } = options;
    const label = t('_lanes.studio.sign_pick');
    const search = parent.append('div').attr('class', 'form-field-input-wrap form-field-input-text').append('input')
        .attr('type', 'search').attr('placeholder', t('_lanes.studio.sign_filter')).attr('aria-label', t('_lanes.studio.sign_filter'))
        .property('value', filter.text);
    const list = parent.append('div').attr('class', 'lanes-sign-list');
    const show = () => {
        list.selectAll('*').remove();
        if (filter.text.trim()) {
            const found = findSigns(all, filter.text);
            if (found.length) pickTiles(list, label, found.map(tile));
            else list.append('p').attr('class', 'routing-hint').text(t('_lanes.studio.sign_none', { typed: filter.text.trim() }));
            return;
        }
        // those met most (the UK picker's, or the first the profile gives a meaning), then every sign in its group
        const signs = all.filter(entry => entry.group !== 'cameras');
        const known = signs.filter(entry => (ukSignCodes as readonly string[]).includes(entry.code) || (!entry.code.startsWith('GB:') && entry.rule));
        pickTiles(list, label, (known.length ? known : signs).slice(0, FIRST).map(tile));
        for (const group of signGroups) {
            const entries = all.filter(entry => entry.group === group);
            if (!entries.length) continue;
            foldedPart(context, list, `${options.id}-${group}`, t(`_lanes.signs.groups.${group}`), String(entries.length),
                part => { pickTiles(part, t(`_lanes.signs.groups.${group}`), entries.map(tile)); }, group === 'cameras');
        }
    };
    search.on('input', function(this: HTMLInputElement) {
        filter.text = this.value;
        show();
    });
    show();
}
