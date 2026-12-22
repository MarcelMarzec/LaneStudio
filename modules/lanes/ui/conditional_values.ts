import { t } from '../../core/localizer';
import { accessParts, accessValuesFor } from '../model/access';
import { limitBases } from '../model/vehicle_limits';
import { accessKeyName } from './access_field';

/*
 * What a `:conditional` key is called and which values it takes, for the conditions editor (wiki: Conditional
 * restrictions: any key whose value can change with a condition).
 */

/** The keys offered for "At times or in conditions" beside the access keys, which iD's Allowed Access field adds */
export const conditionalBases = {
    road: ['oneway', 'maxweight', 'maxweightrating:hgv', 'maxaxleload', 'maxheight', 'maxwidth', 'maxlength', 'maxspeed:hgv', 'overtaking', 'overtaking:hgv'],
    place: ['fee', 'maxstay', 'charge'],
    turn: ['restriction']
} as const;

const turnRestrictions = ['no_left_turn', 'no_right_turn', 'no_straight_on', 'no_u_turn', 'only_left_turn', 'only_right_turn', 'only_straight_on', 'no_entry', 'no_exit'];

export type ConditionalValue = { value: string; title?: string };

/** The base key of a conditional one: `maxspeed:hgv:conditional` → `maxspeed:hgv` */
export const conditionalBase = (key: string) => key.replace(/:conditional$/, '');

/** A key's name in words, or the key itself where it has none */
export function conditionalKeyName(key: string): string {
    const base = conditionalBase(key);
    const parts = accessParts(base);
    if (parts) return accessKeyName(base);
    const direction = /:(forward|backward)$/.exec(base)?.[1];
    const plain = base.replace(/:(forward|backward)$/, '');
    const name = t(`_lanes.conditional.keys.${plain.replace(/:/g, '_')}`, { default: plain });
    return direction ? t(`_lanes.access_field.suffix.${direction}`, { mode: name }) : name;
}

/** The values offered for a key, the likeliest first */
export function conditionalValues(key: string, unit: 'mph' | 'km/h' = 'km/h'): ConditionalValue[] {
    const base = conditionalBase(key).replace(/:(forward|backward)$/, '');
    const access = accessParts(base);
    if (access) return accessValuesFor(access.mode).map(value => ({ value, title: t(`_lanes.access_field.values.${value}`) }));
    const named = (group: string, values: string[]) => values.map(value => ({ value, title: t(`_lanes.conditional.${group}.${value}`) }));
    const first = base.split(':')[0];
    if (first === 'maxspeed' || first === 'minspeed') {
        return (unit === 'mph' ? ['20 mph', '30 mph', '40 mph', '50 mph', '60 mph'] : ['30', '50', '60', '80', '100', '120']).map(value => ({ value }));
    }
    if (base === 'oneway') return [...named('oneway', ['yes', 'no']), { value: '-1', title: t('_lanes.conditional.oneway.reverse') }];
    if (first === 'overtaking' || base === 'fee') return named('yes_no', ['yes', 'no']);
    if (first === 'restriction') return [...turnRestrictions, 'none'].map(value => ({ value, title: t(`_lanes.conditional.restriction.${value}`) }));
    if ((limitBases as readonly string[]).includes(first)) return [{ value: 'none', title: t('_lanes.conditional.no_limit') }];
    if (base === 'maxstay') return ['30 minutes', '1 hour', '2 hours', '4 hours'].map(value => ({ value }));
    return [];
}
