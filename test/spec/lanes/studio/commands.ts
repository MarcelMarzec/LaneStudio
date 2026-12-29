import fs from 'node:fs';
import { load as loadYaml } from 'js-yaml';
import { select as d3_select } from 'd3-selection';

import { nextJunction, isRoadJunction } from '../../../../modules/lanes/osm/next_junction';
import { pieceEnd, routePieces } from '../../../../modules/lanes/osm/route_gaps';
import { lookUpTags, setTagTables, typedTag } from '../../../../modules/lanes/core/tag_lookup';
import { laneRouting } from '../../../../modules/lanes/core/lane_routing';
import { laneTools } from '../../../../modules/lanes/core/lane_tools';
import { laneState } from '../../../../modules/lanes/core/lane_state';
import { guessedRoads } from '../../../../modules/lanes/studio/chips';
import { commandList, fits, narrowed, type Command } from '../../../../modules/lanes/studio/command_list';
import { uiLaneEditMenu } from '../../../../modules/lanes/studio/edit_menu';
import { menuFor } from '../../../../modules/lanes/studio/menu_items';
import { togglePalette } from '../../../../modules/lanes/studio/palette';
import { paletteCommands } from '../../../../modules/lanes/studio/palette_items';
import { laneShortcutsTab, splitKey } from '../../../../modules/lanes/studio/shortcuts_tab';
import { tagWriters } from '../../../../modules/lanes/studio/tag_writers';
import { laneStudioModes } from '../../../../modules/lanes/studio';
import { laneStudio } from '../../../../modules/lanes/studio/studio';
import { todoList } from '../../../../modules/lanes/studio/todo';
import { crumbs } from '../../../../modules/lanes/ui/breadcrumb';
import { namedRoads } from '../../../../modules/lanes/ui/in_view';
import { readTagTables } from '../../../../scripts/build_lanes_tags.js';

const strings = loadYaml(fs.readFileSync('data/lanes.yaml', 'utf8')) as any;
const words = strings.en;

const command = (label: string, more: Partial<Command> = {}): Command => ({ id: label, label, ...more });
const labels = (commands: Command[]) => commands.map(({ label }) => label);
const node = (id: string, x: number, y: number, tags = {}) => new iD.osmNode({ id: id as iD.OsmNode['id'], loc: [x / 1e4, 51.5 + y / 1e4], tags });
const way = (id: string, nodes: string[], tags: Tags) => new iD.osmWay({ id: id as iD.OsmWay['id'], nodes: nodes as iD.OsmWay['nodes'], tags });

beforeAll(async () => {
    const cache: any = iD.fileFetcher.cache();
    cache.locales_index_lanes = { en: { rtl: false, pct: 1 } };
    cache.locale_lanes_en = strings;
    iD.localizer.addLocaleDir('lanes', 'locales/lanes');
    await iD.localizer.ensureLoaded();
});

