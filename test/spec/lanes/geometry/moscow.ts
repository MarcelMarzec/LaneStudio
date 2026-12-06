import fs from 'node:fs';
import { isLaneRoad } from '../../../../modules/lanes/core/roads';
import { isLanePart, roadGeometry } from '../../../../modules/lanes/geometry/road_geometry';
import { isCarriagewayArea, streetGeometry } from '../../../../modules/lanes/geometry/street';
import { pointInPolygon } from '../../../../modules/lanes/geometry/frame';
import { isTrafficIsland } from '../../../../modules/lanes/model/street_features';
import { junctionsBeyondAreas } from '../../../../modules/lanes/svg/lanes';

/** Mytnaya Street at Apakov Passage, Moscow: a fork leaving a road mapped as an area (area:highway=secondary, r4212470) */
function moscow() {
    const data = JSON.parse(fs.readFileSync('test/spec/lanes/fixtures/moscow_mytnaya.json', 'utf8'));
    const entities: any[] = [
        ...Object.entries<any>(data.nodes).map(([id, n]) => new iD.osmNode({ id: id as never, loc: n.loc, tags: n.tags })),
        ...Object.entries<any>(data.ways).map(([id, w]) => new iD.osmWay({ id: id as never, nodes: w.nodes.filter((n: string) => data.nodes[n]), tags: w.tags })),
        ...Object.entries<any>(data.relations).map(([id, r]) => new iD.osmRelation({ id: id as never, tags: r.tags,
            members: r.members.filter((m: any) => (m.type === 'node' ? data.nodes : m.type === 'way' ? data.ways : data.relations)[m.id]) }))
    ];
    const graph = new iD.coreGraph(entities) as any;
    const all = entities.map(e => graph.entity(e.id));
    const islands = all.filter((e: any) => e.type === 'way' && e.isClosed() && isTrafficIsland(e.tags));
    const parts = all.filter((e: any) => isLanePart(e) && !isLaneRoad(e));
    const roads = roadGeometry(all.filter(isLaneRoad), graph, all.filter(isCarriagewayArea), islands, parts);
    const areas = streetGeometry(all, graph, roads.visuals).areas.filter(a => a.kind === 'carriageway').map(a => a.polygon);
    return { graph, roads, areas };
}

describe('Moscow: Mytnaya Street', () => {
    const { graph, roads, areas } = moscow();
    const shown = junctionsBeyondAreas(roads.junctions, areas, id => graph.hasEntity(id)?.loc);
    // between the link w1169101421 and Mytnaya Street (w761482981) where they part, south of the road area's edge
    const between: [number, number] = [37.61458, 55.72768];

    it('draws a junction inside a road mapped as an area where it reaches beyond the area', () => {
        const fork = roads.junctions.find(j => j.nodeID === 'n10871512100')!;
        // the node is in the road area, and the box runs on past its edge to where the two roads part
        expect(areas.some(area => pointInPolygon(graph.entity('n10871512100').loc, area))).toBe(true);
        expect(fork.polygons.some(ring => pointInPolygon(between, ring))).toBe(true);
        const drawn = shown.find(j => j.nodeID === 'n10871512100')!;
        expect(drawn.polygons.some(ring => pointInPolygon(between, ring))).toBe(true);
        // only beyond the area: none of it in the area, which is the surface there
        for (const ring of drawn.polygons) {
            const centre: [number, number] = [ring.reduce((s, p) => s + p[0], 0) / ring.length, ring.reduce((s, p) => s + p[1], 0) / ring.length];
            expect(areas.some(area => pointInPolygon(centre, area))).toBe(false);
        }
        expect(drawn.kerbs.length).toBeGreaterThan(0);
    });

    it('still leaves out a box wholly inside a road area', () => {
        const isInside = (nodeID: string) => {
            const node = graph.hasEntity(nodeID);
            return !!node && areas.some(area => pointInPolygon(node.loc, area));
        };
        // boxes outside the areas are drawn as they were; those inside are drawn beyond the area, or not at all
        const outside = roads.junctions.filter(junction => !isInside(junction.nodeID));
        expect(outside.map(junction => shown.find(j => j.nodeID === junction.nodeID))).toEqual(outside);
        const keptInside = shown.filter(junction => isInside(junction.nodeID));
        expect(keptInside.every(junction => junction.polygons.length > 0)).toBe(true);
    });
});
