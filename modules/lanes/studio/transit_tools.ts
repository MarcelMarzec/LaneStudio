import { actionAddEntity } from '../../actions/add_entity';
import { t } from '../../core/localizer';
import { geoExtent } from '../../geo';
import type { Vec2 } from '../../geo/vector';
import { modeSelect } from '../../modes/select';
import type { EntityId, NodeId, OsmEntity, RelationId, WayId } from '../../osm';
import { osmNode } from '../../osm/node';
import type { osmRelation } from '../../osm/relation';
import { actionAddMembers, actionSortMembers } from '../actions/relation_members';
import { relationProblems } from '../model/relation_checks';
import { transitRoutes } from '../model/relation_kinds';
import { isStation, isVersion2, stopRole } from '../model/transit_checks';
import { addStop, addWay } from '../osm/route_extend';
import { fitsRoute } from '../osm/route_path';
import { memberLoc, movedMembers, sortMembers } from '../osm/route_order';
import { flash } from './apply';
import { addingWith, addMembersOnMap } from './members_mode';
import { templateTools } from './mode_relations';
import { openRelation } from './open_relation';
import { openSection } from './panes';
import { fromTemplate, relationTemplates } from './relation_templates';
import { relationName } from './relation_tools';
import type { StudioTool } from './studio';
import { studioTool } from './tools';

/*
 * Transit's tools (rework step 9d): a route made stop by stop, its ways following the roads or tracks its vehicle may
 * use; sorted, checked, and put with the line's other routes in a route master; and the stops of one place in a stop
 * area.
 */

const isLine = (tags: Tags) => tags.type === 'route' && transitRoutes.includes(tags.route);
/** A stop, a platform or a station */
export const isStop = (entity: OsmEntity) => !!stopRole(entity.type, entity.tags) || isStation(entity.tags);
const say = (id: string, options?: Record<string, string | number>) => t(`_lanes.studio.transit.${id}`, options);

/** The public transport route that is open, or null */
function openLine(context: iD.Context): osmRelation | null {
    const relation = openRelation(context);
    return relation && isLine(relation.tags) ? relation : null;
}

/** The ways loaded about some places, for a stop to be put beside */
function waysNear(context: iD.Context, locs: (Vec2 | null)[]): OsmEntity[] {
    const found = new Set<OsmEntity>();
    for (const loc of locs) {
        if (!loc) continue;
        for (const entity of context.history().intersects(geoExtent(loc).padByMeters(80)) as OsmEntity[]) if (entity.type === 'way') found.add(entity);
    }
    return [...found];
}

/** the places a route is carried on from: its last stops */
const lastStops = (context: iD.Context, relation: osmRelation) =>
    relation.members.filter(m => /stop|platform/.test(m.role)).slice(-2).map(m => memberLoc(context.graph(), m.id));

/** Puts a stop in the route, with the ways to it from the stop before */
function putStop(context: iD.Context, relation: osmRelation, id: string) {
    const near = waysNear(context, [...lastStops(context, relation), memberLoc(context.graph(), id)]);
    let found = true;
    context.perform((graph: any) => {
        const done = addStop(graph, relation.id, id, near);
        ({ found } = done);
        return done.graph;
    }, t('_lanes.annotation.add_stop'));
    if (!found) flash(context, say('no_way_to_stop'));
}

/** What a new stop on the map is: iD's preset for one beside the road or track, for the route's vehicle (wiki: Tag:public_transport=platform) */
export function newStopTags(route: string): Tags {
    const vehicle = route === 'minibus' ? 'bus' : route;
    return { public_transport: 'platform', [vehicle]: 'yes', ...(['bus', 'trolleybus', 'minibus', 'share_taxi'].includes(route) ? { highway: 'bus_stop' } : {}) };
}

/** The stop drawn within a few pixels of a click: a stop position is hard to hit among the junctions of its road */
function stopAt(context: iD.Context, loc: Vec2): string | null {
    const { projection } = context;
    const [x, y] = projection(loc);
    const near = (context.history().intersects(geoExtent(loc).padByMeters(30)) as OsmEntity[]).filter(e => e.type === 'node' && isStop(e)).map(e => {
        const [ex, ey] = projection((e as osmNode).loc);
        return { id: e.id, away: Math.hypot(ex - x, ey - y) };
    }).sort((a, b) => a.away - b.away)[0];
    return near?.away <= 14 ? near.id : null;
}

function addStops(context: iD.Context, id: RelationId | null) {
    addMembersOnMap(context, id, {
        tool: 'add_stops', takes: isStop, instead: loc => stopAt(context, loc), add: (relation, stop) => putStop(context, relation, stop),
        empty: (relation, loc) => {
            const node = new osmNode({ loc, tags: newStopTags(relation.tags.route) } as any);
            const near = waysNear(context, [...lastStops(context, relation), loc]);
            context.perform((graph: any) => addStop(actionAddEntity(node)(graph), relation.id, node.id, near).graph, t('_lanes.annotation.add_stop'));
        }
    });
}

function addWays(context: iD.Context, id: RelationId | null) {
    addMembersOnMap(context, id, {
        tool: 'add_ways', takes: entity => entity.type === 'way' && !stopRole('way', entity.tags),
        add: (relation, way, shift, loc) => {
            const fits = fitsRoute(context.entity(way as WayId).tags, relation.tags.route);
            if (fits === false && !shift) {
                flash(context, say('cannot_run', { route: relation.tags.route.replace(/_/g, ' ') }));
                return;
            }
            const near = waysNear(context, lastStops(context, relation));
            const done = shift ? null : addWay(context.graph(), relation.id, way as WayId, near, loc);
            if (done) context.perform(() => done.graph, t('_lanes.annotation.add_ways', { n: done.added.length }));
            else if (shift) context.perform(actionAddMembers(relation.id, [way]), t('operations.add_member.annotation', { n: 1 }));
            else flash(context, say('no_way_there'));
        }
    });
}

