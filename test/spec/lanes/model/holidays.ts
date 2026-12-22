import fixture from '../fixtures/tags/uk_holidays.json';
import { isUkHoliday, ukHolidays, type UkNation } from '../../../../modules/lanes/model/holidays';

const lists: [UkNation, string[]][] = [
    ['england', fixture['england-and-wales']], ['wales', fixture['england-and-wales']],
    ['scotland', fixture.scotland], ['northern_ireland', fixture['northern-ireland']]
];

describe('UK bank holidays', () => {
    it.each(lists)('are gov.uk\'s in %s', (nation, listed) => {
        const years = [...new Set(listed.map(d => Number(d.slice(0, 4))))];
        expect(years.flatMap(y => [...ukHolidays(nation, y)].sort())).toEqual(listed);
    });
    it('are read from a local date', () => {
        expect(isUkHoliday('england', new Date(2026, 11, 28, 9))).toBe(true);
        expect(isUkHoliday('england', new Date(2026, 11, 29, 9))).toBe(false);
    });
});
