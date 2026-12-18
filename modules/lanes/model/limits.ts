/*
 * Speed limits and vehicle limits (plan step 5d) as the wiki writes them, and the mistakes it lists (wiki: Key:maxspeed,
 * Key:maxweight, Key:maxheight, Key:maxwidth, Key:maxlength, Key:maxaxleload): each problem with the documented form
 * as its fix where there is one. The Lane tags check in Issues reports them.
 */

/** The limit keys whose values are a weight, and those that are a length (height, width, length) */
export const weightKeys = ['maxweight', 'maxweightrating', 'maxaxleload', 'maxbogieweight', 'maxunladenweight'];
export const lengthKeys = ['maxheight', 'maxwidth', 'maxlength'];

/** the units the wiki's pages allow after a number, for weights and for lengths */
const weightUnits = new Set(['t', 'kg', 'st', 'lt', 'lbs', 'cwt']);
const lengthUnits = new Set(['m', 'km', 'mi', 'nmi']);
const unitNames: Record<string, string> = { meters: 'm', metres: 'm', meter: 'm', metre: 'm', tonnes: 't', tons: 't', lb: 'lbs' };

export interface LimitProblem {
    code: 'limit_format' | 'limit_lookalike' | 'limit_none' | 'limit_direction_only' | 'limit_conditional_base' |
        'speed_variable' | 'speed_default' | 'speed_unknown' | 'speed_national' | 'speed_list' | 'speed_format';
    key: string;
    value: string;
    /** the tags as the wiki documents them, when the fix is sure */
    fix?: Tags;
}

/** The plain limit a key is (`maxheight:forward` → `maxheight`), or undefined for keys that aren't limit values */
export function limitBase(key: string): string | undefined {
    const parts = key.split(':');
    if (!weightKeys.includes(parts[0]) && !lengthKeys.includes(parts[0])) return undefined;
    // forms that aren't a value: maxweight:signed, maxheight:type, the :conditional and :lanes forms, source:*
    if (parts.slice(1).some(p => ['signed', 'type', 'conditional', 'lanes', 'note', 'source'].includes(p))) return undefined;
    return parts[0];
}

/**
 * A limit's value written as the wiki says, or undefined when it already is or can't be read: a dot for the decimal
 * point (`4,4` → `4.4`), a space before a unit (`3.8m` → `3.8 m`, `meters` → `m`), feet and inches without spaces
 * and with both parts (`14' 6"` → `14'6"`, `7'` and `7 ft` → `7'0"`)
 */
export function formattedLimit(base: string, value: string): string | undefined {
    const v = value.trim();
    const length = lengthKeys.includes(base);
    let m = /^(\d+)\s*'\s*(?:(\d+)\s*")?$/.exec(v);
    if (length && m) {
        const out = `${m[1]}'${m[2] ?? '0'}"`;
        return out === v ? undefined : out;
    }
    m = /^(\d+(?:[.,]\d+)?)\s*ft$/i.exec(v);
    if (length && m && !m[1].includes(',') && !m[1].includes('.')) return `${m[1]}'0"`;
    m = /^(\d+(?:[.,]\d+)?)\s*([A-Za-z]+)?$/.exec(v);
    if (!m) return undefined;
    const number = m[1].replace(',', '.');
    const unit = m[2] ? (unitNames[m[2].toLowerCase()] ?? m[2].toLowerCase()) : '';
    const allowed = length ? lengthUnits : weightUnits;
    if (unit && !allowed.has(unit)) return undefined;
    const out = unit ? `${number} ${unit}` : number;
    return out === v ? undefined : out;
}

