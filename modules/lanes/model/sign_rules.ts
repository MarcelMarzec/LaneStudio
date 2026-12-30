/*
 * A region profile's sign table (`[sign]` in engine/data/profiles/*.toml, plan: UK restriction signs) read as rules: what
 * each sign means as tags on the road it stands by, a restriction relation or a feature of its own.
 */

/** One row of a sign table: `code` its diagram number, `variant` the kind of road it is for (empty for any) */
export interface SignRule {
    code: string;
    variant: string;
    name: string;
    /** `[key, value]`, `relation:` and `node:` keys kept as written */
    tags: [string, string][];
    /** the unit the sign shows its number in (empty when it carries none) */
    unit: string;
}

/** What a sign writes: tags added to the road, to a new restriction relation, to a new node at the sign; and whether
 * the road is reversed first (a one-way road runs the way its traffic may go, as Key:oneway prefers) */
export interface SignWrites {
    way: Tags;
    relation: Tags;
    node: Tags;
    reverse: boolean;
}

/** A profile's `[sign]` section as rules, in its order */
export function signTable(section: Record<string, string | number> | undefined): SignRule[] {
    const rules: SignRule[] = [];
    for (const [key, raw] of Object.entries(section ?? {})) {
        const [code = '', variant = ''] = key.split(' ');
        const [name = '', tags = '', unit = ''] = String(raw).split('|').map(part => part.trim());
        rules.push({
            code, variant, name, unit,
            tags: tags.split(' + ').map(tag => {
                const at = tag.indexOf('=');
                return [tag.slice(0, at).trim(), tag.slice(at + 1).trim()] as [string, string];
            }).filter(([k, v]) => k && v)
        });
    }
    return rules;
}

/** Whether a sign's tags carry the number on it */
export const needsNumber = (rule: SignRule) => rule.tags.some(([, v]) => /^N\b/.test(v));

/** Whether what a sign writes depends on the way the traffic it faces travels */
export const needsTravel = (rule: SignRule) => rule.tags.some(([k]) => k === 'oneway' || k === 'priority' || k.startsWith('relation:'));

/**
 * Whether a sign restricts the traffic on its road, so placing it writes that there: a limit, a ban, a one-way road, a
 * turn. Those that say what a road is (a home zone) or what is beside it (a lay-by) are only placed.
 */
export const restricts = (rule: SignRule) => rule.tags.length > 0 && rule.tags.every(([k]) => !k.startsWith('node:') && !['highway', 'noexit', 'designation'].includes(k));

/**
 * The rule for a sign by its code, on a road with these tags: the variant for a motorway (`highway=motorway`), a dual
 * carriageway (`dual_carriageway=yes`), or a number of 3.5 or less (`light`), else the plain one
 */
export function signRule(table: SignRule[], code: string, road: Tags, value = ''): SignRule | undefined {
    const rows = table.filter(rule => rule.code === code);
    const wanted: string[] = [];
    if (road.highway === 'motorway') wanted.push('motorway');
    if (road.dual_carriageway === 'yes' || road.highway === 'motorway') wanted.push('dual');
    const number = parseFloat(value);
    if (Number.isFinite(number) && number <= 3.5) wanted.push('light');
    for (const variant of wanted) {
        const row = rows.find(rule => rule.variant === variant);
        if (row) return row;
    }
    return rows.find(rule => !rule.variant);
}

/**
 * What a sign writes: its tags with the number on it in place of `N`, split by where they go. `forward` is whether the
 * traffic the sign faces travels along the road's way (a `oneway` value is for that traffic); null when the sign
 * carries a number and none is given, or the tags depend on the traffic's way and it isn't known.
 */
export function signWrites(rule: SignRule, value: string, forward: boolean | undefined): SignWrites | null {
    const number = value.trim();
    if (needsNumber(rule) && !number) return null;
    if (needsTravel(rule) && forward === undefined) return null;
    const writes: SignWrites = { way: {}, relation: {}, node: {}, reverse: false };
    for (const [key, raw] of rule.tags) {
        const v = raw.replace(/^N\b/, number);
        if (key.startsWith('relation:')) writes.relation[key.slice('relation:'.length)] = v;
        else if (key.startsWith('node:')) writes.node[key.slice('node:'.length)] = v;
        else if (key === 'oneway') {
            // the traffic the sign faces runs against the way: its yes is the way's -1, written by reversing the way
            const along = (v === 'yes') === (forward !== false);
            writes.reverse = !along;
            writes.way.oneway = 'yes';
        } else if (key === 'priority' && forward === false) {
            // (as the traffic the sign faces has it, which runs against the way)
            writes.way.priority = v === 'forward' ? 'backward' : 'forward';
        } else writes.way[key] = v;
    }
    return writes;
}

/** Tags as `key=value, …`, as the sign section lists them */
export const listTags = (tags: Tags) => Object.entries(tags).map(([k, v]) => `${k}=${v}`).join(', ');
