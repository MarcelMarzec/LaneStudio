import { actionChangeTags } from '../../actions/change_tags';
import { actionSplit } from '../../actions/split';
import type { coreGraph } from '../../core/graph';
import type { Vec2 } from '../../geo/vector';
import type { NodeId, WayId } from '../../osm';
import type { osmNode } from '../../osm/node';
import type { osmRelation } from '../../osm/relation';
import type { osmWay } from '../../osm/way';
import { turnAngle } from '../osm/turn_between';
import { isAccessMode } from './access';
import { laneOneway } from './parse';
import { readConditional } from './conditional';
import { withTags, type CheckContext, type CheckMember, type RelationProblem } from './relation_problem';

/*
 * Turn restrictions against the wiki (Relation:restriction, Conditional restrictions) and cameras against theirs
 * (Relation:enforcement), rework step 9e. Lane connections and direction signs are checked by the Lane tags rule
 * (`geometry/connectivity.ts`, `destinations.ts`).
 */

/** The turns a restriction can name, and with `no_entry` and `no_exit` every value of `restriction=*` */
export const restrictionTurns = ['left_turn', 'straight_on', 'right_turn', 'u_turn'] as const;
export const restrictionValues = [...restrictionTurns.flatMap(turn => [`no_${turn}`, `only_${turn}`]), 'no_entry', 'no_exit'];
/** Which kinds of traffic the wiki lists for `restriction:<mode>`, and for `except` */
export const restrictionModes = ['hgv', 'caravan', 'motorcar', 'bus', 'agricultural', 'motorcycle', 'bicycle', 'hazmat'];
export const restrictionExcepts = ['psv', 'bicycle', 'hgv', 'motorcar', 'emergency'];

/** (trams are given restrictions of their own where they turn off with the traffic) */
const knownTraffic = (mode: string) => mode === 'tram' || restrictionModes.includes(mode) || restrictionExcepts.includes(mode) || isAccessMode(mode);

/** The restriction a relation says, by key: `restriction`, `restriction:hgv`, and their conditional ones */
export const restrictionKeys = (tags: Tags) => Object.keys(tags).filter(key => /^restriction(:|$)/.test(key));

/** What a restriction says for everyone, else for the first kind of traffic it names: `no_left_turn` */
export function restrictionValue(tags: Tags): { key: string; value: string } | null {
    for (const key of restrictionKeys(tags).sort((a, b) => a.length - b.length)) {
        const value = key.endsWith(':conditional') ? readConditional(tags[key]).rules[0]?.value : tags[key];
        if (value) return { key, value };
    }
    return null;
}

export function restrictionProblems(c: CheckContext): RelationProblem[] {
    return [...restrictionTagProblems(c), ...restrictionMemberProblems(c)];
}

