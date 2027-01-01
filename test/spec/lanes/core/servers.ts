import { prefs } from '../../../../modules/core/preferences';
import { localizer } from '../../../../modules/core/localizer';
import { uiSuccessShowCommunity } from '../../../../modules/ui/success';
import { countryCoderSetPlaces, driveSide, iso1A2Code, roadSpeedUnit } from '../../../../modules/core/country_coder';
import {
    currentServer, hashOn, mapServers, pickServer, serverInHash, serverUrl, setCurrentServer, setCustomServerUrl, type MapServer
} from '../../../../modules/lanes/core/servers';
import { namedForServer, serverScope, startOnServer } from '../../../../modules/lanes/core/server_world';
import { serverSwitcher, type SwitchAnswer } from '../../../../modules/lanes/core/server_switch';
import { drivingSide } from '../../../../modules/lanes/core/territory';
import { featureLink, osmLink } from '../../../../modules/lanes/core/report';

const byID = (id: string) => mapServers().find(server => server.id === id)!;

describe('Lane Studio servers', () => {
    afterEach(() => {
        setCustomServerUrl(null);
        prefs('lanes-server', null);
        prefs.scope('', []);
        countryCoderSetPlaces(null);
        setCurrentServer(mapServers()[0]);
    });

    it('reads a web address as a server\'s', () => {
        expect(serverUrl('map.example.org/')).toBe('https://map.example.org');
        expect(serverUrl(' https://example.org/osm/?a=1#b ')).toBe('https://example.org/osm');
        expect(serverUrl('http://localhost:3000')).toBe('http://localhost:3000');
        for (const bad of ['', 'http://example.org', 'ftp://example.org', 'map', 'https://me:secret@example.org', 'data:text/html,hi']) {
            expect(serverUrl(bad)).toBeNull();
        }
    });

    it('opens a link on the map it is of', () => {
        const servers = mapServers();
        const on = (hash: string, last: string | null = null) => pickServer(hash, servers, last).server.id;
        expect(on('#map=17/51.5/-0.1')).toBe('osm');
        expect(on('#map=17/20.5/90.1&server=ogf')).toBe('ogf');
        // a link with no server is to OpenStreetMap, whatever was edited last; an address that says nothing goes on there
        expect(on('#map=17/51.5/-0.1', 'ogf')).toBe('osm');
        expect(on('#id=w1', 'ogf')).toBe('osm');
        expect(on('', 'ogf')).toBe('ogf');
        expect(on('#locale=de', 'ogf')).toBe('ogf');
        expect(on('', 'custom')).toBe('osm');
        expect(serverInHash('', servers)).toBeNull();
    });

    it('goes only to another server that was set up here', () => {
        const link = '#map=17/1/1&server=https://map.example.org';
        expect(pickServer(link, mapServers(), null)).toMatchObject({ server: { id: 'osm' }, unknown: 'https://map.example.org' });
        setCustomServerUrl('https://map.example.org');
        expect(pickServer(link, mapServers(), null)).toMatchObject({ server: { id: 'custom', name: 'map.example.org' }, unknown: null });
    });

    it('carries only how the page looks to another server', () => {
        const now = '#map=17/51.5/-0.1&id=w1&background=Bing&locale=de&theme=dark&comment=hi&gpx=https://a.org/t.gpx';
        expect(hashOn(byID('ogf'), now)).toBe('#locale=de&theme=dark&server=ogf');
        expect(hashOn(byID('osm'), '#map=1/2/3&server=ogf')).toBe('');
        // a link followed is kept whole
        expect(hashOn(byID('ogf'), now, '#map=5/6/7&id=w9&server=ogf')).toBe('#map=5/6/7&id=w9&server=ogf');
    });

    it('keeps saved edits and choices apart, OpenStreetMap\'s where they always were', () => {
        expect(serverScope(byID('osm'))).toBe('');
        expect(serverScope(byID('ogf'))).toBe('ogf_');
        setCustomServerUrl('http://localhost:3000');
        expect(serverScope(byID('custom'))).toBe('localhost_3000_');
        prefs('comment', 'for OSM');
        prefs('area-fill', 'full');
        prefs.scope('ogf_', ['comment']);
        expect(prefs('comment')).toBeNull();
        expect(prefs('area-fill')).toBe('full');
        prefs('comment', 'for OGF');
        prefs.scope('', []);
        expect(prefs('comment')).toBe('for OSM');
        prefs('comment', null);
        prefs('area-fill', null);
    });

    it('names the server edits go to in iD\'s words', () => {
        const name = namedForServer(byID('ogf'));
        expect(name('commit.title', 'Upload to OpenStreetMap')).toBe('Upload to OpenGeofiction');
        expect(name('inspector.view_on_osm', 'View on openstreetmap.org')).toBe('View on opengeofiction.net');
        expect(name('success.help_link_url', 'https://wiki.openstreetmap.org/wiki/FAQ')).toBe('https://wiki.openstreetmap.org/wiki/FAQ');
        expect(name('help.help.open_data', 'OpenStreetMap')).toBe('OpenStreetMap');
    });

    it('answers for a place on a fictional map as the country chosen', () => {
        const beijing: [number, number] = [116.4, 39.9];
        expect(iso1A2Code(beijing)).toBe('CN');
        countryCoderSetPlaces(() => ({ loc: [-0.12, 51.51], side: 'right' }));
        expect(iso1A2Code(beijing)).toBe('GB');
        expect(roadSpeedUnit(beijing)).toBe('mph');
        expect(driveSide(beijing)).toBe('right');
        // (a code is asked about as it is)
        expect(driveSide('JP')).toBe('left');
    });

    it('reads the side of the road from a territory\'s boundary', () => {
        expect(drivingSide({ driving_side: 'left' })).toBe('left');
        expect(drivingSide({ driving_side: 'mixed' })).toBeUndefined();
        expect(drivingSide(undefined)).toBeUndefined();
    });

    it('links a report to the server its features are on', () => {
        setCurrentServer(byID('ogf'));
        expect(osmLink('w12')).toBe('https://opengeofiction.net/way/12');
        expect(featureLink({ id: 'w12', lanes: [1] }, 'https://example.org/editor/')).toBe('https://example.org/editor/#id=w12&lane=1&server=ogf');
    });
});

