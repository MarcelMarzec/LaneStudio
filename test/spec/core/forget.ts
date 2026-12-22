import { coreForgetFarData } from '../../../modules/core/forget';
import { services } from '../../../modules/services';

// (iD's actionMoveNode moves a node over a short transition; this moves it at once)
const move = (id: string, loc: [number, number]) => (graph: iD.Graph) => graph.replace((graph.entity(id as iD.OsmEntity['id']) as iD.OsmNode).move(loc));

// plan step 7g's test: edit, pan away (far data let go) and back (loaded again), then upload; nothing edited is lost
describe('coreForgetFarData', () => {
    let context: iD.Context;
    let saved: unknown;
    let forgotten: { tiles: string[]; entities: string[] };

    // tiles a hundredth of a degree across: one at the view, two far away
    const box = (id: string, x: number) => ({ id, minX: x, minY: 0, maxX: x + 0.01, maxY: 0.01 });
    const tiles = [box('near', 0), box('far1', 1), box('far2', 2)];
    const view = new iD.geoExtent([0.002, 0.002], [0.008, 0.008]);

    const node = (id: string, x: number) => new iD.osmNode({ id: id as never, loc: [x, 0.005], version: 1 });
    const way = (id: string, nodes: string[]) => new iD.osmWay({ id: id as never, nodes: nodes as never, version: 1, tags: { highway: 'residential' } });
    // a near road, a far road, a far road with a node beyond every tile, a far road that is edited, and a far road
    // that is selected
    const data = () => [
        node('n1', 0.004), node('n2', 0.006), way('w1', ['n1', 'n2']),
        node('n3', 1.004), node('n4', 1.006), way('w2', ['n3', 'n4']),
        node('n5', 2.004), node('n6', 2.5), way('w3', ['n5', 'n6']),
        node('n7', 1.002), node('n8', 1.008), way('w4', ['n7', 'n8']),
        node('n9', 2.002), node('n10', 2.008), way('w5', ['n9', 'n10'])
    ];

    beforeEach(() => {
        context = iD.coreContext().assetPath('../dist/').init();
        saved = (services as Record<string, unknown>).osm;
        forgotten = { tiles: [], entities: [] };
        let loaded = [...tiles];
        (services as Record<string, unknown>).osm = {
            loadedTiles: () => loaded,
            forgetTiles: (ids: string[], entities: string[]) => {
                loaded = loaded.filter(tile => !ids.includes(tile.id));
                forgotten = { tiles: ids, entities };
            }
        };
        context.history().merge(data());
    });

    afterEach(() => {
        (services as Record<string, unknown>).osm = saved;
    });

    it('lets go of far data, never what is edited or selected', () => {
        const history = context.history();
        history.perform(move('n7', [1.003, 0.006]), 'moved');
        (context as { selectedIDs: () => string[] }).selectedIDs = () => ['w5'];

        const result = coreForgetFarData(context, { budget: 1, screens: 3 }, view);
        expect(result).toEqual({ tiles: 2, entities: 6 });
        expect(forgotten.tiles).toEqual(['far1', 'far2']);
        expect(forgotten.entities.sort()).toEqual(['n3', 'n4', 'n5', 'n6', 'w2', 'w3']);

        const graph = context.graph();
        for (const id of ['n1', 'n2', 'w1', 'n7', 'n8', 'w4', 'n9', 'n10', 'w5']) expect(graph.hasEntity(id as never)).toBeTruthy();
        // (the node beyond every tile goes with its road, rather than staying alone)
        for (const id of ['n3', 'n4', 'w2', 'n5', 'n6', 'w3']) expect(graph.hasEntity(id as never)).toBeUndefined();
        expect(history.intersects(new iD.geoExtent([0.9, -1], [3, 1])).map(entity => entity.id).sort())
            .toEqual(['n10', 'n7', 'n8', 'n9', 'w4', 'w5']);
    });

    it('keeps the edit through panning back and uploading, with undo', () => {
        const history = context.history();
        history.perform(move('n7', [1.003, 0.006]), 'moved');
        coreForgetFarData(context, { budget: 1, screens: 3 }, view);

        // back again: the tiles load again
        history.merge(data());
        expect(context.graph().hasEntity('w2' as never)).toBeTruthy();
        expect(context.graph().parentWays(context.graph().entity('n3' as never)).map(way => way.id)).toEqual(['w2']);
        const changes = history.changes();
        expect(changes.modified.map(entity => entity.id)).toEqual(['n7']);
        expect(changes.created).toEqual([]);
        expect(changes.deleted).toEqual([]);
        expect((context.graph().entity('n7' as never) as iD.OsmNode).loc).toEqual([1.003, 0.006]);

        history.undo();
        expect((context.graph().entity('n7' as never) as iD.OsmNode).loc).toEqual([1.002, 0.005]);
        expect(history.difference().summary()).toEqual([]);
    });

    it('does nothing while within the budget', () => {
        expect(coreForgetFarData(context, { budget: 3, screens: 3 }, view)).toEqual({ tiles: 0, entities: 0 });
        expect(context.graph().hasEntity('w2' as never)).toBeTruthy();
    });
});

describe('coreHistory#kept', () => {
    it('names what any state changed and what it depends on', () => {
        const context = iD.coreContext().assetPath('../dist/').init();
        const history = context.history();
        history.merge([
            new iD.osmNode({ id: 'n1', loc: [0, 0] }), new iD.osmNode({ id: 'n2', loc: [1, 0] }),
            new iD.osmNode({ id: 'n3', loc: [2, 0] }), new iD.osmWay({ id: 'w1', nodes: ['n1', 'n2'] }),
            new iD.osmWay({ id: 'w2', nodes: ['n2', 'n3'] }), new iD.osmNode({ id: 'n4', loc: [5, 5] })
        ]);
        history.perform(move('n1', [0, 1]), 'moved');
        // (the moved node's way and its nodes; not the way beyond, nor the node elsewhere)
        expect([...history.kept()].sort()).toEqual(['n1', 'n2', 'w1']);
        history.undo();
        // (the undone edit can be redone, so it is kept too)
        expect([...history.kept()].sort()).toEqual(['n1', 'n2', 'w1']);
    });
});
