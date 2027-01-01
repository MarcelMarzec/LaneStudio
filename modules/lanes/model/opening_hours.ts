/*
 * Opening hours as the editor shows and writes them (wiki: Key:opening_hours and its specification; plan: Opening
 * hours). A value is read into its rules, and its rules into a week: a row for each weekday and for public (PH) and
 * school holidays (SH), which the week grid draws as bars. What a week can't hold (dates, seasons, `Mo[1]`, comments,
 * `||` fallbacks) stays a rule of its own, in its place and as written, so an edit of the week never loses it.
 *
 * The engine reads and evaluates the full syntax with the opening-hours crate; this is the editor's own reading, kept
 * to the same examples (`fixtures/tags/hours.json`), so it can be typed in and drawn with no round trip.
 */

export const weekDays = ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su'] as const;
/** the week's rows: Monday to Sunday, public holidays, school holidays */
export const weekRows = [...weekDays, 'PH', 'SH'] as const;
const PH = 7;
export const dayMinutes = 24 * 60;

const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
/** where the sun's times are drawn, near enough for a bar: no time is ever written from these */
const sunTimes = { dawn: 330, sunrise: 360, sunset: 1200, dusk: 1230 };

/** A time of day: minutes since midnight, or one of the sun's with its offset, as written */
export interface HoursPoint {
    at: number;
    /** `sunset`, `(sunrise+01:00)`: written back as it is */
    sun?: string;
}

/** From one time to another (past midnight: over 1440), open-ended (`17:00+`), or a time alone (`collection_times`) */
export interface HoursSpan {
    from: HoursPoint;
    to?: HoursPoint;
    /** it may go on: `17:00+`, `17:00-22:00+` */
    more?: boolean;
    /** a repeated time: `10:00-16:00/01:30` */
    every?: string;
}

/** One rule of a value */
export interface HoursRule {
    /** what is before it, as written: `; `, `, `, ` || ` (nothing before the first) */
    before: string;
    text: string;
    /** its dates, weeks or seasons as written, empty for none */
    dates: string;
    /** its rows, by number; null where it names none (every day) */
    days: Set<number> | null;
    /** it names days a week has no row for: `Mo[1]`, `PH -1 day`, `SH Mo-Sa` */
    oddDays: boolean;
    /** null where it has no times (the whole day) */
    spans: HoursSpan[] | null;
    state: '' | 'open' | 'off' | 'unknown';
    comment: string;
    /** the rule's text before and after its times, for writing new ones between */
    head: string;
    tail: string;
}

/** A value as its rules, or where it stops making sense (a character, from 0) */
export type HoursRead = { rules: HoursRule[]; error?: undefined } | { rules?: undefined; error: number };

const sun = '(?:sunrise|sunset|dawn|dusk)';
const time = `(?:\\d{1,2}:[0-5]\\d|\\(${sun}\\s*[+-]\\s*\\d{1,2}:[0-5]\\d\\)|${sun})`;
const span = `${time}(?:\\s?-\\s?${time})?\\+?(?:/(?:\\d{1,2}:\\d{2}|\\d+))?`;
const timesPattern = new RegExp(`${span}(?:,\\s*${span})*`, 'y');
const dayName = '(?:Mo|Tu|We|Th|Fr|Sa|Su)';
const offset = '(?:\\s?[+-]\\s?\\d+\\s?days?)';
const dayItem = `(?:${dayName}(?:-${dayName})?(?:\\[-?\\d(?:[-,]-?\\d)*\\])?${offset}?|[PS]H${offset}?)`;
const dayList = `${dayItem}(?:,\\s?${dayItem})*`;
const daysPattern = new RegExp(`${dayList}(?:\\s${dayList})?(?![a-z\\[])`, 'y');
const month = `(?:${months.join('|')})`;
const year = '(?:19|20)\\d{2}';
const date = `(?:(?:${year}\\s)?(?:${month}(?:\\s\\d{1,2}(?!\\d|:\\d)|\\s${dayName}\\[-?\\d\\])?|easter)${offset}?)`;
const dateRange = `${date}(?:\\s?-\\s?(?:${date}|\\d{1,2}(?!\\d|:\\d)))?(?:/\\d+)?\\+?`;
const week = 'week\\s?\\d{1,2}(?:-\\d{1,2})?(?:/\\d+)?(?:,\\s?\\d{1,2}(?:-\\d{1,2})?(?:/\\d+)?)*';
const years = `${year}(?:-${year}|\\+)?(?:/\\d+)?(?=\\s|:|;|$)`;
const dates = `(?:${dateRange}(?:,\\s?${dateRange})*|${week}|${years})`;
const datesPattern = new RegExp(`${dates}(?:\\s${dates})*\\s?:?`, 'y');
const statePattern = /(?:open|off|closed|unknown)(?![a-z])/y;
const commentPattern = /"[^"]*"/y;
const alwaysPattern = /24\/7/y;
const spacePattern = /\s*/y;
const separatorPattern = /\s*(?:;|\|\||,)\s*/y;

