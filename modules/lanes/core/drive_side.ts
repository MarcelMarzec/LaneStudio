import * as countryCoder from '../../core/country_coder';

import type { coreGraph } from '../../core/graph';
import type { osmWay } from '../../osm/way';
import type { DriveSide } from '../model';

/** The side traffic keeps to where the way is, from the middle node; right-hand traffic if unknown */
export function laneDriveSide(way: osmWay, graph: coreGraph): DriveSide {
    const nodeID = way.nodes[Math.floor(way.nodes.length / 2)];
    const node = nodeID && graph.hasEntity(nodeID);
    if (!node) return 'right';
    return countryCoder.driveSide(node.loc) === 'left' ? 'left' : 'right';
}

/** The side traffic keeps to at a place */
export const driveSideAt = (loc: [number, number]): DriveSide => (countryCoder.driveSide(loc) === 'left' ? 'left' : 'right');

/** Where a way is, as the engine's batches carry it: the side traffic keeps to and the country (plan step 4c) */
export interface WayPlace {
    left: boolean;
    /** country-coder's two letters, empty where it knows none (at sea) */
    country: string;
}

// places looked up for the engine, by location rounded to about a kilometre
const places = new Map<string, WayPlace>();

/** Where a way is, from its middle node, as the lanes layer reads it; looked up once per place about a kilometre across */
export function lanePlace(way: osmWay, graph: coreGraph): WayPlace {
    const node = graph.hasEntity(way.nodes[Math.floor(way.nodes.length / 2)]);
    if (!node || node.type !== 'node' || !node.loc) return { left: false, country: '' };
    const key = `${node.loc[0].toFixed(2)},${node.loc[1].toFixed(2)}`;
    let place = places.get(key);
    if (!place) {
        place = { left: countryCoder.driveSide(node.loc) === 'left', country: countryCoder.iso1A2Code(node.loc) ?? '' };
        if (places.size > 5000) places.clear();
        places.set(key, place);
    }
    return place;
}

// a few hundred places at most are looked up while drawing; their answers are kept by rounded location
const ukCache = new Map<string, boolean>();

/** Forgets what was looked up of places, once whose rules hold there has changed */
export function forgetPlaces() {
    places.clear();
    ukCache.clear();
}

/**
 * Whether a place marks its roads as the UK does (Great Britain, Northern Ireland, the Isle of Man and the Channel
 * Islands): zig-zags and Belisha beacons at crossings, studs across signal crossings, yellow bus stop boxes
 */
export function ukMarkings(loc: [number, number]): boolean {
    const key = `${loc[0].toFixed(2)},${loc[1].toFixed(2)}`;
    let answer = ukCache.get(key);
    if (answer === undefined) {
        answer = ['GB', 'IM', 'JE', 'GG'].includes(countryCoder.iso1A2Code(loc) ?? '');
        if (ukCache.size > 2000) ukCache.clear();
        ukCache.set(key, answer);
    }
    return answer;
}
