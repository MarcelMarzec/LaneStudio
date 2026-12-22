import { actionChangeMember } from '../../actions/change_member';
import { actionChangeTags } from '../../actions/change_tags';
import type { coreGraph } from '../../core/graph';
import type { Vec2 } from '../../geo/vector';
import type { osmNode } from '../../osm/node';
import type { osmRelation, RelationMember } from '../../osm/relation';
import type { osmWay } from '../../osm/way';
import type { MemberKind, RelationType } from './relation_types';

/** What the relation checks (`relation_checks.ts` and those beside it) find, and the edits their fixes are made of */

type Action = (graph: coreGraph) => coreGraph;

export interface RelationFix {
    /** its words, in `_lanes.relations.fixes` */
    id: string;
    values?: Record<string, string | number>;
    action: Action;
    /** whether it would help, where that takes working out: asked only once the issue is opened */
    when?: () => boolean;
}

export interface RelationProblem {
    code: string;
    values?: Record<string, string | number>;
    /** the members it is about, by their place in the order */
    members?: number[];
    /** where it is, when it is at a place */
    at?: Vec2;
    /** tells it from others of its code */
    key?: string;
    fixes?: RelationFix[];
}

/** A relation as the checks see it: its type, and each member with the feature it is, when that is loaded */
export interface CheckContext {
    graph: coreGraph;
    relation: osmRelation;
    type: RelationType;
    members: CheckMember[];
    /** every member is loaded */
    complete: boolean;
}
export interface CheckMember extends RelationMember { index: number; entity: osmNode | osmWay | osmRelation | undefined; kind: MemberKind | null }

export const withTags = (relation: osmRelation, change: Record<string, string | undefined>): Action => {
    const tags: Tags = { ...relation.tags };
    for (const [key, value] of Object.entries(change)) {
        if (value === undefined) delete tags[key];
        else tags[key] = value;
    }
    return actionChangeTags(relation.id, tags);
};
export const withRole = (relation: osmRelation, index: number, role: string): Action =>
    actionChangeMember(relation.id, { ...relation.members[index], role }, index);
export const withoutMembers = (relation: osmRelation, indices: number[]): Action => graph =>
    graph.replace(relation.update({ members: relation.members.filter((_, i) => !indices.includes(i)) }));
