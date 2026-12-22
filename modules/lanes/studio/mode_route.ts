import { t } from '../../core/localizer';
import { modeBrowse } from '../../modes/browse';
import { laneRouting } from '../core/lane_routing';
import { modeLaneRouting } from '../core/mode_routing';
import { laneEngineRunning } from '../engine/bridge';
import { routeABFor, routeAvoids } from '../ui/route_ab';
import { routeVehicle, routeVehicles, routingPanel, setRouteVehicle } from '../ui/routing_panel';
import type { StudioMode, StudioTool } from './studio';
import { studioTool } from './tools';

/** The travellers on the row; the panel has them all */
const rowVehicles = new Set(['car', 'bus', 'lorry', 'bicycle', 'foot']);

/** Route (⇧R): the routes through the lane pointed at, and a route from A to B with its guidance; it writes nothing */
export function routeMode(context: iD.Context): StudioMode {
    const routing = laneRouting(context);
    const ab = routeABFor(context);
    const panel = routingPanel(context);
    let listener: () => void = () => {};

    const routed = () => context.mode()?.id === 'lanes-routing';
    const start = () => {
        if (!routed()) context.enter(modeLaneRouting(context) as any);
    };
    const point = (id: string, which: 'start' | 'stop' | 'end') => studioTool(id, {
        active: () => ab.picking() === which,
        disabled: () => (laneEngineRunning() ? null : t('_lanes.studio.needs_engine')),
        run: () => {
            start();
            ab.togglePicking(which);
        }
    });
    const noEngine = () => (laneEngineRunning() ? null : t('_lanes.studio.needs_engine'));

    return {
        id: 'route',
        panel,
        enter() {
            // (the lanes stay coloured by who may use them while features are selected too)
            start();
        },
        exit: () => {
            if (ab.picking() !== null) ab.togglePicking(ab.picking()!);
        },
        escape() {
            if (ab.picking() !== null) {
                ab.togglePicking(ab.picking()!);
                return true;
            }
            if (!routing.pinned()) return false;
            routing.setPinned(null);
            return true;
        },
        onChange: l => {
            listener = l;
            routing.on('change.route-mode', l);
        },
        tools: () => [
            ...routeVehicles.filter(vehicle => rowVehicles.has(vehicle.id)).map((vehicle): StudioTool => ({
                id: `route_${vehicle.id}`, label: vehicle.label(), tip: t('_lanes.studio.tips.route_vehicle'),
                active: () => routeVehicle(context) === vehicle,
                run: () => {
                    setRouteVehicle(context, vehicle);
                    listener();
                }
            })),
            studioTool('from_lane', {
                active: () => routed() && ab.picking() === null,
                run: () => {
                    const on = routed() && ab.picking() === null;
                    if (ab.picking() !== null) ab.togglePicking(ab.picking()!);
                    if (on) context.enter(modeBrowse(context) as any);
                    else start();
                }
            }),
            point('route_start', 'start'),
            point('route_via', 'stop'),
            point('route_end', 'end'),
            studioTool('avoid', {
                key: '', disabled: noEngine,
                active: () => routeAvoids.some(ab.avoids),
                items: () => routeAvoids.map(what => ({
                    id: `avoid_${what}`, label: t(`_lanes.routing.ab.avoids.${what}`), active: () => ab.avoids(what), run: () => ab.toggleAvoid(what)
                }))
            }),
            studioTool('guidance', { key: '', disabled: noEngine, active: ab.guided, run: ab.toggleGuided })
        ]
    };
}
