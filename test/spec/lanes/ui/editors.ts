import fs from 'node:fs';
import { load as loadYaml } from 'js-yaml';
import { select as d3_select } from 'd3-selection';

import { conditionalEditor } from '../../../../modules/lanes/ui/conditional_editor';
import { conditionalValues } from '../../../../modules/lanes/ui/conditional_values';
import { ownConditionalKeys } from '../../../../modules/lanes/ui/hours_field';
import { hoursEditor } from '../../../../modules/lanes/ui/hours_editor';
import { signBuilder } from '../../../../modules/lanes/ui/sign_builder';

/* The editors for hours, conditions and direction signs, worked by hand: what is shown, and the tag each control writes */
describe('the hours, conditions and sign editors', () => {
    let context: iD.Context;
    let box: d3.Selection<HTMLDivElement>;
    let written: string[];
    let n = 0;
    const all = (css: string) => [...box.node()!.querySelectorAll<HTMLElement>(css)];
    const press = (css: string, at = 0) => all(css)[at].dispatchEvent(new MouseEvent('click', { bubbles: true }));
    const button = (text: string) => all('button').find(b => b.textContent?.trim() === text)!;
    const type = (element: HTMLElement, value: string) => {
        (element as HTMLInputElement).value = value;
        element.dispatchEvent(new Event('change', { bubbles: true }));
    };
    const key = (element: HTMLElement, name: string) => element.dispatchEvent(new KeyboardEvent('keydown', { key: name, bubbles: true }));
    const last = () => written[written.length - 1];

    beforeAll(async () => {
        const cache: any = iD.fileFetcher.cache();
        cache.locales_index_lanes = { en: { rtl: false, pct: 1 } };
        cache.locale_lanes_en = loadYaml(fs.readFileSync('data/lanes.yaml', 'utf8'));
        iD.localizer.addLocaleDir('lanes', 'locales/lanes');
        await iD.localizer.ensureLoaded();
    });
    beforeEach(() => {
        context = iD.coreContext().assetPath('../dist/').init();
        box = d3_select(document.body.appendChild(document.createElement('div')));
        written = [];
        n += 1;
    });
    afterEach(() => box.remove());

    const hours = (value: string) => hoursEditor(context, box as any, { id: `h${n}`, value, onChange: v => written.push(v) });
    const rules = (value: string, conditionalKey = 'motor_vehicle:conditional') => conditionalEditor(context, box as any, {
        id: `c${n}`, key: conditionalKey, value, values: conditionalValues(conditionalKey), base: 'motor_vehicle=no', onChange: v => written.push(v)
    });

    it('shows a week as a row for each day, and moves a bar with the arrow keys', () => {
        hours('Mo-Fr 08:00-18:00; PH off');
        expect(all('.lanes-hours-row').map(r => r.dataset.row)).toEqual(['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su', 'PH', 'SH']);
        expect(all('.lanes-hours-row[data-row="Mo"] .lanes-hours-bar')).toHaveLength(1);
        expect(all('.lanes-hours-row[data-row="Sa"] .lanes-hours-bar')).toHaveLength(0);
        key(all('.lanes-hours-row[data-row="Mo"] .lanes-hours-bar')[0], 'ArrowRight');
        // (the days that share the hours move together)
        expect(last()).toMatch(/^Mo-Fr 08:\d\d-18:\d\d; PH off$/);
        expect(last()).not.toBe('Mo-Fr 08:00-18:00; PH off');
    });

    it('says where hours can\'t be read, and offers them as the wiki writes them', () => {
        hours('0800-1800');
        expect(all('.lanes-hours-error')).toHaveLength(1);
        press('.lanes-suggestion button');
        expect(last()).toBe('08:00-18:00');
        type(all('.lanes-hours-text')[0], 'Mo-Fr 09:00-17:00');
        expect(last()).toBe('Mo-Fr 09:00-17:00');
        expect(all('.lanes-hours-error')).toHaveLength(0);
    });

    it('shows a rule for each value at times, moves them with the arrow keys and takes them away', () => {
        rules('no @ (Mo-Fr 07:00-10:00); delivery @ (weight<7.5 AND 18:00-20:00)');
        expect(all('.lanes-rule')).toHaveLength(2);
        expect(all('.lanes-condition').map(c => c.lastElementChild!.textContent)).toEqual(['Mo-Fr 07:00-10:00', 'weight<7.5', '18:00-20:00']);
        expect(all('.lanes-conditional-base')[0].textContent).toContain('motor_vehicle=no');
        key(all('.lanes-rule-move')[1], 'ArrowUp');
        expect(last()).toBe('delivery @ (weight<7.5 AND 18:00-20:00); no @ (Mo-Fr 07:00-10:00)');
        press('.lanes-rule .lanes-hours-bin');
        expect(last()).toBe('no @ (Mo-Fr 07:00-10:00)');
    });

    it('writes a new rule only once it has a value, and a condition\'s own editor changes it', () => {
        rules('');
        press('.lanes-rule-add');
        expect(written).toEqual([]);
        expect(all('.lanes-rule.unfinished')).toHaveLength(1);
        type(all('.lanes-rule-value')[0], 'no');
        expect(last()).toBe('no @ (Mo-Fr 07:00-10:00)');
        button('vehicle').click();
        expect(last()).toBe('no @ (Mo-Fr 07:00-10:00 AND weight>7.5)');
        type(all('.lanes-condition-amount')[0], '3.5');
        expect(last()).toBe('no @ (Mo-Fr 07:00-10:00 AND weight>3.5)');
        press('.lanes-condition-remove');
        expect(last()).toBe('no @ (Mo-Fr 07:00-10:00)');
    });

    it('leaves the keys other fields have out of At times or in conditions', () => {
        expect(ownConditionalKeys({
            'maxheight:conditional': 'none @ wet', 'maxspeed:conditional': '20 @ wet', 'motor_vehicle:conditional': 'no @ wet',
            'parking:left:restriction:conditional': 'x', 'access:lanes:conditional': 'x', 'fee:conditional': 'no @ (stay<1 hour)', maxheight: '4'
        })).toEqual(['maxheight:conditional', 'fee:conditional']);
    });

    describe('the sign builder', () => {
        // (a road of its own for each test: which of a road's signs is looked at is remembered)
        const id = () => `w10${n}` as any;
        const tags = () => context.entity(id()).tags;
        const cells = (css: string) => all(css) as HTMLInputElement[];
        const build = (roadTags: Tags, options = {}) => {
            context.history().merge([
                new iD.osmNode({ id: 'n1', loc: [-0.02, 52.97] }), new iD.osmNode({ id: 'n2', loc: [-0.01, 52.97] }), new iD.osmNode({ id: 'n3', loc: [-0.02, 52.98] }),
                new iD.osmNode({ id: 'n4', loc: [-0.03, 52.97] }),
                new iD.osmWay({ id: id(), nodes: ['n1', 'n2'], tags: { highway: 'primary', ...roadTags } }),
                new iD.osmWay({ id: 'w2', nodes: ['n3', 'n1'], tags: { highway: 'residential', name: 'High Street' } }),
                new iD.osmWay({ id: 'w3', nodes: ['n4', 'n1'], tags: { highway: 'primary', name: 'Boston Road' } })
            ] as any);
            signBuilder(context, box as any, id(), options);
        };

        it('draws the sign from the tags, in the country\'s colours', () => {
            build({ oneway: 'yes', destination: 'Boston;Spilsby;Pilgrim', 'destination:ref': 'A16', 'destination:symbol': ';;hospital' });
            expect(all('.lanes-sign')).toHaveLength(1);
            expect(all('.lanes-sign')[0].getAttribute('aria-label')).toBe('Sign: A16 Boston, Spilsby, Pilgrim hospital');
            // (the same picture as on the map: the number under the furthest place, and in Britain a road that isn't a primary route has a white sign)
            expect(all('.lanes-sign text').map(text => text.textContent)).toEqual(['Boston', 'A16', 'Spilsby', 'Pilgrim']);
            expect(all('.lanes-sign path')[1].getAttribute('fill')).toBe('#ffffff');
        });

        it('writes a one-way road\'s sign plainly, and a two-way road\'s with its direction', () => {
            build({ oneway: 'yes' });
            type(cells('[data-cell="0|"]')[0], 'Boston; Spilsby');
            expect(tags().destination).toBe('Boston;Spilsby');
            type(cells('[data-cell="1|symbol"]')[0], 'hospital; parking');
            expect(tags()['destination:symbol']).toBe(';hospital,parking');
            key(all('[data-cell="1|move"]')[0], 'ArrowUp');
            expect(tags()).toMatchObject({ destination: 'Spilsby;Boston', 'destination:symbol': 'hospital,parking;' });
            press('.lanes-sign-row .lanes-hours-bin');
            expect(tags()).toEqual({ highway: 'primary', oneway: 'yes', destination: 'Boston' });
        });

        it('writes each way of a two-way road, for one kind of traffic too', () => {
            build({});
            type(cells('[data-cell="list|ref"]')[0], 'A16');
            press('.lane-choice-backward');
            type(cells('[data-cell="0|"]')[0], 'Lincoln');
            // (typed as its value or its name)
            type(all('.lanes-sign-who input')[0], 'hgv');
            type(cells('[data-cell="0|"]')[0], 'Docks');
            expect(tags()).toEqual({ highway: 'primary', 'destination:ref:forward': 'A16', 'destination:backward': 'Lincoln', 'destination:hgv:backward': 'Docks' });
        });

        it('signs a road number one way along its road', () => {
            build({ oneway: 'yes', destination: 'Leicester', 'destination:ref': 'A46;(A17)' });
            const ways = () => all('.lanes-sign-ways input') as HTMLInputElement[];
            // (not the road it only leads to, in brackets)
            expect(ways()).toHaveLength(1);
            // (typed as it is written on the sign, or as its name)
            type(ways()[0], 's');
            expect(tags()['destination:ref']).toBe('A46(S);(A17)');
            expect(ways()[0].value).toBe('S · South');
            type(ways()[0], 'anticlockwise');
            expect(tags()['destination:ref']).toBe('A46(ACW);(A17)');
            type(ways()[0], 'No direction');
            expect(tags()['destination:ref']).toBe('A46;(A17)');
        });

        it('writes the sign over a lane in its place among the lanes', () => {
            build({ oneway: 'yes', lanes: '3' }, { lanes: true });
            press('.lane-choice-1');
            expect(all('.lanes-sign-lane')).toHaveLength(3);
            type(cells('[data-cell="0|"]')[0], 'City');
            expect(tags()['destination:lanes']).toBe('|City|');
        });

        it('edits several lanes\' signs together, each place where it is on each of them', () => {
            build({ oneway: 'yes', lanes: '3', 'destination:lanes': 'London|Birmingham;Knowle|Birmingham;City', 'destination:ref:lanes': 'A45|M42|A45' }, { lanes: true });
            press('.lane-choice-1');
            // (Shift-click for another, and again to leave it out)
            const shift = (css: string) => all(css)[0].dispatchEvent(new MouseEvent('click', { bubbles: true, shiftKey: true }));
            shift('.lane-choice-2');
            expect(all('.lane-choice.active').map(choice => choice.textContent)).toEqual(['Lane 2', 'Lane 3']);
            expect(all('.lanes-sign-lane.active')).toHaveLength(2);
            // what both have is a row, and what differs is not shown as one's
            expect(cells('[data-cell$="|"]').map(input => input.value)).toEqual(['Birmingham', '']);
            expect(cells('[data-cell="list|ref"]')[0].value).toBe('');
            type(cells('[data-cell="1|"]')[0], 'Airport');
            expect(tags()['destination:lanes']).toBe('London|Birmingham;Knowle;Airport|Birmingham;City;Airport');
            type(cells('[data-cell="1|symbol"]')[0], 'airport');
            expect(tags()['destination:symbol:lanes']).toBe('|;;airport|;;airport');
            press('.lanes-sign-row .lanes-hours-bin');
            expect(tags()['destination:lanes']).toBe('London|Knowle;Airport|City;Airport');
            expect(tags()['destination:ref:lanes']).toBe('A45|M42|A45');
            press('.lane-choice-all');
            type(cells('[data-cell="list|ref"]')[0], 'A46');
            expect(tags()['destination:ref:lanes']).toBe('A46|A46|A46');
        });

        it('copies what a lane\'s sign says, and pastes it on others and on another road', () => {
            build({ oneway: 'yes', lanes: '3', 'destination:lanes': 'London;Luton||York', 'destination:symbol:lanes': ';airport||', 'destination:ref:lanes': '||A19' }, { lanes: true });
            press('.lane-choice-0');
            press('.lanes-sign-copy-button');
            expect(all('.lanes-sign-copied')[0].textContent).toBe('Copied: London, Luton airport');
            press('.lane-choice-1');
            press('.lanes-sign-paste');
            expect(tags()).toMatchObject({ 'destination:lanes': 'London;Luton|London;Luton|York', 'destination:symbol:lanes': ';airport|;airport|' });
            // (in place of everything a sign says)
            press('.lane-choice-2');
            press('.lanes-sign-paste');
            expect(tags()['destination:ref:lanes']).toBeUndefined();
            expect(tags()['destination:lanes']).toBe('London;Luton|London;Luton|London;Luton');
            // several, one to one from the left
            type(cells('[data-cell="0|"]')[0], 'Hull');
            press('.lane-choice-all');
            press('.lanes-sign-copy-button');
            box.selectAll('*').remove();
            n++;
            build({ oneway: 'yes', lanes: '3' }, { lanes: true });
            press('.lane-choice-all');
            press('.lanes-sign-paste');
            expect(tags()['destination:lanes']).toBe('London;Luton|London;Luton|Hull;Luton');
        });

        it('makes a relation for the sign one approach sees, starting as the sign says', () => {
            build({ oneway: 'yes', destination: 'Boston' });
            const enter = vi.spyOn(context, 'enter').mockImplementation(() => context);
            vi.spyOn(context, 'surface').mockReturnValue(d3_select(document.createElement('div')) as any);
            button('From one approach…').click();
            expect(button('Boston Road')).toBeTruthy();
            button('High Street').click();
            const relation = (context.graph().parentRelations(context.entity(id())) as any[])[0];
            expect(relation.tags).toEqual({ type: 'destination_sign', destination: 'Boston' });
            expect(relation.members.map((m: any) => `${m.role} ${m.id}`)).toEqual(['from w2', 'intersection n1', `to ${id()}`]);
            expect(enter).toHaveBeenCalledOnce();
        });
    });
});
