/*
 * What a vehicle meets of a road's limits (plan step 8b, the Limits mode): its weight, axle load, height, width, length
 * and dangerous load limits (wiki: Key:maxweight, Key:maxheight, Key:hazmat and the pages they link), the tightest of
 * them for the vehicle chosen, and signs that a road doesn't suit it.
 */
import { accessChain } from './access';
import { conditionalAt } from './hours';
import { parseConditional } from './conditional';

/** The kinds of limit, in the order they are listed, with the size of a vehicle each is held against */
export const limitBases = ['maxweightrating', 'maxweight', 'maxaxleload', 'maxunladenweight', 'maxheight', 'maxwidth', 'maxlength'] as const;
export type LimitBase = typeof limitBases[number];

/** The vehicles a road's limits can be shown for: the engine's sizes (route.rs), and a car towing a caravan */
export const limitVehicles = ['lorry', 'hazmat', 'van', 'bus', 'caravan'] as const;
export type LimitVehicle = typeof limitVehicles[number];

interface VehicleSize {
    mode: string;
    /** the access keys that say whether a road takes it, beside its mode's own (`hgv_articulated`, `caravan`) */
    kinds: string[];
    size: Record<LimitBase, number>;
}

const size = (weight: number, axle: number, unladen: number, height: number, width: number, length: number): Record<LimitBase, number> => ({
    maxweightrating: weight, maxweight: weight, maxaxleload: axle, maxunladenweight: unladen, maxheight: height, maxwidth: width, maxlength: length
});

const lorry: VehicleSize = { mode: 'hgv', kinds: ['hgv_articulated', 'hgv', 'trailer'], size: size(44, 11.5, 15, 4, 2.55, 16.5) };
export const limitVehicleSizes: Record<LimitVehicle, VehicleSize> = {
    lorry,
    hazmat: { ...lorry, kinds: ['hazmat', 'hazmat:explosive', 'hazmat:water', ...lorry.kinds] },
    van: { mode: 'goods', kinds: ['goods'], size: size(3.5, 0, 2, 2.7, 2.1, 6) },
    bus: { mode: 'bus', kinds: ['bus'], size: size(18, 0, 12, 3.3, 2.55, 12) },
    caravan: { mode: 'motorcar', kinds: ['caravan', 'trailer'], size: size(3.5, 0, 2.6, 2.6, 2.3, 12) }
};

/**
 * How a road's limits stand for a vehicle: it is `over` one (or banned), a limit is `tight` (less than a tenth more than
 * it needs), it `fits` them all, or the road is signed as not suiting it
 */
export type LimitClass = 'over' | 'tight' | 'fits' | 'unsuitable';
export const limitClasses: LimitClass[] = ['over', 'tight', 'fits', 'unsuitable'];

export interface TightestLimit {
    cls: LimitClass;
    key: string;
    value: string;
    /** a conditional form of the limit changes it at times or for some traffic */
    conditional: boolean;
}

const tonnes: Record<string, number> = { t: 1, kg: 0.001, st: 0.90718474, lt: 1.0160469, lbs: 0.00045359237, cwt: 0.05080234544 };

/** A limit's value in metres or tonnes (`14'6"`, `4.2`, `7.5 st`), or null for one that isn't a number (`default`, `none`) */
export function limitInMetric(base: LimitBase, value: string | undefined): number | null {
    const v = (value ?? '').trim();
    const feet = /^(\d+)'\s*(?:(\d+(?:\.\d+)?)\s*")?$/.exec(v);
    const length = base === 'maxheight' || base === 'maxwidth' || base === 'maxlength';
    if (feet) return length ? Number(feet[1]) * 0.3048 + Number(feet[2] ?? 0) * 0.0254 : null;
    const m = /^(\d+(?:\.\d+)?)\s*([a-z]+)?$/i.exec(v);
    if (!m) return null;
    const unit = m[2]?.toLowerCase();
    const factor = !unit ? 1 : length ? { m: 1, ft: 0.3048, cm: 0.01 }[unit] : tonnes[unit];
    return factor === undefined ? null : Number(m[1]) * factor;
}

/** A lane's own values and the way it runs, for limits that differ by lane or direction */
interface LaneOf { values: Record<string, string>; direction: string }

/**
 * The tightest of a road's limits for a vehicle, or null where none is tagged: for each kind of limit the most specific
 * key that applies to it (`maxheight:lanes`, `maxweight:hgv:forward`, `maxweight:hgv`, `maxweight`), as at a time where a
 * conditional form has one that holds then
 */
export function tightestLimit(tags: Tags, vehicle: LimitVehicle, lane?: LaneOf, at?: Date): TightestLimit | null {
    const { mode, kinds, size: sizes } = limitVehicleSizes[vehicle];
    const direction = lane?.direction === 'forward' || lane?.direction === 'backward' ? lane.direction : undefined;
    const withDirection = (key: string) => (direction ? [`${key}:${direction}`, key] : [key]);
    let worst: (TightestLimit & { share: number }) | null = null;
    const keep = (found: TightestLimit & { share: number }) => {
        if (!worst || found.share > worst.share) worst = found;
    };
    /** the value a key has at the time, and whether a condition changes it */
    const read = (key: string): { value: string; conditional: boolean } | null => {
        const rules = tags[`${key}:conditional`] ? parseConditional(tags[`${key}:conditional`]) : null;
        const now = rules && at ? conditionalAt(rules, at) : undefined;
        const value = typeof now === 'string' ? now : tags[key];
        return value === undefined ? (rules ? { value: '', conditional: true } : null) : { value: value.trim(), conditional: !!tags[`${key}:conditional`] };
    };

    const modes = accessChain(mode).filter(m => m !== 'access');
    for (const base of limitBases) {
        const own = lane?.values[`${base}:lanes`];
        const keys = [...modes.flatMap(m => withDirection(`${base}:${m}`)), ...withDirection(base)];
        if (base === 'maxheight') keys.push('maxheight:physical');
        if (base === 'maxwidth') keys.push('maxwidth:physical');
        const key = own ? `${base}:lanes` : keys.find(k => read(k));
        if (!key) continue;
        const found = own ? { value: own, conditional: false } : read(key)!;
        const limit = limitInMetric(base, found.value);
        // (a vehicle whose size isn't known here, or a limit without a number, says nothing either way)
        if (limit === null || !sizes[base]) continue;
        const share = sizes[base] / limit;
        keep({ cls: share > 1 ? 'over' : share > 0.9 ? 'tight' : 'fits', key, value: found.value, conditional: found.conditional, share });
    }
    for (const kind of kinds) {
        for (const key of withDirection(kind)) {
            const found = read(key);
            if (!found) continue;
            const value = found.value.split(';')[0].trim();
            if (value === 'no') keep({ cls: 'over', key, value: found.value, conditional: found.conditional, share: Infinity });
            else if (value === 'discouraged') keep({ cls: 'unsuitable', key, value, conditional: found.conditional, share: 0.95 });
            break;
        }
    }
    if (!worst) return null;
    const { cls, key, value, conditional } = worst as TightestLimit;
    return { cls, key, value, conditional };
}

/** Every weight, size, load and unsuitable tag on a road, as `[key, value]`, for the panel's list */
export function limitTags(tags: Tags): [string, string][] {
    return Object.entries(tags).filter(([key, value]) => {
        const base = key.split(':')[0];
        return ((limitBases as readonly string[]).includes(base) && !key.includes(':signed') && !key.startsWith('source'))
            || base === 'hazmat' || value === 'discouraged' || /^(hgv_articulated|caravan|trailer)$/.test(base);
    });
}
