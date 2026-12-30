import fs from 'node:fs';
import { load as loadYaml } from 'js-yaml';
import { select as d3_select } from 'd3-selection';

import type { Mode } from '../../../../modules/core/context';

import { laneState } from '../../../../modules/lanes/core/lane_state';
import { fieldPlaceholder } from '../../../../modules/lanes/ui/lane_fields';
import { laneStudioCrossingSignals } from '../../../../modules/lanes/core/preset_fields';
import { uiSectionLanes } from '../../../../modules/lanes/ui/section_lanes';
import { arrangeFields, laneStudioRoadFields, structureOf, withStructure } from '../../../../modules/lanes/ui/road_fields';
import { laneStudioFieldFilter } from '../../../../modules/lanes/ui/field_filter';
import { fieldInfoPages } from '../../../../modules/lanes/ui/field_info';
import { openRoadsideMenu, closeRoadsideMenu } from '../../../../modules/lanes/ui/roadside_menu';

// stand-ins for iD's modes, which need a rendered map
const selectMode = (ids: string[]) => ({ id: 'select', enter() {}, exit() {}, selectedIDs: () => ids }) as unknown as Mode;
const browseMode = { id: 'browse', enter() {}, exit() {} } as unknown as Mode;

describe('Lane Studio sidebar', () => {
    let context: iD.Context;
    let selection: d3.Selection<HTMLDivElement>;

    beforeAll(async () => {
        // load Lane Studio's English strings the way the app does, without the network
        const cache: any = iD.fileFetcher.cache();
        cache.locales_index_lanes = { en: { rtl: false, pct: 1 } };
        cache.locale_lanes_en = loadYaml(fs.readFileSync('data/lanes.yaml', 'utf8'));
        iD.localizer.addLocaleDir('lanes', 'locales/lanes');
        await iD.localizer.ensureLoaded();
    });

    beforeEach(() => {
        context = iD.coreContext().assetPath('../dist/').init();
        selection = d3_select(document.createElement('div'));
        context.history().merge([
            new iD.osmNode({ id: 'n1', loc: [13.40, 52.52] }),
            new iD.osmNode({ id: 'n2', loc: [13.401, 52.52] }),
            new iD.osmNode({ id: 'n3', loc: [13.40, 52.521] }),
            new iD.osmWay({ id: 'w1', nodes: ['n1', 'n2'], tags: { highway: 'primary', lanes: '3', 'lanes:forward': '2', 'lanes:backward': '1' } }),
            new iD.osmWay({ id: 'w2', nodes: ['n1', 'n3'], tags: { highway: 'footway' } })
        ]);
    });

    function render(ids: string[]) {
        const section = uiSectionLanes(context);
        section.entityIDs(ids);
        selection.call(section.render);
        return section;
    }

    /** Draws one of Lane Studio's road fields, as iD's Fields section does: the field, then its tags */
    function renderField(type: string, ids = ['w1']) {
        laneStudioRoadFields();
        selection.selectAll('*').remove();
        const impl = (iD.uiFields as any)[type]({ id: type }, context);
        impl.entityIDs(ids);
        impl(selection);
        impl.tags(context.entity(ids[0] as iD.OsmEntity['id']).tags);
        return impl;
    }

    it('shows only for one selected road', () => {
        render(['w2']);
        expect(selection.select('.lanes-editor').empty()).toBe(true);
        render(['w1']);
        expect(selection.selectAll('.lanes-strip-lane').size()).toBe(3);
    });

    it('gives every Lane Studio field iD\'s label row, with an i button opening an overview and its wiki link', () => {
        render(['w1']);
        const strip = selection.select('.form-field');
        expect(strip.select('.field-label .label-textvalue').text()).toBe('Lanes along the road');
        strip.select('.tag-reference-button').dispatch('click');
        const body = strip.select('.tag-reference-body');
        expect(body.classed('expanded')).toBe(true);
        expect(body.select('.tag-reference-link').attr('href')).toMatch(/^https:\/\/wiki\.openstreetmap\.org\/wiki\//);
        expect(body.select('.tag-reference-description').text()).not.toBe('');
        strip.select('.tag-reference-button').dispatch('click');
    });

    it('has an overview for every topic', () => {
        const strings: any = loadYaml(fs.readFileSync('data/lanes.yaml', 'utf8'));
        for (const topic of Object.keys(fieldInfoPages)) expect(strings.en.info[topic], topic).toBeTruthy();
    });

    it('adds a lane with one undoable edit', () => {
        renderField('lanes_counts');
        // the count and its − and + on one line, as iD's number fields
        expect(selection.selectAll('.lanes-count-backward input, .lanes-count-backward button').size()).toBe(3);
        selection.select('.lanes-count-backward .lanes-count-add').dispatch('click');
        expect(context.entity('w1').tags).toMatchObject({ lanes: '4', 'lanes:forward': '2', 'lanes:backward': '2' });
        context.undo();
        expect(context.entity('w1').tags.lanes).toBe('3');
    });

    it('edits the selected lane through the inspector', () => {
        context.enter(selectMode(['w1']));
        laneState(context).select('w1', [{ direction: 'forward', index: 1 }]);
        render(['w1']);
        expect(selection.select('.lane-inspector').empty()).toBe(false);

        selection.select('.turn-grid button.turn-right').dispatch('click');
        expect(context.entity('w1').tags['turn:lanes:forward']).toBe('none|right');

        const kind = selection.select<HTMLInputElement>('#lane-field-kind');
        kind.property('value', 'Bus lane').dispatch('change');
        expect(context.entity('w1').tags['bus:lanes:forward']).toBe('|designated');
    });

    /** Moves the road to Leicester, where limits are in mph and the UK's limit types apply */
    function inTheUk() {
        for (const [id, [dx, dy]] of [['n1', [0, 0]], ['n2', [0.001, 0]], ['n3', [0, 0.001]]] as const) {
            context.replace((graph: iD.Graph) => graph.replace((graph.entity(id) as iD.OsmNode).move([-1.13 + dx, 52.63 + dy])));
        }
    }

    /** Types into a compact choice, as a person does, and leaves it */
    function choose(id: string, text: string) {
        selection.select<HTMLInputElement>(`#lane-field-${id}`).property('value', text).dispatch('change');
    }

    it('sets a limit in km/h, a country\'s limit type, and no limit where the road is in Germany', () => {
        renderField('lanes_maxspeed');
        choose('maxspeed', '50');
        expect(context.entity('w1').tags.maxspeed).toBe('50');
        renderField('lanes_maxspeed');
        expect(selection.select('#lane-field-maxspeed').property('value')).toBe('50 km/h');
        choose('maxspeed', 'Motorway (DE, No limit (none))');
        expect(context.entity('w1').tags).toMatchObject({ maxspeed: 'none', 'source:maxspeed': 'DE:motorway' });
    });

    it('sets the whole road\'s limit, a UK limit type and its minimum speed from one compact choice each', () => {
        inTheUk();
        renderField('lanes_maxspeed');
        choose('maxspeed', 'National, dual carriageway (70 mph)');
        expect(context.entity('w1').tags).toMatchObject({ maxspeed: '70 mph', 'maxspeed:type': 'GB:nsl_dual' });

        // only the chosen value shows, with its sign
        renderField('lanes_maxspeed');
        expect(selection.select('#lane-field-maxspeed').property('value')).toBe('National, dual carriageway (70 mph)');
        expect(selection.select('.lane-compact-maxspeed .lane-compact-icon svg').empty()).toBe(false);
        expect(selection.select('.speed-lower').text()).toContain('60 mph');
        choose('maxspeed', 'zone');
        expect(context.entity('w1').tags).toMatchObject({ maxspeed: '20 mph', 'maxspeed:type': 'GB:zone20' });
        // typed short forms pick the right value
        renderField('lanes_maxspeed');
        choose('maxspeed', 'nsl');
        expect(context.entity('w1').tags).toMatchObject({ maxspeed: '60 mph', 'maxspeed:type': 'GB:nsl_single' });
        renderField('lanes_maxspeed');
        choose('maxspeed', '35');
        expect(context.entity('w1').tags.maxspeed).toBe('35 mph');
        expect(context.entity('w1').tags['maxspeed:type']).toBeUndefined();
        // text naming nothing goes back to the value chosen
        renderField('lanes_maxspeed');
        choose('maxspeed', 'banana');
        expect(context.entity('w1').tags.maxspeed).toBe('35 mph');
        expect(selection.select('#lane-field-maxspeed').property('value')).toBe('35 mph');

        renderField('lanes_minspeed');
        choose('minspeed', '40');
        expect(context.entity('w1').tags.minspeed).toBe('40 mph');

        renderField('lanes_advisory');
        choose('advisory', '25');
        expect(context.entity('w1').tags['maxspeed:advisory']).toBe('25 mph');
    });

    it('sets the structure, with the layer a bridge or tunnel goes to, and back', () => {
        renderField('lanes_structure');
        choose('structure', 'tun');
        expect(context.entity('w1').tags).toMatchObject({ tunnel: 'yes', layer: '-1' });
        renderField('lanes_structure');
        choose('structure', 'Bridge');
        expect(context.entity('w1').tags).toMatchObject({ bridge: 'yes', layer: '1' });
        expect(context.entity('w1').tags.tunnel).toBeUndefined();
        expect(withStructure({ bridge: 'yes', layer: '2' }, 'none')).toEqual({ layer: '2' });
        expect(withStructure({ bridge: 'yes', layer: '1' }, 'embankment')).toEqual({ embankment: 'yes' });
        expect(structureOf({ tunnel: 'building_passage' })).toBe('building_passage');
        expect(structureOf({ bridge: 'no' })).toBe('none');
    });

    it('offers the junction shapes proposals put forward after the wiki\'s, marked Proposed, changing only their tag', () => {
        renderField('lanes_junction');
        choose('junction', 'intersection');
        expect(context.entity('w1').tags.junction).toBe('intersection');
        renderField('lanes_junction');
        expect(selection.select('#lane-field-junction').property('value')).toContain('(Proposed)');
        expect(selection.select('.lanes-note a').attr('href')).toBe('https://wiki.openstreetmap.org/wiki/Proposal:Junction=intersection');
        choose('junction', 'Roundabout');
        renderField('lanes_junction');
        choose('roundabout_shape', 'oval');
        const tags = context.entity('w1').tags;
        expect(tags).toMatchObject({ junction: 'roundabout', 'roundabout:shape': 'oval' });
        renderField('lanes_junction');
        choose('junction', 'None');
        expect(context.entity('w1').tags.junction).toBeUndefined();
    });

    it('picks roadside features per side from dropdowns, as one edit each', () => {
        renderField('lanes_sidewalk');
        // the rows are named by the traffic beside them (driving on the left: forward is the way's left)
        expect(selection.selectAll('.labeled-input .label').nodes().map((n: any) => n.textContent)).toEqual(['Forward', 'Backward']);
        const left = selection.select<HTMLInputElement>('#lane-field-roadside-sidewalk-left');
        expect(left.attr('placeholder')).toBe('Yes, No, Mapped separately…');
        const edits = context.history().difference().summary().length;
        left.property('value', 'Yes').dispatch('change').dispatch('blur');
        expect(context.entity('w1').tags['sidewalk:left']).toBe('yes');
        context.undo();
        expect(context.entity('w1').tags['sidewalk:left']).toBeUndefined();
        expect(context.history().difference().summary().length).toBe(edits);
    });

    it('tags the centre line, and lets a lane beside it overtake or not', () => {
        renderField('lanes_centre_line');
        choose('centre-line', 'double white');
        expect(context.entity('w1').tags.overtaking).toBe('no');
        renderField('lanes_centre_line');
        choose('centre-line', 'dashed');
        expect(context.entity('w1').tags.overtaking).toBe('yes');
        // no note says how many lanes were assumed, on a road with none tagged
        context.perform(iD.actionChangeTags('w1', { highway: 'primary' }));
        for (const field of ['lanes_counts', 'lanes_centre_line', 'lanes_shoulder']) {
            renderField(field);
            expect(selection.selectAll('.lanes-note').size()).toBe(0);
        }
        context.undo();

        // driving on the right (the road is in Berlin), the outer forward lane has the kerb on its right and a forward
        // lane on its left; the inner one has the centre line on its left
        context.enter(selectMode(['w1']));
        laneState(context).select('w1', [{ direction: 'forward', index: 1 }]);
        render(['w1']);
        expect(selection.select('.change-toRight').classed('change-beside-kerb')).toBe(true);
        expect(selection.select('.change-toRight').property('disabled')).toBe(true);
        expect(selection.select('.change-toLeft').classed('change-beside-lane')).toBe(true);
        laneState(context).select('w1', [{ direction: 'forward', index: 0 }]);
        render(['w1']);
        expect(selection.select('.change-toLeft').classed('change-beside-centre')).toBe(true);
        selection.select('.change-toLeft').dispatch('click');
        expect(context.entity('w1').tags).toMatchObject({ 'overtaking:forward': 'no' });
        expect(context.entity('w1').tags['change:lanes:forward']).toBeUndefined();
    });

    it('sets street parking per side, with its details folded under each side', () => {
        context.perform(iD.actionChangeTags('w1', { ...context.entity('w1').tags, 'parking:both': 'lane', 'parking:both:fee': 'yes' }), 'test');
        renderField('lanes_parking');
        expect(selection.selectAll('.lane-parking-details').size()).toBe(2);
        expect(selection.select('.lane-parking-details summary').text()).toContain('pay');
    });

    it('opens the roadside menu and adds no-waiting lines to a side as one edit', () => {
        context.container(d3_select(document.body).append('div') as any);
        openRoadsideMenu(context, { wayID: 'w1' as any, side: 'right', at: [10, 10] });
        const menu = d3_select(context.container().node()).select('.lanes-roadside-menu');
        expect(menu.empty()).toBe(false);
        menu.select('.lanes-roadside-menu-item-no_waiting').dispatch('click');
        menu.select('.lanes-roadside-menu-apply').dispatch('click');
        expect(context.entity('w1').tags).toMatchObject({ 'parking:right': 'no', 'parking:right:restriction': 'no_parking' });
        expect(d3_select(context.container().node()).select('.lanes-roadside-menu').empty()).toBe(true);
        closeRoadsideMenu();
    });

    it('puts Lane Studio\'s road fields among iD\'s, in place of iD\'s for the same tags', () => {
        const fields = ['name', 'oneway', 'maxspeed', 'lanes', 'surface', 'access'];
        const more = ['cycleway', 'sidewalk', 'parking/side/parking', 'parking/side/orientation', 'lit', 'width'];
        arrangeFields(fields, more, 'residential');
        expect(fields).toEqual(['name', 'oneway', 'lanes/counts', 'lanes/centre_line', 'lanes/maxspeed', 'surface', 'access',
            'lanes/sidewalk', 'lanes/parking']);
        expect(more).toEqual(['lit', 'width', 'lanes/minspeed', 'lanes/advisory', 'lanes/practical', 'lanes/maxspeed_hgv', 'lanes/maxspeed_conditional',
            'lanes/priority', 'lanes/junction', 'lanes/structure', 'lanes/shoulder', 'lanes/cycleway', 'lanes/placement',
            'lanes/width_ends', 'lanes/destination_sign']);
        // iD's structure and advisory fields are replaced where they were
        const bridge = ['name', 'structure', 'maxspeed/advisory', 'junction_line'];
        arrangeFields(bridge, [], 'primary');
        expect(bridge).toContain('lanes/structure');
        expect(bridge).toContain('lanes/advisory');
        expect(bridge).not.toContain('structure');
        expect(bridge).toContain('lanes/junction');
        const motorway = ['name', 'ref_road_number', 'oneway_yes', 'maxspeed', 'lanes', 'surface'];
        arrangeFields(motorway, ['minspeed'], 'motorway');
        expect(motorway).toEqual(['name', 'ref_road_number', 'oneway_yes', 'lanes/counts', 'lanes/maxspeed', 'lanes/minspeed', 'surface',
            'lanes/shoulder', 'lanes/managed']);
    });

    it('leaves out iD\'s fields for tags Lane Studio edits, with one road selected', () => {
        const graph = context.graph();
        expect(laneStudioFieldFilter({ id: 'maxspeed', key: 'maxspeed' }, ['w1'], graph)).toBe(false);
        expect(laneStudioFieldFilter({ id: 'sidewalk', key: 'sidewalk:both', keys: ['sidewalk:left', 'sidewalk:right'] }, ['w1'], graph)).toBe(false);
        expect(laneStudioFieldFilter({ id: 'surface', key: 'surface' }, ['w1'], graph)).toBe(true);
        expect(laneStudioFieldFilter({ id: 'lanes/maxspeed', keys: ['maxspeed'] }, ['w1'], graph)).toBe(true);
        // several roads: iD's fields stay, so they can be set on all of them
        expect(laneStudioFieldFilter({ id: 'maxspeed', key: 'maxspeed' }, ['w1', 'w2'], graph)).toBe(true);
    });

    it('gives dropdowns iD\'s placeholders', () => {
        expect(fieldPlaceholder([{ value: '3.5', title: '3.5 t' }, { value: '7.5', title: '7.5 t' }, { value: '16' }, { value: '18' }])).toBe('3.5 t, 7.5 t, 16…');
        expect(fieldPlaceholder([{ value: 'yes' }], true)).toBe(iD.localizer.t('inspector.multiple_values'));
        expect(fieldPlaceholder([], false, 'Place names…')).toBe('Place names…');
    });

    it('sets selected lanes\' speeds from roundels, and goes back to the whole road', () => {
        context.enter(selectMode(['w1']));
        const state = laneState(context);
        inTheUk();
        state.select('w1', [{ direction: 'forward', index: 0 }]);
        render(['w1']);
        const speed = () => selection.select('.form-field-lane-lane-maxspeed');
        expect(speed().empty()).toBe(false);
        choose('lane-maxspeed', '40 mph');
        expect(context.entity('w1').tags['maxspeed:lanes:forward']).toBe('40 mph|');
        // the road's limit types are offered for lanes too
        render(['w1']);
        choose('lane-maxspeed', 'National, single carriageway (60 mph)');
        expect(context.entity('w1').tags).toMatchObject({ 'maxspeed:lanes:forward': '60 mph|', 'maxspeed:type:lanes:forward': 'GB:nsl_single|' });
        render(['w1']);
        expect(selection.select('.lane-inspector .speed-lower').empty()).toBe(false);
        // its bin lets go of the lanes' own limit
        speed().select('.remove-icon').dispatch('click');
        expect(context.entity('w1').tags['maxspeed:lanes:forward']).toBeUndefined();
        render(['w1']);
        selection.select('.lane-inspector-road').dispatch('click');
        expect(state.selected()).toBeNull();
    });

    it('makes a crossing with traffic signals when its signals are ticked, in one undo step', () => {
        laneStudioCrossingSignals(context);
        context.history().merge([new iD.osmNode({ id: 'n9', loc: [13.4005, 52.52], tags: { highway: 'crossing', crossing: 'uncontrolled', 'crossing:markings': 'zebra' } })]);
        const tick = (value: string) => context.perform(iD.actionChangeTags('n9', { ...context.entity('n9').tags, 'crossing:signals': value }), 'Changed tags.');
        tick('yes');
        expect(context.entity('n9').tags).toMatchObject({ crossing: 'traffic_signals', 'crossing:signals': 'yes' });
        tick('no');
        expect(context.entity('n9').tags.crossing).toBe('uncontrolled');
        context.undo();
        context.undo();
        expect(context.entity('n9').tags).toEqual({ highway: 'crossing', crossing: 'uncontrolled', 'crossing:markings': 'zebra' });
    });

    it('draws the way line across the lanes, moved with the keys and split for each end', () => {
        context.enter(selectMode(['w1']));
        render(['w1']);
        const handle = () => selection.select('.placement-rail-way');
        // untagged: dashed down the middle, the middle of the forward lane 1 of three lanes (backward first)
        expect(selection.select('.placement-overlay-line').classed('untagged')).toBe(true);
        expect(handle().attr('aria-valuetext')).toContain('no tag');
        const key = (node: d3.Selection<any>, name: string) => (node.node() as HTMLElement).dispatchEvent(new KeyboardEvent('keydown', { key: name, bubbles: true }));
        key(handle(), 'ArrowRight');
        expect(context.entity('w1').tags).toMatchObject({ 'placement:forward': 'right_of:1' });
        render(['w1']);
        key(handle(), 'End');
        expect(context.entity('w1').tags['placement:forward']).toBe('right_of:2');
        render(['w1']);
        key(handle(), 'Delete');
        expect(Object.keys(context.entity('w1').tags).some(k => k.startsWith('placement'))).toBe(false);
        // each end its own handle, the end's over the lanes
        render(['w1']);
        selection.select('.placement-rail-ends').dispatch('click');
        render(['w1']);
        expect(selection.selectAll('.placement-rail-start, .placement-rail-end').size()).toBe(2);
        key(selection.select('.placement-rail-end'), 'Home');
        expect(context.entity('w1').tags).toEqual(expect.objectContaining({ 'placement:backward:end': 'right_of:1' }));
        expect(context.entity('w1').tags['placement:backward:start']).toBeUndefined();
    });

    it('clears selected lanes when the road is deselected', () => {
        const state = laneState(context);
        context.enter(selectMode(['w1']));
        state.select('w1', [{ direction: 'forward', index: 0 }]);
        expect(state.isSelected('w1', { direction: 'forward', index: 0 })).toBe(true);
        context.enter(browseMode);
        expect(state.selected()).toBeNull();
    });
});
