import { accessModes, taggedAccessKeys } from './access';

/** An access restriction as the Access mode puts it on a road, by the tags the wiki gives it (Key:access) */
export interface AccessPick {
    id: string;
    tags: [string, string][];
}

/** The restrictions on the row, for the keys 1 to 7: a road for buses alone is `access=no` + `bus=yes` (Key:access) */
export const accessPicks: AccessPick[] = [
    { id: 'no_motor', tags: [['motor_vehicle', 'no']] },
    { id: 'no_lorries', tags: [['hgv', 'no']] },
    { id: 'buses_only', tags: [['access', 'no'], ['bus', 'yes']] },
    { id: 'private', tags: [['access', 'private']] },
    { id: 'destination', tags: [['motor_vehicle', 'destination']] },
    { id: 'delivery', tags: [['motor_vehicle', 'delivery']] },
    { id: 'permissive', tags: [['access', 'permissive']] }
];

/** A road's tags with none of its access restrictions: every mode's key, with its directions, lanes and conditions */
export function withoutAccess(tags: Tags): Tags {
    const next = { ...tags };
    for (const key of taggedAccessKeys(tags)) delete next[key];
    for (const key of Object.keys(next)) {
        const mode = key.replace(/:lanes(:.*)?$/, '');
        if (mode !== key && accessModes.some(m => m.key === mode)) delete next[key];
    }
    return next;
}

