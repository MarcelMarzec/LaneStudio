import { t } from '../../core/localizer';
import { spanText, weekOf, weekRows, type HoursRule, type HoursSpan, type WeekRow } from '../model/opening_hours';

/*
 * Opening hours in plain English (plan: Opening hours, "the week as words"): `Mo-Fr 08:00-18:00; PH off` reads "Monday
 * to Friday 08:00 to 18:00; closed on public holidays". What has no words here (dates, comments) is given as written.
 */

export const dayWord = (row: number) => t(`_lanes.hours.days.${weekRows[row]}`);

/** `a, b and c` */
export function listWords(items: string[]): string {
    if (items.length < 2) return items[0] ?? '';
    return t('_lanes.hours.and', { a: items.slice(0, -1).join(', '), b: items[items.length - 1] });
}

/** Rows in words: "Monday to Friday", "Saturday and public holidays", "every day" */
export function dayWords(rows: number[]): string {
    const out: string[] = [];
    const days = rows.filter(r => r < 7).sort((a, b) => a - b);
    if (days.length === 7) out.push(t('_lanes.hours.every_day'));
    for (let i = 0; i < days.length && days.length < 7;) {
        let j = i;
        while (j + 1 < days.length && days[j + 1] === days[j] + 1) j++;
        if (j - i >= 2) out.push(t('_lanes.hours.to', { from: dayWord(days[i]), to: dayWord(days[j]) }));
        else for (let k = i; k <= j; k++) out.push(dayWord(days[k]));
        i = j + 1;
    }
    return listWords([...out, ...rows.filter(r => r >= 7).sort((a, b) => a - b).map(dayWord)]);
}

const pointWord = (at: string) => at.replace(/^\((.*)\)$/, '$1');

/** Times in words: "08:00 to 12:00 and 13:00 to 17:30", "all day", "from 17:00" */
export function spanWords(spans: HoursSpan[]): string {
    return listWords(spans.map(span => {
        const [from, to] = spanText({ ...span, more: false, every: undefined }).split(/-(?![^(]*\))/).map(pointWord);
        if (from === '00:00' && to === '24:00') return t('_lanes.hours.all_day');
        if (!to) return span.more ? t('_lanes.hours.from', { from }) : from;
        return t(span.more ? '_lanes.hours.to_more' : '_lanes.hours.to', { from, to });
    }));
}

/** A rule a week can't hold: its dates and days as written, then its times */
function ruleWords(rule: HoursRule): string {
    const when = [rule.dates, rule.oddDays ? rule.head.replace(rule.dates, '').replace(/^\s*:|:?\s*$/g, '').trim()
        : rule.days ? dayWords([...rule.days]) : ''].filter(Boolean).join(', ');
    const times = rule.spans ? spanWords(rule.spans) : '';
    const said = [when, times].filter(Boolean).join(' ');
    const state = rule.state === 'off' ? t('_lanes.hours.closed_when', { when: said || t('_lanes.hours.otherwise') })
        : rule.state === 'unknown' ? t('_lanes.hours.unknown_when', { when: said }) : said;
    const text = [state, rule.comment && `“${rule.comment}”`].filter(Boolean).join(' ');
    return rule.before.includes('||') ? t('_lanes.hours.or_else', { rule: text }) : text;
}

/** A whole value in words */
export function hoursWords(rules: HoursRule[]): string {
    if (rules.length === 1 && rules[0].text === '24/7') return t('_lanes.hours.always');
    const week = weekOf(rules);
    const groups: { rows: number[]; row: WeekRow }[] = [];
    week.rows.forEach((row, k) => {
        if (!row) return;
        const same = groups.find(g => g.row.off === row.off && g.row.spans.map(spanText).join() === row.spans.map(spanText).join());
        if (same) same.rows.push(k);
        else groups.push({ rows: [k], row });
    });
    const open = groups.filter(g => !g.row.off).map(g => {
        const times = spanWords(g.row.spans);
        // (days alone, as conditions have them: "Saturday and Sunday")
        return week.bare && times === t('_lanes.hours.all_day') ? dayWords(g.rows) : `${dayWords(g.rows)} ${times}`;
    });
    const closed = groups.filter(g => g.row.off).map(g => t('_lanes.hours.closed_when', { when: dayWords(g.rows) }));
    const text = [...open, ...closed, ...week.others.map(ruleWords)].filter(Boolean).join('; ');
    return text.charAt(0).toUpperCase() + text.slice(1);
}
