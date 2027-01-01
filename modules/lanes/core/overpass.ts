import { ApiError } from '../../util/error';

/*
 * Reading a server's map from its public Overpass API when the server itself refuses. OpenGeofiction turns away map requests
 * from the commonest browsers, as the crawlers it is troubled by pass themselves off as them, and offers Overpass, a copy a
 * few minutes behind, for programs to read from. iD's service (services/osm.js, `readElsewhere`) asks the server first; once
 * it has refused, the rest is read here until someone signs in or out. Only reading: saving is always to the server.
 */

/** What a service reads from instead of its server */
export interface ElsewhereReader {
    /** whether a request (`/api/0.6/…`) can be answered here */
    reads(path: string): boolean;
    /** whether the server has refused someone signed in, or not signed in, so there is no use in asking it */
    instead(signedIn: boolean): boolean;
    /** the server refused: from now on, read here */
    refused(signedIn: boolean): void;
    /** the answer, as the server would have given it */
    read(path: string, signal?: AbortSignal): Promise<{ elements: unknown[] }>;
}

const types = { node: 'bn', way: 'bw', relation: 'br' } as const;
const settings = '[out:json][timeout:60]';

/** An Overpass query for what a request to the OSM API answers; null for one it can't (notes, old versions, users) */
export function overpassQuery(path: string): string | null {
    const [, what] = path.match(/^\/api\/0\.6\/(.+)$/) ?? [];
    if (!what) return null;

    const box = what.match(/^map\.json\?bbox=([-\d.e]+),([-\d.e]+),([-\d.e]+),([-\d.e]+)$/);
    if (box) {
        const [west, south, east, north] = box.slice(1);
        // the nodes in the box, the ways through them with all their nodes, the relations of those, and the relations of these
        return `${settings};node(${south},${west},${north},${east})->.a;way(bn.a)->.b;node(w.b)->.c;(.a;.c;)->.d;`
            + '(rel(bn.d);rel(bw.b);)->.r;rel(br.r)->.s;(.d;.b;.r;.s;);out meta;';
    }

    const one = what.match(/^(node|way|relation)\/(\d+)(\/full|\/relations)?\.json$/);
    if (one) {
        const [, type, id, more] = one as unknown as [string, keyof typeof types, string, string | undefined];
        if (more === '/relations') return `${settings};${type}(${id});rel(${types[type]});out meta;`;
        if (more === '/full') return `${settings};${type}(${id})->.e;(.e;.e>;${type === 'relation' ? 'rel(r.e);' : ''});out meta;`;
        return `${settings};${type}(${id});out meta;`;
    }

    const many = what.match(/^(node|way|relation)s\.json\?\1s=(\d+(?:,\d+)*)$/);
    return many ? `${settings};${many[1]}(id:${many[2]});out meta;` : null;
}

/** Reads from an Overpass API (the address of its `interpreter`) */
export function overpassReader(url: string): ElsewhereReader {
    /** who was refused: someone signed in, or not */
    let refusedTo: boolean | null = null;
    return {
        reads: path => overpassQuery(path) !== null,
        instead: signedIn => refusedTo === signedIn,
        refused(signedIn) { refusedTo = signedIn; },
        async read(path, signal) {
            const response = await fetch(`${url}?data=${encodeURIComponent(overpassQuery(path)!)}`, { signal });
            if (!response.ok) throw new ApiError(`${response.status} ${response.statusText}`, response.status);
            const answer = await response.json();
            // (a query that ran out of time or memory is a 200 with what it had got to, and a remark)
            if (answer.remark) throw new ApiError(answer.remark, -1);
            // a feature asked for by its id that isn't there is an error from the server, not an empty answer
            if (!answer.elements.length && /\/\d+(\/full)?\.json$/.test(path)) throw new ApiError('404 Not Found', 404);
            return answer;
        }
    };
}
