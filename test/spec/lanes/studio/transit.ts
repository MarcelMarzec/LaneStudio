import fs from 'node:fs';
import { load as loadYaml } from 'js-yaml';
import { select as d3_select } from 'd3-selection';

import { fieldsForRoute, fieldsForStop, routeFields } from '../../../../modules/lanes/core/route_fields';
import { setOpenRelation } from '../../../../modules/lanes/studio/open_relation';
import { newStopTags, stopsOfPlace, transitTools } from '../../../../modules/lanes/studio/transit_tools';

const strings = loadYaml(fs.readFileSync('data/lanes.yaml', 'utf8')) as any;

describe('Transit\'s tools', () => {
    let context: iD.Context;
    let container: d3.Selection<HTMLDivElement>;

    beforeAll(async () => {
        const cache: any = iD.fileFetcher.cache();
        cache.locales_index_lanes = { en: { rtl: false, pct: 1 } };
        cache.locale_lanes_en = strings;
        iD.localizer.addLocaleDir('lanes', 'locales/lanes');
        await iD.localizer.ensureLoaded();
    });

    const at = (x: number, y: number): [number, number] => [x * 0.0009, y * 0.0009];
    const wait = (id: string, x: number, y: number, name: string) => new iD.osmNode({ id: id as any, loc: at(x, y), tags: { public_transport: 'platform', highway: 'bus_stop', name } });
    const line = (id: string, tags: Tags, members: [string, string][]) => new iD.osmRelation({
        id: id as any, tags: { type: 'route', route: 'bus', 'public_transport:version': '2', ...tags },
        members: members.map(([member, role]) => ({ id: member as any, type: member[0] === 'n' ? 'node' : 'way', role }))
    });

    beforeEach(() => {
        context = iD.coreContext().assetPath('../dist/').init();
        container = d3_select(document.body.appendChild(document.createElement('div')));
        (context as any).container(container);
        container.append('div').attr('class', 'main-map').call(context.map() as any);
        // (nothing here is looked at, and there is no text to measure)
        (context.map() as any).redrawEnable(false);
        (context as any).ui = () => ({ closeEditMenu() {}, flash: Object.assign(() => {}, { iconName: () => ({ label: () => () => {} }) }), sidebar: { expand() {}, select() {}, hide() {}, hover: Object.assign(() => {}, { cancel() {} }) } });
        const stops: [string, string][] = [['npa', 'platform'], ['npc', 'platform']];
        context.perform((graph: any) => [
            new iD.osmNode({ id: 'na' as any, loc: at(0, 0) }), new iD.osmNode({ id: 'nb' as any, loc: at(1, 0) }), new iD.osmNode({ id: 'nc' as any, loc: at(2, 0) }),
            new iD.osmWay({ id: 'wab' as any, nodes: ['na', 'nb'] as any, tags: { highway: 'residential' } }), new iD.osmWay({ id: 'wbc' as any, nodes: ['nb', 'nc'] as any, tags: { highway: 'residential' } }),
            wait('npa', 0, 0.1, 'Quay'), wait('nqa', 0, -0.1, 'Quay'), wait('npc', 2, 0.1, 'Mill'),
            line('rout', { ref: '1' }, [...stops, ['wbc', ''], ['wab', '']]), line('rback', { ref: '1' }, [['npc', 'platform'], ['wbc', '']]), line('rother', { ref: '2' }, [['npc', 'platform'], ['wbc', '']])
        ].reduce((g, entity) => g.replace(entity), graph), 'the map');
        setOpenRelation(context, null);
    });
    afterEach(() => container.remove());

    const tool = (id: string) => transitTools(context).find(item => item.id === id)!;
    const members = (id: string) => (context.entity(id as any) as any).members.map((m: any) => m.id);

    it('needs a public transport route that is open, and says so', () => {
        for (const id of ['add_stops', 'add_ways', 'sort_route', 'check_route', 'route_master']) expect(tool(id).disabled!(), id).toBe(strings.en.studio.transit.open_route);
        setOpenRelation(context, 'rout');
        for (const id of ['add_stops', 'add_ways', 'sort_route', 'check_route', 'route_master']) expect(tool(id).disabled!(), id).toBe(null);
        expect(tool('new_route').items!().map((item: any) => item.id)).toEqual(['new_bus', 'new_tram', 'new_subway', 'new_train', 'new_ferry']);
    });

    it('sorts the open route', () => {
        setOpenRelation(context, 'rout');
        tool('sort_route').run!();
        expect(members('rout')).toEqual(['npa', 'npc', 'wab', 'wbc']);
        const undone = context.history().undoAnnotation();
        tool('sort_route').run!();
        expect(context.history().undoAnnotation()).toBe(undone);
    });

    it('puts a line\'s routes in one route master, and one made later in the same', () => {
        setOpenRelation(context, 'rback');
        tool('route_master').run!();
        const [master] = context.selectedIDs();
        expect(context.entity(master).tags).toEqual({ type: 'route_master', route_master: 'bus', ref: '1' });
        expect(members(master)).toEqual(['rback', 'rout']);
        context.perform((graph: any) => graph.replace(line('rvia', { ref: '1' }, [['wbc', '']])), 'another');
        setOpenRelation(context, 'rvia');
        tool('route_master').run!();
        expect(context.selectedIDs()).toEqual([master]);
        expect(members(master)).toEqual(['rback', 'rout', 'rvia']);
    });

    it('puts the stops of one name in a stop area', () => {
        expect(tool('stop_area').disabled!()).toBe(strings.en.studio.transit.select_stop);
        context.enter(iD.modeSelect(context, ['npa' as any]) as any);
        expect(stopsOfPlace(context).map(stop => stop.id).sort()).toEqual(['npa', 'nqa']);
        tool('stop_area').run!();
        const [area] = context.selectedIDs();
        expect(context.entity(area).tags).toMatchObject({ type: 'public_transport', public_transport: 'stop_area', name: 'Quay' });
        expect(members(area).sort()).toEqual(['npa', 'nqa']);
    });

    it('makes a stop as the wiki tags it for the route\'s vehicle', () => {
        expect(newStopTags('bus')).toEqual({ public_transport: 'platform', bus: 'yes', highway: 'bus_stop' });
        expect(newStopTags('tram')).toEqual({ public_transport: 'platform', tram: 'yes' });
    });

    it('offers a stop\'s own fields in Add field, each named', () => {
        expect(fieldsForStop({ highway: 'bus_stop' })).toEqual(['lanes/route/stop_routes', 'lanes/route/stop_layout', 'lanes/route/stop_gtfs']);
        expect(fieldsForStop({ public_transport: 'stop_position' })).toEqual(['lanes/route/stop_gtfs']);
        expect(fieldsForStop({ highway: 'residential' })).toEqual([]);
        expect(fieldsForRoute({ type: 'route', route: 'bus' }).more).toContain('lanes/route/gtfs_route');
        for (const [id, { options }] of Object.entries(routeFields)) {
            const words = strings.en.routes.fields[id];
            expect(words.label && words.terms, id).toBeTruthy();
            expect(Object.keys(words.options ?? {}), id).toEqual(id === 'network_road' ? [] : options ?? []);
        }
    });
});