describe('a list of commands', () => {
    it('finds a command by the start of its name, a word in it, its middle, then its other words, accents or not', () => {
        expect(fits(command('Speed limit'), 'spe')).toBe(0);
        expect(fits(command('Speed limit'), 'lim')).toBe(1);
        expect(fits(command('Speed limit'), 'mit')).toBe(2);
        expect(fits(command('Speed limit', { words: 'maxspeed' }), 'maxsp')).toBe(3);
        expect(fits(command('Fußweg à côté'), 'cote')).toBe(1);
        expect(fits(command('Speed limit'), 'lane')).toBeNull();
        // the start of each of its words, typed in any order
        expect(fits(command('Paint: Bus lane'), 'paint bus')).toBe(1);
        expect(fits(command('Speed limit'), 'limit speed')).toBe(1);
        expect(fits(command('Speed limit', { words: 'maxspeed' }), 'limit maxsp')).toBe(3);
    });

    it('finds what is in a command\'s own list, named after it, but not where it can\'t be used', () => {
        const items = () => [command('30 mph'), command('20 mph')];
        expect(labels(narrowed([command('Speed limit', { items })], '30'))).toEqual(['Speed limit: 30 mph']);
        expect(labels(narrowed([command('Speed limit', { items, disabled: () => 'no' })], '30'))).toEqual([]);
        expect(narrowed([command('A'), command('B')], '')).toHaveLength(2);
    });

    it('is used from the keyboard: arrows, Enter, into a list and back out, and says why one can\'t be used', () => {
        const parent = d3_select(document.body.appendChild(document.createElement('div')));
        const done: string[] = [];
        commandList(parent as any, {
            id: 'test', label: 'Find', close: () => done.push('closed'),
            commands: typed => narrowed([
                command('First', { disabled: () => 'not now' }), command('Second', { run: () => done.push('second') }),
                command('More', { items: () => [command('Inside', { run: () => done.push('inside') })] })
            ], typed)
        });
        const box = parent.select<HTMLInputElement>('input').node()!;
        const press = (key: string) => box.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
        const lit = () => parent.select('.lanes-command.lit .lanes-command-label').text();
        expect(lit()).toBe('Second');
        expect(parent.select('.lanes-command.disabled .lanes-command-why').text()).toBe('not now');
        press('ArrowUp');
        press('Enter');
        expect(done).toEqual([]);
        press('ArrowDown');
        press('ArrowDown');
        press('Enter');
        expect(lit()).toBe('Inside');
        press('Escape');
        expect(lit()).toBe('More');
        press('Enter');
        press('Enter');
        expect(done).toEqual(['closed', 'inside']);
        parent.remove();
    });
});

describe('the tag lookup', () => {
    const tables = readTagTables() as any;
    beforeEach(() => setTagTables(tables));
    afterEach(() => setTagTables(null));

    it('has every key and tag of the tag coverage tables, with how each is drawn', () => {
        expect(Object.keys(tables.tags).length).toBeGreaterThan(5000);
        const [dock] = lookUpTags('amenity=loading_dock');
        expect(dock).toMatchObject({ key: 'amenity', value: 'loading_dock', drawn: 'yes', status: 'approved' });
        expect(dock.wiki).toBe('https://wiki.openstreetmap.org/wiki/Tag:amenity=loading_dock');
        expect(dock.proposal).toBeUndefined();
    });

    it('reads what is typed as people type it, and puts the very key first', () => {
        expect(typedTag(' Amenity = loading dock ')).toEqual({ key: 'amenity', value: 'loading_dock' });
        expect(typedTag('maxspeed')).toEqual({ key: 'maxspeed', value: undefined });
        expect(lookUpTags('maxspeed')[0]).toMatchObject({ key: 'maxspeed', value: '*', drawn: 'yes' });
        expect(lookUpTags('highway=')[0]).toMatchObject({ key: 'highway', value: '*' });
        expect(lookUpTags('highway=cross')[0].value).toBe('crossing');
        expect(lookUpTags('m')).toEqual([]);
    });

    it('says a tag no one has documented is proposed, with its proposal\'s page', () => {
        const proposed = Object.keys(tables.tags).flatMap(key => lookUpTags(`${key}=`, 1)).find(tag => tag.proposal);
        expect(proposed!.wiki).toContain('wiki.openstreetmap.org/wiki/');
        expect(proposed!.wiki).not.toContain('/Key:');
    });

    it('answers for a form of a key on that key\'s page: per lane, per direction, at times', () => {
        expect(lookUpTags('width:lanes')[0]).toMatchObject({ key: 'width:lanes', of: 'width', wiki: 'https://wiki.openstreetmap.org/wiki/Key:width' });
        expect(lookUpTags('turn:lanes:forward')[0]).toMatchObject({ of: 'turn' });
        expect(lookUpTags('width')[0].of).toBeUndefined();
    });

    it('knows which mode or tool writes a tag, and each names one there is', () => {
        expect(tagWriters('amenity', 'loading_dock')).toEqual([{ mode: 'draw', tool: 'docks' }]);
        expect(tagWriters('amenity', 'cafe')).toEqual([]);
        expect(tagWriters('maxspeed:hgv', '*')[0].mode).toBe('speed');
        expect(tagWriters('turn:lanes', '*')[0]).toMatchObject({ mode: 'lanes', tool: 'paint' });
        expect(tagWriters('width:lanes:forward', '*')[0]).toMatchObject({ mode: 'lanes', tool: 'width' });
        expect(tagWriters('sidewalk:left', 'yes')[0].mode).toBe('roadside');
        expect(tagWriters('motor_vehicle', 'no')[0].mode).toBe('access');
        const named = ['amenity', 'building', 'area:highway', 'maxspeed', 'maxheight', 'width:lanes', 'placement', 'lanes', 'cycleway:separation', 'type']
            .flatMap(key => tagWriters(key, '*'));
        expect(named.filter(({ mode }) => !words.studio.modes[mode!])).toEqual([]);
        expect(named.filter(({ tool }) => tool && !words.studio.tools[tool])).toEqual([]);
    });
});

