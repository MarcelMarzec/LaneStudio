import { destinationSign, signApproaches, signNode, signRelations } from '../../../../modules/lanes/actions/destination_sign';
import { destinationSignProblems } from '../../../../modules/lanes/model/destinations';

/* Signs seen from one road alone: which roads lead onto the one signed, and the relation the wiki asks for */
const node = (id: string, x: number, y: number) => new iD.osmNode({ id, loc: [x, y] } as any);
const way = (id: string, nodes: string[], tags: Tags = {}) => new iD.osmWay({ id, nodes, tags: { highway: 'primary', ...tags } } as any);
const problems = (graph: any, relation: any) => destinationSignProblems(relation.tags, relation.members.map((m: any) =>
    ({ role: m.role, type: m.type, nodes: m.type === 'node' ? [m.id] : graph.entity(m.id).nodes })));

describe('signs seen from one approach', () => {
    it('offers the roads whose traffic can reach the junction, and writes from, intersection and to', () => {
        const graph = new iD.coreGraph([
            node('n0', 0, 0), node('n1', -1, 0), node('n2', 1, 0), node('n3', 0, 1), node('n4', 0, -1), node('n5', 1, 1),
            way('w1', ['n1', 'n0']), way('w2', ['n0', 'n2']), way('w3', ['n0', 'n3'], { oneway: 'yes' }), way('w4', ['n0', 'n4'], { oneway: '-1' }),
            way('w5', ['n0', 'n5'], { highway: 'footway' })
        ] as any) as any;
        const to = graph.entity('w2');
        expect(signNode(to, 'forward')).toBe('n0');
        expect(signNode(to, 'backward')).toBe('n2');
        const approaches = signApproaches(graph, to, 'n0');
        expect(approaches.map(a => a.way.id)).toEqual(['w1', 'w4']);
        const relation = destinationSign(to, 'n0', approaches[0], { destination: 'Boston' });
        expect(relation.tags).toEqual({ type: 'destination_sign', destination: 'Boston' });
        expect(relation.members.map((m: any) => `${m.role} ${m.id}`)).toEqual(['from w1', 'intersection n0', 'to w2']);
        expect(problems(graph, relation)).toEqual([]);
        expect(signRelations(graph.replace(relation), to).map(r => r.id)).toEqual([relation.id]);
        expect(signRelations(graph.replace(relation), graph.entity('w1'))).toEqual([]);
    });

    it('goes back round a roundabout, with the ways driven inside it as via', () => {
        const ring = { junction: 'roundabout', oneway: 'yes' };
        const graph = new iD.coreGraph([
            node('a', 0, 0), node('b', 1, 0), node('c', 1, 1), node('d', 0, 1), node('e', -1, 0), node('f', 2, 0), node('g', 2, 1),
            way('r1', ['a', 'b'], ring), way('r2', ['b', 'c'], ring), way('r3', ['c', 'd'], ring), way('r4', ['d', 'a'], ring),
            way('in1', ['e', 'a']), way('in2', ['f', 'b']), way('out', ['c', 'g'], { oneway: 'yes' })
        ] as any) as any;
        const to = graph.entity('out');
        const approaches = signApproaches(graph, to, 'c' as any);
        expect(approaches.map(a => [a.way.id, a.via])).toEqual([['in2', ['r2']], ['in1', ['r1', 'r2']]]);
        const relation = destinationSign(to, 'c' as any, approaches[1], {});
        expect(relation.members.map((m: any) => `${m.role} ${m.id}`)).toEqual(['from in1', 'via r1', 'via r2', 'to out']);
        expect(problems(graph, relation)).toEqual([]);
    });
});
