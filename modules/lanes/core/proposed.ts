/*
 * Proposed tags in the tools (plan: How proposed tags are tagged Proposed, step 5i): the tag editor's key and value
 * suggestions list the proposed keys and values on or beside the street after the documented ones taginfo gives,
 * each marked Proposed with its proposal's status, and linked to the proposal. A preset never adds one.
 */
import { t } from '../../core/localizer';
import { proposedTags } from './proposed_tags';

const WIKI = 'https://wiki.openstreetmap.org/wiki/';

/** A suggestion as iD's combobox takes it: its value, its tooltip, and how it is drawn in the list */
export interface Suggestion {
    value: string;
    title?: string;
    display?: (selection: { text: (text: string) => unknown }) => void;
    proposed?: { page: string; status: string };
}

/** The wiki address of the page that proposes a tag */
export function proposalLink(page: string): string {
    return `${WIKI}${encodeURI(page.replace(/ /g, '_'))}`;
}

/** The proposal that puts a key (value '' for the key itself) or a key's value forward, or none */
export function proposalOf(key: string, value = ''): { page: string; status: string } | null {
    const row = proposedTags.find(r => r[0] === key && r[1] === value);
    return row ? { page: row[2], status: row[3] } : null;
}

const marked = (value: string, page: string, status: string): Suggestion => {
    const name = page.startsWith('Proposal:') ? page.slice('Proposal:'.length) : page;
    const label = t('_lanes.proposed.label', { status, default: `Proposed (${status})` });
    return {
        value,
        title: t('_lanes.proposed.title', { proposal: name, status, link: proposalLink(page), default: `Proposed in ${name} (${status}): ${proposalLink(page)}` }),
        display: selection => { selection.text(`${value} · ${label}`); },
        proposed: { page, status }
    };
};

/** The proposed values of a key that match what has been typed, marked */
export function proposedValues(key: string, typed = ''): Suggestion[] {
    const q = typed.toLowerCase();
    return proposedTags
        .filter(r => r[0] === key && r[1] !== '' && r[1].toLowerCase().includes(q))
        .map(r => marked(r[1], r[2], r[3]));
}

/** The proposed keys that match what has been typed, marked, each once (by the page proposing the key itself) */
export function proposedKeys(typed: string): Suggestion[] {
    const q = typed.toLowerCase();
    if (!q) return [];
    const byKey = new Map<string, [string, string]>();
    for (const [key, value, page, status] of proposedTags) {
        if (!key.toLowerCase().includes(q)) continue;
        if (!byKey.has(key) || value === '') byKey.set(key, [page, status]);
    }
    return [...byKey].map(([key, [page, status]]) => marked(key, page, status));
}

/** Documented suggestions first, then the proposed ones not among them */
export function withProposed(documented: Suggestion[], proposed: Suggestion[]): Suggestion[] {
    const known = new Set(documented.map(d => d.value));
    return [...documented, ...proposed.filter(p => !known.has(p.value))];
}

type Callback = (err: unknown, data?: Suggestion[]) => void;
interface Taginfo {
    keys: (params: { query?: string }, callback: Callback) => void;
    values: (params: { key: string; query?: string }, callback: Callback) => void;
}

/**
 * Has taginfo's key and value suggestions end with the proposed ones (once); where taginfo can't be reached, the
 * proposed ones alone
 */
export function offerProposedTags(taginfo: Taginfo | undefined): void {
    if (!taginfo || (taginfo as { _laneStudioProposed?: boolean })._laneStudioProposed) return;
    (taginfo as { _laneStudioProposed?: boolean })._laneStudioProposed = true;
    const keys = taginfo.keys.bind(taginfo);
    const values = taginfo.values.bind(taginfo);
    taginfo.keys = (params, callback) => keys(params, (err, data) => {
        const proposed = proposedKeys(params.query ?? '');
        if (err && !proposed.length) return callback(err);
        callback(null, withProposed(err ? [] : data ?? [], proposed));
    });
    taginfo.values = (params, callback) => values(params, (err, data) => {
        const proposed = proposedValues(params.key, params.query ?? '');
        if (err && !proposed.length) return callback(err);
        callback(null, withProposed(err ? [] : data ?? [], proposed));
    });
}
