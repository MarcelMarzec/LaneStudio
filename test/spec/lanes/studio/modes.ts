import fs from 'node:fs';
import { load as loadYaml } from 'js-yaml';
import { select as d3_select } from 'd3-selection';

import { applying } from '../../../../modules/lanes/studio/apply';
import { shaping, useShapeTool } from '../../../../modules/lanes/studio/shape_mode';
import { buildingGesture } from '../../../../modules/lanes/studio/shapes_draw';
import { splitGesture } from '../../../../modules/lanes/studio/shapes_edit';
import { laneStudioModes } from '../../../../modules/lanes/studio';
import { freeKey, idKeyStrings, modeKeys, studioKeys } from '../../../../modules/lanes/studio/keys';
import { pressableNow, uiPressable } from '../../../../modules/lanes/studio/pressable';
import { laneRouting } from '../../../../modules/lanes/core/lane_routing';
import { laneSettings } from '../../../../modules/lanes/core/lane_settings';
import { svgPick } from '../../../../modules/svg/pick';
import { behaviorSnapping, behaviorSnapsNot } from '../../../../modules/behavior/snapping';
import { uiChipSnapping } from '../../../../modules/lanes/studio/snapping';
import { uiStudioStatus } from '../../../../modules/lanes/studio/status';
import { uiToolStudioModes, modesThatFit } from '../../../../modules/lanes/studio/row_modes';
import { forgetCopiedTags, sharedTools } from '../../../../modules/lanes/studio/shared';
import { laneStudio, studioModeIds, type StudioTool } from '../../../../modules/lanes/studio/studio';
import { toolIcons } from '../../../../modules/lanes/studio/tool_icons';

const strings = loadYaml(fs.readFileSync('data/lanes.yaml', 'utf8')) as any;
const core = (loadYaml(fs.readFileSync('data/core.yaml', 'utf8')) as any).en;
const nextFrame = () => new Promise(resolve => { requestAnimationFrame(() => resolve(null)); });

