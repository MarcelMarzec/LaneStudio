import { patchHash } from '../../behavior/hash';
import type { EntityId, WayId } from '../../osm';
import type { osmWay } from '../../osm/way';
import { utilStringQs } from '../../util';
import { laneRefsInWayOrder, parseLanes, sameLaneRef, type LaneRef } from '../model';
import { laneDriveSide } from './drive_side';
import { laneState } from './lane_state';

/**
 * A way's lanes as the numbers in the URL (`lane=1,2`): counted from 1, left to right looking along the way as it is
 * drawn, as in the Lanes section's strip (and the order of a plain `*:lanes` key)
 */
export function laneNumbers(way: osmWay, graph: iD.Graph, refs: LaneRef[]): number[] {
    const order = laneRefsInWayOrder(parseLanes(way.tags, { driveSide: laneDriveSide(way, graph) }));
    return refs.map(ref => order.findIndex(r => sameLaneRef(r, ref)) + 1).filter(n => n > 0).sort((a, b) => a - b);
}

/** The lanes numbered in the URL (`1,2`) of a way; numbers it doesn't have are left out */
export function laneRefsOf(way: osmWay, graph: iD.Graph, numbers: string): LaneRef[] {
    const order = laneRefsInWayOrder(parseLanes(way.tags, { driveSide: laneDriveSide(way, graph) }));
    const wanted = new Set(numbers.split(',').map(n => parseInt(n, 10)).filter(n => Number.isInteger(n)));
    return order.filter((_, i) => wanted.has(i + 1));
}

/** A link's `id` and `lane`: `w108897351` and `1,2`, or the way alone without lanes */
export function laneHashParams(wayID: string, numbers: number[]): Record<string, string> {
    return numbers.length ? { id: wayID, lane: numbers.join(',') } : { id: wayID };
}

/**
 * Lanes in the URL: `#id=w108897351&lane=1,2` opens the way with lanes 1 and 2 selected, and picking or dropping a
 * lane rewrites `lane` (gone when no lane is picked: then the link is to the whole way, as iD's own `id`)
 */
export function laneStudioLaneHash(context: iD.Context) {
    const lanes = laneState(context);
    // the lanes asked for by the URL, waiting for their way to load and be selected
    let pending: { wayID: string; numbers: string } | null = null;

    const read = () => {
        const q = utilStringQs(window.location.hash);
        const ids = (q.id ?? '').split(',').filter(Boolean);
        pending = q.lane && ids.length === 1 && ids[0].startsWith('w') ? { wayID: ids[0], numbers: q.lane } : null;
    };

    /** the URL's `lane` as the lanes selected now */
    const write = () => {
        if (context.inIntro() || pending) return;
        const selected = lanes.selected();
        const way = selected && context.hasEntity(selected.wayID) as osmWay | undefined;
        patchHash(way ? laneHashParams(way.id, laneNumbers(way, context.graph(), selected!.refs)) : { lane: null });
    };

    /**
     * selects the lanes the URL asks for once their way is the selection; `entered` when something was just selected,
     * so that anything else being selected drops them
     */
    const apply = (entered: boolean) => {
        if (!pending) return;
        const ids = context.selectedIDs();
        if (context.mode()?.id !== 'select') return;
        const { wayID, numbers } = pending;
        const way = ids.length === 1 && ids[0] === wayID ? context.hasEntity(wayID) as osmWay | undefined : undefined;
        if (!way && !entered) return;
        pending = null;
        if (!way) {
            // something else was selected first: the link's lanes no longer apply
            write();
            return;
        }
        const refs = laneRefsOf(way, context.graph(), numbers);
        if (refs.length) lanes.select(way.id as WayId, refs);
        else write();
    };

    read();
    lanes.on('change.lane-hash', write);
    context.on('enter.lane-hash', () => {
        apply(true);
        if (!pending) write();
    });
    window.addEventListener('hashchange', () => {
        // a link pasted or edited in the address bar: the way (selected by iD) and then its lanes
        const q = utilStringQs(window.location.hash);
        const selected = lanes.selected();
        const current = selected && context.hasEntity(selected.wayID) as osmWay | undefined;
        const now = current ? laneNumbers(current, context.graph(), selected!.refs).join(',') : '';
        if ((q.lane ?? '') === now && (!current || q.id === current.id)) return;
        read();
        apply(false);
    });
}

/**
 * Selects a feature and, for a way, its lanes (numbered as in the URL), loading it first if it isn't: as opening a
 * link to it would (the Report pane's features and reports)
 */
export function showFeature(context: iD.Context, id: string, lanes: number[] = []) {
    patchHash({ id, lane: lanes.length ? lanes.join(',') : null });
    // (the lanes follow once the way is selected, as for a link opened: see laneStudioLaneHash)
    window.dispatchEvent(new HashChangeEvent('hashchange'));
    const entityID = id as EntityId;
    if (!context.hasEntity(entityID)) context.zoomToEntities([entityID], true);
    else context.map().zoomToEase(context.entity(entityID) as never);
}