/** Whether a limit's value can be read at all: a number, with an allowed unit, or feet and inches, or a special value */
export function readableLimit(base: string, value: string): boolean {
    const v = value.trim();
    if (['default', 'below_default', 'no_indications', 'none', 'unsigned', 'no_sign'].includes(v)) return true;
    if (formattedLimit(base, v) !== undefined) return true;
    if (lengthKeys.includes(base) && /^\d+'\d+"$/.test(v)) return true;
    const m = /^\d+(\.\d+)?(?: (\w+))?$/.exec(v);
    if (!m) return false;
    return !m[2] || (lengthKeys.includes(base) ? lengthUnits : weightUnits).has(m[2]);
}

/**
 * The problems in a road's limit and speed tags. `country` is where it is (for the UK's lookalike weight sign);
 * `signs` the `traffic_sign` values of the signs on it.
 */
export function limitProblems(tags: Tags, country = '', signs: string[] = []): LimitProblem[] {
    const out: LimitProblem[] = [];
    const without = (key: string, extra: Tags = {}): Tags => {
        const next = { ...tags, ...extra };
        delete next[key];
        return next;
    };
    for (const [key, value] of Object.entries(tags)) {
        const base = limitBase(key);
        if (!base) continue;
        const formatted = formattedLimit(base, value);
        if (formatted !== undefined) out.push({ code: 'limit_format', key, value, fix: { ...tags, [key]: formatted } });
        else if (!readableLimit(base, value)) out.push({ code: 'limit_format', key, value });
        // none on the plain key reads as "no limit" where there is one unsigned: the wiki's form is maxweight:signed=no
        // (on a vehicle's key, maxweight:bus=none, it frees that vehicle from the limit)
        if (value === 'none' && key === base && weightKeys.includes(base)) {
            out.push({ code: 'limit_none', key, value, fix: without(key, { [`${key}:signed`]: 'no' }) });
        }
        // a limit for one direction only: Key:maxheight gives the plain value too
        const direction = /^(.*):(forward|backward)$/.exec(key);
        if (direction && tags[direction[1]] === undefined) out.push({ code: 'limit_direction_only', key, value });
    }
    for (const key of Object.keys(tags)) {
        const plain = key.replace(/:conditional$/, '');
        if (plain !== key && limitBase(plain) && tags[plain] === undefined) {
            out.push({ code: 'limit_conditional_base', key, value: tags[key] });
        }
    }
    // the UK's 622.1A (goods vehicles over a gross weight) looks like a weight limit, but is maxweightrating:hgv
    if (country === 'GB' && tags.maxweight && !tags['maxweightrating:hgv'] && signs.some(s => /(^|[;,])\s*GB:622\.1A\b/.test(s))) {
        out.push({ code: 'limit_lookalike', key: 'maxweight', value: tags.maxweight,
            fix: without('maxweight', { 'maxweightrating:hgv': tags.maxweight }) });
    }

    // speed limits (Key:maxspeed's list of mistakes)
    for (const [key, value] of Object.entries(tags)) {
        if (!/^maxspeed(:(forward|backward|hgv|bus|advisory))*$/.test(key)) continue;
        const v = value.trim();
        if (v === 'signals' || v === 'variable') {
            out.push({ code: 'speed_variable', key, value, fix: without(key, { 'maxspeed:variable': 'yes' }) });
        } else if (v === 'default') {
            out.push({ code: 'speed_default', key, value, fix: { ...tags, [key]: 'implicit' } });
        } else if (v === 'unposted' || v === 'unknown') {
            out.push({ code: 'speed_unknown', key, value, fix: without(key) });
        } else if (v === 'national') {
            out.push({ code: 'speed_national', key, value });
        } else if (/[;,]/.test(v)) {
            out.push({ code: 'speed_list', key, value });
        } else {
            const m = /^(\d+(?:\.\d+)?)\s*(mph|MPH|Mph|knots|km\/h|kmh|kph)$/.exec(v);
            const unit = m?.[2].toLowerCase();
            const form = m && unit !== 'km/h' && unit !== 'kmh' && unit !== 'kph' ? `${m[1]} ${unit}` : undefined;
            if (form && form !== v) out.push({ code: 'speed_format', key, value, fix: { ...tags, [key]: form } });
        }
    }
    return out;
}
