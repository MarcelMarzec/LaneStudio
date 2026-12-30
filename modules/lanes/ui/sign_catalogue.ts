import { t } from '../../core/localizer';
import { faceOf, signLine, type Drawing } from '../engine/pictures';
import { signTable } from '../engine/sign_table';
import { needsNumber, type SignRule } from '../model/sign_rules';
import { faceMeasure } from './sign_face';
import { isSpeedLimit, signNameKey, signsWithValue, ukSignCodes, type SignChoice } from '../model/signs';

/*
 * Every sign a country puts up, for the Signs mode and a sign's editor to pick from: the signs Lane Studio draws
 * (`engine/sign_table.ts`) and those its region profile says the meaning of, named, in groups, with their versions.
 */

/** The groups the signs are in, in the order shown; cameras and message signs are signs here too, as they are placed alike */
export const signGroups = ['speed', 'cameras', 'limits', 'who', 'turns', 'priority', 'parking', 'warnings', 'information'] as const;
export type SignGroup = typeof signGroups[number];

export interface SignEntry {
    code: SignChoice;
    name: string;
    group: SignGroup;
    /** what it means on the road, where the region's profile says */
    rule?: SignRule;
    /** it carries a number */
    numbered: boolean;
}

/** Cameras and message signs, placed and edited as the signs are */
export const cameraChoices: SignChoice[] = ['camera:speed', 'camera:red_light', 'message'];
export const isCamera = (code: string) => code.startsWith('camera:');

const cameraFaces: Record<string, string> = { 'camera:speed': 'lanes-camera', 'camera:red_light': 'lanes-camera-red-light', message: 'lanes-message' };

/** A sign's picture with its number, as the map draws it */
export const entryFace = (code: string, value = ''): Drawing => faceOf(cameraFaces[code] ?? code, value, faceMeasure);

const TURNS = /^(ahead|right|left|left-right|ahead-right|ahead-left|keep-left|keep-right|one-way|one-way-left|roundabout|two-way|overtaking|oncoming|u-turn)$/;

