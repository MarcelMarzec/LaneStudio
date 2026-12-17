import { laneEngineOnChecks, laneEngineReceiveChecks } from '../../../../modules/lanes/engine/bridge';
import { validationLaneGraph } from '../../../../modules/lanes/validations/lane_graph';

describe('lane_graph validation', () => {
    const way = new iD.osmWay({ id: 'w1', nodes: ['n1', 'n2'], tags: { highway: 'primary', oneway: 'yes', lanes: '2', 'turn:lanes': 'left|through' } });
    const graph = new iD.coreGraph([new iD.osmNode({ id: 'n1', loc: [0, 0] }), new iD.osmNode({ id: 'n2', loc: [0.001, 0] }), way]);
    const context = iD.coreContext().assetPath('../dist/').init();
    const validate = () => validationLaneGraph(context)(way, graph);

    afterEach(() => {
        laneEngineOnChecks(null);
        laneEngineReceiveChecks([]);
    });

    it('shows what the engine\'s lane graph finds on a road, at its junction', () => {
        laneEngineReceiveChecks([
            { code: 'arrow_nowhere', way: 1, direction: 'forward', index: 0, node: 2, arrow: 'left' },
            { code: 'lane_nowhere', way: 1, direction: 'forward', index: 1, node: 2 },
            { code: 'lane_from_nowhere', way: 9, direction: 'forward', index: 0, node: 2 }
        ]);
        const issues = validate();
        expect(issues.map(i => i.subtype)).toEqual(['arrow_nowhere', 'lane_nowhere']);
        expect(issues[0].entityIds).toEqual(['w1', 'n2']);
        expect(issues[0].loc).toEqual([0.001, 0]);
    });

    it('leaves broken connectivity values to the lane tags rule', () => {
        laneEngineReceiveChecks([{ code: 'connectivity_syntax', relation: 1 }, { code: 'connectivity_banned', relation: 1 }]);
        const relation = new iD.osmRelation({ id: 'r1', tags: { type: 'connectivity', connectivity: '1:1' }, members: [] });
        expect(validationLaneGraph(context)(relation, graph).map(i => i.subtype)).toEqual(['connectivity_banned']);
        expect(validate()).toEqual([]);
    });

    it('names the features whose checks changed, before and after', () => {
        const seen: string[][] = [];
        laneEngineOnChecks(ids => seen.push(ids));
        laneEngineReceiveChecks([{ code: 'lane_nowhere', way: 1, direction: 'forward', index: 0, node: 2 }]);
        laneEngineReceiveChecks([{ code: 'lane_nowhere', way: 3, direction: 'forward', index: 0, node: 2 }]);
        expect(seen).toEqual([['w1'], ['w1', 'w3']]);
    });
});
