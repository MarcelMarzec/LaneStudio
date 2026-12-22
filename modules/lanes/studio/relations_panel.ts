import { t } from '../../core/localizer';
import { modeSelect } from '../../modes/select';
import type { osmRelation } from '../../osm/relation';
import { utilDisplayName, utilHighlightEntities } from '../../util/util';
import { relationKind } from '../model/relation_kinds';
import { panelSection } from './panel';

type Selection = d3.Selection<any>;

/** The relations the features in view are members of, and those they are in themselves (a route's master) */
export function relationsInView(context: iD.Context, wanted: (tags: Tags) => boolean): osmRelation[] {
    const graph = context.graph();
    const found = new Map<string, osmRelation>();
    let next = context.history().intersects(context.map().extent()) as iD.OsmEntity[];
    while (next.length) {
        const parents: osmRelation[] = [];
        for (const entity of next) {
            for (const relation of graph.parentRelations(entity) as osmRelation[]) {
                if (found.has(relation.id)) continue;
                found.set(relation.id, relation);
                parents.push(relation);
            }
        }
        next = parents;
    }
    return [...found.values()].filter(relation => wanted(relation.tags));
}

/** a relation in a few words: its reference and name, else its number */
const relationLabel = (relation: osmRelation) => utilDisplayName(relation) || relation.id;

/** Relations listed under what kind they are; pointing at one lights it up on the map, clicking opens it */
export function relationList(context: iD.Context, body: Selection, relations: osmRelation[], none: string) {
    if (!relations.length) {
        body.append('p').attr('class', 'routing-hint').text(none);
        return;
    }
    const kinds = new Map<string, osmRelation[]>();
    for (const relation of relations) {
        const kind = relationKind(relation.tags) || t('_lanes.studio.no_type');
        kinds.set(kind, [...(kinds.get(kind) ?? []), relation]);
    }
    for (const [kind, list] of [...kinds].sort((a, b) => a[0].localeCompare(b[0]))) {
        const section = panelSection(body, `${kind[0].toUpperCase()}${kind.slice(1)} (${list.length})`);
        const items = section.append('ul').attr('class', 'speed-missing-list lanes-relations-list');
        for (const relation of list.sort((a, b) => relationLabel(a).localeCompare(relationLabel(b), undefined, { numeric: true }))) {
            const button = items.append('li').append('button').attr('type', 'button').attr('class', 'speed-missing-road')
                .on('mouseover', () => utilHighlightEntities([relation.id], true, context))
                .on('mouseout', () => utilHighlightEntities([relation.id], false, context))
                .on('click', () => {
                    utilHighlightEntities([relation.id], false, context);
                    context.enter(modeSelect(context, [relation.id]));
                });
            button.append('span').text(relationLabel(relation));
            button.append('span').attr('class', 'speed-key-count').text(t('_lanes.studio.members', { n: relation.members.length }));
        }
    }
}