/** What a pattern matches at a place, or undefined */
function take(pattern: RegExp, text: string, at: number): string | undefined {
    pattern.lastIndex = at;
    return pattern.exec(text)?.[0];
}

function readPoint(text: string): HoursPoint {
    const clock = /^(\d{1,2}):(\d{2})$/.exec(text);
    if (clock) return { at: Number(clock[1]) * 60 + Number(clock[2]) };
    const event = /(sunrise|sunset|dawn|dusk)(?:\s*([+-])\s*(\d{1,2}):(\d{2}))?/.exec(text)!;
    const shift = event[2] ? (event[2] === '-' ? -1 : 1) * (Number(event[3]) * 60 + Number(event[4])) : 0;
    return { at: Math.max(0, Math.min(dayMinutes, sunTimes[event[1] as keyof typeof sunTimes] + shift)), sun: text };
}

function readSpan(text: string): HoursSpan {
    const [, from, to, more, every] = new RegExp(`^(${time})(?:\\s?-\\s?(${time}))?(\\+)?(?:/(.+))?$`).exec(text)!;
    const out: HoursSpan = { from: readPoint(from) };
    if (to) {
        out.to = readPoint(to);
        // (20:00-02:00 is 20:00-26:00; 01:00-01:00 a whole day)
        if (out.to.at <= out.from.at) out.to = { ...out.to, at: out.to.at + dayMinutes };
    }
    if (more) out.more = true;
    if (every) out.every = every;
    return out;
}

/** the rows a list of days names, and whether a week has no row for some (`Mo[1]`, `SH Mo-Sa`, `PH -1 day`) */
function readDays(text: string): { days: Set<number>; odd: boolean } {
    const days = new Set<number>();
    const odd = /[[\]+]|\d|\s-/.test(text) || /[a-zH]\s/.test(text.replace(/,\s/g, ','));
    for (const item of text.split(/[,\s]+/)) {
        const [a, b] = item.slice(0, 5).split('-').map(name => (weekRows as readonly string[]).indexOf(name.slice(0, 2)));
        if (a < 0) continue;
        const last = b === undefined || b < 0 ? a : b;
        for (let k = a; ; k = (k + 1) % 7) {
            days.add(k);
            if (k === last) break;
        }
    }
    return { days, odd };
}

function readRule(text: string, start: number, before: string): { rule: HoursRule; end: number } | null {
    let at = start;
    const rule: HoursRule = {
        before, text: '', dates: '', days: null, oddDays: false, spans: null, state: '', comment: '', head: '', tail: ''
    };
    const skip = () => {
        at += take(spacePattern, text, at)!.length;
    };
    const always = take(alwaysPattern, text, at);
    if (always) {
        at += always.length;
        rule.spans = [{ from: { at: 0 }, to: { at: dayMinutes } }];
    } else {
        const found = take(datesPattern, text, at);
        if (found) {
            rule.dates = found.replace(/\s*:?\s*$/, '');
            at += found.length;
            skip();
        }
        const days = take(daysPattern, text, at);
        if (days) {
            const read = readDays(days);
            rule.days = read.days;
            rule.oddDays = read.odd;
            at += days.length;
            if (text[at] === ':') at += 1;
            skip();
        }
    }
    let timesAt = at;
    let timesEnd = at;
    if (!always) {
        const times = take(timesPattern, text, at);
        if (times) {
            rule.spans = times.split(',').map(item => readSpan(item.trim()));
            at += times.length;
            timesEnd = at;
        }
    } else timesAt = start;
    if (always) timesEnd = at;
    let end = at;
    skip();
    const state = take(statePattern, text, at);
    if (state) {
        rule.state = state === 'closed' ? 'off' : state as HoursRule['state'];
        at += state.length;
        end = at;
        skip();
    }
    const comment = take(commentPattern, text, at);
    if (comment) {
        rule.comment = comment.slice(1, -1);
        at += comment.length;
        end = at;
    }
    if (end === start) return null;
    rule.text = text.slice(start, end).trimEnd();
    end = start + rule.text.length;
    timesAt = Math.min(timesAt, end);
    timesEnd = Math.max(timesAt, Math.min(timesEnd, end));
    rule.head = text.slice(start, timesAt);
    rule.tail = text.slice(timesEnd, end);
    return { rule, end };
}

