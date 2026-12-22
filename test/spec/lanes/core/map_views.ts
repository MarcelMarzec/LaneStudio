import { select as d3_select } from 'd3-selection';

import { currentMapView, mapViews, setMapView } from '../../../../modules/lanes/core/map_views';
import { laneSettings } from '../../../../modules/lanes/core/lane_settings';

describe('map views', () => {
    let context: iD.Context;

    beforeEach(() => {
        context = iD.coreContext().assetPath('../dist/').init();
        d3_select(document.createElement('div')).attr('class', 'main-map').call(context.map() as any);
        localStorage.removeItem('lanes-hide-landuse');
        localStorage.removeItem('lanes-hide-natural');
        localStorage.removeItem('lanes-transit-lines');
    });

    it('names only iD feature groups', () => {
        const keys = (context.features() as any).keys();
        for (const view of mapViews) {
            expect(view.hidden.every(k => keys.includes(k))).toBe(true);
        }
    });

    it('shows a view, and knows the map is in it until a group changes', () => {
        const streets = mapViews.find(view => view.id === 'streets')!;
        setMapView(context, streets);
        expect((context.features() as any).disabled().sort()).toEqual(['boundaries', 'power']);
        expect(laneSettings(context).hideLanduse()).toBe(true);
        expect(laneSettings(context).hideNatural()).toBe(true);
        expect(currentMapView(context)?.id).toBe('streets');

        (context.features() as any).disable('rail');
        expect(currentMapView(context)).toBeUndefined();

        setMapView(context, mapViews.find(view => view.id === 'everything')!);
        expect((context.features() as any).disabled()).toEqual([]);
        expect(laneSettings(context).hideLanduse()).toBe(false);
        expect(currentMapView(context)?.id).toBe('everything');
    });

    it('changes every setting of a view at once, so the map is drawn again once for them', () => {
        const settings = laneSettings(context);
        setMapView(context, mapViews.find(view => view.id === 'everything')!);
        const told = vi.fn();
        settings.on('change.test', told);
        setMapView(context, mapViews.find(view => view.id === 'transit')!);
        expect(told).toHaveBeenCalledTimes(1);
        setMapView(context, mapViews.find(view => view.id === 'transit')!);
        expect(told).toHaveBeenCalledTimes(1);
        settings.on('change.test', null);
    });

    it('draws the transit lines in the Transit view alone', () => {
        const settings = laneSettings(context);
        setMapView(context, mapViews.find(view => view.id === 'transit')!);
        expect(settings.showTransitLines()).toBe(true);
        settings.setShowTransitLines(false);
        expect(currentMapView(context)).toBeUndefined();
        setMapView(context, mapViews.find(view => view.id === 'streets')!);
        expect(settings.showTransitLines()).toBe(false);
    });
});
