import { PickIndex, svgFillBand, svgPick, svgPickMatches, type PickContext, type PickShape } from '../../../modules/svg/pick';

/** Lane Studio's pick step: iD's targets and fills, kept as its SVG keeps them, and what is under a point */
describe('svgPick', () => {
    // a plain projection: a loc is its pixel
    const context = (more: Partial<PickContext> = {}): PickContext => ({
        projection: loc => [loc[0], loc[1]],
        transform: () => ({ k: 1, x: 0, y: 0 }),
        mouse: () => null,
        dimensions: () => [800, 600],
        clipExtent: () => [[0, 0], [800, 600]],
        pointer: () => 'mouse',
        fill: () => 'partial',
        fillsClickable: () => true,
        ...more
    });
    interface Datum { id: string; shape: PickShape }
    const all = (datum: Datum) => !!datum;
    const join = (index: PickIndex, selector: string, group: 'fills' | 'areas' | 'lines' | 'points', data: Datum[],
        filter: typeof all = all, reorder = false) =>
        index.join(selector, group, data, d => d.id, d => d.shape, filter, 'way line target', reorder);
    const circle = (id: string, x: number, y: number, r = 8): Datum => ({ id, shape: { kind: 'circle', loc: [x, y], r } });
    const line = (id: string, coords: [number, number][]): Datum => ({ id, shape: { kind: 'line', coords } });
    const square = (x0: number, y0: number, x1: number, y1: number): [number, number][] =>
        [[x0, y0], [x1, y0], [x1, y1], [x0, y1], [x0, y0]];
    const fill = (id: string, rings: [number, number][][], area: number, band = 60): Datum => ({ id, shape: { kind: 'fill', rings, band, area } });
    const at = (index: PickIndex, x: number, y: number, more: Partial<PickContext> = {}) => index.pick([x, y], context(more))?.datum.id ?? null;

    it('finds a way\'s target 6 px each side of it, 16 px with a touch pointer', () => {
        const index = new PickIndex();
        join(index, 'lines', 'lines', [line('w1', [[100, 100], [300, 100]])]);
        expect(at(index, 200, 105)).toBe('w1');
        expect(at(index, 200, 107)).toBeNull();
        expect(at(index, 200, 115, { pointer: () => 'touch' })).toBe('w1');
        // a way's target is clipped 5 px past the map's edge, as iD's paths are
        join(index, 'lines', 'lines', [line('w1', [[700, 100], [1000, 100]])]);
        expect(at(index, 790, 100)).toBe('w1');
    });

    it('stacks touch groups as iD\'s SVG does: points over lines over areas, and later over earlier', () => {
        const index = new PickIndex();
        join(index, 'points', 'points', [circle('n1', 200, 100)]);
        join(index, 'lines', 'lines', [line('w1', [[100, 100], [300, 100]])]);
        expect(at(index, 200, 100)).toBe('n1');
        join(index, 'lines', 'lines', [line('w1', [[100, 100], [300, 100]]), line('w2', [[200, 0], [200, 300]])]);
        expect(at(index, 200, 103)).toBe('n1');
        expect(at(index, 150, 100)).toBe('w1');
        // w2 was added after w1, so is drawn over it
        join(index, 'points', 'points', []);
        expect(at(index, 200, 100)).toBe('w2');
    });

    it('keeps what a partial redraw leaves out, and puts an added target before the next one already drawn', () => {
        const index = new PickIndex();
        join(index, 'points', 'points', [circle('a', 100, 100), circle('c', 100, 100)]);
        expect(at(index, 100, 100)).toBe('c');
        // a redraw of `b` and `c` alone: `a` stays, `b` goes in before `c`
        join(index, 'points', 'points', [circle('b', 100, 100), circle('c', 100, 100)], d => d.id !== 'a');
        expect(index.size).toBe(3);
        expect(at(index, 100, 100)).toBe('c');
        join(index, 'points', 'points', [circle('b', 100, 100)], d => d.id !== 'a');
        expect(at(index, 100, 100)).toBe('b');
        // `selection.order()` puts them in the data's order
        join(index, 'points', 'points', [circle('b', 100, 100), circle('a', 100, 100)], () => true, true);
        expect(at(index, 100, 100)).toBe('a');
        index.clear('points');
        expect(at(index, 100, 100)).toBeNull();
    });

    it('finds an area\'s fill in the band inside its edge, or anywhere in full, the smallest on top', () => {
        const index = new PickIndex();
        join(index, 'fills', 'fills', [fill('w1', [square(100, 100, 400, 400)], 9), fill('w2', [square(200, 200, 260, 260)], 1)]);
        expect(at(index, 120, 250)).toBe('w1');
        expect(at(index, 250, 300)).toBeNull();
        expect(at(index, 250, 300, { fill: () => 'full' })).toBe('w1');
        expect(at(index, 230, 230, { fill: () => 'full' })).toBe('w2');
        expect(at(index, 50, 250, { fill: () => 'full' })).toBeNull();
        expect(at(index, 120, 250, { fill: () => 'wireframe' })).toBeNull();
        expect(at(index, 120, 250, { fillsClickable: () => false })).toBeNull();
        expect(at(index, 120, 250, { fillAllowed: entity => entity.id !== 'w1' })).toBeNull();
        // a touch target lies over every fill
        join(index, 'lines', 'lines', [line('w3', [[110, 200], [110, 300]])]);
        expect(at(index, 112, 250)).toBe('w3');
        expect(index.pick([112, 250], context())?.rank).toBe('touch');
    });

    it('takes the band\'s miter at a sharp inside corner, and a hole out of the area', () => {
        const index = new PickIndex();
        // an L: its inside corner at (200, 200) has a square miter, reaching (170, 170), further than 30 px from either edge
        const ell: [number, number][] = [[100, 100], [300, 100], [300, 200], [200, 200], [200, 300], [100, 300], [100, 100]];
        join(index, 'fills', 'fills', [fill('w1', [ell], 1)]);
        expect(at(index, 172, 172)).toBe('w1');
        expect(at(index, 165, 165)).toBeNull();
        join(index, 'fills', 'fills', [fill('r1', [square(100, 100, 400, 400), square(200, 200, 300, 300)], 1)]);
        expect(at(index, 250, 250, { fill: () => 'full' })).toBeNull();
        expect(at(index, 190, 250)).toBe('r1');
    });

    it('takes iD\'s band widths from an area\'s tag classes', () => {
        expect(svgFillBand('way area fill tag-landuse tag-landuse-grass')).toBe(60);
        expect(svgFillBand('way area fill tag-amenity tag-amenity-parking_space')).toBe(30);
        expect(svgFillBand('way area fill tag-indoor tag-indoor-room')).toBe(20);
        expect(svgFillBand('way area fill tag-building_part tag-building_part-yes')).toBe(40);
    });

    it('takes a fill marked `whole` anywhere inside it, in partial fill and wireframe', () => {
        const index = new PickIndex();
        join(index, 'fills', 'fills', [fill('w1', [square(100, 100, 400, 400)], 1)]);
        expect(at(index, 250, 250)).toBeNull();
        expect(at(index, 250, 250, { fillAllowed: () => 'whole' })).toBe('w1');
        expect(at(index, 250, 250, { fillAllowed: () => 'whole', fill: () => 'wireframe' })).toBe('w1');
        expect(at(index, 110, 250, { fill: () => 'wireframe' })).toBeNull();
    });

    it('puts what the lane layer draws under iD\'s targets and over its fills, and nothing under an element over both', () => {
        const lane = { drawn: { kind: 'lane' } };
        svgPick.enable(context({ drawn: p => (p[0] < 200 ? lane : null) }));
        join(svgPick.index, 'fills', 'fills', [fill('w1', [square(0, 0, 400, 400)], 1, 800)]);
        join(svgPick.index, 'points', 'points', [circle('n1', 100, 100)]);
        expect(svgPick.at([100, 100])?.datum.id).toBe('n1');
        expect(svgPick.at([150, 100])).toMatchObject({ datum: lane, rank: 'drawn' });
        expect(svgPick.at([300, 100])?.datum.id).toBe('w1');
        expect(svgPick.at([150, 100], () => true)).toBeNull();
        svgPick.enable(null);
    });

    it('finds only what the tool in use takes, looking under the rest, and says when something else was pressed', () => {
        let mouse: [number, number] = [200, 100];
        svgPick.enable(context({ mouse: () => mouse }));
        svgPick.activate(true);
        const feature = (datum: Datum, type: string) => ({ ...datum, type });
        join(svgPick.index, 'points', 'points', [feature(circle('n1', 200, 100), 'node')]);
        join(svgPick.index, 'lines', 'lines', [line('w1', [[100, 100], [300, 100]]), line('w2', [[100, 300], [300, 300]])].map(l => feature(l, 'way')));
        const press = new MouseEvent('click');
        expect(svgPick.at(mouse)?.datum.id).toBe('n1');
        expect(svgPick.blocked(press)).toBe(false);
        svgPick.only(() => entity => entity?.id === 'w1');
        expect(svgPick.at(mouse)?.datum.id).toBe('w1');
        expect(svgPick.blocked(press)).toBe(false);
        mouse = [200, 300];
        expect(svgPick.at(mouse)).toBeNull();
        expect(svgPick.blocked(press)).toBe(true);
        mouse = [200, 200];
        expect(svgPick.blocked(press)).toBe(false);
        // no tool in use: everything again
        svgPick.only(() => null);
        mouse = [200, 300];
        expect(svgPick.at(mouse)?.datum.id).toBe('w2');
        svgPick.only(null);
        svgPick.activate(false);
        svgPick.enable(null);
    });

    it('matches a drag behaviour\'s selector with the target\'s classes and its group\'s', () => {
        const result = { datum: {}, classes: 'node vertex target target-allowed', rank: 'touch' as const, group: 'points' as const };
        expect(svgPickMatches(result, '.layer-touch.points .target')).toBe(true);
        expect(svgPickMatches(result, '.layer-touch.markers .target.note.new')).toBe(false);
        expect(svgPickMatches({ ...result, group: 'lines' }, '.layer-touch.points .target')).toBe(false);
    });
});
