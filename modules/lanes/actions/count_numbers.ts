import type { coreGraph } from '../../core/graph';
import type { Action } from '../../core/history';
import type { EntityId } from '../../osm';
import { withNumberBy } from '../model/numbering';

/** Counts the numbers of docks and parking spaces up or down, each by as much; null where none of them has one that can be */
export function actionCountNumbers(graph: coreGraph, ids: EntityId[], by: number): Action | null {
    const counted = ids.flatMap(id => {
        const entity = graph.hasEntity(id);
        const tags = entity && withNumberBy(entity.tags, by);
        return tags ? [{ id, tags }] : [];
    });
    return counted.length ? g => counted.reduce((all, { id, tags }) => all.replace(all.entity(id).update({ tags })), g) : null;
}
