import { select as d3_select } from 'd3-selection';

import { t } from '../../core/localizer';
import { uiPane } from '../../ui/pane';
import { modeLaneRouting } from '../core/mode_routing';
import { modeIcons } from '../studio/icons';
import { routeABFor } from './route_ab';
import { routingPanel } from './routing_panel';

/**
 * The Route pane: the Route mode's panel (the vehicle, A to B with its guidance, the routes from a lane) beside the map,
 * so a route stays in view while its roads are selected and edited in the sidebar.
 */
export function uiPaneRoute(context: iD.Context) {
    if (!document.getElementById('lanes-icon-route')) {
        const svg = d3_select(document.body).append('svg')
            .attr('class', 'lanes-icon-defs').attr('width', 0).attr('height', 0).style('position', 'absolute');
        svg.append('symbol').attr('id', 'lanes-icon-route').attr('viewBox', '0 0 20 20').html(modeIcons.route);
    }
    const name = 'route-pane';
    const pane = (uiPane('lanes-route', context) as any)
        .label(t.append('_lanes.route_pane.title'))
        .description(t.append('_lanes.route_pane.description'))
        .iconName('lanes-icon-route');
    pane.renderContent = (selection: d3.Selection<HTMLDivElement>) => {
        const panel = routingPanel(context, name, false);
        const ab = routeABFor(context);
        const content = selection.append('div').attr('class', 'lanes-route-pane');
        let shown = false;
        // (followed only while the pane is open: the routes and counts are read again as the map moves)
        const follow = () => {
            const open = !!(selection.node()?.closest('.map-pane')?.classList.contains('shown'));
            if (open === shown) return;
            shown = open;
            content.selectAll('*').remove();
            if (open) panel.render(content);
            else panel.remove();
            // a point is set by clicking the map, which is the Route tool's while one is picked
            ab.listen(`${name}-pick`, open ? () => {
                if (ab.picking() !== null && context.mode()?.id !== 'lanes-routing') context.enter(modeLaneRouting(context) as any);
            } : null);
        };
        const element = selection.node()?.closest('.map-pane');
        if (element && typeof MutationObserver === 'function') {
            new MutationObserver(follow).observe(element, { attributes: true, attributeFilter: ['class'] });
        }
        follow();
    };
    return pane;
}
