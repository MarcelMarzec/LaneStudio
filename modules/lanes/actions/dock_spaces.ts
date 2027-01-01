import type { coreGraph } from '../../core/graph';
import type { Action } from '../../core/history';
import type { Vec2 } from '../../geo/vector';
import { geoPointInPolygon } from '../../geo/geom';
import type { osmNode } from '../../osm/node';
import type { NodeId, OsmEntity, WayId } from '../../osm';
import { osmWay } from '../../osm/way';
import type { BaySize } from '../geometry/bays';
import { add, pointAlong, rightNormal, scale } from '../geometry/frame';
import { multipolygonRings } from '../geometry/rings';
import type { Wall } from './add_docks';
import { actionDrawBays } from './draw_bays';

/*
 * The parking spaces vehicles stand in at loading docks (wiki: Tag:amenity=parking_space), each square to the wall with
 * the dock at the middle of its front, and the parking area a row of them is in (wiki: Tag:amenity=parking).
 */

/** Which side of a wall, looking along it, is out of the building; null where its outline is not all loaded */
export function outsideOf(wall: Wall, building: OsmEntity, graph: coreGraph): 'left' | 'right' | null {
    let rings: Vec2[][];
    if (building.type === 'way') {
        rings = [(building as osmWay).nodes.map(id => (graph.entity(id) as osmNode).loc as Vec2)];
    } else {
        const found = multipolygonRings(building, graph);
        if (!found) return null;
        rings = [found.outer, ...found.rings];
    }
    const { point, direction } = pointAlong(wall.points, wall.length / 2);
    // (in an odd number of its rings: in a courtyard, a place is in two)
    const inside = (by: number) => {
        const loc = wall.frame.toLoc(add(point, scale(rightNormal(direction), by)));
        return rings.filter(ring => geoPointInPolygon(loc, ring)).length % 2 === 1;
    };
    const [right, left] = [inside(0.2), inside(-0.2)];
    return right === left ? null : right ? 'left' : 'right';
}

/** The space in front of a dock at a place on a wall, in the wall's metres: front, front, back, back */
export function spaceAtDock(wall: Wall, along: number, side: 'left' | 'right', { width, length }: BaySize): Vec2[] {
    const { point, direction } = pointAlong(wall.points, along);
    const out = scale(rightNormal(direction), side === 'right' ? length : -length);
    const half = scale(direction, width / 2);
    const [a, b] = [add(point, scale(half, -1)), add(point, half)];
    return [a, b, add(b, out), add(a, out)];
}

/** How wide the spaces of a row are, in metres: as asked, but no wider than the docks are apart, and side by side where little is left between them */
export const widthInRow = (width: number, apart: number) => (apart - width < 0.5 ? apart : width);

export interface DockSpaces {
    /** the spaces, in their order along the wall, in OSM's coordinates (`spaceAtDock`) */
    rings: Vec2[][];
    tags: Tags;
    /** each space's `ref`, where it has its dock's number */
    refs?: (string | undefined)[];
    /** the parking area drawn round them all; none without it */
    area?: Tags | null;
}

/** Draws the spaces, and round them a parking area that shares their corners, so that they move as one */
export function actionDockSpaces({ rings, tags, refs, area }: DockSpaces, existing: osmNode[] = []): { action: Action; ids: WayId[]; areaID?: WayId } {
    const drawn = actionDrawBays(rings, { tags }, existing);
    const round = area ? new osmWay({ tags: { ...area, amenity: 'parking' } }) : null;
    return {
        ids: drawn.ids,
        areaID: round?.id,
        action: graph => {
            graph = drawn.action(graph);
            drawn.ids.forEach((id, i) => {
                const ref = refs?.[i];
                if (ref) graph = graph.replace(graph.entity(id).update({ tags: { ...graph.entity(id).tags, ref } }));
            });
            if (!round) return graph;
            // along the fronts, then back along the backs
            const ways = drawn.ids.map(id => (graph.entity(id) as osmWay).nodes);
            const ring = [...ways.flatMap(([a, b]) => [a, b]), ...[...ways].reverse().flatMap(([, , c, d]) => [c, d])]
                .filter((id, i, all) => id !== all[i - 1]) as NodeId[];
            return graph.replace(round.update({ nodes: [...ring, ring[0]] }));
        }
    };
}
