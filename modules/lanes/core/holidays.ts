import * as countryCoder from '@rapideditor/country-coder';

import { isUkHoliday, ukHolidays, type UkNation } from '../model/holidays';
import type { HolidayAt } from '../model/opening_hours';

/** country-coder's features for the UK's nations (by Wikidata item) */
const nations: Record<string, UkNation> = { Q21: 'england', Q25: 'wales', Q22: 'scotland', Q26: 'northern_ireland' };

/** The UK nation a place is in, or undefined elsewhere (the Crown dependencies set their own holidays) */
export function ukNationAt(loc: [number, number] | undefined): UkNation | undefined {
    if (!loc || countryCoder.iso1A2Code(loc, { level: 'territory' }) !== 'GB') return undefined;
    for (const feature of countryCoder.featuresContaining(loc)) if (nations[feature.properties.id]) return nations[feature.properties.id];
    return undefined;
}

/** Whether a date is a public holiday where a place is; it always answers undefined where that isn't known */
export function holidayAt(loc: [number, number] | undefined): HolidayAt {
    const nation = ukNationAt(loc);
    return date => (nation ? isUkHoliday(nation, date) : undefined);
}

/** The public holidays round a time, for the engine (`YYYY-MM-DD`), or null where they aren't known */
export function holidaysRound(loc: [number, number] | undefined, at: Date): string[] | null {
    const nation = ukNationAt(loc);
    return nation ? [at.getFullYear(), at.getFullYear() + 1].flatMap(year => [...ukHolidays(nation, year)]) : null;
}
