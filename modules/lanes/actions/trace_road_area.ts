import type { coreGraph } from '../../core/graph';
import type { Action } from '../../core/history';
import type { Vec2 } from '../../geo/vector';
import { osmNode } from '../../osm/node';
import { osmWay } from '../../osm/way';

/**
 * Trace road area (rework, plan step 5f): a way's carriageway as the lane layer lays it, round its outer lane edges, added
 * as an `area:highway` area for the mapper to check against the imagery before saving (wiki: Key:area:highway: a closed
 * way beside the routable line, covering the lanes, not shoulders, parking or pavements). One area per ring, tagged
 * with the way's own highway (`area:highway=primary` for a primary road). Returns the action and the areas it adds.
 */
export function actionTraceRoadArea(rings: Vec2[][], highway: string): { action: Action; wayIDs: osmWay['id'][] } {
    const made = rings.flatMap(ring => {
        const last = ring[ring.length - 1];
        const open = ring.length > 1 && ring[0][0] === last[0] && ring[0][1] === last[1] ? ring.slice(0, -1) : ring;
        if (open.length < 3) return [];
        const nodes = open.map(loc => new osmNode({ loc }));
        const ids = nodes.map(n => n.id);
        return [{ nodes, way: new osmWay({ nodes: [...ids, ids[0]], tags: { 'area:highway': highway } }) }];
    });
    const action = (graph: coreGraph): coreGraph => {
        let g = graph;
        for (const { nodes, way } of made) {
            for (const node of nodes) g = g.replace(node);
            g = g.replace(way);
        }
        return g;
    };
    return { action, wayIDs: made.map(m => m.way.id) };
}
