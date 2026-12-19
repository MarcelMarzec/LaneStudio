import { actionChangeTags } from '../../actions/change_tags';
import { actionJoin } from '../../actions/join';
import { actionSplit } from '../../actions/split';
import type { coreGraph } from '../../core/graph';
import type { Action } from '../../core/history';
import type { NodeId, RelationId, WayId } from '../../osm';
import type { osmRelation, RelationMember } from '../../osm/relation';
import type { osmWay } from '../../osm/way';
import { isLaneRoad } from '../core/roads';
import { laneOneway } from '../model';
import { copiedLaneTags } from './copy_lanes';

/**
 * Section roundabout (plan step 3e, the plan's Roundabouts section): a roundabout's ring split where its arms join, so
 * each section can carry its own lanes, as the wiki's Tag:junction=roundabout allows ("split as necessary for tagging
 * different properties or route relations"), with every relation through it kept right:
 *
 * - **Routes**: the members either side of the ring give where the route comes in and goes out; the ring's members
 *   become the sections it travels, in travel order, roles kept. Where that can't be told (no member either side, or
 *   one that doesn't touch the ring), every section goes in, in ring order, and the route is flagged to check.
 * - **From, via and to** (turn restrictions, connectivity, destination signs, enforcement): a `from` on the ring becomes
 *   the section arriving where the via joins it, a `to` the section leaving there, and a via way on the ring the
 *   sections between, in order.
 * - **Others** (streets, sites, areas): every section, where the ring was.
 *
 * Each section keeps the ring's tags (`oneway` is never added: a roundabout implies it). One action, so one undo.
 */

/** Where to split: at every arm, at exits only, or nowhere new (only where the ring is already split) */
export type SectionAt = 'arms' | 'exits' | 'lanes';

/** What sectioning does to one relation */
export interface SectionedRelation {
    id: RelationId;
    type: string;
    /** `travelled`: a route given the sections it travels; `flagged`: a route given every section, to check;
     * `from_via_to`: its from, via or to moved to the sections at the via; `added`: every section added */
    change: 'travelled' | 'flagged' | 'from_via_to' | 'added';
    /** the sections it has now, numbered from 1 in ring order */
    sections: number[];
}

export interface SectionPlan {
    /** the ring's ways, in travel order, before and after */
    ring: WayId[];
    sections: WayId[];
    /** the nodes split at */
    splitAt: NodeId[];
    relations: SectionedRelation[];
}

const circular = (way: osmWay | undefined) => !!way && (way.tags.junction === 'roundabout' || way.tags.junction === 'circular');

/** The whole ring a roundabout way is part of, in travel order (each way's own direction), or null if it isn't one */
export function roundaboutRing(graph: coreGraph, wayID: WayId): osmWay[] | null {
    const start = graph.hasEntity(wayID) as osmWay | undefined;
    if (!circular(start) || start!.type !== 'way') return null;
    if (start!.isClosed()) return [start!];
    const ways = [start!];
    const following = (way: osmWay) => (graph.parentWays(graph.entity(way.last())) as osmWay[])
        .find(w => w.id !== way.id && circular(w) && w.first() === way.last());
    let current = start!;
    for (let i = 0; i < 200; i++) {
        const next = following(current);
        if (!next) return null;
        if (next.id === start!.id) return ways;
        if (ways.includes(next)) return null;
        ways.push(next);
        current = next;
    }
    return null;
}

/** The ring's nodes in travel order, once each, from the first way's first node */
function ringNodes(ring: osmWay[]): NodeId[] {
    return ring.flatMap(way => way.nodes.slice(0, -1));
}

/** The ring nodes where roads join it: every arm, or only those a car may leave by */
function armNodes(graph: coreGraph, ring: osmWay[], at: SectionAt): NodeId[] {
    const ids = new Set(ring.map(w => w.id));
    return ringNodes(ring).filter(nodeID => (graph.parentWays(graph.entity(nodeID)) as osmWay[]).some(way => {
        if (ids.has(way.id) || !isLaneRoad(way)) return false;
        if (at !== 'exits') return true;
        const oneway = laneOneway(way.tags);
        // a one-way arm is an exit when it runs away from the ring
        if (oneway === 'forward') return way.first() === nodeID || (way.nodes.includes(nodeID) && way.last() !== nodeID);
        if (oneway === 'backward') return way.last() === nodeID || (way.nodes.includes(nodeID) && way.first() !== nodeID);
        return true;
    }));
}

/** The sections from `from` to `to` going round in travel order (all of them, from `from`, when they are the same) */
function between(sections: osmWay[], from: NodeId, to: NodeId): osmWay[] {
    const out: osmWay[] = [];
    const starting = new Map(sections.map(w => [w.first(), w]));
    let at = from;
    for (let k = 0; k < sections.length; k++) {
        const way = starting.get(at);
        if (!way) return out;
        out.push(way);
        if (way.last() === to) return out;
        at = way.last();
    }
    return out;
}