function restrictionTagProblems({ relation }: CheckContext): RelationProblem[] {
    const { tags } = relation;
    const out: RelationProblem[] = [];
    const keys = restrictionKeys(tags);
    if (!keys.length) out.push({ code: 'tag_missing', key: 'restriction', values: { key: 'restriction', type: 'restriction' } });
    for (const key of keys) {
        const mode = /^restriction:(.+?)(:conditional)?$/.exec(key)?.[1];
        if (mode && mode !== 'conditional' && !knownTraffic(mode)) out.push({ code: 'turn_mode', key, values: { key, mode } });
        const values = key.endsWith(':conditional') ? readConditional(tags[key]).rules.map(rule => rule.value) : [tags[key]];
        // (a cycle may pass a red light giving way; `none` lifts what holds the rest of the time)
        const also = [...(mode === 'bicycle' ? ['stop', 'give_way'] : []), ...(key.endsWith(':conditional') ? ['none'] : [])];
        const wrong = values.find(value => value && !restrictionValues.includes(value) && !also.includes(value));
        if (wrong) {
            const tidy = wrong.trim().toLowerCase().replace(/[\s-]+/g, '_');
            const fixed = tidy !== wrong && restrictionValues.includes(tidy) && !key.endsWith(':conditional');
            out.push({
                code: 'turn_value', key, values: { value: wrong },
                fixes: fixed ? [{ id: 'set_tag', values: { tag: `${key}=${tidy}` }, action: withTags(relation, { [key]: tidy }) }] : []
            });
        }
    }
    if (tags.except) {
        const listed = tags.except.split(/[;,|]/).map(part => part.trim()).filter(Boolean);
        const tidy = listed.join(';');
        const unknown = listed.find(mode => !knownTraffic(mode));
        if (unknown) out.push({ code: 'turn_except', values: { mode: unknown } });
        else if (tidy !== tags.except.replace(/;\s+/g, ';')) {
            out.push({ code: 'turn_except_list', fixes: [{ id: 'set_tag', values: { tag: `except=${tidy}` }, action: withTags(relation, { except: tidy }) }] });
        }
    }
    const old = ['day_on', 'day_off', 'hour_on', 'hour_off'].filter(key => tags[key]);
    if (old.length) {
        const conditional = oldTimes(tags);
        out.push({
            code: 'turn_old_times', values: { keys: old.join(', ') },
            fixes: conditional ? [{
                id: 'set_tag', values: { tag: `restriction:conditional=${conditional}` },
                action: withTags(relation, { 'restriction:conditional': conditional, restriction: undefined, ...Object.fromEntries(old.map(key => [key, undefined])) })
            }] : []
        });
    }
    return out;
}

const days = ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su'];
/** `day_on`, `day_off`, `hour_on` and `hour_off` as the condition that replaced them in 2013, or null where they can't be read */
function oldTimes(tags: Tags): string | null {
    if (!tags.restriction || tags['restriction:conditional']) return null;
    const day = (text: string | undefined) => days.find(d => text?.trim().toLowerCase().startsWith(d.toLowerCase()));
    const hour = (text: string | undefined) => /^\d{1,2}:\d\d$/.test(text?.trim() ?? '') && text!.trim().padStart(5, '0');
    const [on, off, from, to] = [day(tags.day_on), day(tags.day_off), hour(tags.hour_on), hour(tags.hour_off)];
    if ((tags.day_on && !on) || (tags.day_off && !off) || !from !== !to || !on !== !off || !(on || from)) return null;
    const when = [on && (on === off ? on : `${on}-${off}`), from && `${from}-${to}`].filter(Boolean).join(' ');
    return `${tags.restriction} @ (${when})`;
}

const isWay = (member: CheckMember) => member.entity?.type === 'way';
const endsOf = (way: osmWay): NodeId[] => (way.isClosed() ? way.nodes : [way.first(), way.last()]);
const locOf = (graph: coreGraph, id: NodeId) => (graph.hasEntity(id) as osmNode | undefined)?.loc as Vec2 | undefined;

