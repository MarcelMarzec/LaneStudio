import type { coreGraph } from '../../core/graph';
import type { Vec2 } from '../../geo/vector';
import type { osmNode } from '../../osm/node';
import type { osmWay } from '../../osm/way';
import { isLaneRoad } from '../core/roads';
import { metricFrame } from './frame';
import { laneLayout } from './layout';

/** a parking area further than this from the kerb is not joined to the road, in metres */
const MAX_GAP = 8;

/** How far a point is off a line, right positive, by the line's nearest segment */
function offsetFrom(line: Vec2[], p: Vec2): number {
    let best = { distance: Infinity, offset: 0 };
    for (let i = 1; i < line.length; i++) {
        const [a, b] = [line[i - 1], line[i]];
        const l = Math.hypot(b[0] - a[0], b[1] - a[1]);
        if (!l) continue;
        const d: Vec2 = [(b[0] - a[0]) / l, (b[1] - a[1]) / l];
        const q: Vec2 = [p[0] - a[0], p[1] - a[1]];
        const t = Math.max(0, Math.min(l, q[0] * d[0] + q[1] * d[1]));
        const off: Vec2 = [q[0] - d[0] * t, q[1] - d[1] * t];
        const distance = Math.hypot(off[0], off[1]);
        if (distance < best.distance) best = { distance, offset: off[0] * d[1] - off[1] * d[0] };
    }
    return best.offset;
}

/** The road a street parking area (`parking=street_side`, `lane`…) is beside: the nearest kerb, all of the area on its side */
export function parkingRoad(area: osmWay, roads: osmWay[], graph: coreGraph): osmWay | null {
    const frame = metricFrame((graph.entity(area.first()) as osmNode).loc);
    const metres = (way: osmWay) => way.nodes.map(id => frame.toMetres((graph.entity(id) as osmNode).loc));
    const ring = metres(area);
    let best: { road: osmWay; gap: number } | null = null;
    for (const road of roads.filter(isLaneRoad)) {
        const line = metres(road);
        const offsets = ring.map(p => offsetFrom(line, p));
        const side = Math.sign(offsets.reduce((sum, o) => sum + o, 0)) || 1;
        // (beside the road, not across it)
        if (offsets.some(o => o * side < -1)) continue;
        const { edges } = laneLayout(road, graph);
        const kerb = side > 0 ? edges[edges.length - 1] : -edges[0];
        const gap = Math.min(...offsets.map(o => o * side)) - kerb;
        if (gap <= MAX_GAP && gap >= -kerb - 1 && (!best || gap < best.gap)) best = { road, gap };
    }
    return best && best.road;
}
