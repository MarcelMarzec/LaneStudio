import { t } from '../../core/localizer';
import { currentMapView, mapViews, setMapView, type MapView } from '../core/map_views';
import { laneSettings } from '../core/lane_settings';
import { isTransit } from '../model/relation_kinds';
import { modePanel } from './panel';
import { relationList, relationsInView } from './relations_panel';
import type { StudioMode } from './studio';
import { studioTool } from './tools';
import { isStop, transitTools } from './transit_tools';

/** Transit (⇧T): the map cleared for public transport, and the lines and stops in view listed to open and edit, with the tools that make them (`transit_tools.ts`) */
export function transitMode(context: iD.Context): StudioMode {
    const view = mapViews.find(v => v.id === 'transit')!;
    const shown = () => currentMapView(context)?.id === 'transit';
    /** what the map hid before, put back when the mode is left */
    let before: MapView | null = null;
    let listener: () => void = () => {};

    const show = () => {
        const settings = laneSettings(context);
        before = {
            id: 'transit', hidden: [...(context.features() as any).disabled()],
            natural: settings.hideNatural(), landuse: settings.hideLanduse(), gone: settings.showGone(),
            lines: settings.showTransitLines()
        };
        setMapView(context, view);
    };
    const back = () => {
        if (before && shown()) setMapView(context, before);
        before = null;
    };

    const panel = modePanel(context, 'transit', body => {
        body.append('p').attr('class', 'routing-hint').text(t('_lanes.studio.transit_hint'));
        relationList(context, body, relationsInView(context, isTransit), t('_lanes.studio.no_lines'));
    });
    return {
        id: 'transit',
        panel,
        // roads and their points are not edited here: stops are pressed, and the lines (`svg/route_lines.ts`)
        pressable: { takes: isStop, hint: 'stop_or_line', keeps: entity => isStop(entity) || (entity.type === 'relation' && isTransit(entity.tags)) },
        enter() {
            if (!shown()) show();
            // (the page closed with the mode on: the map isn't left as Transit shows it)
            window.addEventListener('pagehide', back);
        },
        exit() {
            window.removeEventListener('pagehide', back);
            back();
        },
        onChange: l => {
            listener = l;
        },
        tools: () => [
            studioTool('show_lines', {
                active: shown,
                run: () => {
                    if (!shown()) show();
                    else if (before) back();
                    else setMapView(context, mapViews[0]);
                    listener();
                }
            }),
            ...transitTools(context)
        ]
    };
}
