import { transitRoutes } from './relation_kinds';

/*
 * The relation types of the wiki (Key:type#Established relations, #Uncommon relations and each type's page), with the
 * roles their members can have. The member editor offers these roles first, the checks say when one isn't among them
 * or a needed one is missing, and New relation makes the types offered here.
 */

/** What a member can be: `area` is a closed way or a multipolygon */
export type MemberKind = 'node' | 'way' | 'area' | 'relation';

export interface RelationRole {
    role: string;
    of: MemberKind[];
    /** how many of them there have to be, and can be */
    min?: number;
    max?: number;
    /** read, but not offered: the wiki has replaced it */
    old?: boolean;
}

export interface RelationType {
    type: string;
    /** its page, as written after https://wiki.openstreetmap.org/wiki/ */
    wiki: string;
    /**
     * `offered`: made by New relation; `read`: its use is disputed or it adds nothing for most features, so it is
     * edited and checked where it is mapped, never offered; `proposed`: read and listed only
     */
    use: 'offered' | 'read' | 'proposed';
    roles: RelationRole[];
    /** any other role is one too (the wiki gives none, or leaves them open) */
    open?: boolean;
}

const role = (name: string, of: string, more: Partial<RelationRole> = {}): RelationRole => ({ role: name, of: of.split(' ') as MemberKind[], ...more });
const roles = (names: string, of: string, more?: Partial<RelationRole>) => names.split(' ').map(name => role(name, of, more));

const types: RelationType[] = [
    { type: 'multipolygon', wiki: 'Relation:multipolygon', use: 'offered', roles: [role('outer', 'way area', { min: 1 }), role('inner', 'way area'), role('', 'way area', { old: true })] },
    { type: 'boundary', wiki: 'Relation:boundary', use: 'offered', roles: [
        role('outer', 'way area', { min: 1 }), role('inner', 'way area'), role('admin_centre', 'node', { max: 1 }), role('label', 'node', { max: 1 }),
        role('subarea', 'relation'), role('', 'way area', { old: true })
    ] },
    { type: 'route', wiki: 'Relation:route', use: 'offered', roles: [] },
    { type: 'route_master', wiki: 'Relation:route_master', use: 'offered', roles: [role('', 'relation', { min: 1 })] },
    { type: 'superroute', wiki: 'Relation:superroute', use: 'offered', roles: [role('', 'relation', { min: 1 }), ...roles('main alternative excursion approach connection', 'relation')] },
    { type: 'network', wiki: 'Relation:network', use: 'read', roles: [role('', 'node way area relation'), role('connection', 'relation'), role('line', 'way'), role('substation', 'area')], open: true },
    { type: 'restriction', wiki: 'Relation:restriction', use: 'offered', roles: [role('from', 'way', { min: 1 }), role('via', 'node way', { min: 1 }), role('to', 'way', { min: 1 })] },
    { type: 'connectivity', wiki: 'Relation:connectivity', use: 'offered', roles: [role('from', 'way', { min: 1, max: 1 }), role('via', 'node way', { min: 1 }), role('to', 'way', { min: 1, max: 1 })] },
    { type: 'destination_sign', wiki: 'Relation:destination_sign', use: 'offered', roles: [
        role('from', 'node way'), role('intersection', 'node'), role('to', 'node way', { min: 1, max: 1 }), role('sign', 'node'), role('via', 'way')
    ] },
    { type: 'enforcement', wiki: 'Relation:enforcement', use: 'offered', roles: [
        role('device', 'node way area', { min: 1 }), role('from', 'node'), role('to', 'node'), role('section', 'way'), role('force', 'node')
    ] },
    { type: 'traffic_mirror', wiki: 'Relation:traffic_mirror', use: 'offered', roles: [
        role('mirror', 'node', { min: 1, max: 1 }), role('from', 'node', { min: 1, max: 1 }), role('to', 'node', { min: 1, max: 1 }), role('visible', 'way node')
    ] },
    { type: 'public_transport', wiki: 'Tag:public_transport=stop_area', use: 'offered', roles: [] },
    { type: 'site', wiki: 'Relation:site', use: 'offered', roles: [role('', 'node way area relation'), role('perimeter', 'way area')], open: true },
    { type: 'waterway', wiki: 'Relation:waterway', use: 'offered', roles: [
        role('', 'way relation'), role('main_stream', 'way relation'), role('side_stream', 'way relation'), role('spring', 'node', { max: 1 }), role('mouth', 'node')
    ] },
    { type: 'building', wiki: 'Relation:building', use: 'read', roles: [role('outline', 'area', { min: 1, max: 1 }), role('part', 'area', { min: 1 }), role('ridge', 'way'), role('edge', 'way')], open: true },
    { type: 'multilinestring', wiki: 'Relation:multilinestring', use: 'read', roles: [role('', 'way', { min: 1 })] },
    { type: 'associatedStreet', wiki: 'Relation:associatedStreet', use: 'read', roles: [
        role('street', 'way', { min: 1 }), role('house', 'node way area relation', { min: 1 }), ...roles('addr:houselink address', 'node way area relation', { old: true })
    ] },
    { type: 'street', wiki: 'Relation:street', use: 'read', roles: [role('street', 'way area', { min: 1 }), ...roles('address house associated', 'node way area relation')], open: true },
    { type: 'bridge', wiki: 'Relation:bridge', use: 'proposed', roles: [...roles('across under on_bridge', 'way'), role('outline', 'area'), role('edge', 'way area')], open: true },
    { type: 'tunnel', wiki: 'Relation:tunnel', use: 'proposed', roles: [role('through', 'way'), role('outline', 'area'), role('edge', 'way')], open: true }
];

