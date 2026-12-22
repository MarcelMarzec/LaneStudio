import type { coreGraph } from '../../core/graph';
import { geoPolygonContainsPolygon } from '../../geo';
import type { EntityId } from '../../osm';
import type { osmNode } from '../../osm/node';
import type { osmRelation } from '../../osm/relation';
import type { osmWay } from '../../osm/way';
import { likelyRole, relationType, type MemberKind } from '../model/relation_types';
import { sortKind } from './route_order';

/** What a feature is as a member: an area is a closed way that is one, or a multipolygon */
export function memberKind(graph: coreGraph, id: string): MemberKind | null {
    const entity = graph.hasEntity(id as EntityId);
    if (!entity) return null;
    if (entity.type === 'node') return 'node';
    if (entity.type === 'way') return (entity as osmWay).isClosed() && (entity as osmWay).geometry(graph) === 'area' ? 'area' : 'way';
    return (entity as osmRelation).isMultipolygon() ? 'area' : 'relation';
}

const ringOf = (graph: coreGraph, way: osmWay) => graph.childNodes(way).map(node => (node as osmNode).loc);

/** Whether a closed way lies inside one of a multipolygon's outer rings, or a line carries an inner ring on */
function isInner(graph: coreGraph, relation: osmRelation, way: osmWay): boolean {
    const members = relation.members.filter(m => m.type === 'way' && graph.hasEntity(m.id));
    const ways = (role: string[]) => members.filter(m => role.includes(m.role)).map(m => graph.entity(m.id) as osmWay);
    if (!way.isClosed()) {
        const ends = [way.first(), way.last()];
        const meets = (other: osmWay) => !other.isClosed() && ends.some(node => node === other.first() || node === other.last());
        return ways(['inner']).some(meets) && !ways(['outer', '']).some(meets);
    }
    return ways(['outer', '']).some(outer => outer.isClosed() && geoPolygonContainsPolygon(ringOf(graph, outer), ringOf(graph, way)));
}

/** The role a feature is added to a relation with: what its own tags say, or where it lies */
export function roleFor(graph: coreGraph, relation: osmRelation, id: string): string {
    const kind = memberKind(graph, id);
    if (!kind) return '';
    const entity = graph.entity(id as EntityId);
    const type = relationType(relation.tags);
    if (sortKind(relation.tags) === 'rings' && entity.type === 'way') return isInner(graph, relation, entity as osmWay) ? 'inner' : 'outer';
    const role = likelyRole(type, entity.tags, kind);
    // (a bus stop drawn on the road is where the bus stops, not where people wait)
    const onRoad = role === 'platform' && entity.type === 'node' && graph.parentWays(entity as osmNode).some(way => way.tags.highway && way.tags.highway !== 'platform');
    return onRoad ? 'stop' : role;
}
