import { t } from '../../core/localizer';
import type { EntityId } from '../../osm';
import { isLaneRoad } from '../core/roads';

/*
 * A road's fields in groups, in place of iD's one list: its lanes (under the Lanes section, so with no title), then
 * Road, Roadside, Parking and Access. Each folds, and stays folded for the next road (iD's `uiFormFieldsSetGroups`).
 */

export const fieldGroups = ['lanes', 'road', 'roadside', 'parking', 'access'] as const;
export type FieldGroup = typeof fieldGroups[number];

/** the keys of each group; a field for any other key is about the road itself */
const groupKeys: Record<Exclude<FieldGroup, 'road'>, RegExp> = {
    lanes: /^(lanes|overtaking|placement|turn|change|centre_line|divider|lane_markings)(:|$)/,
    roadside: /^(shoulder|sidewalk|cycleway|kerb|verge|footway|busway|embankment|cutting|tree_lined|barrier)(:|$)/,
    parking: /^parking(:|$)/,
    access: /^(access|foot|bicycle|motor_vehicle|motorcycle|motorcar|horse|hgv|bus|psv|taxi|vehicle|goods|hazmat|motorroad|toll|max(weight|height|width|length|axleload))(:|$)/
};

/** Lane Studio's own fields whose group is not told by their first key */
const own: Record<string, FieldGroup> = { 'lanes/managed': 'lanes', 'lanes/practical': 'road', 'lanes/advisory': 'road', 'lanes/width_ends': 'lanes' };

/** The group a road's field is in, by its id and the tag it edits */
export function roadFieldGroup(field: { id: string; key?: string; keys?: string[] }): FieldGroup {
    if (own[field.id]) return own[field.id];
    const key = field.key ?? field.keys?.[0] ?? field.id.replace(/^lanes\//, '');
    return (['lanes', 'roadside', 'parking', 'access'] as const).find(group => groupKeys[group].test(key)) ?? 'road';
}

/** The group a field is shown under, or null when what is selected isn't one road */
export function fieldGroupOf(context: iD.Context, field: { id: string; key?: string; keys?: string[]; entityIDs?: string[] }) {
    const ids = field.entityIDs ?? [];
    if (ids.length !== 1 || !isLaneRoad(context.hasEntity(ids[0] as EntityId))) return null;
    const id = roadFieldGroup(field);
    return { id, title: id === 'lanes' ? '' : t(`_lanes.field_groups.${id}`), order: fieldGroups.indexOf(id) };
}
