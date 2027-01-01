import { dispatch as d3_dispatch } from 'd3-dispatch';

import { iso1A2Code } from '../../core/country_coder';
import { fileFetcher } from '../../core/file_fetcher';
import { localizer, t } from '../../core/localizer';
import { geoSphericalDistance } from '../../geo';
import type { OsmEntity } from '../../osm';
import { presetManager } from '../../presets';
import { uiFields } from '../../ui/fields';
import { utilTotalExtent } from '../../util';
import {
    addressKeysOf, addressLanguage, addressPart, isOldAddressKey, offeredAddressParts, oldAddressKeys, sortedAddressKeys
} from '../model/address';
import { fieldReference, laneInput, moreFields } from './lane_fields';

type Selection = d3.Selection<any>;
type FieldImpl = { [name: string]: any };

/*
 * iD's Address field with the rest of the address under it: iD's own inputs are the parts a country's addresses usually
 * have, in its order; every other part that is tagged is a row with its name, and "Add to address" finds any of the others.
 */

/** how far round a feature its neighbours' addresses are suggested, in metres, and how many of them */
const NEAR = 200;
const MOST = 30;

const stringOf = (key: string) => `_lanes.address.parts.${key.replace(/:/g, '_')}`;

/** A part's name: "Floor", "City (German)", or the key itself when the wiki has no such part */
export function addressPartName(key: string): string {
    const language = addressLanguage(key);
    if (language) {
        return t('_lanes.address.in_language', { part: t(stringOf(language.base)), language: localizer.languageName(language.code) ?? language.code });
    }
    return addressPart(key) || isOldAddressKey(key) ? t(stringOf(key), { default: key }) : key;
}

/** A part as "Add to address" offers it: with the countries that use it, where only some do */
function offeredName(key: string, country?: string): string {
    const countries = addressPart(key)?.countries;
    if (!countries || (country && countries.includes(country))) return addressPartName(key);
    const names = new Intl.DisplayNames([localizer.localeCode()], { type: 'region' });
    return t('_lanes.address.in_countries', { part: addressPartName(key), countries: countries.map(code => names.of(code)).join(', ') });
}

