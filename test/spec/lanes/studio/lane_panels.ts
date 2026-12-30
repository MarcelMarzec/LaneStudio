import fs from 'node:fs';
import { load as loadYaml } from 'js-yaml';
import { select as d3_select } from 'd3-selection';

import { laneTools } from '../../../../modules/lanes/core/lane_tools';
import { paintFields } from '../../../../modules/lanes/studio/paint_panel';
import { widthFields } from '../../../../modules/lanes/studio/width_panel';

const tags = { 'highway': 'primary', 'oneway': 'yes', 'lanes': '3', 'width:lanes': '3|3|3' };

describe('the Lanes mode\'s panels', () => {
    let context: iD.Context;
    let body: d3.Selection<any>;

    beforeAll(async () => {
        const cache: any = iD.fileFetcher.cache();
        cache.locales_index_lanes = { en: { rtl: false, pct: 1 } };
        cache.locale_lanes_en = loadYaml(fs.readFileSync('data/lanes.yaml', 'utf8'));
        iD.localizer.addLocaleDir('lanes', 'locales/lanes');
        await iD.localizer.ensureLoaded();
    });

    beforeEach(async () => {
        context = iD.coreContext().assetPath('../dist/').init();
        const container = d3_select(document.body.appendChild(document.createElement('div')));
        (context as any).container(container);
        container.append('div').attr('class', 'main-map').call(context.map() as any);
        body = container.append('div').attr('class', 'sidebar');
        await iD.localizer.ensureLoaded();
        const nodes = [[0, 0], [0.001, 0]].map((loc, i) => new iD.osmNode({ id: `n${i + 1}`, loc } as any));
        const way = new iD.osmWay({ id: 'w1', nodes: ['n1', 'n2'], tags } as any);
        context.perform(...[...nodes, way].map(entity => iD.actionAddEntity(entity)) as [any], 'road');
    });

    afterEach(() => {
        context.container().remove();
    });

    const text = () => body.node().textContent as string;
    const road = () => (context.entity('w1') as any).tags as Tags;

    describe('Paint', () => {
        const draw = () => {
            body.selectAll('*').remove();
            paintFields(context, body);
        };
        const click = (id: string) => {
            (body.select(`.lanes-paint-pick-${id}`).node() as HTMLElement).click();
            draw();
        };
        const active = () => [...body.node().querySelectorAll('.lanes-paint-pick.active')].map(node => [...node.classList].find((name: string) => /^lanes-paint-pick-/.test(name))!.slice(17));

        it('picks a lane type, several arrows or a line, one of them at a time, and says what a click does', () => {
            draw();
            expect(active()).toEqual(['bus']);
            expect(text()).toContain('Click a lane to change it to: Bus lane.');
            click('through');
            click('right');
            expect(laneTools(context).paint()).toEqual({ key: 'turn:lanes', value: 'through;right' });
            expect(active()).toEqual(['through', 'right']);
            click('through');
            click('right');
            expect(active()).toEqual(['none']);
            click('one_side');
            expect(laneTools(context).paint()).toEqual({ key: 'line', value: 'one_side' });
            expect(active()).toEqual(['one_side']);
            expect(text()).not.toMatch(/missing/i);
        });

        it('offers the rare arrows once asked for, and takes a typed value', () => {
            draw();
            expect(body.select('.lanes-paint-pick-slide_left').empty()).toBe(true);
            (body.select('.lanes-paint-more').node() as HTMLElement).click();
            draw();
            expect(body.select('.lanes-paint-pick-slide_left').empty()).toBe(false);
            const input = body.select('#lane-field-paint-surface').node() as HTMLInputElement;
            input.value = 'asphalt';
            input.dispatchEvent(new Event('change'));
            draw();
            expect(laneTools(context).paint()).toEqual({ key: 'surface:lanes', value: 'asphalt' });
            expect(active()).toEqual([]);
            expect(text()).toContain('Click a lane to give it surface: asphalt.');
        });
    });

    describe('Width', () => {
        const draw = () => {
            body.selectAll('*').remove();
            widthFields(context, body, draw);
        };
        const type = (id: string, value: string) => {
            const input = body.select(`#lane-field-${id}`).node() as HTMLInputElement;
            input.value = value;
            input.dispatchEvent(new Event('change'));
            draw();
        };

        it('gives a road one width, or one at each end', () => {
            context.enter({ id: 'select', selectedIDs: () => ['w1'], enter() {}, exit() {} } as any);
            draw();
            type('width-road-all', '10');
            expect(road().width).toBe('10');
            (body.select('.lane-choice-ends').node() as HTMLElement).click();
            expect(road()).toEqual({ ...tags, width: '10' });
            type('width-lane-2-start', '0');
            type('width-road-end', '12');
            expect(road()).toEqual({ ...tags, 'width': '10', 'width:lanes:start': '||0', 'width:end': '12' });
            expect(text()).not.toMatch(/missing/i);
            (body.select('.lane-choice-same').node() as HTMLElement).click();
            expect(road()).toEqual({ ...tags, width: '10' });
        });
    });
});
