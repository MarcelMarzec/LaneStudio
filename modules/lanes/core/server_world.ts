import { fileFetcher } from '../../core/file_fetcher';
import { countryCoderSetPlaces, driveSide } from '../../core/country_coder';
import { localizer } from '../../core/localizer';
import { locationManager } from '../../core/location_manager';
import { prefs } from '../../core/preferences';
import { services } from '../../services';
import { uiSuccessShowCommunity } from '../../ui/success';
import { utilStringQs } from '../../util';
import { patchHash } from '../../behavior/hash';
import { dropLayouts } from '../geometry/layout';
import { overpassReader, type ElsewhereReader } from './overpass';
import { currentServer, mapServers, pickServer, serverParam, setCurrentServer, type MapServer, type ServerChoice } from './servers';

/*
 * What a page is given for the server it is on, before iD starts: its own saved edits and choices, sign-in, place search
 * and backgrounds; and on a fictional map nothing of the real world: no aerial imagery, street photos, QA services or real
 * countries. Whose road rules hold there is a choice (`setRules`), and the side traffic keeps to is the territory's
 * (`driving_side` on its boundary), which territory.ts looks up.
 */

/** What is kept for each server apart: iD's saved edits and the lock on them, where the map was, the backgrounds and the
 *  changeset fields; and Lane Studio's choices for a fictional map */
const keptApart = [
    'saved_history', 'has_saved_history', 'lock', 'map-location', 'background-last-used', 'background-last-used-toggle',
    'background-custom-template', 'comment', 'commentDate', 'hashtags', 'source', 'settings-custom-data-url',
    'lanes-server-rules', 'lanes-server-side'
];

