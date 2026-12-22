/*
 * Whether a condition of a conditional restriction holds at a time (wiki: Conditional restrictions): its times, in
 * opening hours syntax. Anything else (a date, sunrise, a vehicle's weight, `AND` with one) can't be told from the time
 * alone: undefined, as the engine's answer says it is unsure. This is the editor's own quick answer for drawing the map
 * at a time; the engine reads the full syntax.
 */
import { hoursHold, readHours, type HolidayAt } from './opening_hours';

/** Whether the times of a condition hold at `at` (local time); undefined where the time alone can't tell */
export function timeHolds(condition: string, at: Date, holiday?: HolidayAt): boolean | undefined {
    const text = condition.trim().replace(/^\((.*)\)$/, '$1').trim();
    if (!text || /\bAND\b/i.test(text)) return undefined;
    const { rules } = readHours(text);
    return rules && hoursHold(rules, at, holiday);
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
