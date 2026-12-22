/*
 * Conditional restrictions as rules (wiki: Conditional restrictions; plan: Conditional restrictions): `<value> @
 * <condition>; …`, each condition its parts joined by `AND`. A rule left alone is written back as it was, whatever its
 * spacing and brackets; one changed is written as the wiki does (`no @ (Mo-Fr 07:00-10:00 AND weight>7.5)`). Rules are
 * never reordered here: within a tag the last one that matches wins.
 *
 * The engine reads the same values to draw lanes and find routes (tags/conditional.rs); both are kept to the wiki's
 * examples in `fixtures/tags/conditional.json`.
 */
import { isAccessMode } from './access';
import { readHours } from './opening_hours';

export type ConditionKind = 'time' | 'vehicle' | 'purpose' | 'user' | 'weather' | 'season' | 'hazmat' | 'stay' | 'unknown';

export interface ConditionPart {
    kind: ConditionKind;
    /** as written: `Mo-Fr 07:00-10:00`, `weight>7.5`, `delivery` */
    text: string;
    /** what is compared (`weight`, `stay`), how, and with what, for a vehicle's property and a stay */
    property?: string;
    op?: string;
    amount?: string;
}

export interface ConditionalRule {
    value: string;
    parts: ConditionPart[];
    /** the rule as tagged, while it is unchanged */
    written?: string;
}

export type ConditionalProblem = 'no_condition' | 'empty_value' | 'bracketed_value' | 'unbracketed_semicolon' | 'lower_case_and' |
    'unknown_condition' | 'bad_time' | 'bad_number' | 'unbalanced_brackets' | 'time_left_out' | 'purpose_pointless';

export interface ConditionalRead {
    rules: ConditionalRule[];
    problems: { code: ConditionalProblem; rule?: number; text?: string; at?: number }[];
}

/** a vehicle's properties the wiki compares, with their units where it isn't given */
export const vehicleProperties = ['weight', 'weightrating', 'axleload', 'length', 'width', 'height', 'draught', 'wheels', 'axles', 'occupants'] as const;
export const conditionPurposes = ['destination', 'delivery', 'customers', 'private', 'permit', 'agricultural', 'forestry'] as const;
/** the user groups the wiki names besides the transport modes, those most used first */
export const conditionUsers = ['disabled', 'residents', 'emergency', 'doctor', 'trailer', 'articulated', 'female', 'male'] as const;
export const conditionWeather = ['wet', 'snow'] as const;
export const conditionSeasons = ['winter', 'summer'] as const;
export const conditionOps = ['>', '>=', '<', '<=', '='] as const;

const comparison = new RegExp(`^(weightrating|${vehicleProperties.filter(p => p !== 'weightrating').join('|')}|stay)\\s*(<=|>=|<|>|=)\\s*(.*)$`);

/** Splits at a separator outside brackets; false in `balanced` where brackets don't close */
export function splitOutside(text: string, separator: string): { parts: string[]; balanced: boolean } {
    const parts: string[] = [];
    let depth = 0;
    let start = 0;
    for (let i = 0; i < text.length; i++) {
        if (text[i] === '(') depth++;
        else if (text[i] === ')') depth--;
        else if (depth === 0 && text.startsWith(separator, i)) {
            parts.push(text.slice(start, i));
            start = i + separator.length;
            i = start - 1;
        }
    }
    parts.push(text.slice(start));
    return { parts, balanced: depth === 0 };
}

/** The text inside one pair of brackets round all of it, or undefined where it has none */
function inBrackets(text: string): string | undefined {
    if (!text.startsWith('(') || !text.endsWith(')')) return undefined;
    const inner = text.slice(1, -1);
    let depth = 0;
    for (const ch of inner) {
        if (ch === '(') depth++;
        if (ch === ')') depth--;
        if (depth < 0) return undefined;
    }
    return depth === 0 ? inner : undefined;
}
const bare = (text: string) => (inBrackets(text) ?? text).trim();

/** What one part of a condition says */
export function readPart(written: string): ConditionPart {
    const text = bare(written);
    const compared = comparison.exec(text);
    if (compared) {
        const [, property, op, amount] = compared;
        return { kind: property === 'stay' ? 'stay' : 'vehicle', text, property, op, amount: amount.trim() };
    }
    if ((conditionSeasons as readonly string[]).includes(text)) return { kind: 'season', text };
    if ((conditionWeather as readonly string[]).includes(text)) return { kind: 'weather', text };
    if ((conditionPurposes as readonly string[]).includes(text)) return { kind: 'purpose', text };
    if (/^hazmat(:.+)?$/.test(text)) return { kind: 'hazmat', text };
    if ((conditionUsers as readonly string[]).includes(text) || isAccessMode(text)) return { kind: 'user', text };
    return { kind: readHours(text).rules ? 'time' : 'unknown', text };
}

