import { ogfClientId, osmApiConnections, osmDevConnection } from '../../../config/id.js';
import { prefs } from '../../core/preferences';
import { utilQsString, utilStringQs } from '../../util';

/*
 * The servers Lane Studio can edit (plan #servers): OpenStreetMap, OpenGeofiction, OSM's dev server and one more running
 * the same software. Which one a page is on is settled before iD starts (`pickServer`) and never changes while it runs: a
 * switch (server_switch.ts) loads the page again, so nothing in memory crosses from one map to another.
 */

export type ServerID = 'osm' | 'ogf' | 'dev' | 'custom';

export interface MapServer {
    id: ServerID;
    name: string;
    /** its website, without a slash at the end */
    url: string;
    apiUrl: string;
    /** Lane Studio's OAuth 2 application there: null where it has none, so nothing can be saved */
    clientId: string | null;
    /** a map of an invented world: nothing of the real one (aerial imagery, street photos, countries) is true of it */
    fictional: boolean;
    /** its own place search, null for none */
    geocoder: string | null;
    /** its public Overpass API, a copy of the map to read where the server itself refuses (overpass.ts), null for none */
    overpass: string | null;
    /** where its map starts the first time (`zoom/lat/lon`), iD's own start otherwise */
    start?: string;
}

/** What the address and the saved choice come to */
export interface ServerChoice {
    server: MapServer;
    /** a server the address names that isn't one of these */
    unknown: string | null;
}

const trimmed = (url: string) => url.replace(/\/+$/, '');

/** A web address as a server's: `https`, or `http` on this computer, with no query; null for anything else */
export function serverUrl(text: string): string | null {
    let url: URL;
    try { url = new URL(/^[a-z]+:\/\//i.test(text.trim()) ? text.trim() : `https://${text.trim()}`); } catch { return null; }
    const here = ['localhost', '127.0.0.1'].includes(url.hostname);
    if (url.protocol !== 'https:' && !(here && url.protocol === 'http:')) return null;
    if (!here && !url.hostname.includes('.')) return null;
    if (url.username || url.password) return null;
    return trimmed(url.origin + url.pathname);
}

const host = (url: string) => url.replace(/^https?:\/\//, '');

/** The client ID someone gave for a server in Preferences, in place of the build's */
const ownClientId = (id: ServerID) => prefs(`lanes-server-client-${id}`) || null;
export function setOwnClientId(id: ServerID, clientId: string) {
    prefs(`lanes-server-client-${id}`, clientId.trim() || null);
}

/** The other server set up in Preferences, null for none */
export function customServerUrl(): string | null {
    const url = prefs('lanes-server-custom');
    return url ? serverUrl(url) : null;
}
export function setCustomServerUrl(url: string | null) {
    prefs('lanes-server-custom', url);
}

/** The servers to choose from, the build's own first */
export function mapServers(): MapServer[] {
    const main = osmApiConnections[0] as { url: string; apiUrl?: string; client_id: string };
    const isOsm = /(^|\.)openstreetmap\.org$/.test(new URL(main.url).hostname);
    const isDev = trimmed(main.url) === trimmed(osmDevConnection.url);
    const servers: MapServer[] = [{
        id: 'osm', name: isDev ? 'OSM dev server' : isOsm ? 'OpenStreetMap' : host(trimmed(main.url)), url: trimmed(main.url),
        apiUrl: trimmed(main.apiUrl || main.url), clientId: main.client_id, fictional: false, geocoder: null, overpass: null
    }, {
        id: 'ogf', name: 'OpenGeofiction', url: 'https://opengeofiction.net', apiUrl: 'https://opengeofiction.net',
        clientId: ownClientId('ogf') ?? ogfClientId, fictional: true, geocoder: 'https://nominatim.opengeofiction.net/',
        overpass: 'https://overpass.opengeofiction.net/api/interpreter', start: '4/20/100'
    }];
    if (!isDev) {
        servers.push({
            id: 'dev', name: 'OSM dev server', url: trimmed(osmDevConnection.url), apiUrl: trimmed(osmDevConnection.url),
            clientId: ownClientId('dev') ?? osmDevConnection.client_id, fictional: false, geocoder: null, overpass: null
        });
    }
    const custom = customServerUrl();
    if (custom && !servers.some(server => server.url === custom)) {
        servers.push({
            id: 'custom', name: host(custom), url: custom, apiUrl: custom, clientId: ownClientId('custom'), fictional: false, geocoder: null, overpass: null
        });
    }
    return servers;
}

/** How an address names a server: nothing for the build's own, the other one by its URL */
export const serverParam = (server: MapServer) => (server.id === 'osm' ? undefined : server.id === 'custom' ? server.url : server.id);

/**
 * The server an address asks for. One that gives a place or a feature and no server is a link to the build's own map, as
 * every link made before this was; one that says neither is null
 */
export function serverInHash(hash: string, servers: MapServer[]): MapServer | string | null {
    const q = utilStringQs(hash);
    if (q.server) return servers.find(server => q.server === server.id || serverUrl(q.server) === server.url) ?? q.server;
    return q.map || q.id ? servers[0] : null;
}

/** The server to start on: the address's, else the one last used here, else the build's own */
export function pickServer(hash: string, servers: MapServer[], last: string | null): ServerChoice {
    const asked = serverInHash(hash, servers);
    if (asked && typeof asked === 'object') return { server: asked, unknown: null };
    if (asked) return { server: servers[0], unknown: asked };
    return { server: servers.find(server => server.id === last) ?? servers[0], unknown: null };
}

/** What of an address holds on any server: how the page looks and draws */
const shared = ['locale', 'rtl', 'theme', 'engine', 'engine_gpu', 'data_budget', 'disable_features'];

/** The address of the page on another server: the link followed, or what holds everywhere of the address now */
export function hashOn(server: MapServer, now: string, link?: string): string {
    const q = utilStringQs(link ?? now);
    const next: Record<string, string> = {};
    for (const [key, value] of Object.entries(q)) if (key !== 'server' && (link !== undefined || shared.includes(key))) next[key] = value;
    const param = serverParam(server);
    if (param) next.server = param;
    const text = utilQsString(next, true);
    return text ? `#${text}` : '';
}

/** Whether two servers' maps are of the same places: OpenStreetMap and its dev server, both of the real world */
export const sameWorld = (a: MapServer, b: MapServer) => [a, b].every(server => server.id === 'osm' || server.id === 'dev');

let _server: MapServer | null = null;
/** The server this page is on */
export const currentServer = (): MapServer => _server ?? mapServers()[0];
export function setCurrentServer(server: MapServer) {
    _server = server;
}
