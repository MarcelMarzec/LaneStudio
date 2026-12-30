import { readFileSync } from 'node:fs';
import { select as d3_select } from 'd3-selection';
import postcss from 'postcss';

import { svgPick } from '../../../../modules/svg/pick';
import { utilSetDimensions } from '../../../../modules/util/dimensions';
import { uiFieldRestrictions } from '../../../../modules/ui/fields/restrictions';

// the junction in the sidebar is drawn by iD's own code, whatever draws the map
describe('uiFieldRestrictions', () => {
    let context: iD.Context;
    let wrap: any;

    beforeEach(() => {
        context = iD.coreContext().assetPath('../dist/').init();
        const container = d3_select<HTMLElement, unknown>(document.createElement('div'));
        context.container(container);
        container.append('div').attr('class', 'main-map').call(context.map().centerZoom([0, 0], 17));
        const sidebar = container.append('div').attr('class', 'sidebar');
        utilSetDimensions(sidebar, [400, 800]);   // (jsdom lays nothing out)
        wrap = sidebar.append('div').append('div');

        const node = (id: string, loc: [number, number]) => new iD.osmNode({ id: id as never, loc });
        const road = (id: string, nodes: string[]) =>
            new iD.osmWay({ id: id as never, nodes: nodes as never, tags: { highway: 'residential' } });
        context.history().merge([
            node('n1', [0, 0]), node('n2', [0.001, 0]), node('n3', [-0.001, 0]), node('n4', [0, 0.001]),
            road('w1', ['n1', 'n2']), road('w2', ['n1', 'n3']), road('w3', ['n1', 'n4'])
        ]);

        svgPick.enable({
            projection: loc => context.projection(loc) as [number, number],
            transform: () => ({ k: 1, x: 0, y: 0 }),
            mouse: () => null,
            dimensions: () => [800, 600],
            clipExtent: () => [[0, 0], [800, 600]],
            pointer: () => 'mouse',
            fill: () => 'partial',
            fillsClickable: () => true
        });
        svgPick.activate(true);
        svgPick.setDrawless(true);
    });

    afterEach(() => {
        svgPick.setDrawless(false);
        svgPick.activate(false);
        svgPick.enable(null);
    });

    const click = (selector: string) =>
        wrap.select(selector).node().dispatchEvent(new MouseEvent('click', { bubbles: true }));

    it('draws its roads, says what to do, and bans a turn, while the canvas draws the map', () => {
        const field = uiFieldRestrictions({ type: 'restrictions' }, context) as any;
        field.entityIDs(['n1']);
        wrap.call(field);
        expect(wrap.selectAll('.layer-osm path.line.stroke').size()).toBe(3);
        expect(wrap.selectAll('.layer-touch .line.target').size()).toBe(3);
        expect(wrap.select('.restriction-help').selectAll('div').size()).toBe(1);

        click('.layer-touch .line.target');
        expect(wrap.selectAll('.layer-osm g.turn').size()).toBeGreaterThan(0);
        click('.layer-touch .turn .target');
        const made = context.history().difference().created().filter((entity: any) => entity.type === 'relation');
        expect(made).toHaveLength(1);
        expect(made[0].tags.type).toBe('restriction');
        field.off(wrap);
    });

    it('is not hidden by the styles that hide iD\'s own map under the canvas', () => {
        const everywhere: string[] = [];
        postcss.parse(readFileSync('css-lanes/20_lanes_layer.css', 'utf8')).walkRules(rule => {
            for (const selector of rule.selectors) {
                if (/lanes-engine-map.*layer-osm/.test(selector) && !selector.includes('.main-map')) everywhere.push(selector);
            }
        });
        expect(everywhere).toEqual([]);
    });
});
