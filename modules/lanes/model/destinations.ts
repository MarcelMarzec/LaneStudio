/*
 * Destinations as the wiki writes them (plan step 5h; wiki: Key:destination, Relation:destination_sign), and the
 * mistakes the plan lists: destinations on a two-way way, keys whose parts are out of the wiki's order, `osmc:symbol` on
 * a way, and destination_sign relations without exactly one `to`, with neither `intersection` nor `from`, with an
 * empty role, whose `to` and `from` don't meet the intersection, or whose `distance`, `time` or `destination:ref` list
 * has a different count from `destination`. (A `destination:lanes` whose count is not the lanes' is the lane tags'
 * `count_mismatch`.) The Lane tags check in Issues reports them.
 */

export interface DestinationProblem {
    code: 'destination_twoway' | 'destination_order' | 'osmc_on_way' | 'destination_sign_to' | 'destination_sign_from' |
        'destination_sign_role' | 'destination_sign_apart' | 'destination_sign_lists';
    key: string;
    /** the key as the wiki orders it (destination_order) */
    fixed?: string;
}

/** The subkeys Key:destination lists */
const subkeys = new Set(['ref', 'int_ref', 'street', 'symbol', 'arrow', 'colour', 'country', 'wikidata', 'to']);
const directions = new Set(['forward', 'backward', 'both_ways']);

/**
 * Where each part of a destination key goes, in the wiki's order: destination[:mode][:subkey][:to][:lang:XX][:lanes]
 * [:forward|:backward|:both_ways][:conditional]. A mode is any other word (`hgv`, `bicycle`), a language a two or three
 * letter code (or `lang:` and one)
 */
function rank(part: string, previous: string | undefined): number {
    if (part === 'conditional') return 7;
    if (directions.has(part)) return 6;
    if (part === 'lanes') return 5;
    if (part === 'lang' || previous === 'lang') return 4;
    if (part === 'to') return 3;
    // (the part of the sign a colour is for: `destination:colour:text`)
    if (previous === 'colour' && ['ref', 'int_ref', 'arrow', 'back', 'text'].includes(part)) return 2;
    if (subkeys.has(part)) return 2;
    if (/^[a-z]{2,3}(-[A-Za-z]+)?$/.test(part) && !['hgv', 'bus'].includes(part)) return 4;
    return 1;
}

/** A destination key in the wiki's order, or undefined when it already is (or isn't a destination key) */
export function orderedDestinationKey(key: string): string | undefined {
    const [base, ...parts] = key.split(':');
    if (base !== 'destination' || !parts.length) return undefined;
    const ranked = parts.map((part, i) => ({ part, rank: rank(part, parts[i - 1]), i }));
    if (ranked.every((r, i) => i === 0 || ranked[i - 1].rank <= r.rank)) return undefined;
    const sorted = [...ranked].sort((a, b) => a.rank - b.rank || a.i - b.i);
    return ['destination', ...sorted.map(r => r.part)].join(':');
}

/** The destination keys of a way that say nothing of direction (no :forward, :backward or :both_ways) */
const undirected = (key: string) => key.split(':')[0] === 'destination' && !key.split(':').some(p => directions.has(p));

/** A way's destination problems; `oneway` whether its traffic runs one way only */
export function destinationProblems(tags: Tags, oneway: boolean): DestinationProblem[] {
    const out: DestinationProblem[] = [];
    for (const key of Object.keys(tags)) {
        const fixed = orderedDestinationKey(key);
        if (fixed) out.push({ code: 'destination_order', key, fixed });
        else if (!oneway && undirected(key)) out.push({ code: 'destination_twoway', key });
    }
    if (tags['osmc:symbol'] !== undefined) out.push({ code: 'osmc_on_way', key: 'osmc:symbol' });
    return out;
}

export interface SignMember {
    role: string;
    type: 'node' | 'way' | 'relation';
    /** the member's nodes: a node itself, a way's in order */
    nodes: string[];
}

/** A destination_sign relation's problems, from its tags and members */
export function destinationSignProblems(tags: Tags, members: SignMember[]): DestinationProblem[] {
    const out: DestinationProblem[] = [];
    const to = members.filter(m => m.role === 'to');
    const from = members.filter(m => m.role === 'from');
    const intersection = members.filter(m => m.role === 'intersection' || m.role === 'via');
    if (to.length !== 1) out.push({ code: 'destination_sign_to', key: 'to' });
    if (!intersection.length && !from.length) out.push({ code: 'destination_sign_from', key: 'from' });
    if (members.some(m => !m.role.trim())) out.push({ code: 'destination_sign_role', key: '' });
    // `to` and each `from` reach the intersection (a node, or a via way's nodes), or, with none, meet each other
    const at = new Set(intersection.flatMap(m => m.nodes));
    const meets = (m: SignMember, nodes: Set<string>) => m.nodes.some(n => nodes.has(n));
    if (to.length === 1 && to[0].nodes.length) {
        const apart = at.size
            ? [...to, ...from].some(m => m.nodes.length && !meets(m, at))
            : from.some(m => m.nodes.length && !meets(m, new Set(to[0].nodes)));
        if (apart) out.push({ code: 'destination_sign_apart', key: 'to' });
    }
    // semicolon lists given for each destination have as many entries as `destination`
    const count = (key: string) => (tags[key] ?? '').split(';').length;
    if (tags.destination !== undefined) {
        for (const key of ['distance', 'time', 'destination:ref']) {
            if (tags[key] !== undefined && count(key) > 1 && count(key) !== count('destination')) {
                out.push({ code: 'destination_sign_lists', key });
            }
        }
    }
    return out;
}