/** Who is in it: one road from and one to (but `no_entry` and `no_exit`), and a point or roads between that join them */
function restrictionMemberProblems({ graph, relation, members, complete }: CheckContext): RelationProblem[] {
    const out: RelationProblem[] = [];
    const by = (role: string) => members.filter(m => m.role === role);
    const [from, via, to] = [by('from'), by('via'), by('to')];
    const said = restrictionValue(relation.tags);
    for (const [list, role, several] of [[from, 'from', 'no_entry'], [to, 'to', 'no_exit']] as const) {
        if (list.length > 1 && said?.value !== several) out.push({ code: 'turn_many', key: role, members: list.map(m => m.index), values: { role, value: several } });
    }
    if (via.some(m => m.type === 'node') && via.length > 1) out.push({ code: 'turn_via', members: via.map(m => m.index) });
    // (where cycles may pass a red light, `via` is the light, on either road)
    if (said && ['stop', 'give_way'].includes(said.value)) return [];
    if (!complete || out.length || !from.length || !to.length || !via.length || ![...from, ...to].every(isWay)) return out;
    const notRoad = [...from, ...to, ...via.filter(isWay)].filter(m => !m.entity!.tags.highway);
    if (notRoad.length) out.push({ code: 'turn_not_road', members: notRoad.map(m => m.index) });

    // the via ways joined end to end, from the road from to the road to
    const chain = via.filter(isWay).map(m => m.entity as osmWay);
    const joins = (nodes: NodeId[], next: NodeId[]) => next.filter(node => nodes.includes(node));
    const start: NodeId[] = chain.length ? endsOf(chain[0]) : [via[0].id as NodeId];
    const end: NodeId[] = chain.length ? endsOf(chain[chain.length - 1]) : start;
    const apart = chain.slice(1).some((way, i) => !joins(endsOf(chain[i]), endsOf(way)).length);
    // (via ways can be listed either way round)
    const meets = (list: CheckMember[], nodes: NodeId[]) => list.every(m => joins(nodes, (m.entity as osmWay).nodes).length);
    const joined = !apart && ((meets(from, start) && meets(to, end)) || (meets(from, end) && meets(to, start)));
    if (!joined) return [...out, { code: 'turn_apart', members: [...from, ...via, ...to].map(m => m.index), at: locOf(graph, start[0]) }];

    // a road that runs on through the junction doesn't say which side it is left or joined on
    const through = [...from, ...to].map(m => {
        const way = m.entity as osmWay;
        const node = joins([...start, ...end], way.nodes)[0];
        return joins([...start, ...end], endsOf(way)).length || way.isClosed() ? null : { m, node };
    }).filter(found => !!found);
    for (const { m, node } of through) {
        out.push({ code: 'turn_split', key: m.id, members: [m.index], at: locOf(graph, node), values: { role: m.role }, fixes: splitFixes(relation, m, node) });
    }
    if (through.length || !said) return out;

    const [node, leaving] = [start, end].map(nodes => new Set(meets(from, start) ? nodes : nodes === start ? end : start));
    const cannot = (m: CheckMember, nodes: Set<NodeId>, arriving: boolean) => {
        const way = m.entity as osmWay;
        const oneway = laneOneway(way.tags);
        if (!oneway || way.isClosed() || said.key.startsWith('restriction:')) return false;
        return !nodes.has((oneway === 'forward') === arriving ? way.last() : way.first());
    };
    const [a, b] = [from[0], to[0]];
    if (from.length === 1 && to.length === 1 && a.id !== b.id && (cannot(a, node, true) || (said.value.startsWith('only_') && cannot(b, leaving, false)))) {
        const swapped = !cannot(b, leaving, true) && !cannot(a, node, false);
        const swap = relation.members.map((m, i) => (i === a.index ? { ...m, role: 'to' } : i === b.index ? { ...m, role: 'from' } : m));
        out.push({
            code: 'turn_backwards', members: [cannot(a, node, true) ? a.index : b.index], at: locOf(graph, start[0]),
            fixes: swapped ? [{ id: 'swap_from_to', action: g => g.replace((g.entity(relation.id) as osmRelation).update({ members: swap })) }] : []
        });
        return out;
    }

    // (a turn is named by the driver, not measured: only left for right is a slip)
    const angle = turnAngle(graph, members);
    const [, prefix, turn] = /^(no|only)_(left|right)_turn$/.exec(said.value) ?? [];
    if (turn && angle !== null && Math.abs(angle) > 45 && Math.abs(angle) < 150 && (angle > 0) !== (turn === 'right') && from.length === 1 && to.length === 1) {
        const value = `${prefix}_${turn === 'left' ? 'right' : 'left'}_turn`;
        out.push({
            code: 'turn_side', values: { side: turn }, at: locOf(graph, start[0]),
            fixes: said.key.endsWith(':conditional') ? [] : [{ id: 'set_tag', values: { tag: `${said.key}=${value}` }, action: withTags(relation, { [said.key]: value }) }]
        });
    }
    return out;
}

