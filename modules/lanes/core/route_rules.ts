import type { coreGraph } from '../../core/graph';
import type { WayId } from '../../osm';
import type { osmRelation } from '../../osm/relation';
import type { osmWay } from '../../osm/way';
import { accessChain } from '../model/access';

/*
 * Which vehicles may use a road and make a turn, as the page itself asks (the roads' colours by access, the routes
 * between a transit line's stops). The Route tool's routes are the engine's (engine/crates/lane_engine/src/route.rs).
 */

export type RoutingProfile = 'car' | 'motorcycle' | 'van' | 'hgv' | 'bus' | 'taxi' | 'bicycle';

export interface Profile {
    /** the vehicle's own access key (wiki: Key:access#Land-based transportation) */
    mode: string;
    /** its access keys, most specific first, down the wiki's hierarchy (`hgv`, `motor_vehicle`, `vehicle`, `access`) */
    access: string[];
    /** the `except=*` values that lift a turn restriction, and the `restriction:*` suffix that adds one */
    except: string[];
    /** lane types the vehicle may drive in */
    kinds: Set<string>;
    /** metres and tonnes, checked against maxheight and maxweight */
    height: number;
    weight: number;
    /** roads the vehicle may not use at all */
    banned: Set<string>;
}

export const routingProfiles: Record<RoutingProfile, Profile> = {
    car: {
        mode: 'motorcar', access: accessChain('motorcar'), except: ['motorcar', 'motor_vehicle'],
        kinds: new Set(['general', 'hov', 'variable']), height: 1.6, weight: 2, banned: new Set()
    },
    motorcycle: {
        mode: 'motorcycle', access: accessChain('motorcycle'), except: ['motorcycle', 'motor_vehicle'],
        kinds: new Set(['general', 'hov', 'variable']), height: 1.5, weight: 0.5, banned: new Set()
    },
    // a light goods vehicle (wiki: Key:goods), up to 3.5 t
    van: {
        mode: 'goods', access: accessChain('goods'), except: ['goods', 'motor_vehicle'],
        kinds: new Set(['general', 'hov', 'variable']), height: 2.8, weight: 3.5, banned: new Set()
    },
    // (goods and hgv are siblings in the wiki's hierarchy: `goods=*` says nothing of lorries)
    hgv: {
        mode: 'hgv', access: accessChain('hgv'), except: ['hgv', 'goods'],
        kinds: new Set(['general', 'variable']), height: 4.2, weight: 38, banned: new Set()
    },
    bus: {
        mode: 'bus', access: accessChain('bus'), except: ['psv', 'bus'],
        kinds: new Set(['general', 'bus', 'psv', 'hov', 'variable']), height: 4.4, weight: 18, banned: new Set()
    },
    taxi: {
        mode: 'taxi', access: accessChain('taxi'), except: ['psv', 'taxi'],
        kinds: new Set(['general', 'taxi', 'psv', 'hov', 'variable']), height: 1.8, weight: 2.5, banned: new Set()
    },
    bicycle: {
        mode: 'bicycle', access: accessChain('bicycle'), except: ['bicycle'],
        // UK bus lanes are open to cycles unless signed otherwise
        kinds: new Set(['general', 'bicycle', 'bus', 'psv']), height: 0, weight: 0, banned: new Set(['motorway', 'motorway_link'])
    }
};

/** Access values that close a road */
export const closedValues = new Set(['no', 'private', 'military', 'agricultural', 'forestry']);

/** Whether a road is open to the vehicle: its access tags, most specific first, and roads it may not use */
export function roadOpen(tags: Tags, profile: Profile): boolean {
    if (profile.banned.has(tags.highway ?? '')) return false;
    // a motorroad (wiki: Key:motorroad) is for motor vehicles only
    if (tags.motorroad === 'yes' && profile === routingProfiles.bicycle) return false;
    for (const key of profile.access) {
        const value = tags[key];
        if (value) return !closedValues.has(value);
    }
    return true;
}

