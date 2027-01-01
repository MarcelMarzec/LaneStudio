import fixture from '../fixtures/tags/hours.json';
import {
    hoursChange, hoursHold, readHours, spanText, tidyHours, weekOf, withRow, withRuleSpans, writeWeek, type HoursRule
} from '../../../../modules/lanes/model/opening_hours';

const rulesOf = (value: string) => readHours(value).rules!;
/** what every rule says, for comparing two values: its dates, days, times and state */
const meaning = (rules: HoursRule[]) => rules.map(r => [r.dates, r.days && [...r.days].sort(), r.spans?.map(spanText), r.state, r.comment]);
const cases = fixture.cases as { value: string; wikiValid: boolean }[];

describe('opening hours in the editor', () => {
    it.each(cases.map(c => [c.value, c.wikiValid] as const))('reads %s as the wiki does', (value, valid) => {
        expect(!!readHours(value).rules).toBe(valid);
    });

    it('says where a value stops making sense', () => {
        expect(readHours('Mo-Fr 08:00-17:00 xyz').error).toBe(18);
        expect(readHours('Mo-Fr 0800-1700').error).toBe(6);
        expect(readHours('').error).toBe(0);
    });

    it.each(cases.filter(c => c.wikiValid).map(c => c.value))('keeps %s whole through the week grid', value => {
        const rules = rulesOf(value);
        // put together from the rules as written, nothing is lost
        const text = rules.map(r => r.before + r.text).join('');
        expect(text).toBe(value.trim());
        // and written from its week, it is the same week with the same other rules
        const week = weekOf(rules);
        const written = writeWeek(week);
        const again = weekOf(rulesOf(written));
        expect(again.rows).toEqual(week.rows);
        expect(meaning(again.others)).toEqual(meaning(week.others));
        expect(writeWeek(again)).toBe(written);
    });

    it.each([
        ['Mo 08:00-17:00; Tu 08:00-17:00; We 08:00-17:00; Sa 09:00-13:00; PH off', 'Mo-We 08:00-17:00; Sa 09:00-13:00; PH off'],
        ['Mo-Sa 10:00-20:00; Tu off', 'Mo,We-Sa 10:00-20:00; Tu off'],
        ['Mo-Fr 08:00-12:00, We 14:00-18:00', 'Mo,Tu,Th,Fr 08:00-12:00; We 08:00-12:00,14:00-18:00'],
        ['Mo-Th 18:00-01:00, Fr-Sa 18:00-03:00', 'Mo-Th 18:00-01:00, Fr,Sa 18:00-03:00'],
        ['Mo-Su 00:00-24:00', '24/7'],
        ['Sa,Su,PH', 'Sa,Su; PH']
    ])('writes the week of %s as %s', (value, written) => {
        expect(writeWeek(weekOf(rulesOf(value)))).toBe(written);
    });

    it('leaves what a week can\'t hold after it, as written', () => {
        const week = weekOf(rulesOf('Mo-Fr 09:00-17:00; Dec 25-26 off; Su[1] 10:00-12:00 "by appointment"'));
        const next = withRow(week, [5], { spans: [{ from: { at: 600 }, to: { at: 780 } }], off: false });
        expect(writeWeek(next)).toBe('Mo-Fr 09:00-17:00; Sa 10:00-13:00; Dec 25-26 off; Su[1] 10:00-12:00 "by appointment"');
        expect(writeWeek(withRow(week, [0, 1, 2, 3, 4], undefined))).toBe('Dec 25-26 off; Su[1] 10:00-12:00 "by appointment"');
    });

    it('changes a rule\'s times and nothing else of it', () => {
        const [rule] = rulesOf('Apr-Oct: Fr-Su 10:00-18:00 open "garden"');
        expect(withRuleSpans(rule, [{ from: { at: 540 }, to: { at: 1080 } }]).text).toBe('Apr-Oct: Fr-Su 09:00-18:00 open "garden"');
        expect(withRuleSpans(rulesOf('Dec 24')[0], [{ from: { at: 540 }, to: { at: 720 } }]).text).toBe('Dec 24 09:00-12:00');
    });

    it.each([
        ['0600-1800', '06:00-18:00'],
        ['7/8-23', 'Mo-Su 08:00-23:00'],
        ['07;00-2;00pm', '07:00-14:00'],
        ['10:00 - 13:30 / 17:00 - 20:30', '10:00-13:30,17:00-20:30'],
        ['MWThF: 1200-1800; SaSu: 1200-1700', 'Mo,We,Th,Fr 12:00-18:00; Sa,Su 12:00-17:00'],
        ['Monday to Friday 8am to 6pm, Saturday 9-13', 'Mo-Fr 08:00-18:00; Sa 09:00-13:00'],
        ['mo-fr 08:00-17:00', 'Mo-Fr 08:00-17:00'],
        ['Fr 22:00-03:00; Sa 10:00-12:00', 'Fr 22:00-03:00, Sa 10:00-12:00'],
        ['Mo-Fr 08:00 - 17:00;Su closed', 'Mo-Fr 08:00-17:00; Su off'],
        ['by arrangement', '"by arrangement"'],
        ['Sur rendez-vous', '"Sur rendez-vous"']
    ])('offers %s as %s', (value, tidy) => {
        expect(tidyHours(value)).toBe(tidy);
    });

    it.each(['Mo-Fr 08:00-17:00', 'Dec 24-26 off', '"by arrangement"', '09:00-21:00 TEL/072(360)3200'])('offers nothing for %s', value => {
        expect(tidyHours(value)).toBeUndefined();
    });

    it('says whether it is open, and when that changes', () => {
        const rules = rulesOf('Mo-Fr 09:00-17:00; Sa 22:00-03:00; PH off');
        const none = () => false;
        // 22 December 2026 is a Tuesday
        expect(hoursHold(rules, new Date(2026, 11, 22, 10), none)).toBe(true);
        expect(hoursChange(rules, new Date(2026, 11, 22, 10), none)).toEqual(new Date(2026, 11, 22, 17));
        expect(hoursHold(rules, new Date(2026, 11, 27, 2), none)).toBe(true);
        expect(hoursHold(rules, new Date(2026, 11, 27, 4), none)).toBe(false);
        expect(hoursHold(rules, new Date(2026, 11, 25, 10), d => d.getDate() === 25)).toBe(false);
        expect(hoursHold(rules, new Date(2026, 11, 25, 10))).toBeUndefined();
        expect(hoursHold(rulesOf('sunrise-sunset'), new Date(2026, 11, 25, 10))).toBeUndefined();
    });
});