/** The routes of one line: those selected, or the open route and those in the map with its number, kind and network */
function lineRoutes(context: iD.Context): osmRelation[] {
    const graph = context.graph();
    const selected = (context.selectedIDs() as EntityId[]).map(id => graph.hasEntity(id)).filter(e => e?.type === 'relation' && isLine(e.tags)) as osmRelation[];
    if (selected.length > 1) return selected;
    const route = openLine(context);
    if (!route) return [];
    const { ref, network, operator } = route.tags;
    if (!ref) return [route];
    const others = new Set<osmRelation>();
    for (const member of route.members) {
        const entity = graph.hasEntity(member.id);
        for (const other of entity ? graph.parentRelations(entity) as osmRelation[] : []) {
            if (isLine(other.tags) && other.tags.route === route.tags.route && other.tags.ref === ref && other.tags.network === network && other.tags.operator === operator) others.add(other);
        }
    }
    others.delete(route);
    return [route, ...others];
}

const masterOf = (context: iD.Context, routes: osmRelation[]) => routes
    .flatMap(route => context.graph().parentRelations(route) as osmRelation[]).find(parent => parent.tags.type === 'route_master');

/** Puts features in a new relation made from a template, or adds those it lacks to the one they have; and opens it */
function gather(context: iD.Context, template: string, ids: string[], existing: osmRelation | undefined, annotation: string) {
    let id = existing?.id;
    if (existing) {
        const lacking = ids.filter(member => !existing.members.some(m => m.id === member));
        if (lacking.length) context.perform(actionAddMembers(existing.id, lacking), annotation);
    } else {
        const made = fromTemplate(relationTemplates.find(item => item.id === template)!, context.graph(), ids as EntityId[]);
        if (!made) return;
        context.perform(made.action, annotation);
        ({ id } = made.relation);
    }
    context.enter(modeSelect(context, [id!]));
}

/** how far apart the stops of one place can be, in metres, where they share a name */
const ONE_PLACE = 200;

/** The stops of one place: those selected; around a single one, those near it with its name */
export function stopsOfPlace(context: iD.Context): OsmEntity[] {
    const graph = context.graph();
    const selected = (context.selectedIDs() as EntityId[]).map(id => graph.hasEntity(id)).filter(e => !!e && isStop(e)) as OsmEntity[];
    if (selected.length !== 1) return selected;
    const [stop] = selected;
    const loc = memberLoc(graph, stop.id);
    if (!stop.tags.name || !loc) return selected;
    const near = (context.history().intersects(geoExtent(loc).padByMeters(ONE_PLACE)) as OsmEntity[]).filter(e => e !== stop && isStop(e) && e.tags.name === stop.tags.name);
    return [stop, ...near];
}

export function transitTools(context: iD.Context): StudioTool[] {
    const line = () => openLine(context);
    const needsLine = () => (line() ? null : say('open_route'));
    const adding = (tool: string) => addingWith(context) === tool;
    return [
        studioTool('new_route', { items: () => templateTools(context, ['bus', 'tram', 'subway', 'train', 'ferry'], id => addStops(context, id)) }),
        studioTool('add_stops', { active: () => adding('add_stops'), disabled: needsLine, run: () => addStops(context, adding('add_stops') ? null : line()!.id) }),
        studioTool('add_ways', { active: () => adding('add_ways'), disabled: needsLine, run: () => addWays(context, adding('add_ways') ? null : line()!.id) }),
        studioTool('sort_route', {
            disabled: needsLine,
            run: () => {
                const route = line()!;
                const n = movedMembers(route.members, sortMembers(context.graph(), route).members).size;
                if (n) context.perform(actionSortMembers(route.id), t('_lanes.annotation.sort_members'));
                flash(context, n ? say('sorted', { n }) : say('in_order'));
            }
        }),
        studioTool('check_route', {
            disabled: needsLine,
            run: () => {
                const route = line()!;
                const { length } = relationProblems(context.graph(), route);
                context.enter(modeSelect(context, [route.id]));
                if (length) openSection(context, 'entity-issues');
                flash(context, length ? say('problems', { n: length }) : say(isVersion2(route.tags) ? 'no_problems' : 'not_version_2'));
            }
        }),
        studioTool('route_master', {
            disabled: () => (lineRoutes(context).length ? null : say('open_route')),
            run: () => {
                const routes = lineRoutes(context);
                gather(context, 'route_master', routes.map(route => route.id), masterOf(context, routes), t('_lanes.annotation.route_master', { n: routes.length }));
            }
        }),
        studioTool('stop_area', {
            disabled: () => (stopsOfPlace(context).length ? null : say('select_stop')),
            run: () => {
                const stops = stopsOfPlace(context);
                const existing = stops.flatMap(stop => context.graph().parentRelations(stop) as osmRelation[]).find(parent => parent.tags.public_transport === 'stop_area');
                // (one in another area already stays there)
                const free = stops.filter(stop => !(context.graph().parentRelations(stop) as osmRelation[]).some(parent => parent !== existing && parent.tags.public_transport === 'stop_area'));
                gather(context, 'stop_area', free.map(stop => stop.id as NodeId), existing, t('_lanes.annotation.stop_area', { n: free.length }));
                const area = context.selectedIDs()[0];
                if (area) flash(context, say('area_has', { area: relationName(context.entity(area as RelationId) as osmRelation), n: free.length }));
            }
        })
    ];
}
