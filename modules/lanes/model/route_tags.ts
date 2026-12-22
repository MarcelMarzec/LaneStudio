import { osmcProblems, type OsmcProblem } from './osmc_symbol';
import { recreationalRoutes } from './relation_types';
import { transitRoutes } from './relation_kinds';

/*
 * A route relation's own tags, against the wiki's table of them (Relation:route#Tags): how times, lengths, climbs and
 * colours are written, the waymark (`osmc:symbol`), the scope of a walking or cycle route, and tags that belong on
 * the route's ways.
 */

export interface RouteTagProblem {
    code: OsmcProblem | 'route_time' | 'route_length' | 'route_climb' | 'route_colour' | 'route_interval' | 'route_scope' | 'route_access' | 'route_unnamed';
    key: string;
    values: Record<string, string>;
    /** the tag's value put right, where that is sure */
    fixed?: string;
}

/** HH:MM:SS, H:MM:SS, HH:MM, H:MM, MM or M (wiki: Key:duration, Key:interval) */
const time = /^(\d{1,3}|\d{1,2}:[0-5]\d(:[0-5]\d)?)$/;
/** `90 min`, `90min`: minutes, however they are written */
const minutes = /^(\d{1,3})\s*(min|mins|minutes|m|')$/i;

/** A number, with a unit after a space if any (wiki: Map Features/Units) */
const length = /^\d+(\.\d+)?( (km|m|mi|nmi|ft))?$/;
const climb = /^\d+(\.\d+)?( (m|ft))?$/;

function fixLength(value: string, units: string): string | undefined {
    const found = new RegExp(`^(\\d+)(?:[.,](\\d+))?\\s*(${units})?$`, 'i').exec(value.trim());
    if (!found) return undefined;
    const [, whole, part, unit] = found;
    // (`1,500` could be one and a half or fifteen hundred)
    if (value.includes(',') && part?.length === 3) return undefined;
    return whole + (part ? `.${part}` : '') + (unit ? ` ${unit.toLowerCase()}` : '');
}

/** CSS's names for colours aren't all listed: a name is letters only, and the browser knows whether it is one */
export const isColour = (value: string) => /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(value) || (/^[a-z]+$/i.test(value) && (typeof CSS === 'undefined' || !CSS.supports || CSS.supports('color', value)));

/** The letters a scope ends in, by what the route is for: `ncn` a national cycling network (wiki: Key:network) */
const scopeFor: Record<string, string> = { hiking: 'wn', foot: 'wn', walking: 'wn', bicycle: 'cn', mtb: 'cn', horse: 'hn', canoe: 'pn' };
const scope = /^([inrl])(wn|cn|hn|pn)$/;

/** Who may use a way is each way's own (wiki: Relation:route: "Access tags should be applied to member ways") */
const accessKeys = ['access', 'vehicle', 'motor_vehicle', 'foot', 'bicycle', 'horse'];

export function routeTagProblems(tags: Tags): RouteTagProblem[] {
    const out: RouteTagProblem[] = [];
    const route = tags.route ?? tags.route_master;
    const transit = !!route && transitRoutes.includes(route);
    const symbol = tags['osmc:symbol'];
    if (symbol !== undefined) {
        for (const { code, part, fixed } of osmcProblems(symbol)) out.push({ code, key: 'osmc:symbol', values: { value: symbol, part: part ?? '' }, fixed });
    }
    for (const key of ['duration', 'interval']) {
        const value = tags[key];
        if (value === undefined || time.test(value)) continue;
        out.push({ code: 'route_time', key, values: { key, value }, fixed: minutes.exec(value)?.[1] });
    }
    if (tags.interval !== undefined && route && !transit) out.push({ code: 'route_interval', key: 'interval', values: { key: 'interval' } });
    if (tags.distance !== undefined && !length.test(tags.distance)) {
        out.push({ code: 'route_length', key: 'distance', values: { value: tags.distance }, fixed: fixLength(tags.distance, 'km|mi|nmi|m|ft') });
    }
    for (const key of ['ascent', 'descent']) {
        if (tags[key] !== undefined && !climb.test(tags[key])) out.push({ code: 'route_climb', key, values: { key, value: tags[key] }, fixed: fixLength(tags[key], 'm|ft') });
    }
    if (tags.colour !== undefined && !isColour(tags.colour)) {
        const fixed = /^([0-9a-f]{3}|[0-9a-f]{6})$/i.test(tags.colour) ? `#${tags.colour}` : undefined;
        out.push({ code: 'route_colour', key: 'colour', values: { value: tags.colour }, fixed });
    }
    const wide = scope.exec(tags.network ?? '');
    const letters = scopeFor[route ?? ''];
    if (wide && letters && wide[2] !== letters) {
        out.push({ code: 'route_scope', key: 'network', values: { value: tags.network, route: route! }, fixed: wide[1] + letters });
    }
    if (route && !transit) {
        // (a mode's own key can say what a route is for, as `horse=yes` on a cycle route riders may use too)
        const keys = accessKeys.filter(key => tags[key] !== undefined && !(recreationalRoutes.includes(route) && ['foot', 'bicycle', 'horse'].includes(key)));
        for (const key of keys) out.push({ code: 'route_access', key, values: { tag: `${key}=${tags[key]}` } });
    }
    return out;
}