/** The name a server's keys go under: none for the build's own, so everything saved before there were others is found */
export function serverScope(server: MapServer): string {
    if (server.id === 'osm') return '';
    const name = server.id === 'custom' ? server.url.replace(/^https?:\/\//, '') : server.id;
    return `${name.replace(/[^a-z0-9.-]/gi, '_')}_`;
}

/** OpenGeofiction's own maps, as entries of iD's imagery list */
export const ogfImagery = [
    ['ogf-carto', 'OGF Carto', 'https://tile.opengeofiction.net/ogf-carto/{zoom}/{x}/{y}.png', 'OpenGeofiction'],
    ['ogf-topo', 'OGF Topo', 'https://tile.opengeofiction.net/ttopo/{zoom}/{x}/{y}.png', 'OpenGeofiction, Tracestrack'],
    ['ogf-cycle', 'CyclOGF', 'https://tiles06.opengeofiction.net/cyclogf/{zoom}/{x}/{y}.png', 'OpenGeofiction']
].map(([id, name, template, credit]) => ({
    id, name, template, type: 'tms', zoomExtent: [0, 19], category: 'osmbasedmap',
    terms_url: 'https://opengeofiction.net/copyright', terms_text: `© ${credit}`
}));

/** The countries a fictional map can be drawn as: those with rules of their own in the engine (`engine/data/profiles`),
 *  each with a place in it that stands for the whole map */
const ruleCountries: Record<string, [number, number]> = {
    AT: [16.37, 48.21], BE: [4.35, 50.85], DE: [13.4, 52.52], ES: [-3.7, 40.42], FR: [2.35, 48.86], GB: [-0.12, 51.51],
    IE: [-6.26, 53.35], IT: [12.5, 41.9], US: [-77.04, 38.9]
};
export const rulesChoices = Object.keys(ruleCountries);
/** a place at sea, in no country: worldwide rules */
const nowhere: [number, number] = [-40, 30];

type Listener = () => void;
const changed = new Map<string, Listener>();
/** Called when the rules or the side of the road change, every layout being made again */
export function onWorldChange(name: string, listener: Listener | null) {
    if (listener) changed.set(name, listener);
    else changed.delete(name);
}
function announce() {
    dropLayouts();
    for (const listener of changed.values()) listener();
}

/** Whose road rules a fictional map is drawn by: a country's code, or '' for the worldwide ones */
export function worldRules(): string {
    const code = prefs('lanes-server-rules') ?? '';
    return ruleCountries[code] ? code : '';
}
export function setRules(code: string) {
    if (code === worldRules()) return;
    prefs('lanes-server-rules', ruleCountries[code] ? code : null);
    announce();
}

/** The side of the road the territory in view keeps to, where its boundary says */
export function territorySide(): 'left' | 'right' | undefined {
    const side = prefs('lanes-server-side');
    return side === 'left' || side === 'right' ? side : undefined;
}
export function setTerritorySide(side: 'left' | 'right' | undefined) {
    if (side === territorySide()) return;
    prefs('lanes-server-side', side ?? null);
    announce();
}
/** The side the map is drawn with */
export const worldSide = (): 'left' | 'right' => territorySide() ?? (driveSide(ruleCountries[worldRules()] ?? nowhere) === 'left' ? 'left' : 'right');

/** iD's words where they name the server edits go to */
const namesServer = /^(loading_auth|osm_api_status|commit|info_panels|inspector|map_data|save|success|note|shortcuts)(\.|$)/;
export function namedForServer(server: MapServer) {
    const site = server.url.replace(/^https?:\/\//, '');
    return (stringId: string, text: string) => (namesServer.test(stringId) && !/^(https?:)?\/\//.test(text)
        ? text.replace(/OpenStreetMap/g, server.name).replace(/(^|\s)openstreetmap\.org\b/g, `$1${site}`) : text);
}

/** Signs in through another client ID from now on (null: saving says there is none) */
export function signInWith(clientId: string | null) {
    const id = clientId?.trim() || null;
    setCurrentServer({ ...currentServer(), clientId: id });
    if (id) (services.osm as any)?.setClientId(id);
}

let _reader: ElsewhereReader | null = null;
/** Where the map is read when the server refuses, null for nowhere */
export const elsewhereReader = () => _reader;

/** Connects iD to the server. Its logins come back to `land.html` beside the page, wherever the page is served from */
export function connectServer(server: MapServer, redirect: string, noClient: () => void) {
    const osm = services.osm as any;
    if (!osm) return;
    // (one connection, so iD's footer has no switch of its own)
    osm.apiConnections([{ url: server.url, apiUrl: server.apiUrl, client_id: server.clientId }]);
    osm.switch({ url: server.url, apiUrl: server.apiUrl, client_id: server.clientId ?? '', redirect_uri: redirect });
    _reader = server.overpass ? overpassReader(server.overpass) : null;
    osm.readElsewhere(_reader);
    const authenticate = osm.authenticate;
    osm.authenticate = function(callback?: (error?: unknown) => void, options?: unknown) {
        if (currentServer().clientId) return authenticate.call(this, callback, options);
        noClient();
        callback?.({ message: 'no client ID' });
    };
}

/** Settles which server the page is on and readies it; call before iD's context is made */
export function startOnServer(hash: string): ServerChoice {
    const choice = pickServer(hash, mapServers(), prefs('lanes-server'));
    const { server } = choice;
    setCurrentServer(server);
    prefs('lanes-server', server.id === 'osm' ? null : server.id);
    prefs.scope(serverScope(server), keptApart);
    // the first time on a map of the same world, it opens where the other one was (server_switch.ts)
    const place = prefs('lanes-server-place');
    prefs('lanes-server-place', null);
    if (place && !prefs('map-location')) prefs('map-location', place);
    if (server.id === 'osm') return choice;

    // the address says which map it is of, so a copied link opens on the right one
    if (!utilStringQs(hash).server) patchHash({ server: serverParam(server) });
    if (server.start && !prefs('map-location')) prefs('map-location', server.start);
    localizer.setRewrite(namedForServer(server));
    uiSuccessShowCommunity(false);
    if (server.geocoder) services.geocoder?.setUrl(server.geocoder);
    else delete (services as Partial<typeof services>).geocoder;
    if (!server.fictional) return choice;

    for (const id of ['mapillary', 'kartaview', 'vegbilder', 'streetside', 'mapilio', 'panoramax', 'osmose', 'nsi'] as const) {
        delete (services as Partial<typeof services>)[id];
    }
    (fileFetcher.cache() as Record<string, unknown>).imagery = ogfImagery;
    return choice;
}

/** On a fictional map, has every question about countries answered by the rules chosen; `real` says when not to (iD's
 *  walkthrough is of a real town) */
export function placeWorld(real: () => boolean) {
    const place = () => ruleCountries[worldRules()] ?? nowhere;
    countryCoderSetPlaces(() => (real() ? null : { loc: place(), side: territorySide() }));
    // presets and fields for some countries only
    const locationSetsAt = locationManager.locationSetsAt.bind(locationManager);
    locationManager.locationSetsAt = loc => locationSetsAt(real() ? loc : place());
}
