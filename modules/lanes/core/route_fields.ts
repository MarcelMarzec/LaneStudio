import { localizer, t } from '../../core/localizer';
import { presetManager } from '../../presets';
import { uiFields } from '../../ui/fields';
import type { osmRelation } from '../../osm/relation';
import { memberLoc } from '../osm/route_order';
import { recreationalRoutes } from '../model/relation_types';
import { transitRoutes } from '../model/relation_kinds';
import { networkNames, networksOf } from '../model/road_networks';
import { fieldReference } from '../ui/lane_fields';
import type { InfoTopic } from '../ui/field_info';
import { uiFieldLanesOsmc } from '../ui/osmc_field';
import { countryAt } from './speed_unit';

/*
 * The fields of a route's relation (rework step 9c), and of the stops it calls at (9d): every key of the wiki's table (Relation:route#Tags) that iD's
 * route presets leave out, in iD's own field types. iD's route types keep the fields they have; the rest are in
 * "Add field", and shown when tagged.
 */

interface RouteField {
    key: string;
    type: string;
    info: InfoTopic;
    /** the values it offers, named in `_lanes.routes.fields.<id>.options` */
    options?: string[];
}

export const routeFields: Record<string, RouteField> = {
    osmc_symbol: { key: 'osmc:symbol', type: 'lanes_osmc', info: 'osmc_symbol' },
    symbol: { key: 'symbol', type: 'text', info: 'route_symbol' },
    state: { key: 'state', type: 'combo', info: 'route_state', options: ['proposed', 'alternate', 'temporary', 'connection'] },
    tourism: { key: 'tourism', type: 'combo', info: 'route_tourism', options: ['yes', 'only'] },
    version: { key: 'public_transport:version', type: 'combo', info: 'route_version', options: ['1', '2'] },
    network_road: { key: 'network', type: 'lanes_road_network', info: 'route_network', options: Object.keys(networkNames) },
    gtfs_route: { key: 'gtfs:route_id', type: 'text', info: 'gtfs_route' },
    gtfs_trip: { key: 'gtfs:trip_id:sample', type: 'text', info: 'gtfs_trip' },
    stop_routes: { key: 'route_ref', type: 'text', info: 'stop_routes' },
    stop_layout: { key: 'bus_stop:type', type: 'combo', info: 'stop_layout', options: ['bay', 'bulb', 'lane', 'parking_lane', 'terminal'] },
    stop_gtfs: { key: 'gtfs:stop_id', type: 'text', info: 'stop_gtfs' }
};
const own = (id: string) => `lanes/route/${id}`;

/** iD's network field with the networks of the country the route is in listed first */
function uiFieldLanesRoadNetwork(field: any, context: iD.Context) {
    const here = Object.create(field);
    here.type = 'networkCombo';
    here.options = [];
    const impl: any = (uiFields as any).networkCombo(here, context);
    const entityIDs = impl.entityIDs;
    impl.entityIDs = (ids: string[]) => {
        const relation = context.hasEntity(ids[0] as any) as osmRelation | undefined;
        const graph = context.graph();
        const loc = relation?.type === 'relation' ? relation.members.map(m => memberLoc(graph, m.id)).find(l => !!l) : undefined;
        here.options = networksOf(countryAt(loc ?? context.map().center() as [number, number])?.toUpperCase());
        return entityIDs(ids);
    };
    return impl;
}
(uiFieldLanesRoadNetwork as any).supportsMultiselection = false;

/** Which fields a route's relation has beside iD's, by its tags: shown at once, or in "Add field" */
export function fieldsForRoute(tags: Tags): { fields: string[]; more: string[] } {
    const route = tags.route ?? tags.route_master;
    const transit = !!route && transitRoutes.includes(route);
    const walked = !!route && recreationalRoutes.includes(route);
    const line = ['colour', 'distance', 'duration', 'roundtrip', own('state')];
    if (tags.type === 'route_master') return { fields: [], more: ['duration', own('tourism'), own('gtfs_route')] };
    return {
        fields: walked ? [own('osmc_symbol')] : [],
        more: [
            ...line, ...(walked ? [own('symbol'), 'ascent', 'descent'] : []), own('tourism'),
            ...(transit ? ['interval', own('version'), own('gtfs_route'), own('gtfs_trip')] : []),
            // (a route of any kind picked by its own value: every field of the table)
            ...(route ? [] : ['from', 'to', 'via', own('osmc_symbol'), own('symbol'), 'ascent', 'descent', 'interval', own('version')])
        ]
    };
}

/** Which a stop, a platform or a stop area has in "Add field" */
export function fieldsForStop(tags: Tags): string[] {
    const platform = tags.public_transport === 'platform' || tags.highway === 'bus_stop';
    if (!platform && !['stop_position', 'stop_area'].includes(tags.public_transport)) return [];
    const bus = tags.highway === 'bus_stop' || tags.bus === 'yes' || tags.trolleybus === 'yes';
    return [...(platform ? [own('stop_routes')] : []), ...(platform && bus ? [own('stop_layout')] : []), own('stop_gtfs')];
}

/** Adds them to iD's route types and stops */
export function laneStudioRouteFields() {
    (uiFields as any).lanes_osmc = uiFieldLanesOsmc;
    (uiFields as any).lanes_road_network = uiFieldLanesRoadNetwork;
    Promise.all([presetManager.ensureLoaded(), localizer.ensureLoaded()]).then(() => {
        const entries = Object.entries(routeFields);
        presetManager.merge({ fields: Object.fromEntries(entries.map(([id, { key, type, options }]) => [own(id), { key, type, label: id, ...(options ? { options } : {}) }])) } as any);
        localizer.mergeStrings('tagging', 'en', {
            presets: {
                fields: Object.fromEntries(entries.map(([id, { options }]) => [own(id), {
                    label: t(`_lanes.routes.fields.${id}.label`), terms: t(`_lanes.routes.fields.${id}.terms`),
                    ...(options ? { options: id === 'network_road' ? networkNames : Object.fromEntries(options.map(value => [value, t(`_lanes.routes.fields.${id}.options.${value}`)])) } : {})
                }]))
            }
        });
        for (const [id, { info }] of entries) {
            const field = presetManager.field(own(id)) as any;
            if (field) field.referenceComponent = () => fieldReference(info, `lanes-route-${id}`);
        }
        for (const preset of presetManager.collection as any[]) {
            const { tags, originalFields, originalMoreFields } = preset;
            if (tags && originalMoreFields && !preset.suggestion) {
                for (const id of fieldsForStop(tags)) if (!originalMoreFields.includes(id)) originalMoreFields.push(id);
            }
            if (!['route', 'route_master', 'superroute'].includes(tags?.type) || !originalFields || preset.suggestion) continue;
            const { fields, more } = fieldsForRoute(tags);
            // (iD's walking route's fields are its hiking route's: `{type/route/hiking}`)
            if (originalFields.some((id: string) => id.startsWith('{type/route'))) continue;
            const at = originalFields.indexOf('network_road');
            if (at >= 0) originalFields[at] = own('network_road');
            for (const id of fields) if (!originalFields.includes(id)) originalFields.push(id);
            for (const id of more) if (!originalFields.includes(id) && !originalMoreFields.includes(id)) originalMoreFields.push(id);
        }
    }).catch(() => { /* without presets there are no fields to add to */ });
}
