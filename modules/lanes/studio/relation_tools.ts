import { t } from '../../core/localizer';
import { modeSelect } from '../../modes/select';
import type { EntityId, RelationId } from '../../osm';
import type { osmRelation } from '../../osm/relation';
import { utilDisplayName } from '../../util/util';
import { actionAddMembers } from '../actions/relation_members';
import { relationKind } from '../model/relation_kinds';
import { openRelation } from './open_relation';

/** What the Relations and Transit tools and the right-click menu do with the relation that is open */

/** A relation in a few words: its name and reference, else its kind and number */
export const relationName = (relation: osmRelation) => utilDisplayName(relation) || `${relationKind(relation.tags) || t('_lanes.studio.no_type')} ${relation.id.slice(1)}`;

/** The relation the selected features would be added to, and which of them are not in it yet: the one relation selected with them, else the open one */
export function addTarget(context: iD.Context): { relation: osmRelation; ids: EntityId[] } | null {
    const selected = context.selectedIDs() as EntityId[];
    const relations = selected.filter(id => id[0] === 'r');
    const relation = selected.length > 1 && relations.length === 1 ? context.hasEntity(relations[0]) as osmRelation | undefined : openRelation(context);
    if (!relation) return null;
    const members = new Set(relation.members.map(member => member.id as string));
    return { relation, ids: selected.filter(id => id !== relation.id && !members.has(id)) };
}

/** Why the selected features can't be added now, or null when they can */
export function addProblem(context: iD.Context): string | null {
    const target = addTarget(context);
    const selected = context.selectedIDs();
    if (!target) return t(selected.length ? '_lanes.studio.open_relation_first' : '_lanes.studio.select_features');
    if (target.ids.length) return null;
    return selected.some(id => id !== target.relation.id) ? t('_lanes.studio.already_members', { relation: relationName(target.relation) }) : t('_lanes.studio.select_features');
}

/** Puts the selected features in their places in the relation, and opens it again */
export function addSelected(context: iD.Context) {
    const target = addTarget(context);
    if (!target?.ids.length) return;
    context.perform(actionAddMembers(target.relation.id, target.ids), t('operations.add_member.annotation', { n: target.ids.length }));
    context.enter(modeSelect(context, [target.relation.id as RelationId]));
}
