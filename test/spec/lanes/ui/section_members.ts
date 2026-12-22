import fs from 'node:fs';
import { load as loadYaml } from 'js-yaml';
import { select as d3_select } from 'd3-selection';

import { uiSectionMembers } from '../../../../modules/lanes/ui/section_members';
import { relationTypes, relationType, rolesFor } from '../../../../modules/lanes/model/relation_types';
import { memberNumbers } from '../../../../modules/lanes/svg/members';
import { addProblem, addSelected, addTarget } from '../../../../modules/lanes/studio/relation_tools';
import { setOpenRelation } from '../../../../modules/lanes/studio/open_relation';

const strings = loadYaml(fs.readFileSync('data/lanes.yaml', 'utf8')) as any;

describe('the member editor', () => {
    let context: iD.Context;
    let container: d3.Selection<HTMLDivElement>;
    let section: any;
    let body: d3.Selection<HTMLDivElement>;

    beforeAll(async () => {
        const cache: any = iD.fileFetcher.cache();
        cache.locales_index_lanes = { en: { rtl: false, pct: 1 } };
        cache.locale_lanes_en = strings;
        iD.localizer.addLocaleDir('lanes', 'locales/lanes');
        await iD.localizer.ensureLoaded();
    });

    const node = (id: string, x: number, y = 0, tags: Tags = {}) => new iD.osmNode({ id: id as any, loc: [x * 0.001, y * 0.001], tags });
    const way = (id: string, nodes: string[]) => new iD.osmWay({ id: id as any, nodes: nodes as any, tags: { highway: 'residential', name: `${id} Street` } });
    const members = (list: string) => list.split(' ').map(m => {
        const [id, role = ''] = m.split('/');
        return { id: id as any, type: id[0] === 'n' ? 'node' as const : 'way' as const, role };
    });

    const show = (list: string, tags: Tags = { type: 'route', route: 'bus', 'public_transport:version': '2' }) => {
        const relation = new iD.osmRelation({ id: 'r1' as any, tags, members: members(list) });
        context.perform(iD.actionAddEntity(relation), 'add');
        section = uiSectionMembers(context);
        section.entityIDs(['r1']);
        body.call(section.render);
    };
    const now = () => (context.entity('r1' as any) as any).members.map((m: any) => m.id + (m.role ? `/${m.role}` : '')).join(' ');
    const render = () => body.call(section.render);
    const button = (id: string) => body.select<HTMLButtonElement>(`.lanes-members-${id}`);
    const rows = () => body.selectAll<HTMLLIElement, unknown>('li.member-row');

    beforeEach(() => {
        context = iD.coreContext().assetPath('../dist/').init();
        container = d3_select(document.body.appendChild(document.createElement('div')));
        (context as any).container(container);
        container.append('div').attr('class', 'main-map').call(context.map() as any);
        body = container.append('div').attr('class', 'inspector-body') as any;
        (context as any).perform(...[
            node('na', 0), node('nb', 1), node('nc', 2), node('nd', 3), node('ns', 0.5, 0.05, { public_transport: 'platform', highway: 'bus_stop', name: 'Mill Lane' }),
            way('wab', ['na', 'nb']), way('wbc', ['nb', 'nc']), way('wcd', ['nc', 'nd'])
        ].map(entity => iD.actionAddEntity(entity as any)), 'start');
        context.enter(iD.modeBrowse(context) as any);
    });

    afterEach(() => container.remove());

    it('lists the members in order, with their number, role, type and name', () => {
        show('ns/platform wab wbc wcd');
        expect(rows().size()).toBe(4);
        expect(body.selectAll<HTMLElement, unknown>('.member-number').nodes().map(n => n.textContent)).toEqual(['1', '2', '3', '4']);
        expect(body.select<HTMLInputElement>('input.member-role').property('value')).toBe('platform');
        expect(rows().nodes()[0].textContent).toContain('Mill Lane');
        expect(rows().nodes()[1].textContent).toContain('wab Street');
        expect(body.select('.lanes-members-note').text()).toBe('No gaps between its 3 ways.');
        expect(body.selectAll('.member-gap:not(.hide)').size()).toBe(0);
    });

    it('marks each gap before the way that starts after it, with how far apart they are', () => {
        show('wab wcd');
        const gap = body.selectAll<HTMLElement, unknown>('.member-gap:not(.hide)');
        expect(gap.size()).toBe(1);
        expect(gap.node()!.closest('li')!.getAttribute('data-index')).toBe('1');
        expect(gap.text()).toBe('Gap of 111 m');
        expect(body.select('.lanes-members-note').text()).toBe('Gaps between its 2 ways: 1.');
    });

    it('shows the new order before Sort is applied, and makes it one step to undo', () => {
        show('wab wcd ns/platform wbc');
        const before = context.graph();
        button('sort').node()!.click();
        // nothing is edited yet: the rows show the new order, with the ones that move marked
        expect(context.graph()).toBe(before);
        expect(rows().nodes().map(li => li.querySelector('.member-entity-name')!.textContent)).toEqual(['Mill Lane', 'wab Street', 'wbc Street', 'wcd Street']);
        expect(body.selectAll('.member-moved').size()).toBe(2);
        expect(body.select('.lanes-members-note').text()).toContain('Gaps: 1 before, 0 after.');
        button('cancel').node()!.click();
        expect(now()).toBe('wab wcd ns/platform wbc');
        button('sort').node()!.click();
        button('apply').node()!.click();
        expect(now()).toBe('ns/platform wab wbc wcd');
        context.undo();
        expect(now()).toBe('wab wcd ns/platform wbc');
    });

    it('leaves a relation that is in order untouched: not one byte of it changes', () => {
        show('ns/platform wab wbc wcd');
        const graph = context.graph();
        const xml = JSON.stringify((context.entity('r1' as any) as any).asJXON());
        const flash = { iconName: () => flash, label: () => () => {} };
        vi.spyOn(context, 'ui').mockReturnValue({ flash } as any);
        button('sort').node()!.click();
        // leaving a role as it was is no edit either
        body.select<HTMLInputElement>('input.member-role').node()!.dispatchEvent(new Event('change'));
        body.select<HTMLInputElement>('input.member-role').node()!.dispatchEvent(new Event('blur'));
        expect(context.graph()).toBe(graph);
        expect(JSON.stringify((context.entity('r1' as any) as any).asJXON())).toBe(xml);
        vi.restoreAllMocks();
    });

    it('changes a role, moves a row with the keyboard and removes one', () => {
        show('ns/platform wab wbc');
        const role = body.select<HTMLInputElement>('input.member-role').node()!;
        role.value = 'stop';
        role.dispatchEvent(new Event('change'));
        expect(now()).toBe('ns/stop wab wbc');
        render();
        body.selectAll<HTMLElement, unknown>('.member-number').nodes()[2].dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', altKey: true }));
        expect(now()).toBe('ns/stop wbc wab');
        render();
        expect(rows().nodes()[1].textContent).toContain('wbc Street');
        body.selectAll<HTMLElement, unknown>('.member-delete').nodes()[0].click();
        expect(now()).toBe('wbc wab');
    });

    it('sorts only once every member is loaded', () => {
        show('wab wzz');
        expect(button('sort').attr('aria-disabled')).toBe('true');
        expect(button('load').text()).toBe('Load members (1)');
        expect(body.selectAll('.member-incomplete').size()).toBe(1);
    });

    it('adds what is selected on the map to the relation that is open', () => {
        show('wab wcd');
        setOpenRelation(context, 'r1');
        const select = (...ids: string[]) => vi.spyOn(context, 'selectedIDs').mockReturnValue(ids as any);
        select();
        expect(addProblem(context)).toBe('Select features first');
        select('wab');
        expect(addProblem(context)).toContain('Already in');
        select('wbc', 'ns');
        expect(addProblem(context)).toBeNull();
        expect(addTarget(context)!.ids).toEqual(['wbc', 'ns']);
        vi.spyOn(context, 'enter').mockReturnValue(undefined as any);
        vi.spyOn(context.map() as any, 'isInWideSelection').mockReturnValue(false);
        addSelected(context);
        expect(now()).toBe('ns/platform wab wbc wcd');
        vi.restoreAllMocks();
    });

    it('numbers the members on the map as the sidebar does, none over another', () => {
        show('ns/platform wab wbc wab');
        const graph = context.graph();
        const numbers = (scale: number) => memberNumbers(graph, graph.entity('r1' as any) as any, ([x, y]) => [50 + x * scale, 50 + y * scale], [4000, 400]);
        expect(numbers(1000000).map(n => n.text)).toEqual(['1', '2, 4', '3']);
        // (zoomed out, those listed first keep theirs)
        expect(numbers(1000).map(n => n.text)).toEqual(['1']);
    });
});

describe('the relation types', () => {
    it('gives every role a few words on what it is for, and offers those that fit the member first', () => {
        const titles = strings.en.members.roles;
        const routes = ['bus', 'hiking', 'road', 'fitness_trail', 'piste'].map(route => relationType({ type: 'route', route })!);
        const areas = ['stop_area', 'stop_area_group'].map(value => relationType({ type: 'public_transport', public_transport: value })!);
        const unnamed = [...relationTypes, ...routes, ...areas].flatMap(type => type.roles)
            .filter(({ role, old }) => !old && !titles[role || 'none']);
        expect(unnamed).toEqual([]);
        const bus = relationType({ type: 'route', route: 'bus' })!;
        expect(rolesFor(bus, 'node').slice(0, 2).map(r => r.role)).toEqual(['stop', 'stop_entry_only']);
        expect(rolesFor(relationType({ type: 'enforcement' }), 'way').slice(0, 2).map(r => r.role)).toEqual(['device', 'section']);
    });
});