/** Reads a conditional value into its rules, with what the wiki calls mistakes */
export function readConditional(value: string): ConditionalRead {
    const problems: ConditionalRead['problems'] = [];
    const { parts, balanced } = splitOutside(value.trim(), ';');
    if (!balanced) problems.push({ code: 'unbalanced_brackets' });
    const rules: { value: string; condition: string; written: string }[] = [];
    for (const part of parts) {
        if (!part.trim()) continue;
        const [first, ...rest] = splitOutside(part, '@').parts;
        if (rest.length) rules.push({ value: first.trim(), condition: rest.join('@').trim(), written: part.trim() });
        else if (rules.length) {
            // (no `@` of its own: the rest of the rule before, cut by a `;` that wasn't in brackets)
            const last = rules[rules.length - 1];
            last.condition += `; ${part.trim()}`;
            last.written += `; ${part.trim()}`;
            problems.push({ code: 'unbracketed_semicolon', rule: rules.length - 1 });
        } else {
            problems.push({ code: 'no_condition', rule: 0 });
            rules.push({ value: part.trim(), condition: '', written: part.trim() });
        }
    }
    return {
        problems,
        rules: rules.map((rule, k) => {
            if (!rule.value) problems.push({ code: 'empty_value', rule: k });
            else if (inBrackets(rule.value) !== undefined) problems.push({ code: 'bracketed_value', rule: k });
            const inner = bare(rule.condition);
            const upper = inner.replace(/ (and|And) /g, ' AND ');
            if (upper !== inner) problems.push({ code: 'lower_case_and', rule: k });
            const read = splitOutside(upper, ' AND ').parts.map(p => p.trim()).filter(Boolean).map(readPart);
            for (const part of read) {
                if (part.kind === 'unknown') {
                    problems.push(/\d/.test(part.text)
                        ? { code: 'bad_time', rule: k, text: part.text, at: readHours(part.text).error }
                        : { code: 'unknown_condition', rule: k, text: part.text });
                } else if (part.amount !== undefined && !/\d/.test(part.amount)) problems.push({ code: 'bad_number', rule: k, text: part.text });
            }
            return { value: rule.value, parts: read, written: rule.written };
        })
    };
}

/** A condition's text, its parts joined by `AND` */
export const conditionText = (parts: ConditionPart[]) => parts.map(p => p.text).join(' AND ');

/** A rule as the wiki writes it: spaces round the `@`, the condition in brackets */
export function ruleText(rule: ConditionalRule): string {
    return rule.parts.length ? `${rule.value} @ (${conditionText(rule.parts)})` : rule.value;
}

/** Rules back as a value: those unchanged as they were written; rules with no value or condition are left out */
export function writeConditional(rules: ConditionalRule[]): string {
    return rules.filter(rule => rule.written || (rule.value && rule.parts.length)).map(rule => rule.written ?? ruleText(rule)).join('; ');
}

/** The value as the wiki writes every rule, in the same order; undefined where that is how it is, or brackets don't close */
export function tidyConditional(value: string): string | undefined {
    const { rules, problems } = readConditional(value);
    if (problems.some(p => p.code === 'unbalanced_brackets')) return undefined;
    const text = rules.map(ruleText).join('; ');
    return text !== value.trim() ? text : undefined;
}

/** A comparison as the wiki writes it: `weight>7.5`, `stay<2 hours` */
export function comparePart(property: string, op: string, amount: string): ConditionPart {
    return { kind: property === 'stay' ? 'stay' : 'vehicle', text: `${property}${op}${amount.trim()}`, property, op, amount: amount.trim() };
}

/** the keys whose values say who may go or park, where a purpose means something */
const purposeMeansNothing = /^(maxstay|charge)(:|$)/;

/**
 * What the wiki's common errors are that only the key and its other tags show: a rule meant for the times of the one
 * before it (`no @ (09:00-17:00); destination @ (disabled)`: the second holds all day), and a purpose on a key it means
 * nothing for
 */
export function conditionalKeyProblems(key: string, read: ConditionalRead): ConditionalRead['problems'] {
    const out: ConditionalRead['problems'] = [];
    const timed = (rule: ConditionalRule) => rule.parts.some(p => p.kind === 'time');
    const base = key.replace(/^parking:(left|right|both):/, '');
    read.rules.forEach((rule, k) => {
        const purpose = rule.parts.find(p => p.kind === 'purpose');
        if (purpose && purposeMeansNothing.test(base)) out.push({ code: 'purpose_pointless', rule: k, text: purpose.text });
        const before = read.rules[k - 1];
        if (k > 0 && !timed(rule) && timed(before) && before.value === 'no' && rule.parts.every(p => p.kind === 'user') && rule.parts.length &&
            ['destination', 'delivery', 'customers'].includes(rule.value)) {
            out.push({ code: 'time_left_out', rule: k });
        }
    });
    return out;
}


/* ---------- one lane's or one part's text, for the callers that want a condition whole ---------- */

export interface Conditional {
    value: string;
    condition: string;
}

/** A conditional value's rules, each condition as one text without its brackets; null where one can't be read */
export function parseConditional(text: string | undefined): Conditional[] | null {
    if (!text?.trim()) return [];
    const { rules, problems } = readConditional(text);
    if (problems.some(p => ['no_condition', 'empty_value', 'unbracketed_semicolon', 'unbalanced_brackets'].includes(p.code))) return null;
    return rules.map(rule => ({ value: rule.value, condition: conditionText(rule.parts) }));
}

/** Writes rules back, each condition in brackets */
export function formatConditional(parts: Conditional[]): string {
    return parts.filter(p => p.value && p.condition).map(p => `${p.value} @ (${p.condition})`).join('; ');
}
