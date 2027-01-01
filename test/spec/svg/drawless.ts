import { select as d3_select } from 'd3-selection';
import { geoProjection as d3_geoProjection } from 'd3-geo';

import { svgPick, type PickContext } from '../../../modules/svg/pick';

// rework step 7h: with the canvas drawing iD's map, iD makes no SVG for OSM data but the highlights, and files its
// targets all the same
describe('svgPick drawless', () => {
    let context: iD.Context;
    let surface: any;
    const all = () => true;
    const projection = d3_geoProjection((x: number, y: number) => [x, -y])
        .translate([0, 0])
        .scale(iD.geoZoomToScale(17))
        .clipExtent([[0, 0], [Infinity, Infinity]]);
    const pickContext: PickContext = {
        projection: loc => projection(loc) as [number, number],
        transform: () => ({ k: 1, x: 0, y: 0 }),
        mouse: () => null,
        dimensions: () => [800, 600],
        clipExtent: () => [[0, 0], [800, 600]],
        pointer: () => 'mouse',
        fill: () => 'partial',
        fillsClickable: () => true
    };

    beforeEach(() => {
        context = iD.coreContext().assetPath('../dist/').init();
        d3_select(document.createElement('div'))
            .attr('class', 'main-map')
            .call(context.map().centerZoom([0, 0], 17));
        surface = context.surface();
        svgPick.enable(pickContext);
        svgPick.activate(true);
        svgPick.setDrawless(true);
    });

    afterEach(() => {
        svgPick.show('hover', []);
        svgPick.setDrawless(false);
        svgPick.activate(false);
        svgPick.enable(null);
    });

    const road = () => {
        const a = new iD.osmNode({ id: 'n1', loc: [0, 0] });
        const b = new iD.osmNode({ id: 'n2', loc: [0.001, 0.001] });
        const c = new iD.osmNode({ id: 'n3', loc: [0.002, 0] });
        const way = new iD.osmWay({ id: 'w1', nodes: ['n1', 'n2'], tags: { highway: 'residential' } });
        const other = new iD.osmWay({ id: 'w2', nodes: ['n2', 'n3'], tags: { highway: 'service' } });
        return { graph: new iD.coreGraph([a, b, c, way, other]), ways: [way, other] };
    };

    it('makes no SVG for lines, but the shadow of one hovered, and files every target', () => {
        const { graph, ways } = road();
        const lines = iD.svgLines(projection, context);
        surface.call(lines, graph, ways, all);
        expect(surface.selectAll('.layer-osm path').size()).toBe(0);
        expect(surface.selectAll('.layer-touch path').size()).toBe(0);
        expect(svgPick.index.pick([...projection([0.0005, 0.0005])!] as [number, number], pickContext)?.datum.properties.entity.id).toBe('w1');

        svgPick.show('hover', ['w2']);
        surface.call(lines, graph, ways, all);
        expect(surface.selectAll('.layer-osm path').nodes().map((path: SVGPathElement) => path.getAttribute('class')))
            .toEqual([expect.stringMatching(/^way line shadow .*w2/)]);
    });

    it('keeps it all when not drawless', () => {
        svgPick.setDrawless(false);
        const { graph, ways } = road();
        surface.call(iD.svgLines(projection, context), graph, ways, all);
        expect(surface.selectAll('.layer-osm path.stroke').size()).toBe(2);
        expect(surface.selectAll('.layer-touch path').size()).toBe(2);
    });

    it('draws in full apart from the map, and files none of it (the turn restrictions field)', () => {
        const { graph, ways } = road();
        const lines = iD.svgLines(projection, context);
        svgPick.apart(() => surface.call(lines, graph, ways, all));
        expect(surface.selectAll('.layer-osm path.stroke').size()).toBe(2);
        expect(surface.selectAll('.layer-touch path').size()).toBe(2);
        expect(svgPick.index.pick([...projection([0.0005, 0.0005])!] as [number, number], pickContext)).toBeNull();
        expect(svgPick.drawless).toBe(true);
        expect(() => svgPick.apart(() => { throw new Error('a draw failed'); })).toThrow();
        expect(svgPick.drawless).toBe(true);
    });

    it('makes no SVG for areas but the shadow of one kept', () => {
        const nodes = [[0, 0], [0.001, 0], [0.001, 0.001], [0, 0]].map(([x, y], i) => new iD.osmNode({ id: `n${i + 10}` as never, loc: [x, y] }));
        const area = new iD.osmWay({ id: 'w3', nodes: ['n10', 'n11', 'n12', 'n10'], tags: { area: 'yes', landuse: 'grass' } });
        const graph = new iD.coreGraph([...nodes.slice(0, 3), area]);
        const areas = iD.svgAreas(projection, context);
        surface.call(areas, graph, [area], all);
        expect(surface.selectAll('path.area').size()).toBe(0);
        expect(surface.selectAll('defs .clipPath-osm').size()).toBe(0);
        svgPick.show('hover', ['w3']);
        surface.call(areas, graph, [area], all);
        expect(surface.selectAll('path.area').nodes().map((path: SVGPathElement) => path.getAttribute('class')))
            .toEqual([expect.stringMatching(/area shadow w3/)]);
    });

    it('lets a way\'s corners be joined to once the pointer reaches the way while drawing', () => {
        const nodes = [[0, 0], [0.0002, 0], [0.0002, 0.0002], [0, 0.0002]].map(([x, y], i) => new iD.osmNode({ id: `n${i + 1}` as never, loc: [x, y] }));
        context.history().merge([...nodes, new iD.osmWay({ id: 'w1', nodes: ['n1', 'n2', 'n3', 'n4', 'n1'], tags: { building: 'yes' } })] as any);
        const map = context.map() as any;
        map.dimensions([800, 600]).centerZoom([0, 0], 20);
        svgPick.enable({ ...pickContext, projection: loc => context.projection(loc) as [number, number], transform: () => context.projection.transform() });
        map.redrawEnable(true).pan([0, 0]);
        const at = () => svgPick.at(context.projection([0.0002, 0.0002]) as [number, number])?.datum;
        context.enter(iD.modeAddLine(context, { title: 'line', button: 'line', preset: iD.presetManager.item('line') } as any) as any);
        expect(at()?.properties.entity.id).toBe('w1');
        expect(map.reach(at())).toBe(true);
        expect(at()?.properties.entity.id).toBe('n3');
        // (the same way again draws nothing again; nothing there lets its corners go)
        map.reach(null);
        expect(at()?.properties.entity.id).toBe('w1');
    });

    it('draws a feature again when it starts or stops being kept', () => {
        const drawn: string[][] = [];
        svgPick.onShown(ids => drawn.push(ids));
        svgPick.show('select', ['w1', 'n1']);
        svgPick.show('select', ['w1']);
        svgPick.show('highlight', ['w9'], true);
        svgPick.show('highlight', ['w9'], false);
        svgPick.onShown(null);
        svgPick.show('select', []);
        expect(drawn).toEqual([['w1', 'n1'], ['n1'], ['w9'], ['w9']]);
        expect(svgPick.keeps('w1')).toBe(false);
    });
});
