import type { RelationId } from '../../osm';
import type { osmRelation } from '../../osm/relation';

/*
 * The relation being worked on: the last one opened on its own. It stays open while features on the map are selected,
 * so Add selected and the right-click menu can add them to it.
 */

const opened = new WeakMap<iD.Context, RelationId>();

/** The relation last opened, if it is still there */
export function openRelation(context: iD.Context): osmRelation | null {
    const id = opened.get(context);
    return (id && context.hasEntity(id) as osmRelation | undefined) || null;
}

export function setOpenRelation(context: iD.Context, id: string | null) {
    if (id) opened.set(context, id as RelationId);
    else opened.delete(context);
}

/** Remembers each relation selected on its own */
export function trackOpenRelation(context: iD.Context) {
    context.on('enter.lanes-open-relation', () => {
        const ids = context.selectedIDs() as string[];
        if (ids.length === 1 && ids[0][0] === 'r') setOpenRelation(context, ids[0]);
    });
}
