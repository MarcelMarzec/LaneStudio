import { groundTruth } from '../../../../modules/lanes/core/ground_truth';
import { parseTruth } from '../../../../scripts/yardstick_junctions.js';

describe('ground truth', () => {
    const graph = () => new iD.coreGraph([
        new iD.osmNode({ id: 'n1', loc: [-1, 52], changeset: '100' } as any),
        new iD.osmNode({ id: 'n2', loc: [-1.001, 52] } as any),
        new iD.osmNode({ id: 'n3', loc: [-0.999, 52] } as any),
        new iD.osmNode({ id: 'n4', loc: [-1, 52.001] } as any),
        new iD.osmWay({ id: 'w1', nodes: ['n2', 'n1', 'n3'], tags: { highway: 'primary' }, changeset: '120' } as any),
        new iD.osmWay({ id: 'w2', nodes: ['n1', 'n4'], tags: { highway: 'residential' }, changeset: '110' } as any)
    ]);

    it('copies a junction\'s node, place and newest changeset as a line the test set reads back', () => {
        const truth = groundTruth(graph(), ['n1'], () => false);
        expect(truth).toMatchObject({ nodes: ['n1'], changeset: '120', problem: null });
        expect(truth.text).toContain('https://www.openstreetmap.org/node/1 (52.000000, -1.000000)');
        expect(parseTruth(truth.text)).toEqual([{ nodes: ['n1'], at: [-1, 52], changeset: '120' }]);
    });

    it('finds the junction where the selected roads meet', () => {
        expect(groundTruth(graph(), ['w1', 'w2'], () => false).nodes).toEqual(['n1']);
    });

    it('asks for a junction, and for edits to it to be uploaded first', () => {
        expect(groundTruth(graph(), [], () => false).problem).toBe('select');
        expect(groundTruth(graph(), ['w1'], () => false).problem).toBe('select');
        expect(groundTruth(graph(), ['n1'], id => id === 'w2').problem).toBe('unsaved');
    });
});
