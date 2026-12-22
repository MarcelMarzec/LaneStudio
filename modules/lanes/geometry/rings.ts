import type { coreGraph } from '../../core/graph';
import type { Vec2 } from '../../geo/vector';
import type { OsmEntity } from '../../osm';

/**
 * A multipolygon relation's rings (`type=multipolygon`): its first outer ring, and the rest (other outers and every
 * inner), as iD joins its member ways
 */
export function multipolygonRings(relation: OsmEntity, graph: coreGraph): { outer: Vec2[]; rings: Vec2[][] } | undefined {
    const rel = relation as unknown as { isMultipolygon(): boolean; multipolygon(graph: coreGraph): Vec2[][][] };
    if (relation.type !== 'relation' || !rel.isMultipolygon()) return undefined;
    const polygons = rel.multipolygon(graph).filter(p => p[0]?.length > 3);
    if (!polygons.length) return undefined;
    const [first, ...others] = polygons;
    return { outer: first[0], rings: [...first.slice(1), ...others.flat()] };
}
