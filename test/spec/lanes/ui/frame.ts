import fs from 'node:fs';
import { load as loadYaml } from 'js-yaml';
import { select as d3_select } from 'd3-selection';
import { beforeAll, describe, expect, it, vi } from 'vitest';

import { prefs } from '../../../../modules/core/preferences';
import { fieldGroupOf, roadFieldGroup } from '../../../../modules/lanes/ui/field_groups';
import { uiFrame } from '../../../../modules/lanes/ui/frame';
import { uiFormFields, uiFormFieldsSetGroups } from '../../../../modules/ui/form_fields';

const strings = loadYaml(fs.readFileSync('data/lanes.yaml', 'utf8')) as any;

// Lane Studio's layout: iD's parts in one frame round the map, and a road's fields in groups

beforeAll(async () => {
    const cache: any = iD.fileFetcher.cache();
    cache.locales_index_lanes = { en: { rtl: false, pct: 1 } };
    cache.locale_lanes_en = strings;
    iD.localizer.addLocaleDir('lanes', 'locales/lanes');
    await iD.localizer.ensureLoaded();
});

describe('Lane Studio\'s frame', () => {
    const ids = ['lanes-report', 'lanes-layers', 'lane-studio', 'lanes-key', 'lanes-why', 'lanes-region', 'lanes-route', 'issues', 'help'];

    function build() {
        const container = d3_select(document.createElement('div')).attr('class', 'ideditor') as any;
        container.html(`<div class="sidebar"></div><div class="main-content"><div class="top-toolbar-wrap"></div><div class="over-map"><div class="map-controls-wrap"><div class="map-controls">
            ${ids.map(id => `<div class="map-control map-pane-control ${id}-control"><button></button></div>`).join('')}</div></div>
            <div class="map-panes">${ids.map(id => `<div class="fillL map-pane hide ${id}-pane" pane="${id}"></div>`).join('')}</div></div>
            <div class="map-footer"><ul class="map-footer-list"><li class="userInfo"></li><li class="loginLogout"></li></ul></div></div>`);
        const ui = { onResize: vi.fn() } as any;
        container.call(uiFrame({ ui: () => ui, container: () => container } as any));
        return { container, ui };
    }

    it('puts iD\'s parts round the map: header, editor, map, panel, buttons and status bar', () => {
        const { container } = build();
        const order = (at: string) => [...container.select(at).node().children].map((n: any) => n.classList[0]);
        expect(order('.lanes-head')).toEqual(['lanes-brand', 'top-toolbar-wrap', 'lanes-account']);
        expect(order('.lanes-body')).toEqual(['sidebar', 'main-content', 'map-panes', 'map-controls-wrap']);
        expect([...container.node().children].map((n: any) => n.classList[0])).toEqual(['lanes-head', 'lanes-body', 'map-footer']);
        expect(container.selectAll('.lanes-account li').size()).toBe(2);
        // every panel's button is in iD's column, in iD's order, an icon with a name for screen readers
        const names = container.selectAll('.map-controls .map-pane-control button').nodes().map((n: any) => n.getAttribute('aria-label'));
        expect(names).toEqual(ids.map(id => strings.en.frame.panels[id.replace('lanes-', '').replace('-', '_')]));
    });

    it('opens one panel at a time beside the map, which is sized again', () => {
        const { container, ui } = build();
        const shown = () => container.selectAll('.map-pane.shown').nodes().map((n: any) => n.getAttribute('pane'));
        ui.togglePanes(container.select('.lanes-layers-pane'));
        expect(shown()).toEqual(['lanes-layers']);
        expect(container.classed('lanes-panel-open')).toBe(true);
        expect(container.select('.lanes-layers-control button').attr('aria-expanded')).toBe('true');
        ui.onResize.mockClear();
        ui.togglePanes(container.select('.issues-pane'));
        expect(shown()).toEqual(['issues']);
        expect(container.select('.lanes-layers-control button').classed('active')).toBe(false);
        ui.togglePanes();
        expect(shown()).toEqual([]);
        expect(container.classed('lanes-panel-open')).toBe(false);
        expect(ui.onResize).toHaveBeenCalledTimes(2);
    });
});

describe('a road\'s fields in groups', () => {
    const field = (id: string, key = id.replace('lanes/', '').replace('counts', 'lanes')) => ({ id, safeid: id.replace(/\W/g, '_'), key, entityIDs: ['w1'], isAllowed: () => true, isShown: () => true,
        render: (selection: any) => selection.selectAll('.form-field').data([0]).enter().append('div').attr('class', 'form-field') });
    const fields = [field('name', 'name'), field('lanes/parking'), field('lanes/counts'), field('surface', 'surface'), field('lanes/sidewalk'), field('access', 'access')];

    it('knows the group of iD\'s fields and Lane Studio\'s by the tag each edits', () => {
        expect(['lanes', 'overtaking', 'placement'].map(key => roadFieldGroup({ id: `lanes/${key}`, keys: [key, `${key}:forward`] }))).toEqual(['lanes', 'lanes', 'lanes']);
        expect(roadFieldGroup({ id: 'lanes/managed', keys: ['active_traffic_management'] })).toBe('lanes');
        expect(['maxspeed', 'bridge', 'junction'].map(key => roadFieldGroup({ id: `lanes/${key}`, keys: [key] }))).toEqual(['road', 'road', 'road']);
        expect(roadFieldGroup({ id: 'lit', key: 'lit' })).toBe('road');
        expect(roadFieldGroup({ id: 'lanes/shoulder', keys: ['shoulder', 'shoulder:left'] })).toBe('roadside');
        expect(roadFieldGroup({ id: 'parking/side/parking', keys: ['parking:left', 'parking:right'] })).toBe('parking');
        expect(['access', 'maxheight', 'motorroad', 'toll'].map(key => roadFieldGroup({ id: key, key }))).toEqual(['access', 'access', 'access', 'access']);
    });

    it('titles each group once, in order, and folds it for the next road too', () => {
        const context = { hasEntity: () => new iD.osmWay({ id: 'w1', nodes: ['n1', 'n2'], tags: { highway: 'primary' } } as any) } as any;
        uiFormFieldsSetGroups((f: any) => fieldGroupOf(context, f));
        const box = d3_select(document.createElement('div')) as any;
        const draw = () => box.call((uiFormFields({ container: () => box } as any) as any).fieldsArr(fields).state('select'));
        try {
            draw();
            const wraps = () => box.selectAll('.wrap-form-field').nodes() as HTMLElement[];
            expect(wraps().map(n => (n as any).__data__.id)).toEqual(['lanes/counts', 'name', 'surface', 'lanes/sidewalk', 'lanes/parking', 'access']);
            expect(box.selectAll('.field-group-title').nodes().map((n: any) => n.textContent)).toEqual(['Road', 'Roadside', 'Parking', 'Access']);
            box.select('.field-group-title-road').node().click();
            expect(wraps().filter(n => n.classList.contains('field-group-folded')).map(n => (n as any).__data__.id)).toEqual(['name', 'surface']);
            expect(box.select('.field-group-title-road').attr('aria-expanded')).toBe('false');
            box.select('.field-group-title-road').node().click();
            expect(wraps().some(n => n.classList.contains('field-group-folded'))).toBe(false);
        } finally {
            uiFormFieldsSetGroups(null);
            prefs('field-group.road.expanded', null);
        }
    });

    it('leaves the fields of anything else as iD lists them', () => {
        const context = { hasEntity: () => new iD.osmWay({ id: 'w1', tags: { building: 'yes' } } as any) } as any;
        expect(fieldGroupOf(context, field('name', 'name'))).toBeNull();
    });
});
