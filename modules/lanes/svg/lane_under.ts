import type { Vec2 } from '../../geo/vector';
import type { osmWay } from '../../osm/way';
import type { RoutingFocus } from '../core/lane_routing';
import { distanceToLine, pointInPolygon } from '../geometry/frame';
import type { RoadPiece } from '../geometry/road_geometry';

/** The node indexes a piece of road runs between */
function pieceSpan(piece: RoadPiece, way: osmWay): [number, number] {
    const nodes = way.nodes as string[];
    const start = piece.atWayStart ? 0 : nodes.indexOf(piece.fromNode);
    const end = piece.atWayEnd ? nodes.length - 1 : nodes.indexOf(piece.toNode, start + 1);
    return [start, end];
}

/**
 * The lane drawn at a point on screen: the lane whose shape holds it, else the lane whose centre line passes
 * within `tolerance` pixels; or, given a way, its lane nearest the point (over the way's line where its lanes are not
 * drawn, as in a junction's mouth). Found from the drawn pieces, so whatever is drawn on top of a lane does not hide it.
 */
export function laneUnder(pieces: RoadPiece[], graph: iD.Graph, project: (loc: Vec2) => Vec2, point: Vec2, tolerance = 8,
    wayID?: string): RoutingFocus | null {
    let near: { piece: RoadPiece; k: number; d: number } | null = null;
    let hit: { piece: RoadPiece; k: number } | null = null;
    for (const piece of pieces) {
        if (wayID && piece.wayID !== wayID) continue;
        for (let k = 0; k < piece.lanes.length && !hit; k++) {
            const shape = piece.lanes[k].map(project);
            if (pointInPolygon(point, shape)) {
                hit = { piece, k };
                break;
            }
            const d = distanceToLine(piece.centres[k].map(project), point);
            if (d <= tolerance && (!near || d < near.d)) near = { piece, k, d };
        }
        if (hit) break;
    }
    const found = hit ?? near;
    if (!found) return null;
    const way = graph.hasEntity(found.piece.wayID) as osmWay | undefined;
    if (!way) return null;
    const [start, end] = pieceSpan(found.piece, way);
    const ref = found.piece.layout.lanes[found.k].ref;
    return {
        kind: 'lane', wayID: found.piece.wayID, ref,
        from: ref.direction === 'backward' ? end : start, to: ref.direction === 'backward' ? start : end
    };
}
