import { canvasTime, compare, heldUp, measures, median, places, pooled, quickHalf, skipSoftwareDrawing, summary, turnsAt, turnsOf, zooms } from '../../../scripts/speed_harness.js';

/** The speed harness (scripts/speed_harness.js): what it times, and when it fails a checkout */
describe('the speed harness', () => {
    it('times five places at three zooms', () => {
        expect(places).toHaveLength(5);
        expect(zooms).toEqual([17, 18, 19]);
        expect(measures).toEqual(['redrawMs', 'noLanesMs', 'canvasMs']);
    });

    it('keeps the middle of its timings', () => {
        expect(median([5, 1, 3])).toBe(3);
        expect(median([4, 1, 3, 2])).toBe(2.5);
        expect(median([null, 2, undefined])).toBe(2);
        expect(median([])).toBeNull();
    });

    it('times the canvas by its frames less the slowest quarter, which a busy machine holds up', () => {
        expect(canvasTime([1, 2, 3, 30])).toBe(2);
        expect(canvasTime([1.2, 2.4, 3.6, 36])).toBeCloseTo(2.4);
        expect(canvasTime([null, 3, undefined])).toBe(3);
        expect(canvasTime([])).toBeNull();
        // half the frames nearly free (labels kept from the one before): slower work in the others still shows
        const kept = [0.2, 0.2, 0.2, 0.2, 2, 2, 2, 2];
        expect(canvasTime(kept.map(ms => ms === 2 ? 2.4 : ms))! / canvasTime(kept)!).toBeGreaterThan(1.1);
    });

    it('times both checkouts in short turns, each going first as often as the other', () => {
        expect(turnsOf(2, 4)).toEqual([0, 1, 1, 0, 0, 1, 1, 0]);
        expect(turnsOf(2, 2, 1)).toEqual([1, 0, 0, 1]);
        expect(turnsOf(1, 3)).toEqual([0, 0, 0]);
    });

    it('times the views of zoom 17 twice as often: their redraws are most of the total', () => {
        expect(zooms.map(turnsAt)).toEqual([8, 4, 4]);
    });

    it('judges two rounds of a view by all their timings together', () => {
        const round = (redraws: number[]) => ({
            rows: redraws.map(redrawMs => ({ redrawMs, canvasMs: redrawMs / 10 })), noLanes: redraws.map(redrawMs => ({ redrawMs: redrawMs / 2 }))
        });
        const [first, second] = [round([180, 190, 200]), round([100, 110, 120])];
        expect(summary(first)).toEqual({ redrawMs: 190, noLanesMs: 95, canvasMs: 19 });
        expect(summary(pooled(first, second))).toEqual({ redrawMs: 150, noLanesMs: 75, canvasMs: 14 });
        // (slower in both rounds is still slower)
        expect(summary(pooled(first, first)).redrawMs).toBe(190);
    });

    const view = (redrawMs: number, noLanesMs: number, canvasMs: number | null = null) => ({ redrawMs, noLanesMs, canvasMs });

    it('fails a checkout more than 10% slower over every view, and only then', () => {
        const before = { a: view(100, 40), b: view(200, 60) };
        const within = compare(before, { a: view(105, 40), b: view(220, 60) });
        expect(within.find(v => v.measure === 'redrawMs')).toMatchObject({ before: 300, after: 325, count: 2, slower: false });

        const slower = compare(before, { a: view(100, 40), b: view(240, 60) });
        expect(slower.find(v => v.measure === 'redrawMs')?.slower).toBe(true);
        expect(slower.find(v => v.measure === 'noLanesMs')?.slower).toBe(false);
    });

    it('leaves out what only one checkout measures, and totals too small to time', () => {
        // the canvas is new: the checkout before has none
        const verdicts = compare({ a: view(100, 40) }, { a: view(100, 40, 0.2) });
        expect(verdicts.find(v => v.measure === 'canvasMs')).toMatchObject({ count: 0, ratio: null, slower: false });

        // twice as slow, but 0.4 ms in all is below what can be timed
        const tiny = compare({ a: view(100, 40, 0.2) }, { a: view(100, 40, 0.4) });
        expect(tiny.find(v => v.measure === 'canvasMs')).toMatchObject({ ratio: 2, slower: false, unjudged: true });
    });

    it('times a short frame by the mean of its quicker half, finer than the clock', () => {
        expect(quickHalf([0.8, 0.7, 0.8, 0.7, 3, 0.9, 1.5, 1])).toBeCloseTo(0.75);
        expect(quickHalf([null, 2, undefined])).toBe(2);
        expect(quickHalf([])).toBeNull();
    });

    it('fails a long session whose first junctions, added up, are more than 10% slower at its end', () => {
        const start = [[0.8, 0.8, 5], [1.2, 1.2, 1.4]];
        expect(heldUp(start, start)).toMatchObject({ startMs: 2, endMs: 2, slower: false });
        // one junction 0.1 ms slower is the clock's step
        expect(heldUp(start, [[0.9, 0.9, 5], [1.2, 1.2, 1.4]]).slower).toBe(false);
        expect(heldUp(start, [[0.9, 0.9, 5], [1.4, 1.4, 1.4]]).slower).toBe(true);
        // a quick second round, timed with the first, outweighs a busy spell
        expect(heldUp(start, [[2, 2, 2, 0.8, 0.8, 0.8], [3, 3, 3, 1.2, 1.2, 1.2]]).slower).toBe(false);
    });

    describe('without a graphics card', () => {
        const getContext = HTMLCanvasElement.prototype.getContext;
        afterEach(() => { HTMLCanvasElement.prototype.getContext = getContext; });

        /** the page's WebGL2 context on a machine drawing with `renderer`, and the draw calls that reach it */
        async function contextOn(renderer: string) {
            const calls: unknown[][] = [];
            const gl = {
                RASTERIZER_DISCARD: 35977,
                getExtension: () => ({ UNMASKED_RENDERER_WEBGL: 37446 }),
                getParameter: () => renderer,
                enable: (what: number) => calls.push(['enable', what]),
                drawArrays: (...args: number[]) => calls.push(['drawArrays', ...args]),
                drawArraysInstanced: (...args: number[]) => calls.push(['drawArraysInstanced', ...args])
            };
            HTMLCanvasElement.prototype.getContext = (() => gl) as unknown as typeof getContext;
            await skipSoftwareDrawing({ addInitScript: (script: () => void) => script() });
            const context = document.createElement('canvas').getContext('webgl2')!;
            context.drawArrays(4, 6, 900);
            context.drawArraysInstanced(4, 0, 6, 5000);
            context.drawArraysInstanced(4, 0, 6, 0);
            return calls;
        }

        it('makes every draw call but draws no pixels', async () => {
            expect(await contextOn('ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device), SwiftShader driver)')).toEqual([
                ['enable', 35977], ['drawArrays', 4, 6, 3], ['drawArraysInstanced', 4, 0, 6, 1], ['drawArraysInstanced', 4, 0, 6, 0]
            ]);
        });

        it('draws everything with one', async () => {
            expect(await contextOn('ANGLE (Apple, ANGLE Metal Renderer: Apple M2, Unspecified Version)')).toEqual([
                ['drawArrays', 4, 6, 900], ['drawArraysInstanced', 4, 0, 6, 5000], ['drawArraysInstanced', 4, 0, 6, 0]
            ]);
        });
    });
});
