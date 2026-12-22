import type { coreGraph } from '../../core/graph';
import type { Vec2 } from '../../geo/vector';
import { geoPointInPolygon } from '../../geo/geom';
import type { OsmEntity } from '../../osm';
import type { osmNode } from '../../osm/node';
import type { osmWay } from '../../osm/way';
import { multipolygonRings } from '../geometry/street';

/*
 * Car parks and the parking spaces mapped in them (wiki: Tag:amenity=parking, Key:capacity): `capacity` is all the
 * spaces, those of a kind included, and `capacity:<kind>` how many are of one kind.
 */

/** The kinds of space the wiki has a `capacity:<kind>` for (Key:capacity) */
export const capacityKinds = ['disabled', 'parent', 'charging', 'women', 'motorcycle', 'bus'] as const;

export const isCarPark = (entity: OsmEntity) => entity.tags.amenity === 'parking'
    && ((entity.type === 'way' && (entity as osmWay).isClosed()) || (entity.type === 'relation' && (entity as any).isMultipolygon()));

export const isParkingSpace = (entity: OsmEntity) => entity.tags.amenity === 'parking_space';

const ringOf = (way: osmWay, graph: coreGraph): Vec2[] => way.nodes.slice(0, -1).map(id => (graph.entity(id) as osmNode).loc as Vec2);

/** A car park's outline and the holes in it, their first points not repeated; null while part of it isn't loaded */
export function carParkOutline(park: OsmEntity, graph: coreGraph): { outer: Vec2[]; holes: Vec2[][] } | null {
    if (park.type === 'way') return { outer: ringOf(park as osmWay, graph), holes: [] };
    const rings = multipolygonRings(park, graph);
    return rings ? { outer: rings.outer, holes: rings.rings } : null;
}

/** Whether a place is in a car park */
export function inCarPark(loc: Vec2, park: OsmEntity, graph: coreGraph): boolean {
    const outline = carParkOutline(park, graph);
    return !!outline && geoPointInPolygon(loc, outline.outer) && !outline.holes.some(hole => geoPointInPolygon(loc, hole));
}

/** The middle of a space, mapped as an area or a point */
export function spaceMiddle(space: OsmEntity, graph: coreGraph): Vec2 | null {
    if (space.type === 'node') return (space as osmNode).loc as Vec2;
    if (space.type !== 'way') return null;
    const ring = ringOf(space as osmWay, graph);
    return ring.length ? [ring.reduce((sum, p) => sum + p[0], 0) / ring.length, ring.reduce((sum, p) => sum + p[1], 0) / ring.length] : null;
}

export interface SpaceCount {
    total: number;
    /** how many are of each kind that has any */
    kinds: Partial<Record<typeof capacityKinds[number], number>>;
}

/**
 * The parking spaces mapped in a car park, on its own layer: one each, or their `capacity` where one area is several
 */
export function countSpaces(park: OsmEntity, graph: coreGraph, near: OsmEntity[]): SpaceCount {
    const count: SpaceCount = { total: 0, kinds: {} };
    for (const space of near) {
        if (!isParkingSpace(space) || (space.tags.layer ?? '0') !== (park.tags.layer ?? '0')) continue;
        const middle = spaceMiddle(space, graph);
        if (!middle || !inCarPark(middle, park, graph)) continue;
        const several = /^\d+$/.test(space.tags.capacity ?? '') ? parseInt(space.tags.capacity!, 10) : 1;
        count.total += several;
        const kinds = (space.tags.parking_space ?? '').split(';').map(v => v.trim());
        for (const kind of capacityKinds) if (kinds.includes(kind)) count.kinds[kind] = (count.kinds[kind] ?? 0) + several;
    }
    return count;
}

/** The car park's tags with its mapped spaces counted into `capacity`, and each kind that is mapped into its own */
export function withCapacity(tags: Tags, { total, kinds }: SpaceCount): Tags {
    return {
        ...tags, capacity: String(total),
        ...Object.fromEntries(Object.entries(kinds).map(([kind, n]) => [`capacity:${kind}`, String(n)]))
    };
}

/**
 * Whether `capacity` disagrees with the spaces mapped: more of them than it says, or fewer once nearly all of them
 * are (three quarters: a car park with only its first rows mapped is not wrong)
 */
export function capacityDisagrees(tags: Tags, total: number): boolean {
    if (!/^\d+$/.test(tags.capacity ?? '')) return false;
    const capacity = parseInt(tags.capacity!, 10);
    return total > capacity || (total < capacity && total >= capacity * 0.75);
}
