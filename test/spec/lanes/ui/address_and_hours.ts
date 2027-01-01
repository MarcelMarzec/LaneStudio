import { select as d3_select } from 'd3-selection';

import { laneStudioAddressField, uiFieldLanesAddress } from '../../../../modules/lanes/ui/address_field';
import { uiFieldLanesHours } from '../../../../modules/lanes/ui/hours_field';
import { uiFormFields } from '../../../../modules/ui/form_fields';

describe('the address and opening hours fields', () => {
    let context: iD.Context;
    let box: d3.Selection<HTMLDivElement>;
    let changes: Record<string, string | undefined>[];
    let idAddress: unknown;
    const all = <T extends Element = HTMLElement>(selector: string) => [...box.node()!.querySelectorAll<T>(selector)];
    const type = (input: HTMLInputElement, text: string) => {
        input.value = text;
        input.dispatchEvent(new Event('change', { bubbles: true }));
    };
    beforeAll(() => {
        idAddress = iD.uiFields.address;
        iD.presetManager.merge({ fields: { address: { key: 'addr', keys: ['addr:street'], type: 'address' } } as any });
        laneStudioAddressField();
    });
    afterAll(() => { (iD.uiFields as any).address = idAddress; });
    beforeEach(() => {
        context = iD.coreContext().assetPath('../dist/').init();
        box = d3_select(document.body.appendChild(document.createElement('div')));
        changes = [];
    });
    afterEach(() => box.remove());

    /** a field on a shop in Lincoln */
    function shown(make: typeof uiFieldLanesAddress, field: Record<string, unknown>, tags: Record<string, string>) {
        const shop = new iD.osmNode({ id: 'n1', loc: [-0.54, 53.23], tags });
        context.perform(iD.actionAddEntity(shop));
        const impl = make(iD.presetField(field.id as string, field as any), context);
        impl.entityIDs(['n1']);
        impl.on('change', (t: Record<string, string>) => changes.push(t));
        box.call(impl as any);
        impl.tags(tags);
        return impl;
    }
    const rows = () => all('.lanes-address-rows li').map(li => `${li.getAttribute('data-key')}=${li.querySelector('input')!.value}`);

    describe('an address', () => {
        const field = { id: 'address', type: 'address', key: 'addr', keys: ['addr:street'] };

        it('shows every part that is tagged, each once', () => {
            shown(uiFieldLanesAddress, field, { 'addr:housenumber': '12', 'addr:street': 'High Street', 'addr:floor': '2', nohousenumber: 'yes' });
            expect(rows()).toEqual(['addr:floor=2', expect.stringContaining('nohousenumber=')]);
            type(all<HTMLInputElement>('.lanes-address-rows input')[0], '3');
            expect(changes).toEqual([{ 'addr:floor': '3' }]);
        });

        it('shows the place too when both it and the street are tagged', () => {
            shown(uiFieldLanesAddress, field, { 'addr:street': 'High Street', 'addr:place': 'Uphill' });
            expect(rows()).toEqual(['addr:place=Uphill']);
        });

        it('keeps the inputs as one is changed, and a part cleared until another is selected', () => {
            const impl = shown(uiFieldLanesAddress, field, { 'addr:floor': '2', 'addr:unit': '4' });
            const [unit, floor] = all<HTMLInputElement>('.lanes-address-rows input');
            type(unit, '');
            expect(changes).toEqual([{ 'addr:unit': undefined }]);
            impl.tags({ 'addr:floor': '2' });
            expect(all('.lanes-address-rows input')[1]).toBe(floor);
            impl.entityIDs(['n2']);
            impl.tags({ 'addr:floor': '2' });
            expect(rows()).toEqual(['addr:floor=2']);
        });

        it('moves an old tag to the one used now', () => {
            shown(uiFieldLanesAddress, field, { 'addr:level': '1' });
            expect(all<HTMLInputElement>('.lanes-address-old input')[0].disabled).toBe(true);
            all<HTMLButtonElement>('.lanes-address-old button')[0].click();
            expect(changes).toEqual([{ 'addr:level': undefined, 'addr:floor': '1' }]);
            expect(rows()).toEqual(['addr:floor=1']);
        });
    });

    describe('opening hours', () => {
        const field = { id: 'opening_hours', type: 'schedule', key: 'opening_hours' };

        it.each(['', 'Mo-Fr 09:00-17:00', 'by appointment', '9-5'])('always has the week: %s', value => {
            shown(uiFieldLanesHours, field, { opening_hours: value });
            expect(all('.lanes-hours-grid')).toHaveLength(1);
        });

        it('has it again when the field is drawn in a new place', () => {
            const impl = shown(uiFieldLanesHours, field, { opening_hours: 'Mo-Fr 09:00-17:00' });
            box.selectAll('*').remove();
            box.call(impl as any);
            impl.tags({ opening_hours: 'Mo-Fr 09:00-17:00' });
            expect(all('.lanes-hours-grid')).toHaveLength(1);
        });

        it('keeps hours it can\'t read until new ones are drawn', () => {
            shown(uiFieldLanesHours, field, { opening_hours: 'by appointment' });
            all<HTMLButtonElement>('.lanes-hours-day')[0].click();
            all<HTMLButtonElement>('.lanes-hours-tick.active')[0].click();
            expect(changes).toEqual([]);
        });
    });

    it('keeps "Add field" under a field that has such a list of its own', () => {
        const made = (id: string, isShown: boolean) => ({
            id, safeid: id, title: () => id, label: () => (s: d3.Selection) => s.text(id), terms: () => [], isAllowed: () => true, isShown: () => isShown,
            render: (s: d3.Selection) => { if (s.select('.more-fields').empty()) s.append('div').attr('class', 'more-fields').append('input').attr('class', 'value'); }
        });
        const form = uiFormFields(context).fieldsArr([made('a', true), made('b', false)] as any);
        box.call(form as any);
        box.call(form as any);
        expect(box.node()!.querySelectorAll(':scope > .more-fields')).toHaveLength(1);
    });
});
