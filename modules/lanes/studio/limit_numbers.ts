import { t } from '../../core/localizer';
import { faceOf, signLine, type Drawing } from '../engine/pictures';
import { formattedLimit } from '../model/limits';
import { limitSignTags } from '../model/road_limits';
import { needsNumber, type SignRule } from '../model/sign_rules';
import { speedLimits } from '../model/speed_limits';
import { faceMeasure } from '../ui/sign_face';

/** The numbers on limit signs, for the Limits and Signs modes and a sign's editor */

/** Which limit a sign's tag is, for its name on the row (`maxweightrating:hgv` → `maxweightrating_hgv`) */
export function limitLabel(rule: SignRule): string {
    const [key, value] = rule.tags[0];
    const id = value === 'discouraged' ? 'unsuitable' : key.replace(/:/g, '_');
    return t(`_lanes.studio.limits.${id}`, { default: rule.name || `${key}=${value}` });
}

/** A number as the sign's unit is tagged: `14'6"` for feet and inches, a dot for the decimal point */
export function limitNumber(rule: SignRule, value: string): string {
    const key = rule.tags[0][0].split(':')[0];
    const typed = value.trim();
    if (rule.unit === 'ft') {
        const m = /^(\d+)(?:\s*(?:ft|'|\s)\s*(\d+)?\s*(?:in|")?)?$/i.exec(typed);
        if (m) return `${m[1]}'${m[2] ?? '0'}"`;
    }
    return formattedLimit(key, typed) ?? typed;
}

/** the numbers signed most, offered for each unit and kind of limit */
const commonNumbers: Record<string, string[]> = {
    'maxheight m': ['2.1', '2.5', '3.0', '3.5', '3.8', '4.0', '4.2', '4.4'], 'maxheight ft': ['6\'6"', '10\'0"', '12\'6"', '13\'6"', '14\'6"', '15\'6"'],
    'maxwidth m': ['2', '2.1', '2.3', '2.5', '3'], 'maxwidth ft': ['6\'6"', '7\'0"', '7\'6"'], 'maxlength m': ['7', '9', '10', '12', '18'],
    'maxaxleload t': ['2', '5', '8', '10', '11.5']
};
const weights: Record<string, string[]> = { st: ['3', '5', '8', '10', '15'], lt: ['3', '5', '10', '17'], lbs: ['6000', '10000', '20000'] };
/** The numbers met most on a sign, to pick from */
export const numbersFor = (rule: SignRule): string[] => (rule.unit === 'mph' || /speed/.test(rule.tags[0][0])
    ? speedLimits[rule.unit === 'mph' ? 'mph' : 'km/h'].map(String) : commonNumbers[`${rule.tags[0][0].split(':')[0]} ${rule.unit}`] ?? weights[rule.unit] ?? ['3', '3.5', '7.5', '12', '16', '18', '26']);

const often: Record<string, string> = { t: '7.5', st: '10', lt: '10', lbs: '10000', 'maxheight m': '4.0', 'maxheight ft': '13\'6"', 'maxlength m': '12', 'maxaxleload t': '10' };

/** The number a sign starts with: one met often */
export const firstNumber = (rule: SignRule) => often[`${rule.tags[0][0].split(':')[0]} ${rule.unit}`] ?? often[rule.unit] ?? numbersFor(rule)[0];

/** the sign a rule is of: the country's, or where the country's isn't known one that shows the same */
const codeOf = (country: string, rule: SignRule) => (rule.code ? `${country}:${rule.code}`
    : rule.tags[0][1] === 'discouraged' ? 'GB:820' : rule.tags[0][0] === 'hazmat' ? 'GB:622.8' : '');
const ringed = (rule: SignRule, value: string) => faceOf(`limit:${rule.tags[0][0].split(':')[0]}`, value, faceMeasure);

/** A limit's sign, with its number where the sign has room for it */
export function limitPicture(country: string, rule: SignRule, value: string): Drawing {
    const code = codeOf(country, rule);
    return code && signLine(code) ? faceOf(code, value, faceMeasure) : ringed(rule, value);
}

/** The number on a limit's sign: the sign itself, or the number in a ring where the sign is a picture (a lorry) */
export function numberPicture(country: string, rule: SignRule, value: string): Drawing {
    const code = codeOf(country, rule);
    return code && signLine(code)?.line.includes('#') ? faceOf(code, value, faceMeasure) : ringed(rule, value);
}

/** What a sign writes with a number, as `key=value, …` */
export const writesText = (rule: SignRule, value: string) => (limitSignTags(rule, needsNumber(rule) ? value || '…' : value) ?? []).map(tag => tag.join('=')).join(', ');
