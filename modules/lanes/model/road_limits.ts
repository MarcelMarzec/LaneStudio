/*
 * What the Limits and Access modes write on a road (plan: Limits mode, step 8b): a value for one or more keys, for all
 * its traffic or one direction (`:forward`), all lanes or one (`:lanes`), always or at times (`:conditional`), and the
 * plate under a sign ("Except for access") as the wiki writes it.
 */
import { needsNumber, type SignRule } from './sign_rules';
import { limitBases } from './vehicle_limits';

/** A plate that lets some traffic by: `none @ destination`, `none @ delivery` */
export type ExceptPlate = 'destination' | 'delivery';

export interface RoadRule {
    /** the keys and values it writes, as on the sign (`maxweightrating:hgv=7.5`) */
    tags: [string, string][];
    /** for the traffic of one direction alone */
    direction?: 'forward' | 'backward';
    /** when it holds (`Mo-Fr 07:00-10:00`); always where empty */
    times?: string;
    except?: ExceptPlate;
}

const isLimit = (key: string) => (limitBases as readonly string[]).includes(key.split(':')[0]);

/** the rules of a conditional value, in the order written */
const rulesOf = (value: string | undefined) => (value ?? '').split(/;(?![^(]*\))/).map(rule => rule.trim()).filter(Boolean);

/** A conditional value with a rule on the end; one with the same condition is replaced where it stands (order counts) */
export function withConditionalRule(value: string | undefined, result: string, condition: string): string {
    const rules = rulesOf(value);
    const next = `${result} @ ${condition}`;
    const at = rules.findIndex(rule => rule.replace(/^[^@]*@\s*/, '') === condition);
    if (at >= 0) rules[at] = next;
    else rules.push(next);
    return rules.join('; ');
}

/** A conditional value without the rule with a condition */
function withoutConditionalRule(value: string, condition: string): string | undefined {
    return rulesOf(value).filter(rule => rule.replace(/^[^@]*@\s*/, '') !== condition).join('; ') || undefined;
}

/** each key a rule writes on a road, and what it writes there */
function writesOf(tags: Tags, rule: RoadRule): Tags {
    const out: Tags = {};
    const read = (key: string) => out[key] ?? tags[key];
    for (const [plain, value] of rule.tags) {
        const key = rule.direction ? `${plain}:${rule.direction}` : plain;
        const times = rule.times?.trim();
        if (times) {
            out[`${key}:conditional`] = withConditionalRule(read(`${key}:conditional`), value, `(${times})`);
        } else if (rule.except && !isLimit(plain)) {
            // (an access key's own value says who may still go: `hgv=destination`)
            out[key] = value === 'no' ? rule.except : value;
        } else {
            out[key] = value;
            // a limit for one direction has the plain value too, so data users that read only that are warned (Key:maxheight)
            if (rule.direction && isLimit(plain) && tags[plain] === undefined) out[plain] = value;
        }
        if (rule.except && isLimit(plain)) {
            out[`${key}:conditional`] = withConditionalRule(read(`${key}:conditional`), 'none', rule.except);
        }
    }
    return out;
}

/** Whether a road already has all that a rule writes */
export function hasRoadRule(tags: Tags, rule: RoadRule): boolean {
    return Object.entries(writesOf(tags, rule)).every(([key, value]) => tags[key] === value);
}

/** A road's tags with a rule, or without it where it is all there already: the same click puts it on and takes it off */
export function withRoadRule(tags: Tags, rule: RoadRule): Tags {
    const writes = writesOf(tags, rule);
    if (!hasRoadRule(tags, rule)) return { ...tags, ...writes };
    const next = { ...tags };
    for (const [key, value] of Object.entries(writes)) {
        if (!key.endsWith(':conditional')) {
            delete next[key];
            continue;
        }
        const conditions = [rule.times?.trim() ? `(${rule.times.trim()})` : '', rule.except ?? ''].filter(Boolean);
        const left = conditions.reduce<string | undefined>((v, condition) => (v ? withoutConditionalRule(v, condition) : v), value);
        if (left) next[key] = left;
        else delete next[key];
    }
    return next;
}

/* the signs the Limits mode offers */

/** An access key a limits sign writes, and the kinds of vehicle it bans or advises */
const VEHICLE_KEYS = /^(hazmat(:.+)?|hgv_articulated|caravan|trailer|carriage)$/;

/** Whether a sign is one the Limits mode offers: a weight, size or load limit, a kind of vehicle or road that doesn't suit it */
export const isLimitSign = (rule: SignRule) => rule.tags.length > 0 &&
    rule.tags.every(([key, value]) => (isLimit(key) || VEHICLE_KEYS.test(key) || value === 'discouraged'));

/** The keys in the order their signs are offered */
const signOrder = ['maxweightrating:hgv', 'maxweightrating', 'maxweight', 'maxheight', 'maxwidth', 'maxlength', 'maxaxleload', 'hazmat',
    'hgv', 'maxunladenweight', 'hgv_articulated', 'caravan', 'carriage'];
const orderOf = (rule: SignRule) => {
    const key = rule.tags[0][0];
    const at = signOrder.findIndex(k => key === k);
    return at >= 0 ? at : signOrder.findIndex(k => key.startsWith(k)) + 0.5 || signOrder.length;
};

/** The limits every country signs, where a region's profile lists no signs of its own (the wiki's keys, in tonnes and metres) */
const worldLimits: SignRule[] = ([
    ['maxweight=N', 't'], ['maxheight=N', 'm'], ['maxwidth=N', 'm'], ['maxlength=N', 'm'], ['maxaxleload=N', 't'], ['hazmat=no', ''], ['hgv=discouraged', '']
] as const).map(([tag, unit]) => ({ code: '', variant: '', name: '', unit, tags: [tag.split('=') as [string, string]] }));

/**
 * The region's limit signs in the order offered: one for each key first (a sign in metres before the same limit in feet),
 * then the others for the same keys. Signs that differ only by the road or the number on them (`622.1A light`) are left
 * to `signRule` to choose between.
 */
export function limitSigns(table: SignRule[]): { first: SignRule[]; more: SignRule[] } {
    const own = table.filter(rule => isLimitSign(rule) && !rule.variant);
    const signs = [...(own.length ? own : worldLimits)]
        .sort((a, b) => orderOf(a) - orderOf(b) || Number(a.unit === 'ft') - Number(b.unit === 'ft') || Number(a.unit === 'lt') - Number(b.unit === 'lt'));
    const seen = new Set<string>();
    const first: SignRule[] = [];
    const more: SignRule[] = [];
    for (const rule of signs) {
        const key = rule.tags[0][0];
        (seen.has(key) || first.length >= 9 ? more : first).push(rule);
        seen.add(key);
    }
    return { first, more };
}

/** What a limit sign writes with its number, or null while it needs one */
export function limitSignTags(rule: SignRule, value: string): [string, string][] | null {
    const number = value.trim();
    if (needsNumber(rule) && !number) return null;
    return rule.tags.map(([key, raw]) => [key, raw.replace(/^N\b/, number)]);
}
