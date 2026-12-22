/*
 * The UK's bank holidays by nation, for `PH` in opening hours and conditions (plan: Opening hours; wiki:
 * Key:opening_hours, PH). Worked out from the rules that set them, with the days moved or added by proclamation listed,
 * and checked against gov.uk's list (test/spec/lanes/fixtures/tags/uk_holidays.json). Elsewhere, and for school holidays
 * (set by each council), the editor says it doesn't know.
 */

export type UkNation = 'england' | 'wales' | 'scotland' | 'northern_ireland';

const iso = (year: number, month: number, day: number) =>
    `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
const utc = (date: string) => new Date(`${date}T00:00:00Z`);
const shifted = (date: string, days: number) => new Date(utc(date).getTime() + days * 86400000).toISOString().slice(0, 10);
const weekday = (date: string) => utc(date).getUTCDay();

/** Easter Sunday (the Gregorian computus) */
function easter(year: number): string {
    const a = year % 19;
    const b = Math.floor(year / 100);
    const c = year % 100;
    const h = (19 * a + b - Math.floor(b / 4) - Math.floor((b - Math.floor((b + 8) / 25) + 1) / 3) + 15) % 30;
    const l = (32 + 2 * (b % 4) + 2 * Math.floor(c / 4) - h - c % 4) % 7;
    const m = Math.floor((a + 11 * h + 22 * l) / 451);
    return iso(year, Math.floor((h + l - 7 * m + 114) / 31), (h + l - 7 * m + 114) % 31 + 1);
}

/** The first Monday of a month, or its last */
function monday(year: number, month: number, last = false): string {
    const from = last ? shifted(iso(month === 12 ? year + 1 : year, month % 12 + 1, 1), -7) : iso(year, month, 1);
    return shifted(from, (8 - weekday(from)) % 7);
}

/** Days moved or added by proclamation: what is taken away, and what is added, and where */
const changes: { away?: string; add?: string; only?: UkNation }[] = [
    { away: '2022-05-30', add: '2022-06-02' }, { add: '2022-06-03' }, // the Platinum Jubilee
    { add: '2022-09-19' }, // the Queen's funeral
    { add: '2023-05-08' }, // the Coronation
    { add: '2026-06-15', only: 'scotland' } // the World Cup
];

const byYear = new Map<string, Set<string>>();

/** A nation's bank holidays in a year, as `YYYY-MM-DD` */
export function ukHolidays(nation: UkNation, year: number): Set<string> {
    const known = byYear.get(`${nation}${year}`);
    if (known) return known;
    const days = new Set<string>();
    // a day at a weekend is moved to the next working day that isn't one already
    const add = (date: string) => {
        let day = date;
        while ([0, 6].includes(weekday(day)) || days.has(day)) day = shifted(day, 1);
        days.add(day);
    };
    const scotland = nation === 'scotland';
    add(iso(year, 1, 1));
    if (scotland) add(iso(year, 1, 2));
    if (nation === 'northern_ireland') {
        add(iso(year, 3, 17));
        add(iso(year, 7, 12));
    }
    days.add(shifted(easter(year), -2));
    if (!scotland) days.add(shifted(easter(year), 1));
    days.add(monday(year, 5));
    days.add(monday(year, 5, true));
    days.add(monday(year, 8, !scotland));
    if (scotland) add(iso(year, 11, 30));
    // (Christmas Day keeps its day before Boxing Day is moved past it)
    add(iso(year, 12, 25));
    add(iso(year, 12, 26));
    for (const change of changes) {
        if (change.only && change.only !== nation) continue;
        if (change.away) days.delete(change.away);
        if (change.add?.startsWith(String(year))) days.add(change.add);
    }
    if (byYear.size > 200) byYear.clear();
    byYear.set(`${nation}${year}`, days);
    return days;
}

/** Whether a local date is a bank holiday in a nation */
export function isUkHoliday(nation: UkNation, date: Date): boolean {
    return ukHolidays(nation, date.getFullYear()).has(iso(date.getFullYear(), date.getMonth() + 1, date.getDate()));
}