/** The ring node a way touches (an end of it on the ring first), if any */
function touch(graph: coreGraph, id: string | undefined, nodes: Set<NodeId>): NodeId | undefined {
    const way = id ? graph.hasEntity(id as WayId) as osmWay | undefined : undefined;
    if (!way || way.type !== 'way') return undefined;
    return [way.first(), way.last(), ...way.nodes].find(n => nodes.has(n));
}

function sectionAction(wayID: WayId, at: SectionAt, report: (plan: SectionPlan) => void): Action {
    return function(graph) {
        const ring = roundaboutRing(graph, wayID);
        if (!ring) return graph;
        const ringIDs = new Set<string>(ring.map(w => w.id));
        const ends = new Set(ring.map(w => w.first()));
        const splitAt = at === 'lanes' ? [] : armNodes(graph, ring, at).filter(n => !ends.has(n) || ring[0].isClosed());
        // (a closed ring needs two splits to come apart; with fewer it stays as it is)
        const splits = ring.length === 1 && splitAt.length < 2 ? [] : splitAt;
        const nodes = new Set(ringNodes(ring));

        // each relation through the ring as it was: its members, and for routes the members either side
        const relations = [...new Set(ring.flatMap(w => graph.parentRelations(w) as osmRelation[]))];
        const before = new Map(relations.map(r => [r.id, r]));

        let next = graph;
        let created: WayId[] = [];
        if (splits.length) {
            const split = actionSplit(splits).limitWays(ring.map(w => w.id));
            next = split(graph);
            created = split.getCreatedWayIDs?.() ?? [];
        }
        // the sections in travel order, from the one starting at the ring's first split (or its first node)
        const all = [...ring.map(w => w.id), ...created].map(id => next.entity(id) as osmWay);
        const first = splits.length ? splits[0] : ring[0].first();
        const sections = between(all, first, first).length === all.length ? between(all, first, first) : all;
        const sectionIDs = new Set<string>(sections.map(w => w.id));
        const number = (way: osmWay) => sections.indexOf(way) + 1;

        const changes: SectionedRelation[] = [];
        for (const old of before.values()) {
            let relation = next.entity(old.id) as osmRelation;
            const type = relation.tags.type ?? '';
            const onRing = (m: RelationMember) => m.type === 'way' && (ringIDs.has(m.id) || sectionIDs.has(m.id));
            const firstIndex = relation.members.findIndex(onRing);
            const rest = relation.members.filter(m => !onRing(m));
            const put = (members: RelationMember[], index = firstIndex) =>
                relation.update({ members: [...rest.slice(0, index), ...members, ...rest.slice(index)] });
            const roles = old.members.filter(onRing);
            if (type === 'route' || type === 'superroute') {
                // where the route comes in and goes out: the members either side of the ring's, before sectioning
                const firstOld = old.members.findIndex(onRing);
                let lastOld = firstOld;
                old.members.forEach((m, i) => {
                    if (onRing(m)) lastOld = i;
                });
                const prev = [...old.members.slice(0, firstOld)].reverse().find(m => m.type === 'way');
                const after = old.members.slice(lastOld + 1).find(m => m.type === 'way');
                const entry = touch(graph, prev?.id, nodes);
                const exit = touch(graph, after?.id, nodes);
                const role = roles[0]?.role ?? '';
                const travelled = entry && exit && entry !== exit ? between(sections, entry, exit) : [];
                const known = travelled.length > 0 && travelled[travelled.length - 1].last() === exit;
                const used = known ? travelled : sections;
                relation = put(used.map(w => ({ id: w.id, type: 'way', role })));
                changes.push({ id: relation.id, type, change: known ? 'travelled' : 'flagged', sections: used.map(number) });
            } else if (old.members.some(m => m.role === 'from') && old.members.some(m => m.role === 'to')) {
                // where the turn leaves the ring (for a from on it) and joins it (for a to on it): the via node, else
                // where the via ways meet the ring, else where the other end does
                const via = old.members.filter(m => m.role === 'via' || m.role === 'intersection');
                const viaNode = via.find(m => m.type === 'node')?.id as NodeId | undefined;
                const viaWays = via.filter(m => m.type === 'way' && !onRing(m));
                const fromMember = old.members.find(m => m.role === 'from')!;
                const toMember = old.members.find(m => m.role === 'to')!;
                const leaves = viaNode ?? touch(graph, viaWays[0]?.id, nodes) ?? touch(graph, toMember.id, nodes);
                const joins = viaNode ?? touch(graph, viaWays[viaWays.length - 1]?.id, nodes) ?? touch(graph, fromMember.id, nodes);
                const replaced = new Map<string, RelationMember[]>();
                const fromWay = sections.find(w => w.last() === leaves);
                if (onRing(fromMember) && fromWay) replaced.set('from', [{ ...fromMember, id: fromWay.id }]);
                const toWay = sections.find(w => w.first() === joins);
                if (onRing(toMember) && toWay) replaced.set('to', [{ ...toMember, id: toWay.id }]);
                const viaOnRing = via.filter(onRing);
                const a = touch(graph, fromMember.id, nodes);
                const b = touch(graph, toMember.id, nodes);
                if (viaOnRing.length && a && b) {
                    replaced.set('via', between(sections, a, b).map(w => ({ id: w.id, type: 'way', role: viaOnRing[0].role })));
                }
                // in the relation's own order, each ring member replaced once (one it can't place is kept)
                const members: RelationMember[] = [];
                const done = new Set<string>();
                for (const m of old.members) {
                    const key = m.role === 'intersection' ? 'via' : m.role;
                    if (!onRing(m) || !replaced.has(key)) members.push(m);
                    else if (!done.has(key)) members.push(...replaced.get(key)!);
                    done.add(key);
                }
                relation = relation.update({ members });
                const numbers = relation.members.filter(onRing).map(m => sections.findIndex(w => w.id === m.id) + 1);
                changes.push({ id: relation.id, type, change: 'from_via_to', sections: numbers });
            } else {
                const role = roles[0]?.role ?? '';
                relation = put(sections.map(w => ({ id: w.id, type: 'way', role })));
                changes.push({ id: relation.id, type, change: 'added', sections: sections.map(number) });
            }
            next = next.replace(relation);
        }
        report({ ring: ring.map(w => w.id), sections: sections.map(w => w.id), splitAt: splits, relations: changes });
        return next;
    };
}

