import { select as d3_select } from 'd3-selection';

import { inlineChoice, laneInput, matchingChoices } from '../../../../modules/lanes/ui/lane_fields';

/* Every drop-down is typed in: what is typed finds a choice, and anything else puts back what was there */
describe('drop-downs that are typed in', () => {
    let context: iD.Context;
    let box: d3.Selection<HTMLDivElement>;
    let written: string[];
    const input = () => box.node()!.querySelector('input')!;
    const type = (text: string) => {
        input().value = text;
        input().dispatchEvent(new Event('change', { bubbles: true }));
    };
    beforeEach(() => {
        context = iD.coreContext().assetPath('../dist/').init();
        box = d3_select(document.body.appendChild(document.createElement('div')));
        written = [];
    });
    afterEach(() => box.remove());

    it('finds a choice by its name, then by how it starts, then by any part of it', () => {
        const list = ['no hgvs', 'hgvs', 'goods and hgvs', 'thgvs'].map(word => ({ words: [word] }));
        expect(matchingChoices(list, 'HGVs').map(c => c.words[0])).toEqual(['hgvs', 'no hgvs', 'goods and hgvs', 'thgvs']);
        expect(matchingChoices(list, '')).toHaveLength(4);
        expect(matchingChoices(list, 'bus')).toEqual([]);
    });

    const strict = (emptyTitle?: string) => laneInput(context, box as any, {
        id: 'surface', value: 'asphalt', strict: true, emptyTitle, onChange: v => written.push(v),
        suggestions: [{ value: 'asphalt', title: 'Tarmac' }, { value: 'sett', title: 'Setts' }]
    });

    it('writes the value of the choice typed in a list of fixed choices', () => {
        strict();
        expect(input().readOnly).toBe(false);
        expect(input().value).toBe('Tarmac');
        type('set');
        expect(input().value).toBe('Setts');
        expect(written).toEqual(['sett']);
    });

    it('puts back what was there when what is typed is no choice', () => {
        strict();
        type('ice cream');
        type('');
        expect(input().value).toBe('Tarmac');
        expect(written).toEqual([]);
    });

    it('is cleared where its list has a choice for nothing', () => {
        strict('Not tagged');
        type('');
        expect(written).toEqual(['']);
    });

    it('stands in for the browser\'s own lists', () => {
        inlineChoice(context, box as any, 'who', 'For', [{ value: '', label: 'Everyone' }, { value: 'hgv', label: 'HGVs' }], '', v => written.push(v));
        expect(input().value).toBe('Everyone');
        expect(input().getAttribute('aria-label')).toBe('For');
        type('hg');
        expect(written).toEqual(['hgv']);
    });

    it('works in iD\'s own fields that take only their options', () => {
        const field = iD.presetField('test', { key: 'surface_kind', type: 'combo', customValues: false, options: ['paved', 'unpaved'] } as any);
        const combo = iD.uiFieldCombo(field, context);
        const changes: any[] = [];
        combo.on('change', (t: any) => changes.push(t));
        box.call(combo as any);
        combo.tags({ surface_kind: 'paved' });
        expect(input().readOnly).toBe(false);
        type('unp');
        expect(changes.at(-1)).toEqual({ surface_kind: 'unpaved' });
        const count = changes.length;
        type('jelly');
        expect(changes).toHaveLength(count);
    });
});