/** Which group a sign is in, by what it shows and means */
function groupOf(line: string, code: string, rule: SignRule | undefined): SignGroup {
    const space = line.indexOf(' ');
    const [frame, what] = space < 0 ? [line, ''] : [line.slice(0, space), line.slice(space + 1)];
    const keys = (rule?.tags ?? []).map(([key]) => key);
    if (keys.some(key => /^(max|min)speed/.test(key)) || isSpeedLimit(code) || /^(national|limit-us|(end-)?zone)$/.test(frame) || /^(end|order|end-order|white) #$/.test(line)) return 'speed';
    if (/^ban #/.test(line) || keys.some(key => /^max/.test(key))) return 'limits';
    if (/^(yield|stop|priority|priority-over|end-priority)$/.test(frame) || what === '@oncoming') return 'priority';
    if (/^(warn|warn-yellow|diamond|diamond-red|saltire|crossbuck|rail-ahead|chevron|beacon)$/.test(frame)) return 'warnings';
    if (/parking|no-stopping/.test(line)) return 'parking';
    if (/^(bar|no-entry|one-way|one-way-black)$/.test(frame) || (/^(ban|order|end)$/.test(frame) && what.split('+').every(part => TURNS.test(part.replace('@', ''))) && what)) return 'turns';
    if (/^(ban|order|end-order|end)$/.test(frame) || keys.some(key => /^(access|vehicle|motor_vehicle|hgv|foot|bicycle|horse|bus|goods)/.test(key))) return 'who';
    return 'information';
}

/** A picture's name: `temaki-bus+maki-bicycle` is "buses and cycles" */
function pictureName(what: string): string {
    if (!what) return '';
    if (what.startsWith('#')) return t(`_lanes.signs.pictures.limit_${what.slice(1) || 'number'}`);
    const words = what.split('+').map(part => part.startsWith('"') ? part.slice(1, -1)
        : t(`_lanes.signs.pictures.${part.replace(/^@/, '').replace(/^(maki|temaki|pinhead)-/, '').replace(/-/g, '_')}`, { default: part.replace(/^@/, '') }));
    return words.join(' + ');
}

/** A sign's name: the profile's or the picker's, else what it shows (`warn @roundabout`: Warning: roundabout) */
function nameOf(code: string, line: string, rule: SignRule | undefined): string {
    const own = t(`_lanes.signs.names.${signNameKey(code)}`, { default: '' });
    if (own || rule?.name) return own || rule!.name;
    const space = line.indexOf(' ');
    const [frame, what] = space < 0 ? [line, ''] : [line.slice(0, space), line.slice(space + 1)];
    const key = frame.replace(/-/g, '_');
    const name = what ? t(`_lanes.signs.frames.${key}`, { what: pictureName(what), default: pictureName(what) }) : t(`_lanes.signs.plain.${key}`, { default: code });
    return name.charAt(0).toUpperCase() + name.slice(1);
}

const catalogues = new Map<string, SignEntry[]>();

/** Every sign of a country, those its profile gives a meaning first; the UK's where the country has none */
export function signCatalogue(country: string, rules: SignRule[]): SignEntry[] {
    const own = signTable[country] || rules.length ? country : 'GB';
    const key = `${own} ${rules.length}`;
    const known = catalogues.get(key);
    if (known) return known;
    const codes = new Set<string>();
    if (own === 'GB') for (const code of ukSignCodes) codes.add(code.slice(3));
    for (const rule of rules) codes.add(rule.code);
    for (const code of Object.keys(signTable[own] ?? {})) codes.add(code);
    const signs = [...codes].map((number): SignEntry => {
        const code: SignChoice = `${own}:${number}`;
        const rule = rules.find(r => r.code === number && !r.variant);
        const line = signLine(code)?.line ?? '';
        return {
            code, rule, name: nameOf(code, line, rule), group: groupOf(line, code, rule),
            numbered: rule ? needsNumber(rule) : signsWithValue.has(code) || /#/.test(line)
        };
    });
    const cameras = cameraChoices.map((code): SignEntry => ({
        code, name: t(`_lanes.signs.names.${signNameKey(code)}`), group: 'cameras', numbered: code === 'camera:speed'
    }));
    const all = [...signs, ...cameras];
    if (catalogues.size > 20) catalogues.clear();
    catalogues.set(key, all);
    return all;
}

/** A sign's number without the letters that tell its versions apart: `GB:957L` is `GB:957`, `GB:670V20` is `GB:670` */
const plainCode = (code: string) => code.replace(/^([A-Z]{2}:[A-Z]*-?\d+(?:[.-]\d+)*)[A-Za-z]\w*$/, '$1');
/** What a sign shows whichever side it is for: keep left and keep right are versions of one sign */
const eitherSide = (code: string) => (signLine(code)?.line ?? code).replace(/\b(left|right)\b/g, 'side');
/** What a limit's sign limits: a weight in tonnes and one in long tons are versions of one sign */
const limited = ({ rule }: SignEntry) => rule?.tags[0]?.[0].match(/^max(weight|height|width|length|axleload)/)?.[1];

/** The versions of a sign, itself among them: the other side's, other units', other plates of the same number; none when it has only the one */
export function signVersions(all: SignEntry[], entry: SignEntry): SignEntry[] {
    if (entry.group === 'cameras') return all.filter(other => other.group === 'cameras');
    const same = (other: SignEntry) => other === entry || (other.group === entry.group && (
        plainCode(other.code) === plainCode(entry.code) || (!!limited(entry) && limited(other) === limited(entry)) ||
        // (every speed limit shows the same with its number left out)
        (!/#/.test(eitherSide(entry.code)) && eitherSide(other.code) === eitherSide(entry.code))
    ));
    const found = all.filter(same);
    return found.length > 1 ? found : [];
}

/** The signs that typed text finds, by their number or their name; all of them when it is empty */
export function findSigns(all: SignEntry[], typed: string): SignEntry[] {
    const words = typed.trim().toLowerCase().split(/\s+/).filter(Boolean);
    return all.filter(({ code, name }) => words.every(word => `${code} ${name}`.toLowerCase().includes(word)));
}
