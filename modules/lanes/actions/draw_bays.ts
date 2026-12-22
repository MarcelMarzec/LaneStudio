import type { Action } from '../../core/history';
import type { Vec2 } from '../../geo/vector';
import { osmNode } from '../../osm/node';
import { osmWay } from '../../osm/way';
import type { WayId } from '../../osm';
import { countUp } from '../geometry/bays';
import { len, metricFrame, sub } from '../geometry/frame';

export interface BayTags {
    /** the number painted on the first space, counted up along the row (`name`, as the wiki has it) */
    first?: string;
    /** numbered from the other end */
    reversed?: boolean;
}

/** Corners this near each other are one node: neighbours, and rows back to back, share their painted lines */
const SHARED_M = 0.1;

/** Draws parking spaces (`amenity=parking_space`), an area each, sharing corners with each other and with the nodes given */
export function actionDrawBays(rings: Vec2[][], { first, reversed }: BayTags = {}, existing: osmNode[] = []): { action: Action; ids: WayId[] } {
    const frame = metricFrame(rings[0]?.[0] ?? [0, 0]);
    const nodes: { at: Vec2; node: osmNode; made: boolean }[] = existing.map(node => ({ at: frame.toMetres(node.loc as Vec2), node, made: false }));
    const nodeAt = (loc: Vec2) => {
        const at = frame.toMetres(loc);
        let found = nodes.find(n => Math.abs(n.at[0] - at[0]) < SHARED_M && len(sub(n.at, at)) < SHARED_M);
        if (!found) nodes.push(found = { at, node: new osmNode({ loc }), made: true });
        return found.node.id;
    };
    const ways = rings.map((ring, i) => {
        const ids = ring.map(nodeAt);
        const name = first ? countUp(first, reversed ? rings.length - 1 - i : i) : null;
        return new osmWay({ nodes: [...ids, ids[0]], tags: { amenity: 'parking_space', ...(name ? { name } : {}) } });
    });
    return {
        ids: ways.map(way => way.id),
        action: graph => {
            for (const { node, made } of nodes) if (made) graph = graph.replace(node);
            return ways.reduce((g, way) => g.replace(way), graph);
        }
    };
}