/** Reads a value into its rules */
export function readHours(value: string): HoursRead {
    const text = value.trim();
    const rules: HoursRule[] = [];
    let at = 0;
    let before = '';
    while (at < text.length) {
        const found = readRule(text, at, before);
        if (!found) return { error: at };
        rules.push(found.rule);
        at = found.end;
        if (at >= text.length) break;
        const separator = take(separatorPattern, text, at);
        if (!separator) return { error: at + take(spacePattern, text, at)!.length };
        // (a `;` at the end closes nothing)
        if (at + separator.length >= text.length && separator.trim() === ';') break;
        before = separator;
        at += separator.length;
        if (at >= text.length) return { error: at };
    }
    return rules.length ? { rules } : { error: 0 };
}


/* ---------- the week ---------- */

/** What the value says of one row: undefined where it says nothing, no bars where it is closed (`off`) */
export interface WeekRow {
    spans: HoursSpan[];
    /** said to be closed (`Su off`), not only left out */
    off: boolean;
}

export interface HoursWeek {
    /** Monday to Sunday, PH, SH */
    rows: (WeekRow | undefined)[];
    /** the rules a week can't hold, as written and in their order */
    others: HoursRule[];
    /** a `;` ends the night before early: `Fr 22:00-03:00; Sa 10:00-12:00` closes at midnight, where `,` would not */
    cutsNight: boolean;
    /** its days were written with no times (`Sa,Su`), as conditions usually are */
    bare: boolean;
}

const wholeDay = (): HoursSpan => ({ from: { at: 0 }, to: { at: dayMinutes } });
const isWholeDay = (s: HoursSpan) => !s.from.sun && !s.to?.sun && !s.more && !s.every && s.from.at === 0 && s.to?.at === dayMinutes;
const pastMidnight = (row: WeekRow | undefined) => !!row?.spans.some(s => (s.to?.at ?? 0) > dayMinutes);

/** Whether a rule says something a week's rows can hold */
function isWeekly(rule: HoursRule, additional: boolean): boolean {
    if (rule.dates || rule.oddDays || rule.comment || rule.state === 'unknown' || rule.before.includes('||')) return false;
    if (rule.state === 'off') return !rule.spans && !additional;
    // more hours on a public holiday are added to that weekday's: no row says so
    return !(additional && [...(rule.days ?? [])].some(d => d >= PH));
}

/**
 * The value as a week: its first rules, as far as rows can hold them, and the others after them. A weekday rule after a
 * holiday's is one of the others: it decides a holiday on that day, which the rows can't say.
 */
export function weekOf(rules: HoursRule[]): HoursWeek {
    const week: HoursWeek = { rows: Array(weekRows.length).fill(undefined), others: [], cutsNight: false, bare: false };
    let holidays = false;
    let i = 0;
    for (; i < rules.length; i++) {
        const rule = rules[i];
        const additional = rule.before.trim() === ',';
        const days = [...(rule.days ?? [0, 1, 2, 3, 4, 5, 6])];
        if (!isWeekly(rule, additional) || (holidays && days.some(d => d < PH))) break;
        holidays ||= days.some(d => d >= PH);
        if (!rule.spans && rule.state !== 'off') week.bare = true;
        const before = week.rows.slice();
        for (const day of days) {
            const spans = rule.state === 'off' ? [] : (rule.spans ?? [wholeDay()]).map(s => ({ ...s }));
            if (additional) {
                const row = before[day];
                week.rows[day] = { spans: sortSpans([...(row?.spans ?? []), ...spans]), off: false };
            } else {
                week.rows[day] = { spans, off: rule.state === 'off' };
                if (day < PH && spans.length && !days.includes((day + 6) % 7) && pastMidnight(before[(day + 6) % 7])) week.cutsNight = true;
            }
        }
    }
    week.others = rules.slice(i);
    return week;
}

const sortSpans = (spans: HoursSpan[]) => [...spans].sort((a, b) => a.from.at - b.from.at);

