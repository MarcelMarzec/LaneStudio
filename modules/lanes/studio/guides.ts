import { behaviorDrawWaySetSnap } from '../../behavior/draw_way';
import { modeDragNodeSetSnap } from '../../modes/drag_node';
import { geoExtent } from '../../geo';
import type { Vec2 } from '../../geo/vector';
import type { NodeId, OsmEntity, WayId } from '../../osm';
import type { osmNode } from '../../osm/node';
import type { osmWay } from '../../osm/way';
import { len, metricFrame, sub, type MetricFrame } from '../geometry/frame';
import { roadEdgeLine } from '../geometry/bay_room';
import { snapToGuides, type GuideContext } from '../geometry/guides';
import { nearestOnSegment } from '../geometry/shapes';
import { drawSketch, sketchOverlay } from './sketch';

/*
 * Snapping guides in everything drawn (rework step 8d): iD's lines and areas and the shape tools. A point on nothing
 * settles where it is parallel or square to the last side, the nearest road or building, in line with a building's
 * side, on a lane's edge, or as far on as the last side was long. Alt turns them off while it is held.
 */

/** How near a guide the pointer settles on it, in pixels */
const NEAR_PX = 6;
/** How far off a road or building is still lined up with, in metres */
const AROUND_M = 30;

const drives = /^(motorway|trunk|primary|secondary|tertiary|unclassified|residential|living_street|service|busway|road)(_link)?$/;

/** What there is around a place to line up with */
function surroundings(context: iD.Context, loc: Vec2, from: Vec2 | undefined, frame: MetricFrame, not?: WayId): Pick<GuideContext, 'sides' | 'outlines' | 'edges'> {
    const graph = context.graph();
    const box = geoExtent(loc, loc).padByMeters(AROUND_M);
    const near = (context.history().intersects(box) as OsmEntity[])
        .filter((e): e is osmWay => e.type === 'way' && e.id !== not && (e as osmWay).nodes.length > 1 && !!graph.hasEntity(e.id));
    const line = (way: osmWay) => way.nodes.map(id => frame.toMetres((graph.entity(id) as osmNode).loc as Vec2));
    const [p, start] = [frame.toMetres(loc), from && frame.toMetres(from)];
    /** the nearest side of any of the ways, to be parallel or square to */
    const nearest = (ways: osmWay[]): [Vec2, Vec2][] => {
        let best = AROUND_M;
        let side: [Vec2, Vec2] | null = null;
        for (const way of ways) {
            const points = line(way);
            for (let i = 1; i < points.length; i++) {
                const { distance } = nearestOnSegment(start ?? p, points[i - 1], points[i]);
                if (distance < best && len(sub(points[i], points[i - 1])) > 1) [best, side] = [distance, [points[i - 1], points[i]]];
            }
        }
        return side ? [side] : [];
    };
    const buildings = near.filter(way => way.tags.building || way.tags.amenity === 'parking_space' || way.tags.amenity === 'parking');
    const roads = near.filter(way => way.tags.highway && !way.isArea());
    const outlines = buildings.slice(0, 40).flatMap(way => {
        const points = line(way);
        return points.slice(1).map((b, i): [Vec2, Vec2] => [points[i], b]);
    });
    const edges = roads.filter(way => drives.test(way.tags.highway!)).slice(0, 20)
        .flatMap(way => (['left', 'right'] as const).map(side => roadEdgeLine(way, graph, frame, side)));
    return { sides: [...nearest(roads), ...nearest(buildings)], outlines, edges };
}

/** Where a point being drawn settles, with the guides to draw; `drawn` are the points before it, last first */
export function guidedPoint(context: iD.Context, loc: Vec2, drawn: Vec2[], rest: { first?: [Vec2, Vec2]; not?: WayId } = {}): { loc: Vec2; lines: Vec2[][] } | null {
    const frame = metricFrame(loc);
    const [from, ...before] = drawn.map(frame.toMetres);
    const [x, y] = context.projection(loc);
    const near = len(frame.toMetres(context.projection.invert([x + NEAR_PX, y]) as Vec2));
    // (zoomed out, a few pixels are metres: lines would jump about)
    if (near > 2.5) return null;
    const found = snapToGuides([0, 0], {
        from, before, first: rest.first && [frame.toMetres(rest.first[0]), frame.toMetres(rest.first[1])],
        ...surroundings(context, loc, drawn[0], frame, rest.not)
    }, near);
    return found && { loc: frame.toLoc(found.point), lines: found.lines.map(line => line.map(frame.toLoc)) };
}

/** Puts the guides in iD's own drawing of lines and areas, and draws them over the map */
export function laneDrawingGuides(context: iD.Context) {
    let svg: SVGSVGElement | null = null;
    const clear = () => {
        svg?.remove();
        svg = null;
    };
    const show = (lines: Vec2[][]) => {
        const map = context.container().select<HTMLElement>('.main-map').node();
        if (!lines.length || !map) return clear();
        svg ??= sketchOverlay(map);
        drawSketch(context, svg, lines.map(line => ({ line, look: 'guide' })));
    };
    behaviorDrawWaySetSnap((_context: iD.Context, loc: Vec2, wayID: WayId, drawNode: NodeId) => {
        const graph = context.graph();
        const way = graph.hasEntity(wayID) as osmWay | undefined;
        if (!way) return loc;
        // the points before the one being drawn: a line goes on from either end, an area closes on its first
        const closed = way.isClosed();
        const nodes = closed ? way.nodes.slice(0, -1) : way.nodes;
        const at = nodes.indexOf(drawNode);
        const ordered = at === 0 && !closed ? nodes.slice(1) : nodes.slice(0, at).reverse();
        const locs = ordered.map(id => (graph.entity(id) as osmNode).loc as Vec2);
        const first = closed && locs.length > 2 ? [locs[locs.length - 1], locs[locs.length - 2]] as [Vec2, Vec2] : undefined;
        const settled = guidedPoint(context, loc, locs.slice(0, 3), { first, not: wayID });
        show(settled?.lines ?? []);
        return settled?.loc ?? loc;
    });
    // a node dragged: in line with those beside it on its way (a point on its own goes where it is put)
    modeDragNodeSetSnap((_context: iD.Context, loc: Vec2, nodeID: NodeId) => {
        const graph = context.graph();
        const node = graph.hasEntity(nodeID) as osmNode | undefined;
        const way = node && (graph.parentWays(node) as osmWay[])[0];
        if (!way) return loc;
        const nodes = way.isClosed() ? way.nodes.slice(0, -1) : way.nodes;
        const at = nodes.indexOf(nodeID);
        const beside = (by: number) => (way.isClosed() ? nodes[(at + by + nodes.length) % nodes.length] : nodes[at + by]);
        const place = (id: NodeId | undefined) => (id ? [(graph.entity(id) as osmNode).loc as Vec2] : []);
        const before = [...place(beside(-1)), ...place(beside(-2))];
        const after = [...place(beside(1)), ...place(beside(2))];
        const [from, to] = before.length ? [before, after] : [after, []];
        const settled = guidedPoint(context, loc, from, { first: to.length > 1 ? [to[0], to[1]] : undefined, not: way.id });
        show(settled?.lines ?? []);
        return settled?.loc ?? loc;
    });
    context.on('enter.lanes-guides', clear);
    context.map().on('move.lanes-guides', clear);
}
