import { parseLanes } from './parse';
import type { LaneRef } from './types';

/*
 * A road's width along it: the same from end to end, or one at the way's first node and one at its last, changing
 * between them. The wiki's keys for the ends (Proposal:Suffix start and end) are `width:start` and `width:end` for the
 * road, kerb to kerb, and `width:lanes:start` and `width:lanes:end` for its lanes, as `width:lanes:forward:start` with a
 * direction; the ends are always the way's own, for backward lanes too.
 */

/** One end of a way */
export type WidthEnd = 'start' | 'end';
export const widthEnds: readonly WidthEnd[] = ['start', 'end'];

/** The keys that say how wide a road is, kerb to kerb, the first tagged counting (as the drawing reads them) */
const roadWidthKeys = ['width', 'width:carriageway', 'est_width'] as const;

const endKey = /^(width|width:carriageway|est_width|width:lanes(:(forward|backward|both_ways))?):(start|end)$/;

/** Whether a road is tagged with a width at an end, its own or its lanes' */
export const hasWidthEnds = (tags: Tags) => Object.keys(tags).some(key => endKey.test(key));

/** The key a road's width is tagged with, at an end or for all of it; `width` where none is */
export function roadWidthKey(tags: Tags, end?: WidthEnd): string {
    const suffix = end ? `:${end}` : '';
    return `${roadWidthKeys.find(key => tags[key + suffix]) ?? 'width'}${suffix}`;
}

/** The tags with a road's width set, at an end or for all of it; empty takes it off */
export function withRoadWidth(tags: Tags, value: string, end?: WidthEnd): Tags {
    const next = { ...tags };
    const key = roadWidthKey(tags, end);
    if (value) next[key] = value;
    else delete next[key];
    return next;
}

/** The tags with a road as wide at its ends as the rest of it: every width given for an end taken off */
export const withoutWidthEnds = (tags: Tags): Tags => Object.fromEntries(Object.entries(tags).filter(([key]) => !endKey.test(key)));

/** A lane's width as tagged, at an end or for all of the road */
export function laneWidthTag(tags: Tags, ref: LaneRef, end?: WidthEnd): string {
    return parseLanes(tags).lanes[ref.direction][ref.index]?.values[end ? `width:lanes:${end}` : 'width:lanes'] ?? '';
}
