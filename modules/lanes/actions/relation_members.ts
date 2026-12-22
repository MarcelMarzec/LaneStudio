import type { coreGraph } from '../../core/graph';
import type { EntityId, RelationId } from '../../osm';
import type { osmRelation, RelationMember } from '../../osm/relation';
import type { osmWay } from '../../osm/way';
import { laneDriveSide } from '../core/drive_side';
import { roleFor } from '../osm/member_role';
import { placeFor, sortMembers, type SortOptions } from '../osm/route_order';

/** Adds features to a relation, each in its place in the order, with the role given or the one it most likely has */
export function actionAddMembers(relationID: RelationId, ids: string[], role?: string) {
    return (graph: coreGraph) => {
        for (const id of ids) {
            const entity = graph.hasEntity(id as EntityId);
            if (!entity || id === relationID) continue;
            const relation = graph.entity(relationID) as osmRelation;
            const member: RelationMember = { id: entity.id, type: entity.type, role: role ?? roleFor(graph, relation, id) };
            graph = graph.replace(relation.addMember(member, placeFor(graph, relation, member)));
        }
        return graph;
    };
}

/** Takes features out of a relation, every time they are in it; unlike iD's action, never deletes an emptied relation */
export function actionRemoveMembers(relationID: RelationId, ids: string[]) {
    return (graph: coreGraph) => {
        const relation = graph.entity(relationID) as osmRelation;
        const members = relation.members.filter(member => !ids.includes(member.id));
        return members.length === relation.members.length ? graph : graph.replace(relation.update({ members }));
    };
}

/** Which side platforms are on: the side traffic keeps to where the relation is */
export function sortOptions(graph: coreGraph, relation: osmRelation): SortOptions {
    const way = relation.members.map(m => graph.hasEntity(m.id)).find(e => e?.type === 'way' && (e as osmWay).tags.highway) as osmWay | undefined;
    return { leftHand: !!way && laneDriveSide(way, graph) === 'left' };
}

/** Puts a relation's members in order; one already in order is left as it is, not even marked as changed */
export function actionSortMembers(relationID: RelationId, options?: SortOptions) {
    return (graph: coreGraph) => {
        const relation = graph.entity(relationID) as osmRelation;
        const { members } = sortMembers(graph, relation, options ?? sortOptions(graph, relation));
        return members === relation.members ? graph : graph.replace(relation.update({ members }));
    };
}

