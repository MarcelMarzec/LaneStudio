import fs from 'node:fs';
import { load as loadYaml } from 'js-yaml';
import { select as d3_select } from 'd3-selection';

import { ghostKinds } from '../../../../modules/lanes/geometry/ghosts';
import { laneGhosts } from '../../../../modules/lanes/studio/ghosts';
import { uiGhostsOnMap } from '../../../../modules/lanes/ui/ghosts_on_map';
import { kindName } from '../../../../modules/lanes/ui/ghost_words';
import { uiPaneScale } from '../../../../modules/lanes/ui/pane_scale';

beforeAll(async () => {
    const cache: any = iD.fileFetcher.cache();
    cache.locales_index_lanes = { en: { rtl: false, pct: 1 } };
    cache.locale_lanes_en = loadYaml(fs.readFileSync('data/lanes.yaml', 'utf8'));
    iD.localizer.addLocaleDir('lanes', 'locales/lanes');
    await iD.localizer.ensureLoaded();
});

describe('the scale helper', () => {
    let container: d3.Selection<HTMLDivElement>, context: iD.Context;
    beforeEach(() => {
        container = d3_select(document.body.appendChild(document.createElement('div'))) as any;
        context = iD.coreContext().assetPath('../dist/').init().container(container as any) as any;
        container.append('div').attr('class', 'main-map').call((context as any).map());
        context.map().dimensions([800, 600]);
        context.map().centerZoom([100, 20], 19);
    });
    afterEach(() => container.remove());
    const kind = (id: string) => ghostKinds.find(k => k.id === id)!;
    const ghosts = () => laneGhosts(context);
    const pressed = (node: Element, key: string) => node.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));

    it('names every ghost', () => {
        for (const k of ghostKinds) expect(kindName(k), k.id).not.toMatch(/Missing|_lanes/);
    });

    it('puts a ghost on the map from its tile, and takes it away again', () => {
        const pane = container.append('div').attr('class', 'map-pane lanes-scale-pane shown').append('div') as any;
        uiPaneScale(context).renderContent(pane);
        expect(pane.selectAll('[data-ghost]').size()).toBe(ghostKinds.length);
        pane.select('[data-ghost="bus"]').node().click();
        expect(ghosts().all().map(ghost => ghost.kind.id)).toEqual(['bus']);
        expect(container.selectAll('.lanes-ghost').size()).toBe(1);
        expect(pane.select('.lanes-ghost-title').text()).toContain('Bus');
        pane.select('[data-do="turns"]').node().click();
        expect(container.selectAll('.lanes-ghost-metres .lanes-ghost-turn').size()).toBe(2);
        pane.select('[data-do="remove"]').node().click();
        expect(ghosts().all()).toEqual([]);
        expect(container.selectAll('.lanes-ghost').size()).toBe(0);
    });

    it('steers a vehicle, leaves its wheel paths, and forgets them when it is moved', () => {
        uiGhostsOnMap(context);
        const { id, at } = ghosts().add(kind('car'), [100, 20]);
        ghosts().steer(id, [at[0], at[1] + 0.0003]);
        const driven = ghosts().selected()!;
        expect(driven.pose.front[1]).toBeCloseTo(33.4, 0);
        expect(driven.trail.length).toBeGreaterThan(100);
        expect(container.selectAll('.lanes-ghost-swept').size()).toBe(1);
        // back along the way it came
        ghosts().steer(id, [at[0], at[1] + 0.0001]);
        expect(ghosts().selected()!.pose.front[1]).toBeCloseTo(11.1, 0);
        ghosts().moveTo(id, [100.001, 20]);
        expect(ghosts().selected()!.trail.length).toBe(1);
        expect(container.selectAll('.lanes-ghost-swept').size()).toBe(0);
    });

    it('works from the keyboard, and keeps its keys from iD', () => {
        uiGhostsOnMap(context);
        const { id } = ghosts().add(kind('car'), [100, 20]);
        const heard = vi.fn();
        document.addEventListener('keydown', heard);
        pressed(container.select('.lanes-ghost-drive').node() as Element, 'ArrowUp');
        expect(ghosts().selected()!.pose.front[1]).toBeGreaterThan(1);
        pressed(container.select('.lanes-ghost-handles .lanes-ghost-turn').node() as Element, 'ArrowRight');
        expect(ghosts().selected()!.pose.heading).toBeLessThan(Math.PI / 2);
        const body = container.select('.lanes-ghost').node() as Element;
        pressed(body, 'ArrowRight');
        expect(ghosts().all()[0].at[0]).toBeGreaterThan(100);
        pressed(body, 'Escape');
        expect(ghosts().selected()).toBeNull();
        pressed(body, 'Enter');
        expect(ghosts().selected()!.id).toBe(id);
        pressed(body, 'Delete');
        expect(ghosts().all()).toEqual([]);
        document.removeEventListener('keydown', heard);
        expect(heard).not.toHaveBeenCalled();
    });

    it('says so where there is no way by road', async () => {
        ghosts().add(kind('bus'), [100, 20]);
        ghosts().pickPlace(true);
        expect(ghosts().sent()).toBe('picking');
        // (no engine here, so no route)
        await ghosts().send([100.001, 20]);
        expect(ghosts().sent()).toBe('none');
        ghosts().select(null);
        expect(ghosts().sent()).toBeNull();
    });

    it('leaves nothing to save', () => {
        ghosts().add(kind('pitch'), [100, 20]);
        expect(context.history().hasChanges()).toBe(false);
    });
});
