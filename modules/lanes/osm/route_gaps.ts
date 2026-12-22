import type { coreGraph } from '../../core/graph';
import type { Vec2 } from '../../geo/vector';
import type { EntityId, WayId } from '../../osm';
import type { osmNode } from '../../osm/node';
import type { osmRelation } from '../../osm/relation';
import type { osmWay } from '../../osm/way';

/** What a route's ways make: its pieces (ways that meet, however they are listed), longest first */
export interface RoutePieces {
    pieces: WayId[][];
    /** its ways that aren't loaded, which could be what joins them */
    missing: number;
}

/** stops and platforms are beside the route, not part of its line (wiki: Relation:route) */
const beside = /^(stop|platform|hail_and_ride_stop)/;

/** The pieces a route's ways are in: one when it has no gaps */
export function routePieces(graph: coreGraph, relation: osmRelation): RoutePieces {
    const ids = new Set(relation.members.filter(m => m.type === 'way' && !beside.test(m.role)).map(m => m.id as WayId));
    const ways = [...ids].map(id => graph.hasEntity(id) as osmWay | undefined).filter((way): way is osmWay => !!way);
    const at = new Map<string, osmWay[]>();
    for (const way of ways) for (const node of new Set(way.nodes)) at.set(node, [...(at.get(node) ?? []), way]);
    const seen = new Set<string>();
    const pieces: WayId[][] = [];
    for (const start of ways) {
        if (seen.has(start.id)) continue;
        seen.add(start.id);
        const piece = [start];
        for (const way of piece) {
            for (const next of way.nodes.flatMap(node => at.get(node)!)) {
                if (seen.has(next.id)) continue;
                seen.add(next.id);
                piece.push(next);
            }
        }
        pieces.push(piece.map(way => way.id));
    }
    return { pieces: pieces.sort((a, b) => b.length - a.length), missing: ids.size - ways.length };
}

/** Where a piece is, to go to: the end of it nearest the rest of the route */
export function pieceEnd(graph: coreGraph, piece: WayId[], rest: WayId[]): { id: EntityId; loc: Vec2 } | null {
    const ends = (ids: WayId[]) => ids.flatMap(id => {
        const way = graph.entity(id) as osmWay;
        return [way.first(), way.last()].map(node => ({ id: id as EntityId, loc: (graph.entity(node) as osmNode).loc as Vec2 }));
    });
    const others = ends(rest);
    let best: { id: EntityId; loc: Vec2 } | null = null;
    let nearest = Infinity;
    for (const end of ends(piece)) {
        for (const other of others) {
            const d = Math.hypot((end.loc[0] - other.loc[0]) * Math.cos(end.loc[1] * Math.PI / 180), end.loc[1] - other.loc[1]);
            if (d < nearest) [nearest, best] = [d, end];
        }
    }
    return best;
}
