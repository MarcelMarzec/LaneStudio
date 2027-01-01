import type { coreGraph } from '../../core/graph';
import type { Action } from '../../core/history';
import type { Vec2 } from '../../geo/vector';
import { osmNode } from '../../osm/node';
import { osmWay } from '../../osm/way';
import type { NodeId, WayId } from '../../osm';
import { cumulativeLengths, metricFrame, polylineLength } from '../geometry/frame';
import { cornersOf, evenCuts } from '../geometry/shapes';
import { insertOnEdge } from './draw_shape';

export const TERRACE_MIN = 2;
export const TERRACE_MAX = 50;

export interface TerraceOptions {
    /** how many strips, 2 to 50 */
    count: number;
    /** the first strip's house number; none are written without it */
    first?: number;
    /** how much each number is more than the last (2 along one side of a street) */
    step?: number;
    /** numbered from the other end */
    reversed?: boolean;
    /** the tags of each space a car park is cut into, by where it is in the row */
    space?(i: number): Tags;
}

type Side = NodeId[];

/** a four-cornered closed way's two long sides, from the same end, and its two short ones */
function sidesOf(graph: coreGraph, way: osmWay): { long: [Side, Side]; frame: ReturnType<typeof metricFrame> } | null {
    if (!way.isClosed()) return null;
    const ring = way.nodes.slice(0, -1);
    const locs = ring.map(id => (graph.entity(id) as osmNode).loc as Vec2);
    const frame = metricFrame(locs[0]);
    const points = locs.map(frame.toMetres);
    const corners = cornersOf(points);
    if (corners.length !== 4) return null;
    const side = (k: number): Side => {
        const [from, to] = [corners[k], corners[(k + 1) % 4]];
        const out: Side = [];
        for (let i = from; ; i = (i + 1) % ring.length) {
            out.push(ring[i]);
            if (i === to) return out;
        }
    };
    const sides = [0, 1, 2, 3].map(side);
    const length = (s: Side) => polylineLength(s.map(id => points[ring.indexOf(id)]));
    // the cuts run across the shorter way, so they stand on the two longer sides
    const k = length(sides[0]) + length(sides[2]) >= length(sides[1]) + length(sides[3]) ? 0 : 1;
    return { long: [sides[k], [...sides[k + 2]].reverse()], frame };
}

/** Why a selection can't be cut into strips, or null when it can */
export function terraceProblem(graph: coreGraph, way: osmWay | undefined): 'closed' | 'corners' | null {
    if (!way?.isClosed?.()) return 'closed';
    return sidesOf(graph, way) ? null : 'corners';
}

/** The first number in a building's `addr:housenumber` (`12-20`), to offer */
export function firstNumber(tags: Tags): number | undefined {
    const n = parseInt(tags['addr:housenumber'] ?? '', 10);
    return isNaN(n) ? undefined : n;
}

/** The lines the cuts run along, to draw before cutting */
export function terraceCuts(graph: coreGraph, way: osmWay, count: number): [Vec2, Vec2][] {
    const sides = sidesOf(graph, way);
    if (!sides) return [];
    const cuts = sides.long.map(side => evenCuts(side.map(id => sides.frame.toMetres((graph.entity(id) as osmNode).loc as Vec2)), count));
    return cuts[0].map((cut, i) => [sides.frame.toLoc(cut.point), sides.frame.toLoc(cuts[1][i].point)]);
}

/**
 * Cuts a four-cornered closed way into equal strips across its shorter side, neighbours sharing the wall between them.
 * The first strip keeps the way's id, history and place in relations, and every strip its tags, numbered with
 * `addr:housenumber` where asked. A car park (`amenity=parking`) stays whole, with `amenity=parking_space` strips in it.
 */
export function actionTerrace(graph: coreGraph, wayID: WayId, { count, first, step = 1, reversed = false, space }: TerraceOptions): { action: Action; ids: WayId[] } | null {
    const way = graph.entity(wayID) as osmWay;
    const sides = sidesOf(graph, way);
    if (!sides || count < TERRACE_MIN || count > TERRACE_MAX) return null;
    const at = (id: NodeId, g: coreGraph) => sides.frame.toMetres((g.entity(id) as osmNode).loc as Vec2);

    // the new nodes on each long side, one a cut
    const cuts = sides.long.map(side => evenCuts(side.map(id => at(id, graph)), count)
        .map(cut => ({ along: cut.along, node: new osmNode({ loc: sides.frame.toLoc(cut.point) }) })));
    const park = way.tags.amenity === 'parking';
    const strips = Array.from({ length: count }, (_, i) => (i || park ? new osmWay({}) : way));

    const action: Action = g => {
        // each long side's nodes from end to end, the cuts among them
        const full = sides.long.map((side, k) => {
            const all: { id: NodeId; cut: number }[] = [{ id: side[0], cut: 0 }];
            const reach = cumulativeLengths(side.map(id => at(id, graph)));
            for (let i = 1; i < side.length; i++) {
                const on = cuts[k].map((cut, c) => ({ ...cut, cut: c + 1 })).filter(cut => cut.along > reach[i - 1] && cut.along <= reach[i]);
                g = insertOnEdge(g, side[i - 1], side[i], on.map(cut => cut.node));
                all.push(...on.map(cut => ({ id: cut.node.id, cut: cut.cut })), { id: side[i], cut: i === side.length - 1 ? count : 0 });
            }
            return all;
        });
        // the short sides: what the outline has between the long ones' ends
        const ring = (g.entity(way.id) as osmWay).nodes.slice(0, -1);
        const walk = (from: NodeId, to: NodeId, not: NodeId): NodeId[] => {
            for (const turn of [1, ring.length - 1]) {
                const out = [from];
                for (let i = (ring.indexOf(from) + turn) % ring.length; ring[i] !== not && out.length <= ring.length; i = (i + turn) % ring.length) {
                    out.push(ring[i]);
                    if (ring[i] === to) return out;
                }
            }
            return [from, to];
        };
        const [one, two] = full.map(side => side.map(n => n.id));
        const startSide = walk(one[0], two[0], one[1]);
        const endSide = walk(one[one.length - 1], two[two.length - 1], one[one.length - 2]);

        strips.forEach((strip, i) => {
            const part = (k: number) => {
                const [from, to] = [i, i + 1].map(cut => full[k].findIndex((n, j) => n.cut === cut && (cut > 0 || j === 0)));
                return full[k].slice(from, to + 1).map(n => n.id);
            };
            const [p, q] = [part(0), part(1)];
            const across = i === count - 1 ? endSide.slice(1, -1) : [];
            const back = i === 0 ? startSide.slice(1, -1).reverse() : [];
            const nodes = [...p, ...across, ...q.reverse(), ...back];
            const number = first === undefined ? undefined : first + step * (reversed ? count - 1 - i : i);
            g = g.replace(strip.update({
                nodes: [...nodes, nodes[0]],
                tags: park ? space?.(reversed ? count - 1 - i : i) ?? { amenity: 'parking_space' }
                    : number === undefined ? { ...way.tags } : { ...way.tags, 'addr:housenumber': String(number) }
            }) as osmWay);
        });
        if (park) return g;
        // the new strips are in what the way was in (a site, a landuse outline is not a building's)
        for (const relation of g.parentRelations(g.entity(way.id))) {
            if (relation.isMultipolygon()) continue;
            const member = relation.memberById(way.id)!;
            g = g.replace(strips.slice(1).reduce((r, strip) => r.addMember({ ...member, id: strip.id }, r.members.length), relation));
        }
        return g;
    };
    return { action, ids: strips.map(s => s.id) };
}
