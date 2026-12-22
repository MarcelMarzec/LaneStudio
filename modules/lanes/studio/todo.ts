import { dispatch as d3_dispatch } from 'd3-dispatch';

import { t } from '../../core/localizer';
import { modeBrowse } from '../../modes/browse';
import { modeSelect } from '../../modes/select';
import type { EntityId } from '../../osm';
import type { StudioTool } from './studio';
import { studioTool } from './tools';

/*
 * The to-do list (rework step 8e, after JOSM's plugin): features to work through one at a time. It is kept for the
 * session and is no edit: Done and next takes the one selected off the list and goes to the next.
 */

export interface TodoList {
    ids(): EntityId[];
    /** adds features that aren't on it yet */
    add(ids: EntityId[]): void;
    /** selects the first on the list and brings it into view */
    show(): void;
    /** takes what is selected off the list (or the first), and shows the next */
    next(): void;
    clear(): void;
    on(type: `change${string}`, listener: (() => void) | null): void;
}

const lists = new WeakMap<iD.Context, TodoList>();

export function todoList(context: iD.Context): TodoList {
    const existing = lists.get(context);
    if (existing) return existing;
    const dispatch = d3_dispatch('change');
    let ids: EntityId[] = [];
    const set = (next: EntityId[]) => {
        ids = next;
        dispatch.call('change');
    };
    /** those deleted since are done with */
    const left = () => ids.filter(id => context.hasEntity(id));
    const list: TodoList = {
        ids: left,
        add: more => set([...new Set([...left(), ...more])]),
        show() {
            const [id] = left();
            if (!id) return;
            context.enter(modeSelect(context, [id]));
            (context.map() as any).zoomToEase(context.entity(id));
        },
        next() {
            const all = left();
            const selected = new Set(context.selectedIDs());
            const done = all.some(id => selected.has(id)) ? all.filter(id => !selected.has(id)) : all.slice(1);
            // (those skipped earlier come round again: the list goes on from where the one done was)
            const at = all.findIndex(id => selected.has(id));
            const from = at > 0 ? done.findIndex(id => all.indexOf(id) > at) : 0;
            set(from > 0 ? [...done.slice(from), ...done.slice(0, from)] : done);
            if (done.length) list.show();
            else context.enter(modeBrowse(context) as any);
        },
        clear: () => set([]),
        on: (type, listener) => {
            dispatch.on(type as 'change', listener as () => void);
        }
    };
    lists.set(context, list);
    return list;
}

/** The to-do list's tools, in the Tags drop-down */
export function todoTools(context: iD.Context): StudioTool[] {
    const list = todoList(context);
    const none = () => (list.ids().length ? null : t('_lanes.studio.todo_empty'));
    return [
        studioTool('todo_add', {
            heading: t('_lanes.studio.todo'),
            disabled: () => (context.selectedIDs().length ? null : t('_lanes.studio.select_feature')),
            run: () => list.add(context.selectedIDs() as EntityId[])
        }),
        studioTool('todo_next', { disabled: none, run: list.next }),
        studioTool('todo_clear', { disabled: none, run: list.clear })
    ];
}
