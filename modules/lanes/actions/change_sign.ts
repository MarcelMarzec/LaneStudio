import { actionChangeTags } from '../../actions/change_tags';
import type { coreGraph } from '../../core/graph';
import type { Action } from '../../core/history';
import type { NodeId } from '../../osm';
import type { osmNode } from '../../osm/node';
import { osmRelation } from '../../osm/relation';
import type { osmWay } from '../../osm/way';
import { needsNumber, restricts, signWrites, type SignRule } from '../model/sign_rules';
import { isSpeedLimit, signTags, speedNumber, withSignCode, type SignChoice } from '../model/signs';
import { signRoadAhead, signTravel, type SignRoad } from './apply_sign';

/** What a sign or camera is: what the Signs mode places, or any other code, the number on it, and what it means on the road */
export interface SignState {
    code: SignChoice | string;
    value: string;
    rule?: SignRule;
    /** it carries a number */
    numbered: boolean;
}

/** The tags a sign's rule writes on its road, where that is only tags on the way (no turn ban, nor a road turned one-way) */
function plainWrites({ rule, value }: SignState, forward: boolean | undefined): Tags | null {
    if (!rule || !restricts(rule) || (needsNumber(rule) && !value) || rule.tags.some(([key]) => key === 'oneway')) return null;
    const writes = signWrites(rule, value, forward);
    return writes && !Object.keys(writes.relation).length && Object.keys(writes.way).length ? writes.way : null;
}

/**
 * Makes a sign or camera on the map another one, or gives it another number, keeping where it stands and the way it faces.
 * Where the road ahead says what the old one did (`maxweightrating=7.5`), it says what the new one does; `road` is that way,
 * and `writes` the tags it gets.
 */
export function actionChangeSign(node: osmNode, from: SignState, to: SignState, limit: string | undefined, ways: osmWay[], graph: coreGraph): { action: Action; road?: SignRoad; writes: Tags } {
    const tags = signNodeTags(node.tags, from, to, limit);

    let road: SignRoad | undefined;
    let writes: Tags = {};
    let before: Tags = {};
    for (const beside of ways.length ? [signRoadAhead(node, ways, graph)] : []) {
        if (!beside || beside.distance > 30) break;
        const forward = signTravel(node, beside.along);
        const old = plainWrites(from, forward);
        const next = plainWrites(to, forward);
        if (!old || !next || !Object.entries(old).every(([key, v]) => beside.way.tags[key] === v)) break;
        if (Object.entries(next).every(([key, v]) => beside.way.tags[key] === v)) break;
        [road, writes, before] = [beside, next, old];
    }

    const action: Action = (g: coreGraph) => {
        g = actionChangeTags(node.id, tags)(g);
        g = withEnforcement(node.id, to.code)(g);
        if (road) {
            const wayTags: Tags = { ...(g.entity(road.way.id) as osmWay).tags };
            for (const key of Object.keys(before)) delete wayTags[key];
            Object.assign(wayTags, writes);
            // (the old limit's type goes with it: maxspeed:type=GB:zone20)
            if (before.maxspeed !== writes.maxspeed) {
                for (const type of ['maxspeed:type', 'source:maxspeed']) if (!(type in writes)) delete wayTags[type];
            }
            g = actionChangeTags(road.way.id, wayTags)(g);
        }
        return g;
    };
    return { action, road, writes };
}

const facingKeys = ['direction', 'traffic_sign:direction', 'camera:direction'];

/** The tags of a sign's node once it is another sign, or has another number */
function signNodeTags(old: Tags, from: SignState, to: SignState, limit: string | undefined): Tags {
    const special = (code: string) => code === 'message' || code.startsWith('camera:');
    const tags = { ...old };
    // what said what it was, and the number the old one had on its node as the key it means (maxweightrating=3)
    const own = [...Object.keys(signTags(from.code as SignChoice, '1')), 'maxspeed', ...(from.rule?.tags ?? []).filter(([, v]) => /^N\b/.test(v)).map(([key]) => key)];
    const onNode = own.filter(key => key !== 'traffic_sign' || special(from.code) || special(to.code));
    for (const key of onNode) delete tags[key];
    if (special(to.code)) {
        delete tags.traffic_sign;
        Object.assign(tags, signTags(to.code as SignChoice, limit));
    } else {
        Object.assign(tags, withSignCode(tags, to.code, to.value, to.numbered && !isSpeedLimit(to.code)));
        if (isSpeedLimit(to.code) && limit) tags.maxspeed = limit;
    }
    // a surveillance camera's bearing is camera:direction (the key iD's preset edits)
    const facing = facingKeys.map(key => old[key]).find(Boolean);
    const wanted = to.code === 'camera:red_light' ? 'camera:direction' : 'direction';
    if (from.code !== to.code && facing && (special(from.code) || special(to.code))) {
        for (const key of facingKeys) delete tags[key];
        tags[wanted] = facing;
    }
    return tags;
}

/** A red light camera belongs to an enforcement relation as its device; another sign or camera doesn't to that one */
const withEnforcement = (nodeID: NodeId, code: string): Action => (graph: coreGraph) => {
    const relations = graph.parentRelations(graph.entity(nodeID) as osmNode)
        .filter(r => r.tags.type === 'enforcement' && r.members.some(m => m.id === nodeID && m.role === 'device'));
    if (code === 'camera:red_light') {
        if (relations.some(r => r.tags.enforcement === 'traffic_signals')) return graph;
        return graph.replace(new osmRelation({
            tags: { type: 'enforcement', enforcement: 'traffic_signals' }, members: [{ id: nodeID, type: 'node', role: 'device' }]
        }));
    }
    for (const relation of relations.filter(r => r.tags.enforcement === 'traffic_signals')) {
        // (one that says where it watches from and to is kept, as what it is now)
        if (relation.members.length > 1 && code === 'camera:speed') graph = graph.replace(relation.update({ tags: { ...relation.tags, enforcement: 'maxspeed' } }));
        else if (relation.members.length > 1) graph = graph.replace(relation.removeMembersWithID(nodeID));
        else graph = graph.remove(relation);
    }
    return graph;
};

/** What a sign's tags say its number is: a speed limit's is its `maxspeed`, others' is in brackets after the code or, on some, the key it means */
export function signValue(tags: Tags, code: string, bracketed: string, rule: SignRule | undefined): string {
    if (code.startsWith('camera:') || isSpeedLimit(code)) return speedNumber(tags.maxspeed) ?? bracketed;
    if (bracketed || !rule) return bracketed;
    return rule.tags.filter(([, v]) => /^N\b/.test(v)).map(([key]) => tags[key]).find(Boolean)?.replace(/\s*(mph|lt|t|m)$/, '') ?? '';
}
