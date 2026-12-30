import fs from 'node:fs';
import { load as loadYaml } from 'js-yaml';
import { select as d3_select } from 'd3-selection';

import { laneStudioModes } from '../../../../modules/lanes/studio';
import { activeTool } from '../../../../modules/lanes/studio/panel';
import { laneStudio, studioModeIds, type StudioTool } from '../../../../modules/lanes/studio/studio';

const strings = loadYaml(fs.readFileSync('data/lanes.yaml', 'utf8')) as any;
const nextFrame = () => new Promise(resolve => { requestAnimationFrame(() => resolve(null)); });
const settled = async () => { for (let i = 0; i < 2; i++) await nextFrame(); };

/* The left menu says what the toolbar does: the mode and the tool that is on, whichever way it was picked */
describe('the left menu beside the toolbar', () => {
    let context: iD.Context;
    let container: d3.Selection<HTMLDivElement>;
    let side: d3.Selection<HTMLDivElement>;

    beforeAll(async () => {
        const cache: any = iD.fileFetcher.cache();
        cache.locales_index_lanes = { en: { rtl: false, pct: 1 } };
        cache.locale_lanes_en = strings;
        iD.localizer.addLocaleDir('lanes', 'locales/lanes');
        await iD.localizer.ensureLoaded();
    });

    beforeEach(async () => {
        context = iD.coreContext().assetPath('../dist/').init();
        container = d3_select(document.body.appendChild(document.createElement('div')));
        (context as any).container(container);
        side = container.append('div').attr('class', 'sidebar');
        container.append('div').attr('class', 'main-map').call(context.map() as any);
        // (zoomed in, or iD turns editing off)
        (context.map() as any).dimensions([1000, 800]).centerZoom([-0.128, 51.507], 18);
        const flashed: any = {};
        // (iD's sidebar: one component over the inspector)
        const clear = () => { side.selectAll('*').remove(); };
        const sidebar = {
            show(render: () => void) {
                clear();
                side.append('div').attr('class', 'sidebar-component').call(render);
            },
            hide: clear, expand() {}, hover: Object.assign(() => {}, { cancel() {} }),
            select(ids: string[]) {
                clear();
                if (ids?.length) side.append('div').attr('class', 'inspector-wrap');
            }
        };
        (context as any).ui = () => ({ sidebar, flash: { duration: () => flashed, iconName: () => flashed, iconClass: () => flashed, label: () => () => {} }, closeEditMenu() {} });
        laneStudioModes(context);
        context.enter(iD.modeBrowse(context) as any);
        await iD.localizer.ensureLoaded();
        await nextFrame();
    });

    afterEach(() => {
        laneStudio(context).setMode('select');
        d3_select(document).on('keydown.capture.lanes-studio', null).on('keydown.bubble.lanes-studio', null);
        container.remove();
    });

    const heading = () => side.select('.header h2').text();
    const toolNamed = () => side.select('.lanes-panel-tool').text();

    it('names the tool that is on, in every mode, and what it does in its body', async () => {
        const studio = laneStudio(context);
        const wrong: string[] = [];
        for (const id of studioModeIds) {
            if (id === 'select' || id === 'route') continue;
            studio.setMode(id);
            await settled();
            if (side.select('.lanes-routing-sidebar').empty()) wrong.push(`${id}: no menu`);
            const flat = (tools: StudioTool[]): StudioTool[] => tools.flatMap(tool => (tool.items ? flat(tool.items()) : tool.active ? [tool] : []));
            for (const { id: toolID } of flat(studio.tools())) {
                const tool = flat(studio.tools()).find(other => other.id === toolID)!;
                if (tool.disabled?.()) continue;
                studio.press(tool);
                await settled();
                const on = activeTool(studio.tools());
                // (one that needs something selected, or was on already, lets go)
                if (on?.id !== toolID) continue;
                if (!heading().includes(on.label)) wrong.push(`${id} ${toolID}: "${heading()}" for "${on.label}"`);
                if (side.select('.lanes-routing-sidebar').empty() || !side.select('.lanes-routing-sidebar').text().trim()) wrong.push(`${id} ${toolID}: empty`);
            }
        }
        expect(wrong).toEqual([]);
    }, 20_000);

    it('gives a feature picked its own editor, and the mode\'s menu back when the mode or a tool is pressed', async () => {
        const node = new iD.osmNode({ id: 'n-1', loc: [0, 0], tags: { traffic_sign: 'GB:616' } });
        context.perform(iD.actionAddEntity(node));
        const studio = laneStudio(context);
        studio.setMode('signs');
        await settled();
        context.enter(iD.modeSelect(context, ['n-1']) as any);
        await settled();
        expect(studio.showing()).toBe('feature');
        expect(side.select('.lanes-mode-panel').empty()).toBe(true);
        studio.show('mode');
        await settled();
        expect(studio.showing()).toBe('mode');
        expect(side.select('.lanes-mode-panel').empty()).toBe(false);
        expect(context.selectedIDs()).toEqual(['n-1']);
        studio.show('feature');
        await settled();
        expect(side.select('.inspector-wrap').empty()).toBe(false);
    });

    it('keeps the menu of Width as roads are selected, and goes to a road\'s own fields and back', async () => {
        context.history().merge([
            new iD.osmNode({ id: 'n1', loc: [0, 0] }), new iD.osmNode({ id: 'n2', loc: [0.001, 0] }), new iD.osmNode({ id: 'n3', loc: [0.002, 0] }),
            new iD.osmWay({ id: 'w1', nodes: ['n1', 'n2'], tags: { highway: 'primary', lanes: '2', name: 'First Road' } }),
            new iD.osmWay({ id: 'w2', nodes: ['n2', 'n3'], tags: { highway: 'primary', lanes: '2', name: 'Second Road' } })
        ]);
        const studio = laneStudio(context);
        studio.setMode('lanes');
        studio.press(studio.tools().find(tool => tool.id === 'width')!);
        for (const [id, name] of [['w1', 'First Road'], ['w2', 'Second Road']]) {
            context.enter(iD.modeSelect(context, [id]) as any);
            await settled();
            expect(studio.showing()).toBe('mode');
            expect(side.select('.lanes-width-road').text()).toBe(name);
        }
        studio.show('feature');
        await settled();
        expect(studio.showing()).toBe('feature');
        expect(side.select('.lanes-width-road').empty()).toBe(true);
        studio.show('mode');
        await settled();
        expect(side.select('.lanes-width-road').text()).toBe('Second Road');
    });

    it('says in the Speed menu what an advisory speed does, not what a limit does', async () => {
        const studio = laneStudio(context);
        studio.setMode('speed');
        await settled();
        const plain = side.select('.routing-hint').text();
        studio.press(studio.tools().find(tool => tool.id.startsWith('advisory-'))!);
        await settled();
        expect(side.select('.routing-hint').text()).not.toBe(plain);
        expect(side.selectAll('.lanes-panel-tools button.active').size()).toBe(1);
        expect(toolNamed()).toBe(side.select('.lanes-panel-tools button.active').text());
    });

    it('offers the signs, limits and restrictions as pictures with names', async () => {
        const studio = laneStudio(context);
        for (const id of ['signs', 'limits', 'access'] as const) {
            studio.setMode(id);
            await settled();
            const tiles = side.selectAll<HTMLElement, unknown>('.lanes-pick').nodes();
            expect(tiles.length, id).toBeGreaterThan(5);
            expect(tiles.filter(tile => !tile.querySelector('.lanes-pick-label')?.textContent || /Missing/.test(tile.textContent)), id).toEqual([]);
        }
    });

    it('picks a sign and its number, and says what it writes', async () => {
        const studio = laneStudio(context);
        studio.setMode('signs');
        await settled();
        side.select<HTMLElement>('.lanes-pick[data-pick="camera:speed"]').node()!.click();
        await settled();
        expect(side.select('.lanes-pick.active').attr('data-pick')).toBe('camera:speed');
        expect(activeTool(studio.tools())?.id).toBe('camera');
        side.select<HTMLElement>('.lanes-pick-number').node()!.click();
        await settled();
        expect(side.selectAll('.lanes-pick-number.active').size()).toBe(1);
        // the red light camera is the next tile over, in the same menu
        side.select<HTMLElement>('.lanes-sign-picked .lanes-pick[data-pick="camera:red_light"]').node()!.click();
        await settled();
        expect(activeTool(studio.tools())?.id).toBe('red_light_camera');
    });
});
