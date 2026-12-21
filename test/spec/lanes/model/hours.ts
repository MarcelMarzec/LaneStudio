import { describe, expect, it } from 'vitest';
import { conditionalAt, timeHolds } from '../../../../modules/lanes/model/hours';

// Monday 14 December 2026, 08:30 local time
const monday = new Date(2026, 11, 14, 8, 30);
const at = (day: number, h: number, m = 0) => new Date(2026, 11, 13 + day, h, m);

describe('conditions by the time', () => {
    it('reads weekdays and times', () => {
        expect(timeHolds('Mo-Fr 07:00-10:00', monday)).toBe(true);
        expect(timeHolds('Mo-Fr 07:00-08:00', monday)).toBe(false);
        expect(timeHolds('Sa,Su', monday)).toBe(false);
        expect(timeHolds('(Mo-Fr 07:00-10:00,16:00-19:00)', at(1, 17))).toBe(true);
        expect(timeHolds('Fr-Mo', monday)).toBe(true);
        expect(timeHolds('24/7', monday)).toBe(true);
    });
    it('reads spans past midnight into the next morning', () => {
        expect(timeHolds('22:00-06:00', at(1, 23))).toBe(true);
        expect(timeHolds('22:00-06:00', at(1, 5))).toBe(true);
        expect(timeHolds('22:00-06:00', at(1, 12))).toBe(false);
        // Friday night's span runs into Saturday morning, not Sunday's
        expect(timeHolds('Fr 22:00-30:00', at(6, 4))).toBe(true);
        expect(timeHolds('Fr 22:00-30:00', at(7, 4))).toBe(false);
    });
    it('reads months, and a later rule taking over its days', () => {
        expect(timeHolds('Nov-Feb', monday)).toBe(true);
        expect(timeHolds('Apr-Sep Mo-Fr', monday)).toBe(false);
        expect(timeHolds('Mo-Fr 07:00-19:00; We off', at(3, 9))).toBe(false);
        expect(timeHolds('Mo-Fr 07:00-19:00; We off', at(2, 9))).toBe(true);
    });
    it('says it can\'t tell where the time alone doesn\'t', () => {
        expect(timeHolds('PH', monday)).toBeUndefined();
        expect(timeHolds('sunset-sunrise', monday)).toBeUndefined();
        expect(timeHolds('weight>7.5', monday)).toBeUndefined();
        expect(timeHolds('Mo-Fr 07:00-19:00 AND weight>7.5', monday)).toBeUndefined();
    });
    it('takes the last rule of a conditional value that holds', () => {
        const rules = [{ value: 'no', condition: 'Mo-Fr 07:00-19:00' }, { value: 'destination', condition: 'Mo 08:00-09:00' }];
        expect(conditionalAt(rules, monday)).toBe('destination');
        expect(conditionalAt(rules, at(2, 12))).toBe('no');
        expect(conditionalAt(rules, at(6, 12))).toBeNull();
        expect(conditionalAt([{ value: 'no', condition: 'weight>7.5' }], monday)).toBeUndefined();
    });
});