/** What sectioning a roundabout would do, worked out without changing anything (null if the way isn't on a ring) */
export function sectionRoundaboutPlan(graph: coreGraph, wayID: WayId, at: SectionAt = 'arms'): SectionPlan | null {
    let plan: SectionPlan | null = null;
    sectionAction(wayID, at, p => (plan = p))(graph);
    return plan;
}

/** Sections the roundabout `wayID` is on, as `sectionRoundaboutPlan` says, in one action */
export function actionSectionRoundabout(wayID: WayId, at: SectionAt = 'arms'): Action {
    return sectionAction(wayID, at, () => {});
}

/**
 * The sections of a sectioned ring that Join sections would merge: runs of neighbours (round the ring) whose tags are
 * the same and which are in the same relations (turn restrictions and connectivity aside, as iD's Join has it), two or
 * more long
 */
export function joinableSections(graph: coreGraph, ring: osmWay[]): osmWay[][] {
    if (ring.length < 2) return [];
    const key = (way: osmWay) => JSON.stringify([Object.entries(way.tags).sort(), (graph.parentRelations(way) as osmRelation[])
        .filter(r => !r.isRestriction() && !r.isConnectivity()).map(r => r.id).sort()]);
    const same = (a: osmWay, b: osmWay) => key(a) === key(b);
    const runs: osmWay[][] = [[ring[0]]];
    for (const way of ring.slice(1)) {
        const run = runs[runs.length - 1];
        if (same(run[run.length - 1], way)) run.push(way);
        else runs.push([way]);
    }
    // (round the ring: the last run carries on into the first)
    if (runs.length > 1 && same(ring[ring.length - 1], ring[0])) runs[0] = [...runs.pop()!, ...runs[0]];
    return runs.filter(run => run.length > 1);
}

/**
 * Join sections (the plan's Roundabouts section): merges each run of neighbouring sections whose tags and relations
 * match into one way, with iD's Join, which keeps them in their relations (a route keeps one member where it had the
 * run's). A run iD won't join (a turn restriction that would break) is left; `report` says how many were joined and left. One
 * action, so one undo.
 */
export function actionJoinSections(wayID: WayId, report?: (joined: number, left: number) => void): Action {
    return graph => {
        const ring = roundaboutRing(graph, wayID);
        let next = graph;
        let joined = 0;
        let left = 0;
        for (const run of ring ? joinableSections(graph, ring) : []) {
            const join = actionJoin(run.map(w => w.id));
            if (join.disabled?.(next)) {
                left++;
                continue;
            }
            next = join(next);
            joined++;
        }
        report?.(joined, left);
        return next;
    };
}

/**
 * Same as previous (the plan's Roundabouts section, "then lanes"): the lanes of the section before this one in travel
 * order, `turn:lanes` too, written on this one
 */
export function actionSameAsPreviousSection(wayID: WayId): Action {
    return graph => {
        const ring = roundaboutRing(graph, wayID);
        const at = ring?.findIndex(w => w.id === wayID) ?? -1;
        if (!ring || ring.length < 2 || at < 0) return graph;
        const from = ring[(at - 1 + ring.length) % ring.length];
        const to = ring[at];
        const tags = copiedLaneTags(from.tags, to.tags, true);
        for (const key of Object.keys(tags)) if (key.startsWith('turn:lanes')) delete tags[key];
        for (const [key, value] of Object.entries(from.tags)) if (key.startsWith('turn:lanes')) tags[key] = value;
        return actionChangeTags(to.id, tags)(graph);
    };
}