export function clockText(minutes: number): string {
    const two = (n: number) => String(n).padStart(2, '0');
    return `${two(Math.floor(minutes / 60))}:${two(Math.round(minutes % 60))}`;
}

/** A time as the wiki writes it: past midnight as the next day's time, and midnight at a span's end as 24:00 */
const pointText = (p: HoursPoint) => p.sun ?? clockText(p.at > dayMinutes ? p.at - dayMinutes : p.at);

export function spanText(s: HoursSpan): string {
    return `${pointText(s.from)}${s.to ? `-${pointText(s.to)}` : ''}${s.more ? '+' : ''}${s.every ? `/${s.every}` : ''}`;
}

const spansText = (spans: HoursSpan[]) => sortSpans(spans).map(spanText).join(',');

/** Days as a list, with runs of three or more (and the weekend's pair) as ranges: `Mo-Fr`, `Mo,We`, `Sa,Su` */
export function daysText(days: number[]): string {
    const out: string[] = [];
    const week = days.filter(d => d < PH).sort((a, b) => a - b);
    for (let i = 0; i < week.length;) {
        let j = i;
        while (j + 1 < week.length && week[j + 1] === week[j] + 1) j++;
        if (j - i >= 2) out.push(`${weekRows[week[i]]}-${weekRows[week[j]]}`);
        else for (let k = i; k <= j; k++) out.push(weekRows[week[k]]);
        i = j + 1;
    }
    return [...out, ...days.filter(d => d >= PH).sort((a, b) => a - b).map(d => weekRows[d])].join(',');
}

/** The week's rules: each run of times once, for the days that have them, then the days off, then the holidays */
function weekText(week: HoursWeek): string {
    const group = (from: number, to: number) => {
        const groups: { days: number[]; row: WeekRow }[] = [];
        for (let d = from; d < to; d++) {
            const row = week.rows[d];
            if (!row || (!row.spans.length && !row.off)) continue;
            const same = groups.find(g => g.row.off === row.off && spansText(g.row.spans) === spansText(row.spans));
            if (same) same.days.push(d);
            else groups.push({ days: [d], row });
        }
        return groups;
    };
    const days = group(0, PH);
    const open = days.filter(g => !g.row.off);
    const all = open.length === 1 && open[0].days.length === 7;
    if (all && open[0].row.spans.length === 1 && isWholeDay(open[0].row.spans[0]) && !week.rows[PH] && !week.rows[PH + 1] && !week.bare) return '24/7';
    // a night that runs on into a day with times of its own: `,` keeps it, `;` would cut it at midnight
    const night = !week.cutsNight && week.rows.slice(0, PH).some(pastMidnight);
    const textOf = (g: { days: number[]; row: WeekRow }) => {
        const names = daysText(g.days);
        if (g.row.off) return `${names} off`;
        return week.bare && g.row.spans.length === 1 && isWholeDay(g.row.spans[0]) ? names : `${names} ${spansText(g.row.spans)}`;
    };
    return [
        open.map(textOf).join(night ? ', ' : '; '),
        ...days.filter(g => g.row.off).map(textOf),
        ...group(PH, weekRows.length).map(textOf)
    ].filter(Boolean).join('; ');
}

/** A week back as a value, the rules it couldn't hold after it, as written */
export function writeWeek(week: HoursWeek): string {
    let first = weekText(week);
    // (`08:00-16:00 open, 16:00-03:00 open "public room"`: with no `open`, the comma would run the two together)
    if (first && week.others[0]?.before.trim() === ',' && !week.others[0].dates && !/off$/.test(first)) first += ' open';
    return week.others.reduce((text, rule) => (text ? `${text}${rule.before || '; '}${rule.text}` : rule.text), first);
}

/** A rule with other times, the rest of it as written */
export function withRuleSpans(rule: HoursRule, spans: HoursSpan[]): HoursRule {
    if (!spans.length) return rule;
    const head = rule.head && !/[\s]$/.test(rule.head) ? `${rule.head} ` : rule.head;
    const tail = rule.tail && !/^\s/.test(rule.tail) ? ` ${rule.tail}` : rule.tail;
    const times = spansText(spans);
    return { ...rule, spans, head, tail, text: `${head}${times}${tail}` };
}

/** A copy of a week with one row changed; no bars and not `off` leaves the row out */
export function withRow(week: HoursWeek, rows: number[], row: WeekRow | undefined): HoursWeek {
    const next = { ...week, rows: week.rows.slice() };
    for (const k of rows) next.rows[k] = row && { spans: sortSpans(row.spans), off: row.off };
    return next;
}


