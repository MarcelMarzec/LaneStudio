import fixture from '../fixtures/tags/conditional.json';
import {
    comparePart, conditionalKeyProblems, formatConditional, parseConditional, readConditional, readPart, ruleText, tidyConditional,
    writeConditional
} from '../../../../modules/lanes/model/conditional';

const cases = fixture.cases as { key: string; value: string; values: string[]; kinds: string[][]; problems: string[]; formatted: string }[];
/** the engine's name for a kind of condition */
const engineKind = { time: 'time', vehicle: 'compare', stay: 'compare', purpose: 'purpose', user: 'user', weather: 'road_condition', season: 'season', hazmat: 'hazmat', unknown: 'unknown' };

describe('conditional restrictions in the editor', () => {
    it.each(cases.map(c => [c.value, c] as const))('reads %s as the engine does', (value, c) => {
        const read = readConditional(value);
        expect(read.rules.map(r => r.value)).toEqual(c.values);
        expect(read.rules.map(r => r.parts.map(p => engineKind[p.kind]))).toEqual(c.kinds);
        expect(read.problems.map(p => p.code)).toEqual(c.problems);
        expect(tidyConditional(value) ?? value).toBe(c.formatted);
    });

    it.each(cases.map(c => [c.value, c] as const))('writes %s back without loss', (value, c) => {
        const { rules } = readConditional(value);
        // unchanged, it is as it was
        expect(writeConditional(rules)).toBe(value);
        // and with every rule written anew, it reads back to the same rules (but where brackets don't close)
        const anew = c.problems.includes('unbalanced_brackets') || !rules[0].parts.length ? value : writeConditional(rules.map(r => ({ ...r, written: undefined })));
        const again = readConditional(anew);
        expect(again.rules.map(r => [r.value, r.parts])).toEqual(rules.map(r => [r.value, r.parts]));
    });

    it('writes only the rule that changed', () => {
        const { rules } = readConditional('no @ Mo-Fr 07:30-09:30; yes @ permit');
        rules[1] = { value: 'yes', parts: [readPart('permit'), comparePart('weight', '<=', '7.5')] };
        expect(writeConditional(rules)).toBe('no @ Mo-Fr 07:30-09:30; yes @ (permit AND weight<=7.5)');
    });

    it('leaves out a rule with no value or no condition yet', () => {
        expect(writeConditional([{ value: '', parts: [readPart('wet')] }, { value: 'no', parts: [] }, { value: '60', parts: [readPart('wet')] }])).toBe('60 @ (wet)');
        expect(ruleText({ value: '60', parts: [readPart('(wet)')] })).toBe('60 @ (wet)');
    });

    it('finds the mistakes only the key and the rules together show', () => {
        const codes = (key: string, value: string) => conditionalKeyProblems(key, readConditional(value)).map(p => p.code);
        expect(codes('access:conditional', 'no @ (09:00-17:00); destination @ (disabled)')).toEqual(['time_left_out']);
        expect(codes('access:conditional', 'no @ (09:00-17:00); destination @ (09:00-17:00 AND disabled)')).toEqual([]);
        expect(codes('parking:left:maxstay:conditional', '1 hour @ (delivery)')).toEqual(['purpose_pointless']);
        expect(codes('maxweight:conditional', 'none @ destination')).toEqual([]);
    });

    it('reads and writes conditions whole', () => {
        expect(parseConditional('no_parking @ (Mo-Sa 08:00-18:30)')).toEqual([{ value: 'no_parking', condition: 'Mo-Sa 08:00-18:30' }]);
        expect(parseConditional('no_parking @ (Mo-Fr 07:00-09:00; Sa 10:00-12:00); none @ (Su)')).toHaveLength(2);
        expect(parseConditional('not conditional')).toBeNull();
        expect(formatConditional([{ value: 'no', condition: 'Mo-Fr 20:00-24:00; Su' }])).toBe('no @ (Mo-Fr 20:00-24:00; Su)');
    });
});