describe('roads and routes', () => {
    // High Street runs a–b–c–d in two ways, crossed at b and d; e is only where its ways meet
    const graph = () => new iD.coreGraph([
        node('a', 0, 0), node('b', 10, 0), node('e', 20, 0), node('c', 30, 0), node('d', 40, 0), node('n', 10, 10), node('s', 10, -10),
        node('m', 40, 10), node('f', 50, 0),
        way('w1', ['a', 'b', 'e'], { highway: 'primary', name: 'High Street' }), way('w2', ['f', 'd', 'c', 'e'], { highway: 'primary', name: 'High Street' }),
        way('w3', ['n', 'b', 's'], { highway: 'residential', name: 'North Road' }), way('w4', ['d', 'm'], { highway: 'residential' }),
        way('w5', ['c', 's'], { highway: 'footway' })
    ]);

    it('steps along a road from junction to junction, over where its ways meet and whichever way they are drawn', () => {
        const g = graph();
        expect(isRoadJunction(g, 'e' as any)).toBe(false);
        expect(isRoadJunction(g, 'c' as any)).toBe(false);
        const first = nextJunction(g, 'w1' as any, true)!;
        expect(first).toEqual({ node: 'b', way: 'w1', forward: true });
        const second = nextJunction(g, first.way, first.forward, first.node)!;
        expect(second).toEqual({ node: 'd', way: 'w2', forward: false });
        expect(nextJunction(g, second.way, second.forward, second.node)).toBeNull();
        expect(nextJunction(g, second.way, !second.forward, second.node)?.node).toBe('b');
    });

    it('finds the pieces a route is in, whatever the order of its members, and leaves its platforms out', () => {
        const g = graph().replace(new iD.osmRelation({ id: 'r1', tags: { type: 'route' }, members: [
            { id: 'w4', type: 'way', role: '' }, { id: 'w1', type: 'way', role: '' }, { id: 'w5', type: 'way', role: 'platform' }, { id: 'w3', type: 'way', role: '' }, { id: 'w99', type: 'way', role: '' }
        ] } as any));
        const { pieces, missing } = routePieces(g, g.entity('r1' as any) as any);
        expect(pieces).toEqual([['w1', 'w3'], ['w4']]);
        expect(missing).toBe(1);
        expect(pieceEnd(g, pieces[1], pieces[0])).toMatchObject({ id: 'w4', loc: [40 / 1e4, 51.5] });
    });

    it('lists the roads in view by name, main roads first, each once', () => {
        const g = graph();
        const rows = namedRoads(['w3', 'w1', 'w2', 'w4'].map(id => g.entity(id as any) as any));
        expect(rows.map(({ label }) => label)).toEqual(['High Street', 'North Road']);
        expect(rows[0].ids).toEqual(['w1', 'w2']);
    });
});

