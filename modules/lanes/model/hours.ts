/*
 * Whether a condition of a conditional restriction holds at a time (wiki: Conditional restrictions, Key:opening_hours):
 * the times part, in the opening hours syntax most restrictions use: months (`Mar-Oct`), weekdays (`Mo-Fr`, `Sa,Su`),
 * times (`07:00-10:00,16:00-19:00`, past midnight as `22:00-06:00` or `22:00-30:00`), `24/7`, and `off`; rules apart
 * by `;`, a later one taking over the days it names. Anything else (a public holiday, sunrise, a date, a vehicle's
 * weight, `AND` with one) can't be told from the time alone: undefined, as the engine's answer says it is unsure.
 * The new engine reads the full syntax; this is the editor's own quick answer for drawing the map at a time.
 */

const DAYS = ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** the items a list like `Mo-We,Fr` names, by index into `names` (a range may wrap: `Fr-Mo`); null if it isn't one */
function listOf(text: string, names: string[]): Set<number> | null {
    const out = new Set<number>();
    for (const item of text.split(',')) {
        const [a, b] = item.split('-');
        const from = names.indexOf(a);
        const to = b === undefined ? from : names.indexOf(b);
        if (from < 0 || to < 0) return null;
        for (let k = from; ; k = (k + 1) % names.length) {
            out.add(k);
            if (k === to) break;
        }
    }
    return out;
}

/** minutes since midnight of `HH:MM` (up to 48:00), or null */
function minutes(text: string): number | null {
    const m = /^(\d{1,2}):(\d{2})$/.exec(text);
    if (!m) return null;
    const value = Number(m[1]) * 60 + Number(m[2]);
    return value <= 48 * 60 && Number(m[2]) < 60 ? value : null;
}

/** each `from-to` time span of a list like `07:00-10:00,16:00-19:00`, in minutes, or null */
function spansOf(text: string): [number, number][] | null {
    const out: [number, number][] = [];
    for (const item of text.split(',')) {
        const [a, b] = item.split('-');
        const from = minutes(a);
        const to = b === undefined ? null : minutes(b);
        if (from === null || to === null) return null;
        out.push([from, to]);
    }
    return out;
}

interface Rule {
    months: Set<number> | null;
    days: Set<number> | null;
    spans: [number, number][] | null;
    off: boolean;
}

function ruleOf(text: string): Rule | null {
    const rule: Rule = { months: null, days: null, spans: null, off: false };
    const words = text.trim().split(/\s+/).filter(Boolean);
    if (words.length === 1 && words[0] === '24/7') return rule;
    for (const word of words) {
        if (word === 'off' || word === 'closed') rule.off = true;
        else if (!rule.months && !rule.days && !rule.spans && listOf(word, MONTHS)) rule.months = listOf(word, MONTHS);
        else if (!rule.days && !rule.spans && listOf(word, DAYS.slice(1).concat(DAYS[0]))) {
            // (Mo first, so `Mo-Su` runs through the week; back to Su = 0)
            rule.days = new Set([...listOf(word, DAYS.slice(1).concat(DAYS[0]))!].map(k => (k + 1) % 7));
        } else if (!rule.spans && spansOf(word)) rule.spans = spansOf(word);
        else return null;
    }
    return rule;
}

/** Whether the times of a condition hold at `at` (local time); undefined where the time alone can't tell */
export function timeHolds(condition: string, at: Date): boolean | undefined {
    const text = condition.trim().replace(/^\((.*)\)$/, '$1').trim();
    if (!text || /\bAND\b/i.test(text)) return undefined;
    const rules: Rule[] = [];
    for (const part of text.split(';')) {
        if (!part.trim()) continue;
        const rule = ruleOf(part);
        if (!rule) return undefined;
        rules.push(rule);
    }
    if (!rules.length) return undefined;
    const now = at.getHours() * 60 + at.getMinutes();
    const day = at.getDay();
    const yesterday = (day + 6) % 7;
    const month = at.getMonth();
    let holds = false;
    for (const rule of rules) {
        if (rule.months && !rule.months.has(month)) continue;
        const today = !rule.days || rule.days.has(day);
        const before = !rule.days || rule.days.has(yesterday);
        const spans = rule.spans ?? [[0, 24 * 60]];
        // a span past midnight from yesterday (`22:00-06:00`, `22:00-30:00`) still holds this morning
        const spill = before && spans.some(([a, b]) => (b < a && now < b) || (b > 24 * 60 && now < b - 24 * 60));
        const inside = today && spans.some(([a, b]) => b > a ? now >= a && now < b : now >= a);
        if (today) holds = !rule.off && (inside || spill);
        else if (spill) holds = !rule.off;
    }
    return holds;
}

/** The value of a conditional key (`no @ (Mo-Fr 07:00-19:00); destination @ (Sa)`) at a time: the last rule that holds
 * wins; null where none does, undefined where one can't be told */
export function conditionalAt(rules: { value: string; condition: string }[], at: Date): string | null | undefined {
    let value: string | null = null;
    for (const rule of rules) {
        const holds = timeHolds(rule.condition, at);
        if (holds === undefined) return undefined;
        if (holds) value = rule.value;
    }
    return value;
}
