import { select as d3_select } from 'd3-selection';
import fs from 'node:fs';
import { load as loadYaml } from 'js-yaml';

import { laneSettings } from '../../../../modules/lanes/core/lane_settings';
import { linesOf, sidesAt } from '../../../../modules/lanes/studio/live_line';
import { furthestMove, laneMoveCheck, moveDoubt } from '../../../../modules/lanes/studio/move_check';

const node = (id: `n${number}`, loc: [number, number], tags = {}) => new iD.osmNode({ id, loc, tags });
/** a road of four points with a building beside it, all on the map already */
const entities = () => [
    node('n1', [0, 0]), node('n2', [0.001, 0]), node('n3', [0.002, 0]), node('n4', [0.003, 0]), node('n9', [0, 0.01], { natural: 'tree' }),
    new iD.osmWay({ id: 'w1', nodes: ['n1', 'n2', 'n3', 'n4'], tags: { highway: 'residential', name: 'High Street' } }),
    node('n5', [0, 0.001]), node('n6', [0.0001, 0.001]), node('n7', [0.0001, 0.0011]),
    new iD.osmWay({ id: 'w2', nodes: ['n5', 'n6', 'n7', 'n5'], tags: { building: 'yes' } })
];

describe('what is drawn at the pointer while something moves', () => {
    const graph = new iD.coreGraph(entities());

    it('has the sides a node is an end of', () => {
        expect(sidesAt(graph, 'n2')).toEqual([[[0, 0], [0.001, 0], [0.002, 0]]]);
        expect(sidesAt(graph, 'n1')).toEqual([[[0, 0], [0.001, 0]]]);
        // (round the join of a closed way)
        expect(sidesAt(graph, 'n5')).toEqual([[[0.0001, 0.0011], [0, 0.001], [0.0001, 0.001]]]);
        expect(sidesAt(graph, 'n9')).toEqual([]);
    });

    it('has the whole of each way moved', () => {
        expect(linesOf(graph, ['w1', 'n9']).map(line => line.length)).toEqual([4]);
    });
});

describe('asking about a move', () => {
    it('asks about 20 metres or more, or a press too short to be meant', () => {
        expect(moveDoubt(20, 2000)).toBe('large');
        expect(moveDoubt(19, 2000)).toBeNull();
        expect(moveDoubt(1, 120)).toBe('quick');
        expect(moveDoubt(0, 120)).toBeNull();
        // (nothing was held down: iD's Move)
        expect(moveDoubt(5)).toBeNull();
        expect(moveDoubt(25)).toBe('large');
    });

    it('measures the point that went furthest, or where the one it was joined to is', () => {
        const before = new iD.coreGraph(entities());
        const moved = iD.actionMoveNode('n6', [0.0011, 0.001])(before);
        const move = furthestMove(before, moved, ['w2'])!;
        expect([move.from, move.to]).toEqual([[0.0001, 0.001], [0.0011, 0.001]]);
        expect(move.metres).toBeCloseTo(111, 0);
        expect(furthestMove(before, moved, ['w1'])).toBeNull();
        // (iD joins it where it was dropped, on the other)
        const joined = iD.actionConnect(['n2', 'n5'])(iD.actionMoveNode('n5', [0.001, 0])(before));
        expect(joined.hasEntity('n5')).toBeUndefined();
        expect(furthestMove(before, joined, ['n5'])?.metres).toBeCloseTo(157, 0);
    });

    describe('on the map', () => {
        let context: iD.Context;
        let container: d3.Selection<HTMLDivElement>;
        const bar = () => container.select('.lanes-move-check');
        const press = (type: string) => window.dispatchEvent(new MouseEvent(type));
        const locOf = (id: string) => (context.entity(id as any) as any).loc;

        beforeAll(async () => {
            const cache: any = iD.fileFetcher.cache();
            cache.locales_index_lanes = { en: { rtl: false, pct: 1 } };
            cache.locale_lanes_en = loadYaml(fs.readFileSync('data/lanes.yaml', 'utf8'));
            iD.localizer.addLocaleDir('lanes', 'locales/lanes');
            await iD.localizer.ensureLoaded();
        });

        beforeEach(async () => {
            context = iD.coreContext().assetPath('../dist/').init();
            container = d3_select(document.body.appendChild(document.createElement('div')));
            (context as any).container(container);
            container.append('div').attr('class', 'main-content').append('div').attr('class', 'main-map').call(context.map() as any);
            context.history().merge(entities() as any);
            laneMoveCheck(context);
            context.enter(iD.modeBrowse(context) as any);
            await iD.localizer.ensureLoaded();
        });

        afterEach(() => {
            laneSettings(context).setAskMoves(true);
            container.remove();
        });

        /** drags a node as iD does: its mode is entered with the point where it was, and left with the edit made */
        function drag(id: `n${number}`, loc: [number, number]) {
            press('pointerdown');
            context.perform(iD.actionNoop());
            context.enter({ id: 'drag-node', enter() {}, exit() {}, selectedIDs: () => [id] } as any);
            context.replace(iD.actionMoveNode(id, loc));
            context.replace(iD.actionNoop(), 'Moved');
            press('pointerup');
            context.enter(iD.modeBrowse(context) as any);
        }

        it('says what moved and how far, and puts it back', () => {
            drag('n2', [0.001, 0.0005]);
            expect(bar().select('p').text()).toBe('A point of High Street moved 55 m. Did you mean to?');
            (bar().select('.lanes-move-back').node() as HTMLElement).click();
            expect(locOf('n2')).toEqual([0.001, 0]);
            expect(bar().empty()).toBe(true);
        });

        it('leaves it once it is kept, and does not ask about it again', () => {
            drag('n2', [0.001, 0.0005]);
            (bar().select('.lanes-move-keep').node() as HTMLElement).click();
            expect(bar().empty()).toBe(true);
            expect(locOf('n2')).toEqual([0.001, 0.0005]);
            drag('n2', [0.001, 0.001]);
            expect(bar().empty()).toBe(true);
            drag('n3', [0.002, 0.001]);
            expect(bar().empty()).toBe(false);
        });

        it('goes with the next edit', () => {
            drag('n2', [0.001, 0.0005]);
            context.perform(iD.actionChangeTags('w1', { highway: 'service' }), 'Tagged');
            expect(bar().empty()).toBe(true);
        });

        it('asks nothing about what is newly drawn, nor when it is turned off', () => {
            context.perform(iD.actionAddEntity(node('n-1', [0.001, 0.002])), 'Added');
            drag('n-1', [0.002, 0.003]);
            expect(bar().empty()).toBe(true);
            laneSettings(context).setAskMoves(false);
            drag('n2', [0.001, 0.0005]);
            expect(bar().empty()).toBe(true);
        });
    });
});