describe('the right-click menu, the command palette and the to-do list', () => {
    let context: iD.Context;
    let container: d3.Selection<HTMLDivElement>;

    // (jsdom measures no text, which iD's labels ask for, a while after the last edit too)
    beforeAll(() => {
        (SVGElement.prototype as unknown as { getComputedTextLength?: () => number }).getComputedTextLength ??= () => 10;
    });

    beforeEach(async () => {
        context = iD.coreContext().assetPath('../dist/').init();
        container = d3_select(document.body.appendChild(document.createElement('div')));
        (context as any).container(container);
        container.append('div').attr('class', 'top-toolbar');
        container.append('div').attr('class', 'main-map').call(context.map() as any);
        (context.map() as any).dimensions([1000, 800]).centerZoom([0, 51.5], 19);
        (context as any).surfaceRect = () => ({ left: 0, top: 0, width: 1000, height: 800 });
        laneStudioModes(context);
        context.enter(iD.modeBrowse(context) as any);
        await iD.localizer.ensureLoaded();
        const add = [
            node('n1', -5, 0), node('n2', 0, 0), node('n3', 5, 0), node('n4', 0, 3),
            node('b1', 1, 1), node('b2', 2, 1), node('b3', 2, 2), node('b4', 1, 2), node('p', 4, 4, { natural: 'tree' }),
            way('w1', ['n1', 'n2'], { highway: 'primary', name: 'High Street', lanes: '2' }), way('w2', ['n2', 'n3'], { highway: 'primary', name: 'High Street' }),
            way('w3', ['n2', 'n4'], { highway: 'residential', name: 'North Road' }),
            way('house', ['b1', 'b2', 'b3', 'b4', 'b1'], { building: 'yes' }),
            new iD.osmRelation({ id: 'r1', tags: { type: 'route', route: 'bus', name: 'Bus 1' }, members: [
                { id: 'w1', type: 'way', role: '' }, { id: 'w2', type: 'way', role: '' }
            ] } as any)
        ];
        context.history().merge(add as any);
    });

    afterEach(() => {
        laneStudio(context).setMode('select');
        d3_select(document).on('keydown.capture.lanes-studio', null).on('keydown.bubble.lanes-studio', null);
        container.remove();
    });

    const select = (...ids: string[]) => context.enter(iD.modeSelect(context, ids as any) as any);
    const operations = () => (context.mode() as any).operations?.() ?? [];
    const menu = () => menuFor(context, { loc: [0, 51.5], point: [1, 1], operations: operations(), changed: () => {} })!;

    it('puts what is done most to what was clicked first, then iD\'s operations, then what is the same everywhere', () => {
        select('house');
        const { items } = menu();
        const ids = items().map(({ id }) => id);
        expect(ids.slice(0, 5)).toEqual(['orthogonalize', 'terrace', 'extrude', 'scale', 'docks']);
        for (const id of ['circularize', 'move', 'rotate', 'copy_tags', 'paste_tags', 'todo_add', 'delete']) expect(ids, id).toContain(id);
        expect(ids[ids.length - 1]).toBe('delete');
        expect(new Set(ids).size).toBe(ids.length);
        // iD's keep their keys, and one that can't be used says why
        const paste = items().find(({ id }) => id === 'paste_tags')!;
        expect(paste.disabled!()).toBe(words.studio.no_tags_copied);
    });

    it('has a road\'s speed limits and access a step away, and writes the one picked', () => {
        select('w2');
        const speed = menu().items().find(({ id }) => id === 'speed')!;
        const items = speed.items!();
        items.find(({ label }) => label.startsWith('30'))!.run!();
        expect((context.entity('w2' as any) as any).tags.maxspeed).toBe('30 mph');
        expect(menu().items().find(({ id }) => id === 'speed')!.items!().find(({ label }) => label.startsWith('30'))!.active!()).toBe(true);
    });

    it('moves a route\'s member up and down and takes it out, without touching the rest', () => {
        select('w2');
        const item = (id: string) => menu().items().find(command => command.id === `${id}-r1`)!;
        expect(item('route').detail).toBe('Bus 1');
        expect(item('route-down').disabled!()).toBe(words.menu.last_member);
        item('route-up').run!();
        const members = () => (context.entity('r1' as any) as any).members.map((m: any) => m.id);
        expect(members()).toEqual(['w2', 'w1']);
        item('route-remove').run!();
        expect(members()).toEqual(['w1']);
    });

    it('names a junction by its roads and several features by how many', () => {
        select('n2');
        expect(menu().title).toBe('Junction High Street / North Road');
        expect(menu().items().slice(0, 2).map(({ id }) => id)).toEqual(['junction_panel', 'connect']);
        select('p', 'house');
        expect(menu().title).toBe('Features selected: 2');
        expect(menu().items().slice(0, 3).map(({ id }) => id)).toEqual(['duplicate', 'align', 'distribute']);
    });

    it('takes the lane under the pointer over a traffic island drawn there, but not over a building', () => {
        laneRouting(context).setLaneLocator((_point: unknown, wayID?: string) => (!wayID || wayID === 'w1'
            ? { kind: 'lane', wayID: 'w1', ref: { direction: 'forward', index: 0 } } : null) as any);
        const island = way('island', ['b1', 'b2', 'b3', 'b4', 'b1'], { 'area:highway': 'traffic_island', area: 'yes' });
        context.history().merge([island] as any);
        select('island');
        expect(menu().title).toBe('Lane 1 of High Street');
        expect(context.selectedIDs()).toEqual(['w1']);
        select('house');
        expect(menu().items()[0].id).toBe('orthogonalize');
        laneRouting(context).setLaneLocator(null);
    });

    it('opens on the empty map too, and adds there', () => {
        const editMenu = uiLaneEditMenu(context);
        expect(editMenu.forEmptyMap).toBe(true);
        editMenu.anchorLoc([100, 100]).triggerType('rightclick').operations([]);
        container.call(editMenu as any);
        const shown = [...container.node()!.querySelectorAll<HTMLElement>('.lanes-edit-menu .lanes-command')].map(row => row.dataset.command);
        expect(shown.slice(0, 4)).toEqual(['add-point', 'add-line', 'add-area', 'building']);
        expect(shown).toContain('coordinates');
        editMenu.close();
        expect(container.select('.lanes-edit-menu').empty()).toBe(true);
    });

    it('finds modes, tools in any mode, panes, settings and places by name in the palette', () => {
        const palette = paletteCommands(context, () => {});
        const first = (typed: string) => palette.find(typed)[0];
        expect(first('speed')).toMatchObject({ id: 'mode-speed' });
        expect(first('split here')).toMatchObject({ id: 'split_here' });
        expect(first('map key').id).toBe('pane-lanes-key');
        expect(first('51.5, -0.1').id).toBe('go-to');
        expect(first('w123').id).toBe('open-id');
        // a place is only searched for when it is asked to be: always last
        const all = palette.find('High Street');
        expect(all.filter(({ id }) => id.startsWith('feature-w'))).toHaveLength(1);
        expect(palette.find('').slice(0, 13).every(({ id }) => id.startsWith('mode-'))).toBe(true);
        // a lane type to paint, a setting in its panel, and what a roundabout can be given
        expect(first('bus lane')).toMatchObject({ label: 'Paint: Bus lane' });
        expect(first('opacity')).toMatchObject({ id: 'open-lanes-display-opacity', label: words.settings.opacity });
        expect(first('section round')).toMatchObject({ id: 'section_roundabout' });
        expect(first('section round').disabled!()).toBe(words.studio.select_roundabout);
        // by what else people call them, and what is only in a panel
        for (const [typed, id] of [
            ['join sections', 'join_sections'], ['compare', 'set-compare'], ['ground truth', 'open-lanes-report-truth'], ['server', 'open-lanes-server'],
            ['lane width', 'open-lanes-display-lane_width'], ['sign builder', 'signs-destination_sign'], ['space evenly', 'align'], ['distribute', 'align'], ['conditions editor', 'access-at_times']
        ]) expect(palette.find(typed).slice(0, 3).map(command => command.id), typed).toContain(id);
        first('paint bus').run!();
        expect(laneStudio(context).mode()).toBe('lanes');
        expect(laneTools(context).paint()).toEqual({ key: 'kind', value: 'bus' });
        // a tool of another mode turns that mode on first
        palette.find('one lane').find(({ id }) => id.startsWith('limits-'))!.run!();
        expect(laneStudio(context).mode()).toBe('limits');
        // what was used last comes first the next time
        palette.remember(first('map key'));
        expect(palette.find('')[0]).toMatchObject({ id: 'pane-lanes-key', heading: words.palette.recent });
    });

    it('opens and closes the palette with its key, in a text field too, and leaves the keys typed in it alone', () => {
        const key = () => document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', ctrlKey: true, metaKey: false, bubbles: true, cancelable: true }));
        togglePalette(context);
        expect(container.select('.lanes-command-palette').empty()).toBe(false);
        expect(document.activeElement).toBe(container.select('.lanes-command-palette input').node());
        togglePalette(context);
        expect(container.select('.lanes-command-palette').empty()).toBe(true);
        key();
        expect(container.select('.lanes-command-palette').empty()).toBe(false);
        togglePalette(context);
    });

    it('works through a to-do list one feature at a time, coming back to those skipped', () => {
        const list = todoList(context);
        (context.map() as any).zoomToEase = () => {};
        list.clear();
        list.add(['w1', 'w2', 'house'] as any);
        list.add(['w1'] as any);
        expect(list.ids()).toEqual(['w1', 'w2', 'house']);
        list.show();
        expect(context.selectedIDs()).toEqual(['w1']);
        list.next();
        expect(context.selectedIDs()).toEqual(['w2']);
        select('house');
        list.next();
        expect(context.selectedIDs()).toEqual(['w2']);
        list.next();
        expect(list.ids()).toEqual([]);
        expect(context.mode()!.id).toBe('browse');
    });

    it('steps back out of a lane to its road and to the map in the breadcrumb', () => {
        expect(crumbs(context)).toEqual([]);
        select('w1');
        laneState(context).select('w1' as any, [{ direction: 'forward', index: 0 }]);
        expect(crumbs(context).map(({ id }) => id)).toEqual(['map', 'feature', 'lane']);
        expect(crumbs(context)[1].label).toContain('High Street');
        crumbs(context)[1].go!();
        expect(crumbs(context).map(({ id }) => id)).toEqual(['map', 'feature']);
        crumbs(context)[0].go!();
        expect(context.selectedIDs()).toEqual([]);
        // a junction is named by its roads, not as the untagged point it is
        select('n2');
        expect(crumbs(context)[1].label).toBe('Junction High Street / North Road');
    });

    it('counts the roads in view whose number of lanes is a guess', () => {
        expect(guessedRoads(context).map(({ id }) => id).sort()).toEqual(['w2', 'w3']);
    });

    it('lists Lane Studio\'s keys in the shortcuts list, each in words', () => {
        const tab = laneShortcutsTab(context);
        const rows = tab.columns.flatMap(column => column.rows);
        for (const row of rows) expect(row.label, JSON.stringify(row)).toBeTruthy();
        expect(rows.filter(row => row.shortcuts).length).toBeGreaterThan(30);
        expect(splitKey('⌥⇧P')).toEqual({ modifiers: ['⌥', '⇧'], shortcuts: ['P'] });
        expect(splitKey('J')).toEqual({ modifiers: [], shortcuts: ['J'] });
    });
});