const byType = new Map(types.map(t => [t.type, t]));

export const relationTypes: readonly RelationType[] = types;

/** Routes walked, cycled, ridden or paddled for pleasure (wiki: Roles for recreational route relations#Applies to) */
export const recreationalRoutes = ['hiking', 'foot', 'walking', 'bicycle', 'mtb', 'horse', 'canoe', 'inline_skates', 'running', 'nordic_walking', 'via_ferrata'];
/** Winter sports' routes, whose page gives roles of their own (wiki: Tag:route=piste) */
export const pisteRoutes = ['piste', 'ski'];

const sideRoles = roles('stop stop_entry_only stop_exit_only platform platform_entry_only platform_exit_only', 'node way area relation');

/** A route's roles, by what runs on it (wiki: Relation:route#Members, Tag:route=fitness_trail, Tag:route=piste) */
function routeRoles(route: string | undefined): RelationRole[] {
    const line = [role('', 'way relation')];
    if (route && transitRoutes.includes(route)) {
        return [
            ...sideRoles, ...line, ...roles('hail_and_ride reverse', 'way'), ...roles('forward backward', 'way', { old: true }),
            role('route', 'way', { old: true })
        ];
    }
    const either = [...line, ...roles('forward backward', 'way')];
    const beside = roles('guidepost milestone information', 'node way area');
    if (route === 'fitness_trail') return [...either, role('station', 'node way area', { min: 1 }), ...roles('start stop start_stop', 'node', { max: 1 }), ...beside];
    if (route && pisteRoutes.includes(route)) return [...either, ...roles('link shortcut variant', 'way'), role('start', 'node'), ...beside];
    if (route && recreationalRoutes.includes(route)) {
        return [...either, ...roles('main alternative excursion approach connection', 'way relation'), role('link', 'way'), ...beside];
    }
    return [...either, ...roles('north south east west', 'way relation'), role('link', 'way'), ...beside];
}

const stopAreaRoles: Record<string, RelationRole[]> = {
    stop_area: [role('stop', 'node'), role('platform', 'node way area relation'), role('', 'node way area relation'), role('entrance', 'node way')],
    stop_area_group: [role('', 'relation', { min: 1 })]
};

/** The type a relation is, with the roles its members can have; null for a type the wiki has no page for here */
export function relationType(tags: Tags): RelationType | null {
    const type = byType.get(tags.type ?? '');
    if (!type) return null;
    if (type.type === 'route') return { ...type, roles: routeRoles(tags.route) };
    if (type.type === 'public_transport') {
        const own = stopAreaRoles[tags.public_transport];
        const wiki = tags.public_transport === 'stop_area_group' ? 'Tag:public_transport=stop_area_group' : type.wiki;
        return own ? { ...type, wiki, roles: own } : { ...type, roles: stopAreaRoles.stop_area, open: true };
    }
    return type;
}

/** The roles to offer for a member of a kind, those of its kind first; the old ones never */
export function rolesFor(type: RelationType | null, kind: MemberKind | null): RelationRole[] {
    const offered = (type?.roles ?? []).filter(r => !r.old);
    if (!kind) return offered;
    return [...offered.filter(r => r.of.includes(kind)), ...offered.filter(r => !r.of.includes(kind))];
}

/** Whether a role is one of its type's (an old one is, and `forward:stop:1` is PTv1's) */
export function isKnownRole(type: RelationType, name: string): boolean {
    if (type.open || type.roles.some(r => r.role === name)) return true;
    return type.type === 'route' && /^((forward|backward):)?(stop|platform)(:\d+)?$/.test(name) && type.roles.some(r => r.role === 'stop');
}

/** The role a feature added to a relation of a type most likely has, from its own tags */
export function likelyRole(type: RelationType | null, tags: Tags, kind: MemberKind): string {
    const known = (name: string) => type?.roles.some(r => r.role === name && r.of.includes(kind));
    const guess = tags.public_transport === 'stop_position' || (kind === 'node' && ['stop', 'tram_stop'].includes(tags.railway)) ? 'stop'
        : tags.public_transport === 'platform' || tags.highway === 'bus_stop' || [tags.railway, tags.highway].includes('platform') ? 'platform'
        : ['subway_entrance', 'train_station_entrance'].includes(tags.railway) ? 'entrance'
        : tags.leisure === 'fitness_station' ? 'station'
        : ['guidepost'].includes(tags.information) ? 'guidepost'
        : tags.highway === 'milestone' ? 'milestone'
        : tags.tourism === 'information' ? 'information'
        : tags.highway === 'traffic_mirror' ? 'mirror'
        : tags.highway === 'speed_camera' || tags.man_made === 'surveillance' ? 'device'
        : tags.traffic_sign !== undefined ? 'sign'
        : tags.natural === 'spring' ? 'spring'
        : tags['building:part'] ? 'part'
        : tags.building && type?.type === 'building' ? 'outline'
        : tags['addr:housenumber'] ? 'house'
        : tags.highway && type?.type.toLowerCase().endsWith('street') ? 'street'
        : tags.place ? 'label'
        : null;
    if (guess && known(guess)) return guess;
    if (known('')) {
        // an empty role that is only read is an outer way's
        if (!type!.roles.some(r => r.role === '' && r.old)) return '';
    }
    return known('outer') ? 'outer' : '';
}