/** Splitting a road at the junction, keeping in the relation the part on one side: one fix for each side */
function splitFixes(relation: osmRelation, member: CheckMember, node: NodeId): RelationProblem['fixes'] {
    return ['before', 'after'].map(side => ({
        id: `split_keep_${side}`,
        action: (graph: coreGraph) => {
            const way = graph.entity(member.id as WayId) as osmWay;
            const first = way.first();
            const split = (actionSplit([node]) as any).limitWays([way.id]);
            if (split.disabled(graph)) return graph;
            graph = split(graph);
            const parts = [way.id, ...(split.getCreatedWayIDs() as WayId[])];
            const kept = parts.find(id => (graph.entity(id) as osmWay).nodes.includes(first) === (side === 'before'));
            const now = graph.entity(relation.id) as osmRelation;
            // (iD's split can have put either part in, or both)
            const members = now.members.filter(m => !(m.role === member.role && parts.includes(m.id as WayId)));
            members.splice(member.index, 0, { id: kept!, type: 'way', role: member.role });
            return graph.replace(now.update({ members }));
        }
    }));
}


/* ---------- cameras ---------- */

/** What the wiki says can be enforced, and the limit each has a tag for */
export const enforcementValues = [
    'maxspeed', 'average_speed', 'traffic_signals', 'mindistance', 'maxweight', 'maxheight', 'access', 'toll', 'mobile_phone', 'seatbelt', 'check'
];
export const enforcementLimits: Record<string, string> = { maxspeed: 'maxspeed', average_speed: 'maxspeed', maxweight: 'maxweight', maxheight: 'maxheight', mindistance: 'mindistance' };

export function enforcementProblems({ graph, relation, members, complete }: CheckContext): RelationProblem[] {
    const out: RelationProblem[] = [];
    const { tags } = relation;
    const kinds = (tags.enforcement ?? '').split(';').map(kind => kind.trim()).filter(Boolean);
    const unknown = kinds.find(kind => !enforcementValues.includes(kind));
    if (unknown) out.push({ code: 'camera_kind', values: { value: unknown } });
    else if (kinds.length) {
        const used = new Set(kinds.map(kind => enforcementLimits[kind]));
        const extra = ['maxspeed', 'maxweight', 'maxheight', 'mindistance'].find(key => tags[key] && !used.has(key));
        if (extra) out.push({ code: 'camera_limit', values: { key: extra } });
    }
    const by = (role: string) => members.filter(m => m.role === role);
    const [device, from, to, section] = [by('device'), by('from'), by('to'), by('section')];
    if (!from.length && !section.length) return [...out, { code: 'camera_from' }];
    if (!complete) return out;
    const roads = (m: CheckMember) => (m.type === 'node' ? (graph.parentWays(m.entity as osmNode) as osmWay[]).filter(way => way.tags.highway) : []);
    const off = [...from, ...to].filter(m => !roads(m).length);
    if (off.length) out.push({ code: 'camera_off_road', members: off.map(m => m.index) });
    else if (!to.length && !section.length && device.length) {
        // (without `to`, the camera is where it ends, which only a camera on the same road shows)
        const same = from.some(m => roads(m).some(way => device.some(d => (d.type === 'node' ? way.nodes.includes(d.id as NodeId) : d.id === way.id))));
        if (!same) out.push({ code: 'camera_to' });
    }
    return out;
}

/** Changing the kind keeps a limit only where the new kind has it */
export function withEnforcement(relation: osmRelation, kind: string) {
    const tags: Tags = { ...relation.tags, enforcement: kind };
    const limit = enforcementLimits[kind];
    for (const key of new Set(Object.values(enforcementLimits))) if (key !== limit) delete tags[key];
    return actionChangeTags(relation.id, tags);
}