describe('Lane Studio\'s modes', () => {
    let context: iD.Context;
    let container: d3.Selection<HTMLDivElement>;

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
        container.append('div').attr('class', 'top-toolbar-wrap').append('div').attr('class', 'top-toolbar').append('div').attr('class', 'bar');
        container.append('div').attr('class', 'main-content');
        container.append('div').attr('class', 'main-map').call(context.map() as any);
        laneStudioModes(context);
        context.enter(iD.modeBrowse(context) as any);
        await iD.localizer.ensureLoaded();
        await nextFrame();
    });

    afterEach(() => {
        behaviorSnapping(true);
        forgetCopiedTags();
        laneStudio(context).setMode('select');
        // (the page's keys go too: they would take Shift and a letter from the specs after this one)
        d3_select(document).on('keydown.capture.lanes-studio', null).on('keydown.bubble.lanes-studio', null);
        container.remove();
    });

    const press = (key: string, more: KeyboardEventInit = {}) => {
        const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...more });
        document.body.dispatchEvent(event);
        return event;
    };

    /** a road with a corner, a building and a point, to select */
    const some = () => context.history().merge([
        new iD.osmNode({ id: 'n1', loc: [0, 0] }), new iD.osmNode({ id: 'n2', loc: [0.001, 0] }), new iD.osmNode({ id: 'n3', loc: [0.001, 0.001] }),
        new iD.osmNode({ id: 'n4', loc: [0.0002, 0.0002], tags: { shop: 'bakery' } }),
        new iD.osmWay({ id: 'w1', nodes: ['n1', 'n2', 'n3'], tags: { highway: 'residential' } }),
        new iD.osmWay({ id: 'w2', nodes: ['n1', 'n2', 'n3', 'n1'], tags: { building: 'yes' } })
    ]);

    it('uses no Shift but for three keys, and takes none of iD\'s but the letters it shares', () => {
        const read = (path: string) => path.split('.').reduce((at, part) => at?.[part], core);
        const iDs = idKeyStrings.map(name => ({ name, key: read(name) }));
        // (each string exists in iD, so that one renamed by an update is noticed)
        expect(iDs.filter(({ key }) => typeof key !== 'string').map(({ name }) => name)).toEqual([]);
        const ours = [...studioKeys(context)];
        expect(ours.length).toBeGreaterThan(20);
        // (⌘⇧V pastes tags alone as in JOSM, ⇧J goes back where J goes on, and ⇧F10 is Windows' own for the menu)
        expect(ours.filter(([, key]) => /⇧/.test(key)).map(([id]) => id)).toEqual(['paste_tags', 'previous_junction', 'menu']);
        // an info panel's letter goes with ⌘⇧
        const theirs = iDs.filter(({ name }) => !/^info_panels\..+\./.test(name));
        const both = ours.filter(([, key]) => theirs.some(other => other.key === key));
        expect(both.every(([, key]) => theirs.filter(other => other.key === key).every(({ name }) => /^operations\./.test(name)))).toBe(true);
        expect(new Set(ours.map(([, key]) => key)).size).toBe(ours.length);
        expect(core.map_data.highlight_edits.key).toBe('G');
        expect(strings.en.settings.key).toBe(core.preferences.key);
        // K is for snapping
        expect(strings.en.key.key).toBe('⌥K');
    });

    it('gives a key that clashes with one of iD\'s, in another language, Alt as well', () => {
        expect(freeKey('⇧P', new Set(['⇧P']))).toBe('⌥⇧P');
        expect(freeKey('⇧S', new Set(['⇧P']))).toBe('⇧S');
    });

    it('turns a mode on with its key, and back off with the same key or Esc', () => {
        const studio = laneStudio(context);
        for (const id of Object.keys(modeKeys).filter(mode => mode !== 'draw')) {
            const key = studioKeys(context).get(`mode.${id}`)!;
            expect(press(key.toLowerCase()).defaultPrevented, id).toBe(true);
            expect(studio.mode(), id).toBe(id);
            press('Escape');
            expect(studio.mode(), id).toBe('select');
        }
        press('4');
        press('4');
        expect(studio.mode()).toBe('select');
        // a letter of iD's that we don't share is iD's
        expect(press('s').defaultPrevented).toBe(false);
    });

    describe('where the map can be edited', () => {
        beforeEach(() => {
            vi.spyOn(context, 'editable').mockReturnValue(true);
            some();
        });
        const on = () => sharedTools(context).filter(tool => !tool.setting && tool.active?.()).map(tool => tool.id);

        it('draws with one key from any mode, and shows which tool is on', () => {
            const studio = laneStudio(context);
            press('2');
            expect([studio.mode(), context.mode()!.id, on()]).toEqual(['select', 'add-line', ['line']]);
            press('3');
            expect([studio.mode(), context.mode()!.id, on()]).toEqual(['select', 'add-area', ['area']]);
            studio.setMode('speed');
            press('1');
            expect([studio.mode(), context.mode()!.id, on()]).toEqual(['speed', 'add-point', ['point']]);
            press('1');
            expect([studio.mode(), context.mode()!.id, on()]).toEqual(['speed', 'browse', []]);
        });

        it('starts Draw with a line, and another with the same key', () => {
            const studio = laneStudio(context);
            press('a');
            expect([studio.mode(), on()]).toEqual(['draw', ['line']]);
            press('3');
            expect([studio.mode(), on()]).toEqual(['draw', ['area']]);
            press('a');
            expect([studio.mode(), on()]).toEqual(['draw', ['line']]);
            press('a');
            expect([studio.mode(), context.mode()!.id]).toEqual(['select', 'browse']);
        });

        it('takes a digit, and no letter, in the empty search iD opens after something is drawn', () => {
            const input = document.body.appendChild(document.createElement('input'));
            input.className = 'preset-search-input';
            const type = (key: string) => input.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
            type('a');
            expect(laneStudio(context).mode()).toBe('select');
            type('2');
            expect(on()).toEqual(['line']);
            context.enter(iD.modeBrowse(context) as any);
            input.value = 'route ';
            type('2');
            expect(on()).toEqual([]);
            input.remove();
        });

        it('leaves a shared letter to iD where its operation fits what is selected, and starts the tool otherwise', () => {
            const tool = (letter: string, ids: string[]) => {
                context.enter((ids.length ? iD.modeSelect(context, ids) : iD.modeBrowse(context)) as any);
                // (iD's own operations aren't to run)
                document.body.addEventListener('keydown', event => event.stopPropagation(), { once: true });
                press(letter);
                const shape = shaping(context)?.tool ?? null;
                context.enter(iD.modeBrowse(context) as any);
                return shape;
            };
            for (const [letter, id] of Object.entries({ x: 'split_here', e: 'extrude', o: 'circle', q: 'building', c: 'curve', m: 'measure' })) expect(tool(letter, []), letter).toBe(id);
            expect(tool('x', ['w1'])).toBe('split_here');
            expect(tool('x', ['n2'])).toBeNull();
            expect(tool('e', ['n4'])).toBe('extrude');
            expect(tool('q', ['w2'])).toBeNull();
            expect(tool('o', ['w2'])).toBeNull();
            expect(tool('m', ['w1'])).toBeNull();
            expect(tool('c', ['w1'])).toBe('curve');
            expect(tool('f', ['w1'])).toBe('improve_way');
        });

        it('leaves a line being drawn alone', () => {
            press('2');
            context.enter(iD.modeDrawLine(context, 'w1', context.graph(), 'line') as any);
            for (const key of ['1', '4', 'a', 'f', 'j', 'x']) press(key);
            expect(context.mode()!.id).toBe('draw-line');
            expect(laneStudio(context).mode()).toBe('select');
            context.enter(iD.modeBrowse(context) as any);
        });
    });

    it('copies a feature\'s tags with ⌘C, which iD still has', () => {
        some();
        const ctrl = { ctrlKey: true };
        context.enter(iD.modeSelect(context, ['w1']) as any);
        press('c', ctrl);
        context.enter(iD.modeSelect(context, ['n4']) as any);
        press('v', { ...ctrl, shiftKey: true });
        expect(context.entity('n4').tags).toEqual({ shop: 'bakery', highway: 'residential' });
    });

    it('leaves keys alone while text is typed', () => {
        const input = document.body.appendChild(document.createElement('input'));
        input.dispatchEvent(new KeyboardEvent('keydown', { key: '4', bubbles: true }));
        expect(laneStudio(context).mode()).toBe('select');
        input.remove();
    });

    it('lets go of a mode\'s tool with Esc, and keeps the mode', () => {
        const studio = laneStudio(context);
        studio.setMode('access');
        studio.press(studio.tools().find(tool => tool.id === 'access_no_lorries')!);
        expect(studio.tools().find(tool => tool.active?.())?.id).toBe('access_no_lorries');
        expect(context.mode()!.id).toBe('lanes-apply');
        press('Escape');
        expect(studio.tools().some(tool => tool.active?.())).toBe(false);
        expect(studio.mode()).toBe('access');
        expect(context.mode()!.id).toBe('browse');
    });

    it('shows when another kind of traffic is being put on roads, with a button that starts and stops it', async () => {
        const studio = laneStudio(context);
        studio.setMode('access');
        const body = container.append('div');
        const panel = studio.current().panel!;
        panel.render(body);
        const button = () => body.select('.lanes-pick-start');
        const own = () => studio.tools().find(tool => tool.id === 'access-own')!;
        expect(button().text()).toBe('Add “Bicycles: no” to roads');
        expect(own().active!()).toBe(false);

        button().dispatch('click');
        await nextFrame();
        await nextFrame();
        expect(applying(context)?.id).toBe('access-own');
        expect(button().text()).toBe('Stop adding “Bicycles: no”');
        expect(button().attr('aria-pressed')).toBe('true');
        expect(body.select('.lanes-pick-adding .lanes-pick-summary').text()).toBe('Adding to roads');
        expect(body.select('.lanes-panel-tool').text()).toBe('Bicycles: no');
        // the map's colours are for them, so that each click shows
        expect(laneRouting(context).profile()).toBe('bicycle');

        // what a click does, and what it says it did
        const road = new iD.osmWay({ id: 'w1', nodes: [], tags: { highway: 'residential', name: 'High Street' } });
        const click = (way: any) => {
            const graph = new iD.coreGraph([way]);
            const done = applying(context)!.apply({ way, lane: null, laneOnly: false, side: 'left', loc: [0, 0], graph } as any) as any;
            return { way: done.action(graph).entity('w1'), say: done.say };
        };
        const put = click(road);
        expect(put.way.tags.bicycle).toBe('no');
        expect(put.say).toBe('High Street: bicycle=no');
        const taken = click(put.way);
        expect(taken.way.tags.bicycle).toBeUndefined();
        expect(taken.say).toBe('High Street: bicycle=no taken off');

        button().dispatch('click');
        await nextFrame();
        await nextFrame();
        expect(applying(context)).toBeNull();
        expect(body.selectAll('.lanes-pick-adding').size()).toBe(0);
        studio.press(own());
        expect(own().active!()).toBe(true);
        laneRouting(context).setProfile('car');
        panel.remove?.();
    });

    it('lets a mode take only what it works on, and lets go of the rest as it starts', () => {
        const studio = laneStudio(context);
        const road = new iD.osmWay({ id: 'w1', nodes: ['n1', 'n2'], tags: { highway: 'residential' } });
        const ends = [new iD.osmNode({ id: 'n1', loc: [0, 0] }), new iD.osmNode({ id: 'n2', loc: [0.001, 0], tags: { highway: 'bus_stop' } })];
        context.perform((graph: any) => [...ends, road].reduce((g, entity) => g.replace(entity), graph), 'a road');
        const takes = (id: string) => {
            studio.setMode(id as any);
            const now = pressableNow(context);
            return now ? [road, ...ends].filter(entity => now.takes(entity as any)).map(entity => entity.id) : null;
        };
        expect(takes('select')).toBeNull();
        expect(takes('speed')).toEqual(['w1']);
        expect(takes('lanes')).toEqual(['w1']);
        expect(takes('transit')).toEqual(['n2']);
        // (its junctions are lit up only over the engine's lanes, which aren't drawn here)
        expect(takes('connect')).toBeNull();

        uiPressable(context);
        studio.setMode('select');
        context.enter(iD.modeSelect(context, ['w1']) as any);
        studio.setMode('access');
        expect(context.selectedIDs()).toEqual(['w1']);
        studio.setMode('transit');
        expect(context.selectedIDs()).toEqual([]);
        svgPick.only(null);
    });

    it('draws the lines as Transit starts, and puts the map back as it ends', () => {
        const studio = laneStudio(context);
        const lines = () => laneSettings(context).showTransitLines();
        expect(lines()).toBe(false);
        studio.setMode('transit');
        expect(lines()).toBe(true);
        expect(studio.tools().find(tool => tool.id === 'show_lines')!.active!()).toBe(true);
        studio.setMode('select');
        expect(lines()).toBe(false);
    });

    it('names and explains every tool of every mode', () => {
        const studio = laneStudio(context);
        const missing: string[] = [];
        const check = (mode: string, tool: StudioTool) => {
            for (const text of [tool.label, tool.tip, tool.heading, tool.disabled?.() ?? undefined]) {
                if (text !== undefined && (!text || /Missing/.test(text))) missing.push(`${mode} ${tool.id}: ${text}`);
            }
            tool.items?.().forEach(item => check(mode, item));
        };
        for (const id of studioModeIds) {
            studio.setMode(id);
            studio.tools().forEach(tool => check(id, tool));
            // no two tools of a mode have one id: the row and the keys find them by it
            const ids = studio.tools().map(tool => tool.id);
            expect(new Set(ids).size, id).toBe(ids.length);
        }
        sharedTools(context).forEach(tool => check('shared', tool));
        // each has a picture of its own, and one name on the strip and the bar
        expect(sharedTools(context).filter(tool => !toolIcons[tool.id]).map(tool => tool.id)).toEqual([]);
        expect(new Set(sharedTools(context).map(tool => toolIcons[tool.id])).size).toBe(sharedTools(context).length);
        expect(new Set(sharedTools(context).map(tool => tool.id)).size).toBe(sharedTools(context).length);
        expect(missing).toEqual([]);
    });

    it('keeps the value picked while a shape tool is used, and hands back to it', () => {
        const studio = laneStudio(context);
        studio.setMode('speed');
        const limits = studio.tools().filter(tool => tool.active && !tool.items);
        studio.press(limits[1]);
        const pick = applying(context);
        expect(pick?.id).toBe('speed');
        useShapeTool(context, 'split_here', splitGesture);
        expect(shaping(context)?.tool).toBe('split_here');
        expect(applying(context)).toBe(pick);
        // another limit picked meanwhile is the one the stretch takes
        studio.press(limits[2]);
        expect(shaping(context)?.tool).toBe('split_here');
        expect(applying(context)).not.toBeNull();
        press('Escape');
        expect(context.mode()!.id).toBe('lanes-apply');
        expect(applying(context)?.id).toBe('speed');
        expect(studio.mode()).toBe('speed');
    });

    it('draws a building with two clicks as one undo step, and selects it', () => {
        useShapeTool(context, 'building', buildingGesture);
        const { gesture } = shaping(context)!;
        const at = (loc: [number, number]) => ({ loc, px: [0, 0] as [number, number], shift: false, alt: false, ctrl: false });
        gesture.click!(at([0, 0]));
        gesture.move!(at([0.0002, 0.0001]));
        expect(gesture.sketch().length).toBeGreaterThan(1);
        gesture.click!(at([0.0002, 0.0001]));
        const made = context.selectedIDs();
        expect(context.mode()!.id).toBe('select');
        expect(context.entity(made[0]).tags).toEqual({ building: 'yes' });
        context.undo();
        expect(context.history().hasChanges()).toBe(false);
    });

    it('joins a building\'s corner to the building it was put on, but not with snapping off, nor to a road', () => {
        const draw = (way: { building?: string; highway?: string }, free = false) => {
            context.history().merge([
                new iD.osmNode({ id: 'n1', loc: [0, 0] }), new iD.osmNode({ id: 'n2', loc: [-0.0002, 0] }), new iD.osmNode({ id: 'n3', loc: [-0.0002, -0.0002] }),
                new iD.osmWay({ id: 'w1', version: way.highway ? 2 : 1, nodes: ['n1', 'n2', 'n3', 'n1'], tags: way })
            ] as any);
            useShapeTool(context, 'building', buildingGesture);
            const { gesture } = shaping(context)!;
            const at = (loc: [number, number], more = {}) => ({ loc, px: [0, 0] as [number, number], shift: false, alt: false, ctrl: false, free, ...more });
            gesture.click!(at([0, 0], { node: 'n1' }));
            gesture.click!(at([0.0002, 0.0001]));
            const nodes = (context.entity(context.selectedIDs()[0]) as any).nodes as string[];
            context.undo();
            return nodes.includes('n1');
        };
        expect(draw({ building: 'yes' })).toBe(true);
        expect(draw({ building: 'yes' }, true)).toBe(false);
        context.perform(iD.actionChangeTags('w1', { highway: 'service' }));
        expect(draw({ building: 'yes' })).toBe(false);
    });

    it('turns snapping off and on with K, the magnet or the footer, which all say which it is', async () => {
        uiToolStudioModes(context).render(container.select('.bar') as any);
        const chip = container.append('ul').append('li').call(uiChipSnapping(context) as any).select<HTMLButtonElement>('button');
        const magnet = container.select<HTMLButtonElement>('.lanes-tool-strip [data-tool=snapping]');
        const says = async () => {
            await nextFrame();
            return [behaviorSnapping(), chip.text(), magnet.attr('aria-pressed')];
        };
        expect(await says()).toEqual([true, 'Snapping on', 'true']);
        // (it is a setting, so the footer doesn't say it is the tool in use)
        expect(container.append('ul').append('li').call(uiStudioStatus(context) as any).text()).toBe('Select');
        press('k', { code: 'KeyK', keyCode: 75 } as KeyboardEventInit);
        expect(await says()).toEqual([false, 'Snapping off', 'false']);
        // (Alt is the other way while it is held)
        expect([behaviorSnapsNot({ altKey: false }), behaviorSnapsNot({ altKey: true })]).toEqual([true, false]);
        magnet.node()!.click();
        expect(await says()).toEqual([true, 'Snapping on', 'true']);
        expect([behaviorSnapsNot({ altKey: false }), behaviorSnapsNot({ altKey: true })]).toEqual([false, true]);
        chip.node()!.click();
        expect(await says()).toEqual([false, 'Snapping off', 'false']);
    });

    it('greys a shared tool that doesn\'t fit what is selected, saying why', () => {
        context.history().merge([
            new iD.osmNode({ id: 'n1', loc: [0, 0] }), new iD.osmNode({ id: 'n2', loc: [0.001, 0] }), new iD.osmNode({ id: 'n3', loc: [0.002, 0] }),
            new iD.osmWay({ id: 'w1', nodes: ['n1', 'n2', 'n3'], tags: { highway: 'residential' } })
        ]);
        const why = (id: string) => sharedTools(context).find(tool => tool.id === id)!.disabled!();
        expect(why('op-circularize')).toBe('Select a feature first');
        expect(why('paste_tags')).toBe('Select a feature first');
        context.enter(iD.modeSelect(context, ['w1']) as any);
        expect(why('op-merge')).toBe('Not for what is selected');
        expect(why('copy_tags')).toBeNull();
    });

    it('has the drawing tools beside the map in every mode, and a bar with only the tools that work on what is selected', async () => {
        const studio = laneStudio(context);
        const settled = async () => {
            await nextFrame();
            await nextFrame();
            await new Promise(resolve => { setTimeout(resolve, 20); });
        };
        uiToolStudioModes(context).render(container.select('.bar') as any);
        await settled();
        const ids = (where: string) => container.selectAll<HTMLButtonElement, unknown>(`${where} button`).nodes().map(node => node.dataset.tool);
        expect(ids('.lanes-tool-strip')).toHaveLength(19);
        expect(ids('.lanes-tool-strip')).toEqual(expect.arrayContaining(['point', 'building', 'measure', 'improve_way', 'split_here']));
        expect(container.select('.lanes-tool-strip [data-tool=point]').attr('aria-label')).toBe('Point');
        expect(container.select('.lanes-selection-bar').classed('shown')).toBe(false);

        context.history().merge([
            new iD.osmNode({ id: 'n1', loc: [0, 0] }), new iD.osmNode({ id: 'n2', loc: [0.001, 0] }), new iD.osmNode({ id: 'n3', loc: [0.002, 0] }),
            new iD.osmWay({ id: 'w1', nodes: ['n1', 'n2', 'n3'], tags: { highway: 'residential' } })
        ]);
        context.enter(iD.modeSelect(context, ['w1']) as any);
        await settled();
        expect(container.select('.lanes-selection-bar').classed('shown')).toBe(true);
        expect(ids('.lanes-selection-bar')).toContain('copy_tags');
        expect(ids('.lanes-selection-bar')).not.toContain('op-merge');
        expect(ids('.lanes-selection-bar')).not.toContain('paste_tags');
        container.select<HTMLButtonElement>('.lanes-selection-bar [data-tool=copy_tags]').node()!.click();
        await settled();
        expect(ids('.lanes-selection-bar')).toContain('paste_tags');

        // the same strip with a mode on, whose row leaves out what the strip has
        studio.setMode('lanes');
        await settled();
        expect(ids('.lanes-tool-strip')).toHaveLength(19);
        expect(ids('.lanes-tool-row')).toContain('paint');
        expect(ids('.lanes-tool-row')).not.toContain('improve_way');
        expect(container.select('.lanes-selection-bar').classed('shown')).toBe(true);
        studio.setMode('connect');
        await settled();
        expect(container.select('.lanes-selection-bar').classed('shown')).toBe(false);
        studio.setMode('select');
        context.enter(iD.modeBrowse(context) as any);
        await settled();
        expect(container.select('.lanes-selection-bar').classed('shown')).toBe(false);
    });

    it('draws the modes in the top bar, the second row with a mode on, and its drop-downs', async () => {
        const studio = laneStudio(context);
        uiToolStudioModes(context).render(container.select('.bar') as any);
        expect(container.selectAll('.lanes-mode-label').nodes().map((n: any) => n.textContent).slice(0, 13))
            .toEqual(studioModeIds.map(id => strings.en.studio.modes[id]));
        expect(container.select('.lanes-tool-row').classed('shown')).toBe(false);
        container.select<HTMLButtonElement>('.lanes-mode-roadside').node()!.click();
        expect(studio.mode()).toBe('roadside');
        expect(container.select('.lanes-mode-roadside').attr('aria-pressed')).toBe('true');
        expect(container.select('.lanes-tool-row').classed('shown')).toBe(true);
        const parking = container.select<HTMLButtonElement>('.lanes-tool[data-tool=parking]').node()!;
        expect(parking.textContent).toBe('Parking ▾');
        parking.click();
        const items = container.selectAll<HTMLButtonElement, unknown>('.lanes-tool-menu button').nodes();
        expect(items.map(item => item.textContent)).toEqual(['Parallel', 'Diagonal', 'Perpendicular', 'On the kerb', expect.stringContaining('Row of spaces')]);
        items[0].click();
        await nextFrame();
        expect(container.select('.lanes-tool-menu').empty()).toBe(true);
        expect(container.select('.lanes-tool[data-tool=parking]').classed('active')).toBe(true);
        studio.setMode('select');
        expect(container.select('.lanes-tool-row').classed('shown')).toBe(false);
    });

    it('folds the modes there is no room for into More', () => {
        expect(modesThatFit(800)).toBe(13);
        expect(modesThatFit(715)).toBe(13);
        expect(modesThatFit(714)).toBe(11);
        expect(modesThatFit(300)).toBe(4);
        expect(modesThatFit(0)).toBe(1);
    });
});
