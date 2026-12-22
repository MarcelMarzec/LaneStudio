import { fileFetcher } from '../../core/file_fetcher';
import { laneStudioVersion } from '../version';

/*
 * Every key and tag the OpenStreetMap wiki documents, or an open proposal puts forward, with whether and how Lane
 * Studio draws it: the tag coverage tables (`docs/tags/`) as the build writes them for the command palette
 * (scripts/build_lanes_tags.js), fetched the first time something is looked up.
 */

/** the file: a key's tags as `[value, note, state]`, the last two by their place in the lists */
export interface TagTables {
    /** whether it is drawn (0 no, 1 yes, 2 not yet), how or why not, and the guide's page on it */
    notes: [number, string, string?][];
    /** its status on the wiki; or a proposal's status and page */
    states: [string, string?][];
    tags: Record<string, [string, number, number][]>;
}

export interface TagAnswer {
    key: string;
    /** `*` for the key itself */
    value: string;
    drawn: 'yes' | 'no' | 'not_yet';
    /** how it is drawn, or why it isn't; empty where the guide's page says it all */
    note: string;
    /** the guide's page on it (`guide/Lanes.md`) */
    guide?: string;
    /** its status: `approved`, `in use`, or a proposal's (`draft`) */
    status: string;
    /** the page that proposes it, while it isn't documented */
    proposal?: string;
    wiki: string;
    /** the key whose page covers it, for a form with no page of its own (`width:lanes` is on `width`'s) */
    of?: string;
}

const WIKI = 'https://wiki.openstreetmap.org/wiki/';
const wikiPage = (page: string) => `${WIKI}${encodeURI(page.replace(/ /g, '_')).replace(/\?/g, '%3F')}`;

let tables: TagTables | null = null;
let asked: Promise<TagTables | null> | null = null;

/** The tables, fetched once; null where they can't be */
export function loadTagTables(): Promise<TagTables | null> {
    fileFetcher.fileMap().lanes_tags ??= `data/lanes_tags.min.json?v=${laneStudioVersion}`;
    asked ??= fileFetcher.get('lanes_tags').then(found => (tables = found), () => {
        asked = null;
        return null;
    });
    return asked;
}

/** Sets the tables (the tests') */
export function setTagTables(found: TagTables | null) {
    tables = found;
    asked = found && Promise.resolve(found);
}

export const tagTables = () => tables;

function answer(found: TagTables, key: string, [value, note, state]: [string, number, number]): TagAnswer {
    const [drawn, text, guide] = found.notes[note];
    const [status, proposal] = found.states[state];
    return {
        key, value, drawn: drawn === 1 ? 'yes' : drawn === 2 ? 'not_yet' : 'no', note: text, guide,
        status: ['—', 'undefined'].includes(status) ? '' : status, proposal,
        wiki: wikiPage(proposal ?? (value === '*' ? `Key:${key}` : `Tag:${key}=${value}`))
    };
}

/** the parts that make a form of a key: per lane, per direction or side, at times */
const forms = /:(lanes|conditional|forward|backward|both_ways|left|right|both|start|end)$/;

/** The documented key a form of one belongs to: `turn:lanes:forward` → `turn` */
function baseKey(found: TagTables, key: string): string | null {
    let base = key;
    while (forms.test(base)) {
        base = base.replace(forms, '');
        if (found.tags[base]?.some(([value]) => value === '*')) return base;
    }
    return null;
}

/** What is typed as a key and a value: `maxspeed`, `maxspeed=`, `amenity = loading dock` */
export function typedTag(typed: string): { key: string; value?: string } {
    const [key, ...rest] = typed.trim().toLowerCase().split('=');
    return { key: key.trim().replace(/\s+/g, '_'), value: rest.length ? rest.join('=').trim().replace(/\s+/g, '_') : undefined };
}

/**
 * The keys and tags that fit what is typed, at most `most`, best first: a whole key or tag, those that start so, then
 * those that hold it; with an `=`, the key's values alone
 */
export function lookUpTags(typed: string, most = 12): TagAnswer[] {
    const { key, value } = typedTag(typed);
    if (!tables || key.length < 2) return [];
    const found: { rank: number; answer: TagAnswer }[] = [];
    // (a form of a key is on that key's page: said so, unless it has a page of its own)
    const base = tables.tags[key]?.some(tag => tag[0] === '*') ? null : baseKey(tables, key);
    if (base) found.push({ rank: 0, answer: { ...answer(tables, base, tables.tags[base].find(tag => tag[0] === '*')!), key, of: base } });
    const add = (rank: number, name: string, tag: [string, number, number]) => found.push({ rank, answer: answer(tables!, name, tag) });
    if (value !== undefined) {
        for (const tag of tables.tags[key] ?? []) {
            const at = tag[0] === value ? 0 : tag[0].startsWith(value) ? 1 : tag[0].includes(value) ? 3 : -1;
            // (the key itself first while no value is typed, and after those that fit once one is)
            if (tag[0] === '*') add(value ? 4 : 0, key, tag);
            else if (at >= 0) add(value ? at : 2, key, tag);
        }
    } else {
        for (const [name, tags] of Object.entries(tables.tags)) {
            const low = name.toLowerCase();
            const rank = low === key ? 0 : low.startsWith(key) ? 2 : low.includes(key) ? 4 : -1;
            for (const tag of tags) {
                if (tag[0] === '*') {
                    if (rank >= 0) add(rank, name, tag);
                } else if (tag[0] === key) add(1, name, tag);
                else if (rank === 0) add(3, name, tag);
            }
        }
    }
    // (sorting keeps the wiki's order within a rank; shorter keys, the plainer ones, come first)
    return found.sort((a, b) => a.rank - b.rank || (a.rank === 2 || a.rank === 4 ? a.answer.key.length - b.answer.key.length : 0))
        .slice(0, most).map(({ answer: found }) => found);
}