export function uiFieldLanesAddress(field: any, context: iD.Context): FieldImpl {
    const address = idAddress(field, context);
    // (a memorial's or a post address: iD's field alone)
    if (field.key !== 'addr') return address;

    const dispatch = d3_dispatch('change');
    let _field: Selection | null = null;
    let _rest: Selection | null = null;
    let _ids: string[] = [];
    let _tags: Record<string, any> = {};
    let _added: string[] = [];
    let _shown = '';

    address.on('change', (...given: unknown[]) => dispatch.call('change', impl, ...given));

    const impl: FieldImpl = (selection: Selection) => {
        selection.call(address as any);
        _field = selection;
        const rest = selection.selectAll<HTMLElement, number>('.lanes-address-rest').data([0]);
        const enter = rest.enter().append('div').attr('class', 'lanes-address-rest');
        if (!enter.empty()) _shown = '';
        _rest = enter.merge(rest as any);
    };

    /** the keys iD's inputs edit; of its one input for the street or the place, the other too unless both are tagged */
    function shownByID(): Set<string> {
        const keys = new Set<string>();
        _field?.selectAll<HTMLInputElement, { id: string; isAutoStreetPlace?: boolean }>('.addr-row input').each(d => {
            keys.add(`addr:${d.id}`);
            if (!d.isAutoStreetPlace) return;
            const other = d.id === 'place' ? 'street' : 'place';
            if (_tags[`addr:${other}`] === undefined) keys.add(`addr:${other}`);
        });
        return keys;
    }

    const extent = () => (_ids.length ? utilTotalExtent(_ids as OsmEntity['id'][], context.graph()) : undefined);

    function draw() {
        const rest = _rest;
        if (!rest) return;
        const own = shownByID();
        const keys = sortedAddressKeys([...new Set([...addressKeysOf(_tags), ..._added])].filter(key => !own.has(key)));
        const state = (tags: Record<string, any>) => JSON.stringify([[...own], keys.map(key => [key, tags[key] ?? ''])]);
        if (state(_tags) === _shown) return;
        _shown = state(_tags);
        rest.selectAll('*').remove();

        const around = extent();
        const center = around?.center();
        const country = center && iso1A2Code(center) || undefined;
        const write = (tags: Record<string, string | undefined>) => {
            // (what is written here is shown already: a redraw would take the focus from the next input)
            _tags = { ..._tags, ...tags };
            for (const key of Object.keys(tags)) if (tags[key] === undefined) _added.push(key);
            _shown = state(_tags);
            dispatch.call('change', impl, tags);
        };
        if (keys.length) {
            const list = rest.append('ul').attr('class', 'rows rows-table lanes-address-rows');
            for (const key of keys) row(list, key, country, write);
        }
        moreFields(context, rest, 'address', offeredAddressParts([...own, ...keys], country).map(part => ({
            id: part.key, title: offeredName(part.key, country), terms: [part.key], show: () => {
                _added = [..._added, part.key];
                draw();
                _rest?.select<HTMLInputElement>(`[id="${inputID(part.key)}"]`).node()?.focus();
            }
        })), t('_lanes.address.add'));
    }

    const rowID = (key: string) => `address-${_ids[0] ?? ''}-${key.replace(/\W/g, '-')}`;
    const inputID = (key: string) => `lane-field-${rowID(key)}`;

    function row(list: Selection, key: string, country: string | undefined, write: (tags: Record<string, string | undefined>) => void) {
        const item = list.append('li').attr('class', 'labeled-input').attr('data-key', key);
        const label = item.append('div').attr('class', 'label').attr('title', key);
        label.append('label').attr('for', inputID(key)).text(addressPartName(key));
        const wrap = item.append('div').attr('class', 'form-field-input-wrap');
        const value = Array.isArray(_tags[key]) ? undefined : _tags[key] ?? '';
        if (isOldAddressKey(key)) return oldRow(wrap, key, value, write);
        const part = addressPart(key);
        const suggestions = part?.values
            ? part.values.map(v => ({ value: v, title: t(`_lanes.address.values.${v}`) }))
            : nearby(key, part?.near ?? (addressLanguage(key) ? 'same' : undefined), country);
        laneInput(context, wrap, {
            id: rowID(key), value, suggestions, strict: !!part?.values, emptyTitle: part?.values && t('_lanes.address.not_tagged'),
            placeholder: part?.values || suggestions.length ? undefined : ' ',
            onChange: next => write({ [key]: next || undefined })
        });
    }

    /** A key that is replaced: read, and moved to the one in its place */
    function oldRow(wrap: Selection, key: string, value: string | undefined, write: (tags: Record<string, string | undefined>) => void) {
        const now = oldAddressKeys[key];
        wrap.classed('lanes-address-old', true);
        laneInput(context, wrap, {
            id: rowID(key), value, suggestions: [], placeholder: ' ', disabled: true,
            disabledReason: now ? t('_lanes.address.old', { key: now }) : t('_lanes.address.old_none'), onChange: () => { /* never written */ }
        });
        if (!value || !now || _tags[now] !== undefined) return;
        wrap.append('button').attr('type', 'button').text(t('_lanes.address.move', { part: addressPartName(now) }))
            .attr('title', t('_lanes.address.old', { key: now }))
            .on('click', () => {
                write({ [key]: undefined, [now]: value });
                _added = _added.filter(k => k !== key);
                _shown = '';
                impl.tags(_tags);
            });
    }

    /** What the neighbours have, nearest first: streets' names, or the same key's values */
    function nearby(key: string, kind: 'street' | 'same' | undefined, country?: string): { value: string }[] {
        const box = extent();
        if (!kind || !box) return [];
        const graph = context.graph();
        const center = box.center();
        const found = new Map<string, number>();
        // (`addr2:street` is a street as `addr:street` is, `old_addr:place` a place as the neighbours have)
        const same = [...new Set([key, key.replace(/^(addr\d|old_addr|object):/, 'addr:')])];
        for (const entity of context.history().intersects(box.padByMeters(NEAR)) as OsmEntity[]) {
            if (_ids.includes(entity.id)) continue;
            const values = kind === 'street' ? [entity.type === 'way' && entity.tags.highway ? entity.tags.name : undefined] : same.map(k => entity.tags[k]);
            for (const value of values) {
                if (!value) continue;
                const far = geoSphericalDistance(entity.extent(graph).center(), center);
                if (far < (found.get(value) ?? Infinity)) found.set(value, far);
            }
        }
        if (/:country$/.test(key) && country) found.set(country, 0);
        return [...found].sort((a, b) => a[1] - b[1]).slice(0, MOST).map(([value]) => ({ value }));
    }

    impl.tags = (tags: Record<string, any>) => {
        _tags = tags;
        address.tags(tags);
        draw();
    };
    impl.entityIDs = (ids: string[]) => {
        if (ids.join() !== _ids.join()) _added = [];
        _ids = ids;
        _shown = '';
        address.entityIDs(ids);
        return impl;
    };
    impl.focus = () => address.focus();
    impl.on = (name: string, listener: any) => {
        dispatch.on(name as 'change', listener);
        return impl;
    };
    // (iD draws its inputs again once it has read each country's layout)
    fileFetcher.get('address_formats').then(() => draw()).catch(() => { /* iD's default layout stays */ });
    return impl;
}

let idAddress: (field: any, context: iD.Context) => FieldImpl;

/** Puts the whole address in iD's Address field, which is shown on anything that has one and offered on everything */
export function laneStudioAddressField() {
    idAddress = (uiFields as any).address;
    (uiFields as any).address = uiFieldLanesAddress;
    presetManager.ensureLoaded().then(() => {
        const field = presetManager.field('address') as any;
        if (!field) return;
        const inputs: string[] = field.keys ?? [];
        field.universal = true;
        field.allKeys = (tags: Record<string, unknown>) => [...new Set([...inputs, ...addressKeysOf(tags ?? {})])];
        field.referenceComponent = () => fieldReference('address', 'lanes-address');
        // (the list of fields every feature may have is made again)
        presetManager.merge({});
    }).catch(() => { /* without presets there are no fields to add to */ });
}