/* ---------- common mistakes ---------- */

const longNames: [RegExp, string][] = [
    ...weekDays.map((d, i): [RegExp, string] => [
        new RegExp(`\\b(?:${['mon(?:day)?s?', 'tue(?:s|sday|sdays)?', 'wed(?:nesday)?s?', 'thu(?:r|rs|rsday|rsdays)?', 'fri(?:day)?s?', 'sat(?:urday)?s?', 'sun(?:day)?s?'][i]}|${d})\\b\\.?`, 'gi'), d]),
    ...months.map((m, i): [RegExp, string] => [
        new RegExp(`\\b(?:${m}|${['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'sept|september', 'october', 'november', 'december'][i]})\\b\\.?`, 'gi'), m])
];

/** Days run together as letters: `MWThF`, `SaSu` */
function letters(word: string): string | null {
    const names: Record<string, string> = { M: 'Mo', Mo: 'Mo', T: 'Tu', Tu: 'Tu', W: 'We', We: 'We', Th: 'Th', F: 'Fr', Fr: 'Fr', Sa: 'Sa', Su: 'Su' };
    const parts = word.match(/Mo|Tu|We|Th|Fr|Sa|Su|M|T|W|F/g);
    return parts && parts.length > 1 && parts.join('') === word ? parts.map(p => names[p]).join(',') : null;
}

/** One time of a sign's as hh:mm: `0800`, `8`, `8.30`, `6pm`, `7;00`; null for none */
function clockOf(text: string): string | null {
    const m = /^(\d{1,2})(?:[:.;h]?(\d{2}))?\s*(?:([ap])\.?\s?m\.?)?$/i.exec(text.trim());
    if (!m) return null;
    let hour = Number(m[1]);
    if (m[3]) hour = hour % 12 + (m[3].toLowerCase() === 'p' ? 12 : 0);
    const minute = Number(m[2] ?? 0);
    return hour <= 26 && minute < 60 ? clockText(hour * 60 + minute) : null;
}

/**
 * The value as the wiki would write it, where it holds one of the wiki's common mistakes (`0800-1800`, `8am to 6pm`,
 * `Monday-Friday`, spaces round a dash, a `;` that ends a night at midnight), or undefined: only ever offered, and only
 * where the result reads.
 */