describe('Lane Studio server switch', () => {
    let context: any;
    let answer: SwitchAnswer;
    let asked: MapServer[];
    let unknown: string[];
    let loaded: string[];
    let switcher: ReturnType<typeof serverSwitcher>;
    let uploads: any;

    const edit = () => context.perform((iD as any).actionAddEntity(new iD.osmNode({ id: 'n-1', loc: [0, 0], tags: { shop: 'yes' } })), 'edit');
    const settle = () => new Promise(resolve => { setTimeout(resolve, 5); });

    beforeEach(() => {
        // (what another spec hid is kept, and would be in the address)
        prefs('disabled-features', null);
        window.history.replaceState(null, '', '#map=17/51.5/-0.1&locale=en');
        context = (iD as any).coreContext().assetPath('../dist/').init();
        const listeners: Record<string, () => void> = {};
        uploads = { saving: false, call: (type: string) => listeners[type]?.() };
        const uploader = { isSaving: () => uploads.saving, on: (type: string, f: () => void) => {
            // (the save screen's own listeners have no upload to show)
            if (type.endsWith('.lanes-server')) listeners[type.split('.')[0]] = f;
            return uploader;
        } };
        context.uploader = () => uploader;
        context.enter = vi.fn();
        asked = [];
        unknown = [];
        loaded = [];
        answer = 'cancel';
        setCurrentServer(mapServers()[0]);
        switcher = serverSwitcher(context, {
            ask: server => { asked.push(server); return Promise.resolve(answer); },
            unknown: name => unknown.push(name),
            load: hash => loaded.push(hash)
        });
    });
    afterEach(() => {
        switcher.off();
        prefs('lanes-server', null);
        window.history.replaceState(null, '', '#');
    });

    it('goes at once with nothing unsaved, and forgets what was copied', async () => {
        context.copyIDs(['n1']);
        expect(await switcher.to(byID('ogf'))).toBe(true);
        expect(asked).toEqual([]);
        expect(loaded).toEqual(['#locale=en&server=ogf']);
        expect(context.copyIDs()).toEqual([]);
        expect(prefs('lanes-server')).toBe('ogf');
    });

    it('keeps the place between OpenStreetMap and its dev server, and nowhere else', async () => {
        await switcher.to(byID('dev'));
        expect(prefs('lanes-server-place')).toBe('17/51.5/-0.1');
        // (the page loads again)
        startOnServer('#server=dev');
        expect(prefs('map-location')).toBe('17/51.5/-0.1');
        expect(prefs('lanes-server-place')).toBeNull();
        // where that server's own map was comes first
        prefs('map-location', '18/1/2');
        prefs('lanes-server-place', '17/51.5/-0.1');
        startOnServer('#server=dev');
        expect(prefs('map-location')).toBe('18/1/2');
        prefs('map-location', null);
        prefs.scope('', []);
        localizer.setRewrite(null);
        uiSuccessShowCommunity(true);

        setCurrentServer(byID('osm'));
        await switcher.to(byID('ogf'));
        expect(prefs('lanes-server-place')).toBeNull();
    });

    it('stays, edits and all, when unsaved edits stop it and the switch is called off', async () => {
        edit();
        expect(await switcher.to(byID('ogf'))).toBe(false);
        expect(asked.map(server => server.id)).toEqual(['ogf']);
        expect(loaded).toEqual([]);
        expect(context.history().hasChanges()).toBe(true);
        expect(prefs('lanes-server')).toBeNull();
    });

    it('takes no unsaved edit across when they are discarded', async () => {
        edit();
        answer = 'discard';
        expect(await switcher.to(byID('ogf'))).toBe(true);
        expect(context.history().hasChanges()).toBe(false);
        expect(context.hasEntity('n-1')).toBeFalsy();
        expect(loaded).toHaveLength(1);
    });

    it('waits for the upload when they are saved first', async () => {
        edit();
        answer = 'save';
        expect(await switcher.to(byID('ogf'))).toBe(false);
        expect(context.enter.mock.calls[0][0].id).toBe('save');
        expect(switcher.waiting()).toBe(true);
        uploads.saving = true;
        expect(await switcher.to(byID('dev'))).toBe(false);
        uploads.call('resultSuccess');
        expect(loaded).toEqual([]);
        uploads.saving = false;
        uploads.call('saveEnded');
        await settle();
        expect(loaded).toEqual(['#locale=en&server=ogf']);
    });

    it('stays when the upload fails', async () => {
        edit();
        answer = 'save';
        await switcher.to(byID('ogf'));
        uploads.call('saveEnded');
        await settle();
        expect(loaded).toEqual([]);
    });

    it('stops a link to the other map the same way, before iD reads it', async () => {
        edit();
        const iDs = vi.fn();
        window.addEventListener('hashchange', iDs);
        const old = window.location.href;
        const follow = async (hash: string) => {
            window.history.replaceState(null, '', hash);
            window.dispatchEvent(new HashChangeEvent('hashchange', { oldURL: old, newURL: window.location.href }));
            await settle();
        };
        await follow('#map=5/6/7&server=ogf');
        expect(asked.map(server => server.id)).toEqual(['ogf']);
        expect(iDs).not.toHaveBeenCalled();
        expect(window.location.href).toBe(old);
        expect(loaded).toEqual([]);
        // one for a server that isn't set up is said, and goes nowhere
        await follow('#map=5/6/7&server=https://elsewhere.example.org');
        expect(unknown).toEqual(['https://elsewhere.example.org']);
        expect(iDs).not.toHaveBeenCalled();
        // one for the map the page is on is iD's to read
        await follow('#map=5/6/7');
        expect(iDs).toHaveBeenCalledTimes(1);
        // followed, the whole link goes along
        answer = 'discard';
        await follow('#map=5/6/7&server=ogf');
        expect(loaded).toEqual(['#map=5/6/7&server=ogf']);
        window.removeEventListener('hashchange', iDs);
    });

    it('does nothing to the server the page is on', async () => {
        edit();
        expect(await switcher.to(currentServer())).toBe(false);
        expect(asked).toEqual([]);
    });
});
