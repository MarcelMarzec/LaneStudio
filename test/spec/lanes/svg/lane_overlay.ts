import { osmWay } from '../../../../modules/osm/way';
import type { WayPiece } from '../../../../modules/lanes/engine/protocol';
import { clickableDividers, leftOf, roadsideEdges } from '../../../../modules/lanes/svg/lane_overlay';

/** What Lane Studio draws over the engine's lanes, from a way's pieces as the engine lays them out */
describe('the lines and buttons over the engine\'s lanes', () => {
    const line = (lat: number, to = 0.001): [number, number][] => [[0, lat], [to, lat]];
    const piece = (refs: string[], more: Partial<WayPiece> = {}): WayPiece => ({
        from: 0, to: 1, refs, edges: refs.concat('').map((_, i) => line(-i * 3e-5)), left: [], right: [], ...more
    });
    const way = (tags: Record<string, string> = {}) => new osmWay({ id: 'w1', tags: { highway: 'primary', ...tags } });

    it('puts a line to click between two lanes one way, and on the centre line', () => {
        const pieces = [piece(['backward:0', 'forward:0', 'forward:1'])];
        const found = clickableDividers(way(), pieces);
        expect(found.map(d => [d.left.direction, d.right.direction, d.right.index])).toEqual([['backward', 'forward', 0], ['forward', 'forward', 1]]);
        expect(found[1].line).toBe(pieces[0].edges[2]);
        expect(clickableDividers(way({ lane_markings: 'no' }), pieces)).toEqual([]);
    });

    it('puts none either side of a lane shared both ways', () => {
        expect(clickableDividers(way(), [piece(['backward:0', 'both_ways:0', 'forward:0'])])).toEqual([]);
    });

    it('tells which side of a line a click is on, looking along it', () => {
        // up the screen, whose y runs down
        const up: [number, number][] = [[100, 200], [100, 100], [200, 50]];
        expect(leftOf(up, [90, 150])).toBe(true);
        expect(leftOf(up, [110, 150])).toBe(false);
        expect(leftOf(up, [150, 60])).toBe(true);
        expect(leftOf(up, [160, 90])).toBe(false);
    });

    it('puts the + buttons at the outermost strip or kerb of the way\'s longest piece', () => {
        const strip = { kind: 'sidewalk', outer: line(5e-5) } as unknown as WayPiece['left'][number];
        const long = piece(['forward:0'], { left: [strip] });
        const short = piece(['forward:0'], { from: 1, to: 2, edges: [line(0, 1e-4), line(-3e-5, 1e-4)] });
        const edges = roadsideEdges('w1', [short, long]);
        expect(edges.map(e => e.side)).toEqual(['left', 'right']);
        expect(edges[0].outer).toBe(strip.outer);
        expect(edges[1].outer).toBe(long.edges[1]);
        expect(roadsideEdges('w1', [])).toEqual([]);
    });
});
