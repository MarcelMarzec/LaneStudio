import { describe, expect, it } from 'vitest';
import { offerProposedTags, proposalOf, proposedKeys, proposedValues, withProposed } from '../../../../modules/lanes/core/proposed';
import { proposedTags } from '../../../../modules/lanes/core/proposed_tags';
import { proposedChoices } from '../../../../modules/lanes/ui/lane_fields';

// eslint-disable-next-line no-unused-vars -- a parameter name in a function type
type Done = (...args: [unknown, { value: string }[]?]) => void;

describe('proposed tags in the tools', () => {
    const [key, value, page] = proposedTags.find(r => r[1] !== '')!;

    it('lists a key\'s proposed values after the documented ones, marked', () => {
        const values = proposedValues(key);
        expect(values.map(v => v.value)).toContain(value);
        const found = values.find(v => v.value === value)!;
        expect(found.proposed?.page).toBe(page);
        expect(found.title).toContain('wiki.openstreetmap.org');
        const merged = withProposed([{ value: 'documented' }, { value }], values);
        expect(merged[0].value).toBe('documented');
        // a value taginfo already gives is not listed twice
        expect(merged.filter(v => v.value === value)).toHaveLength(1);
    });

    it('finds proposed keys by what is typed, each once', () => {
        const keys = proposedKeys(key.slice(0, 4));
        expect(keys.filter(k => k.value === key)).toHaveLength(1);
        expect(proposedKeys('')).toEqual([]);
        expect(proposalOf(key, value)?.page).toBe(page);
        expect(proposalOf('highway', 'residential')).toBeNull();
    });

    it('ends taginfo\'s suggestions with the proposed ones, and offers them alone when taginfo fails', () => {
        const taginfo = {
            keys: (_p: object, cb: Done) => cb(null, [{ value: 'highway' }]),
            values: (_p: object, cb: Done) => cb(new Error('offline'))
        };
        offerProposedTags(taginfo);
        let got: { value: string }[] = [];
        taginfo.values({ key }, (_e, d) => { got = d ?? []; });
        expect(got.map(d => d.value)).toContain(value);
        taginfo.keys({ query: 'high' }, (_e, d) => { got = d ?? []; });
        expect(got[0].value).toBe('highway');
    });

    it('offers a field\'s proposed values after its own, each once and marked', () => {
        const own = [{ value: 'disabled' }];
        const choices = proposedChoices('access_aisle', own);
        expect(choices.map(c => c.value)).toEqual(['accessible_van', 'motorcar', 'van']);
        expect(choices[0].title).toMatch(/^accessible_van · .*draft/);
        // a lane key's are its base key's
        expect(proposedChoices('access_aisle:lanes:forward', own)).toEqual(choices);
        expect(proposedChoices(undefined, own)).toEqual([]);
    });
});