/**
 * The turn restriction (type=restriction, from-via-to, wiki: Relation:restriction) that bans driving from
 * one way into another at a node, or null. `only_*` bans every other way; `except=*` lifts it for the vehicle.
 */
export function restrictionAt(graph: coreGraph, fromWay: osmWay, nodeID: string, toWay: osmWay, profile: RoutingProfile): string | null {
    const rules = routingProfiles[profile];
    for (const relation of graph.parentRelations(fromWay) as osmRelation[]) {
        if (relation.tags.type !== 'restriction') continue;
        const members = relation.members;
        if (!members.some(m => m.role === 'from' && m.id === fromWay.id) || !members.some(m => m.role === 'via' && m.id === nodeID)) continue;
        const value = rules.except.map(key => relation.tags[`restriction:${key}`]).find(Boolean) ?? relation.tags.restriction;
        if (!value) continue;
        const except = (relation.tags.except ?? '').split(';').map(v => v.trim());
        if (rules.except.some(key => except.includes(key))) continue;
        const to = members.find(m => m.role === 'to')?.id;
        if (value.startsWith('no_') && to === toWay.id) return value;
        if (value.startsWith('only_') && to !== toWay.id) return value;
    }
    return null;
}

/**
 * A restriction via one or more ways (wiki: Relation:restriction): a route that has come from its from-road along
 * its via-ways may not turn into its to-road (`no_*`), or into any road but its to-road (`only_*`), like a U-turn
 * through the gap between the two carriageways of a dual carriageway. `path` is the ways driven, oldest first,
 * ending with the way the route is on.
 */
export function viaWayRestriction(graph: coreGraph, path: string[], toWay: osmWay, profile: RoutingProfile): string | null {
    const rules = routingProfiles[profile];
    const relations = new Set<osmRelation>();
    for (const id of path.slice(-4)) {
        const way = graph.hasEntity(id as WayId);
        if (way) for (const relation of graph.parentRelations(way) as osmRelation[]) relations.add(relation);
    }
    for (const relation of relations) {
        if (relation.tags.type !== 'restriction') continue;
        const via = relation.members.filter(m => m.role === 'via');
        if (!via.length || via.some(m => m.type !== 'way')) continue;
        // the ways driven just now are the via-ways, any order, and the one before them the from-road
        const k = via.length;
        if (path.length < k + 1) continue;
        const viaIDs = new Set<string>(via.map(m => m.id));
        const along = path.slice(-k);
        if (new Set(along).size !== k || along.some(id => !viaIDs.has(id))) continue;
        if (relation.members.find(m => m.role === 'from')?.id !== path[path.length - k - 1]) continue;
        const value = rules.except.map(key => relation.tags[`restriction:${key}`]).find(Boolean) ?? relation.tags.restriction;
        if (!value) continue;
        const except = (relation.tags.except ?? '').split(';').map(v => v.trim());
        if (rules.except.some(key => except.includes(key))) continue;
        const to = relation.members.find(m => m.role === 'to')?.id;
        if (value.startsWith('no_') && to === toWay.id) return value;
        if (value.startsWith('only_') && to !== toWay.id) return value;
    }
    return null;
}

/**
 * Whether the vehicle may ride a one-way road against its direction (wiki: Key:oneway:bicycle, Key:oneway:bus): a
 * cycle with `oneway:bicycle=no`, an opposite cycle lane or track (`cycleway=opposite*`, a side's `oneway=-1|no`); a bus
 * with `oneway:bus=no` or `oneway:psv=no`
 */
export function onewayExcepted(tags: Tags, profileID: RoutingProfile): boolean {
    if (profileID === 'bicycle') {
        if (tags['oneway:bicycle'] === 'no' || /^opposite/.test(tags.cycleway ?? '')) return true;
        return ['left', 'right', 'both'].some(side => ['-1', 'no'].includes(tags[`cycleway:${side}:oneway`] ?? '') &&
            !!tags[`cycleway:${side}`] && tags[`cycleway:${side}`] !== 'no');
    }
    if (profileID === 'bus') return tags['oneway:bus'] === 'no' || tags['oneway:psv'] === 'no';
    return false;
}