export function tidyHours(value: string): string | undefined {
    const read = readHours(value);
    if (read.rules) {
        const week = weekOf(read.rules);
        const tidy = week.cutsNight
            ? writeWeek({ ...week, cutsNight: false })
            : value.trim().replace(/\s?([-–])\s?(?=\d{1,2}:|sun|dawn|dusk)/g, '-').replace(/(\d)\s*,\s+(?=\d{1,2}:)/g, '$1,').replace(/\s{2,}/g, ' ').replace(/;(?=\S)/g, '; ').replace(/\bclosed\b(?=\s*(;|$))/g, 'off');
        return tidy !== value.trim() && readHours(tidy).rules ? tidy : undefined;
    }
    const clock = '\\d{1,2}(?:[:.;h]?\\d{2})?\\s*(?:[ap]\\.?\\s?m\\b\\.?)?';
    let text = value.trim().replace(/[–—]/g, '-').replace(/^7\s?\/\s?(?=\d)/, 'Mo-Su ').replace(/\b(daily|every\s?day|7 days(?: a week)?)\b/gi, 'Mo-Su')
        .replace(/\b(bank|public) holidays?\b/gi, 'PH');
    text = text.replace(/\b[MTWFSa-u]{2,}\b/g, word => letters(word) ?? word);
    for (const [pattern, name] of longNames) text = text.replace(pattern, name);
    text = text.replace(/\s+(?:to|til|till|until)\s+/gi, '-').replace(new RegExp(`(${clock})\\s*-\\s*(${clock})(?![\\d:])`, 'gi'), (all, a: string, b: string, at: number) => {
        // (a month's days, `Dec 24-26`, are no times)
        if (new RegExp(`${month}\\s$`).test(text.slice(0, at))) return all;
        const [from, to] = [clockOf(a), clockOf(b)];
        return from && to ? `${from}-${to}` : all;
    });
    text = text.replace(new RegExp(`(${dayName}|PH|SH)\\s?:\\s?(?=\\d)`, 'g'), '$1 ')
        .replace(new RegExp(`(${dayName})\\s?-\\s?(?=${dayName})`, 'g'), '$1-')
        .replace(/(\d{2}:\d{2})\s*(?:[/&,]|and)\s*(?=\d{2}:\d{2})/gi, '$1,')
        .replace(new RegExp(`(\\d{2}:\\d{2})\\s*[,\\s]\\s*(?=(?:${dayName}|PH|SH)\\b)`, 'g'), '$1; ')
        .replace(/\s{2,}/g, ' ').replace(/\s*;\s*/g, '; ');
    if (text !== value.trim() && readHours(text).rules) return text;
    // words alone are a comment, which the wiki puts in quotes: `by appointment`
    return /^[\p{L}][\p{L}\s,.'-]+$/u.test(value.trim()) && readHours(`"${value.trim()}"`).rules ? `"${value.trim()}"` : undefined;
}


/* ---------- open or closed ---------- */

/** Whether a date is a public holiday; undefined where it isn't known */
export type HolidayAt = (date: Date) => boolean | undefined;

const isMonths = (text: string) => new RegExp(`^${month}(?:-${month})?(?:,${month}(?:-${month})?)*$`).test(text);

function monthsOf(text: string): Set<number> {
    const out = new Set<number>();
    for (const item of text.split(',')) {
        const [a, b] = item.split('-').map(name => months.indexOf(name));
        for (let k = a; ; k = (k + 1) % 12) {
            out.add(k);
            if (b === undefined || k === b) break;
        }
    }
    return out;
}

/**
 * Whether a value holds (is open) at a local time; undefined where the editor can't tell: dates within a month, the
 * sun's times, comments, fallbacks, a holiday it doesn't know. The engine answers for those.
 */
export function hoursHold(rules: HoursRule[], at: Date, holiday?: HolidayAt): boolean | undefined {
    const now = at.getHours() * 60 + at.getMinutes();
    const today = (at.getDay() + 6) % 7;
    const yesterday = (today + 6) % 7;
    const before = new Date(at.getFullYear(), at.getMonth(), at.getDate() - 1);
    const names = rules.some(r => r.days?.has(PH));
    const free = names ? holiday?.(at) : false;
    const freeBefore = names ? holiday?.(before) : false;
    if (free === undefined || freeBefore === undefined) return undefined;
    let holds = false;
    for (const rule of rules) {
        if (rule.oddDays || rule.comment || rule.state === 'unknown' || rule.before.includes('||') || rule.days?.has(PH + 1)) return undefined;
        if (rule.dates && !isMonths(rule.dates)) return undefined;
        if (rule.spans?.some(s => s.from.sun || s.to?.sun || s.more || !s.to)) return undefined;
        const during = rule.dates ? monthsOf(rule.dates) : null;
        const on = (day: number, off: boolean) => !rule.days || rule.days.has(day) || (off && rule.days.has(PH));
        const hereToday = (!during || during.has(at.getMonth())) && on(today, free);
        const hereBefore = (!during || during.has(before.getMonth())) && on(yesterday, freeBefore);
        const spans = rule.spans ?? [wholeDay()];
        const inside = hereToday && spans.some(s => now >= s.from.at && now < s.to!.at);
        const spill = hereBefore && spans.some(s => now + dayMinutes < s.to!.at);
        if (rule.state === 'off') {
            if (rule.spans ? inside || spill : hereToday) holds = false;
        } else if (rule.before.trim() === ',') holds ||= inside || spill;
        else if (hereToday) holds = inside || spill;
        else if (spill) holds = true;
    }
    return holds;
}

/** When what `hoursHold` says next changes, within a week; undefined for never, or where it can't tell */
export function hoursChange(rules: HoursRule[], at: Date, holiday?: HolidayAt): Date | undefined {
    const now = hoursHold(rules, at, holiday);
    if (now === undefined) return undefined;
    const marks = new Set([0]);
    for (const s of rules.flatMap(r => r.spans ?? [])) for (const p of [s.from, s.to]) if (p) marks.add(p.at % dayMinutes);
    const sorted = [...marks].sort((a, b) => a - b);
    for (let day = 0; day <= 7; day++) {
        for (const mark of sorted) {
            const then = new Date(at.getFullYear(), at.getMonth(), at.getDate() + day, 0, mark);
            if (then <= at) continue;
            if (hoursHold(rules, then, holiday) !== now) return then;
        }
    }
    return undefined;
}
