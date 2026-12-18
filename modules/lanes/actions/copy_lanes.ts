import { actionChangeTags } from '../../actions/change_tags';
import type { Action } from '../../core/history';
import type { WayId } from '../../osm';
import { laneModelOneway, parseLaneTagKey, laneTagKey, splitLaneValue } from '../model';

const countKeys = ['lanes', 'lanes:forward', 'lanes:backward', 'lanes:both_ways'];
const swapped = { forward: 'backward', backward: 'forward', both_ways: 'both_ways' } as const;

/** Lane keys that belong to one approach to a junction and so are not copied along a road */
const keepsOwn = (base: string) => base === 'turn' || base.startsWith('destination');

/** Whether lanes can be copied between two roads: both one-way or both two-way (a contraflow lane making it two-way) */
export function canCopyLanes(from: Tags, to: Tags): boolean {
    return !!laneModelOneway(from) === !!laneModelOneway(to);
}

/**
 * The lane tags of `from` as they should be written on `to`. When the two-way target is drawn the
 * other way round (`sameOrientation` false), forward and backward swap and plain lists reverse.
 * Turn and destination lanes stay with the road they were mapped on.
 */
export function copiedLaneTags(from: Tags, to: Tags, sameOrientation: boolean): Tags {
    const next: Tags = {};
    const twoWay = !laneModelOneway(from);
    const flip = twoWay && !sameOrientation;

    for (const [key, value] of Object.entries(to)) {
        const parsed = parseLaneTagKey(key);
        if (countKeys.includes(key) || (parsed && !keepsOwn(parsed.base))) continue;
        next[key] = value;
    }

    for (const [key, value] of Object.entries(from)) {
        if (countKeys.includes(key)) {
            const out = flip && key === 'lanes:forward' ? 'lanes:backward' : flip && key === 'lanes:backward' ? 'lanes:forward' : key;
            next[out] = value;
            continue;
        }
        const parsed = parseLaneTagKey(key);
        if (!parsed || keepsOwn(parsed.base)) continue;
        if (!flip) {
            next[key] = value;
        } else if (parsed.direction) {
            next[laneTagKey(parsed.id, swapped[parsed.direction])] = value;
        } else {
            next[key] = splitLaneValue(value).reverse().join('|');
        }
    }
    return next;
}

/** Copies one road's lanes onto the next road of the corridor, as one undo step */
export function actionCopyLanes(fromID: WayId, toID: WayId, sameOrientation: boolean): Action {
    return function(graph) {
        const from = graph.entity(fromID);
        const to = graph.entity(toID);
        return actionChangeTags(toID, copiedLaneTags(from.tags, to.tags, sameOrientation))(graph);
    };
}

/**
 * Corridor editing (rework, plan step 3f): the lanes of `fromID` set along every other way of its road from junction
 * to junction (`others`, each with whether it runs the same way), as one undo step. A way that is one-way where the
 * other is two-way (or the other way about) is left as it is; turn and destination lanes stay with each way.
 */
export function actionLanesAlongRoad(fromID: WayId, others: { id: WayId; sameOrientation: boolean }[]): Action {
    return graph => others.reduce((g, other) => {
        const from = g.entity(fromID);
        const to = g.hasEntity(other.id);
        if (!to || to.id === fromID || !canCopyLanes(from.tags, to.tags)) return g;
        return actionChangeTags(other.id, copiedLaneTags(from.tags, to.tags, other.sameOrientation))(g);
    }, graph);
}

/** The ways of a road whose lanes would change if `fromID`'s were set along it, and those that can't take them */
export function lanesAlongRoadChanges(graph: iD.Graph, fromID: WayId, others: { id: WayId; sameOrientation: boolean }[]) {
    const from = graph.entity(fromID);
    const changed: WayId[] = [];
    const refused: WayId[] = [];
    for (const other of others) {
        const to = graph.hasEntity(other.id);
        if (!to || to.id === fromID) continue;
        if (!canCopyLanes(from.tags, to.tags)) {
            refused.push(other.id);
            continue;
        }
        const next = copiedLaneTags(from.tags, to.tags, other.sameOrientation);
        const keys = new Set([...Object.keys(next), ...Object.keys(to.tags)]);
        if ([...keys].some(k => next[k] !== to.tags[k])) changed.push(other.id);
    }
    return { changed, refused };
}
