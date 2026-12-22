import { dispatch as d3_dispatch } from 'd3-dispatch';

import type { coreContext } from '../../core/context';
import { coreForgetFarDataWhileMoving, forgetDefaults, type ForgetOptions, type ForgetResult } from '../../core/forget';
import { services } from '../../services';
import { utilStringQs } from '../../util';

/*
 * Memory (plan #memory, step 7g): iD lets go of map data far from the view once more tiles are loaded than the
 * budget allows (core/forget.ts), so a long session stays as fast as its start; the engine drops what iD let go
 * (engine/bridge.ts). Nothing edited, selected or in the undo history is ever let go. This keeps the totals the
 * Memory panel shows.
 */

/** What the Memory panel shows */
export interface LaneMemoryStats {
    /** data tiles loaded, and how many may be before far ones are let go */
    tiles: number;
    budget: number;
    /** features in iD's graph as loaded, and those never let go (edited, or what an edit depends on) */
    entities: number;
    kept: number;
    /** tiles and features let go this session, and how many times */
    forgottenTiles: number;
    forgottenEntities: number;
    times: number;
    /** the page's JavaScript heap in bytes, where the browser tells (Chromium), else null */
    heap: number | null;
}

let totals = { tiles: 0, entities: 0, times: 0 };
let options: ForgetOptions = { ...forgetDefaults };
let started: coreContext | null = null;
const changes = d3_dispatch('change');

/** Calls `listener` (under `name`) each time far data is let go */
export function onLaneMemory(listener: (() => void) | null, name: string) {
    changes.on(`change.${name}` as 'change', listener as () => void);
}

/** Lets go of far data whenever the map settles, keeping totals for the Memory panel */
export function laneMemory(context: coreContext) {
    totals = { tiles: 0, entities: 0, times: 0 };
    options = { ...forgetDefaults };
    started = context;
    // (`data_budget` in the address: how many data tiles, for the speed harness's long session)
    const budget = Number(utilStringQs(window.location.hash).data_budget);
    if (budget > 0) options.budget = budget;
    coreForgetFarDataWhileMoving(context, options, (result: ForgetResult) => {
        totals.tiles += result.tiles;
        totals.entities += result.entities;
        totals.times += 1;
        changes.call('change');
    });
}

/** The figures the Memory panel shows */
export function laneMemoryStats(context: coreContext): LaneMemoryStats {
    const osm = services.osm as { loadedTiles?: () => unknown[] } | undefined;
    const history = context.history();
    const heap = (performance as Performance & { memory?: { usedJSHeapSize: number } }).memory?.usedJSHeapSize;
    return {
        tiles: osm?.loadedTiles?.().length ?? 0,
        budget: options.budget,
        entities: Object.keys(history.base().base().entities).length,
        kept: history.kept().size,
        forgottenTiles: totals.tiles,
        forgottenEntities: totals.entities,
        times: totals.times,
        heap: heap ?? null
    };
}

/** The Memory panel's figures for the editor Lane Studio started, or null before it starts (`LaneStudio.memory()`) */
export const laneMemoryNow = (): LaneMemoryStats | null => (started ? laneMemoryStats(started) : null);
