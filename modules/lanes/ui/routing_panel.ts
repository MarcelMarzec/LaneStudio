import { t } from '../../core/localizer';
import type { osmWay } from '../../osm/way';
import { panelHeader } from '../studio/panel';
import { laneRouting, routeColours } from '../core/lane_routing';
import { isLaneRoad } from '../core/roads';
import { accessClasses, accessClassValues, laneAccess } from '../core/route_access';
import type { AccessClass } from '../model/access';
import type { RoutingProfile } from '../core/route_rules';
import { laneEngineRunning } from '../engine/bridge';
import type { LaneRoutes } from '../engine/protocol';
import { parseTurn } from '../model';
import { routeABFor, type RouteMode } from './route_ab';

type Div = d3.Selection<HTMLDivElement>;

const roadName = (graph: iD.Graph, wayID: string) => {
    const way = graph.hasEntity(wayID as osmWay['id']) as osmWay | undefined;
    return way?.tags.name ?? way?.tags.ref ?? (way?.tags.footway ?? way?.tags.highway)?.replace(/_/g, ' ') ?? t('_lanes.routing.unnamed');
};

/** A route in words: its turns, or the road it stays on (going straight on along a road of the same name goes unsaid) */
function routeWords(route: LaneRoutes['routes'][number], graph: iD.Graph, from: string): string {
    let road = roadName(graph, from);
    const words: string[] = [];
    for (const { turn, exit, way } of route.turns) {
        const next = roadName(graph, `w${way}`);
        if (turn !== 'through' || next !== road || exit) {
            const what = exit ? t('_lanes.routing.exit', { n: exit }) : t(`_lanes.routing.ab.turns.${turn}`, { default: turn.replace(/_/g, ' ') });
            words.push(`${what} ${t('_lanes.routing.ab.onto', { road: next })}`);
        }
        road = next;
    }
    return words.join(' → ') || road;
}

/** The arrows of a lane, from the way's tags, in words */
function laneArrows(way: osmWay, direction: string, index: number): string {
    const key = way.tags['turn:lanes'] !== undefined && direction !== 'both_ways' && !way.tags[`turn:lanes:${direction}`]
        ? 'turn:lanes' : `turn:lanes:${direction}`;
    const slot = (way.tags[key] ?? '').split('|')[index] ?? '';
    return parseTurn(slot).map(v => v.replace(/_/g, ' ')).join(', ');
}

/** Who routes are for: the routes from a lane know them by a profile, Route from A to B by a mode */
export interface RouteVehicle {
    id: string;
    /** (from a footway, the routes are always on foot, whatever the profile) */
    profile?: RoutingProfile;
    mode: RouteMode;
    label: () => string;
}

const profileVehicle = (id: string, profile: RoutingProfile, mode: RouteMode): RouteVehicle =>
    ({ id, profile, mode, label: () => t(`_lanes.routing.profiles.${profile}`) });
const modeVehicle = (id: RouteMode, profile?: RoutingProfile): RouteVehicle => ({ id, profile, mode: id, label: () => t(`_lanes.routing.ab.modes.${id}`) });

export const routeVehicles: RouteVehicle[] = [
    profileVehicle('car', 'car', 'car'), profileVehicle('motorcycle', 'motorcycle', 'motorcycle'), profileVehicle('van', 'van', 'van'),
    profileVehicle('lorry', 'hgv', 'lorry'), modeVehicle('hazmat', 'hgv'), profileVehicle('bus', 'bus', 'bus'), profileVehicle('taxi', 'taxi', 'car'),
    profileVehicle('bicycle', 'bicycle', 'bicycle'), modeVehicle('foot')
];

/** The vehicle picked */
export function routeVehicle(context: iD.Context): RouteVehicle {
    const mode = routeABFor(context).mode();
    const profile = laneRouting(context).profile();
    return routeVehicles.find(v => v.mode === mode && (!v.profile || v.profile === profile)) ?? routeVehicles.find(v => v.profile === profile)!;
}

export function setRouteVehicle(context: iD.Context, vehicle: RouteVehicle) {
    routeABFor(context).setMode(vehicle.mode);
    if (vehicle.profile) laneRouting(context).setProfile(vehicle.profile);
}

/**
 * The Routing tool's panel, in the sidebar in place of the feature search while the tool is on, built like iD's
 * own sidebar panels: the vehicle, and the routes from the lane or footway the pointer is over, in the colours
 * drawn on the map, with where traffic comes from and the ways it may not take. The Route pane at the right of the map
 * shows the same without the header, under a name of its own.
 */
export function routingPanel(context: iD.Context, name = 'routing-panel', header = true) {
    const routing = laneRouting(context);
    const ab = routeABFor(context);
    let _body: Div | null = null;

    /** The sidebar component: iD's header with a close button, and a body re-rendered as the routes change */
    function panel(selection: Div) {
        if (header) panelHeader(context, selection, t('_lanes.studio.modes.route'));
        _body = selection.append('div').classed('body', header)
            .append('div').attr('class', 'lanes-routing-sidebar') as unknown as Div;
        render();
    }

    function render() {
        const body = _body;
        if (!body) return;
        const graph = context.graph();
        body.selectAll('*').remove();

        const vehicle = body.append('div').attr('class', 'routing-section');
        vehicle.append('h4').text(t('_lanes.routing.vehicle'));
        const vehicles = vehicle.append('div').attr('class', 'lane-buttons routing-vehicles').attr('role', 'radiogroup')
            .attr('aria-label', t('_lanes.routing.vehicle'));
        const now = routeVehicle(context);
        for (const choice of routeVehicles) {
            vehicles.append('button')
                .attr('role', 'radio')
                .attr('aria-checked', choice === now)
                .classed('active', choice === now)
                .text(choice.label())
                .on('click', () => {
                    setRouteVehicle(context, choice);
                    render();
                });
        }

        accessKey(body);
        ab.render(body);

        const found = routing.routes();
        if (!found) {
            body.append('p').attr('class', 'routing-hint').text(t(laneEngineRunning() ? '_lanes.routing.hint' : '_lanes.studio.needs_engine'));
            return;
        }
        const routes = body.append('div').attr('class', 'routing-section');
        if (routing.pinned()) routes.append('p').attr('class', 'routing-hint').text(t('_lanes.routing.pinned'));

        if (found.kind === 'walk') {
            const { result } = found;
            routes.append('h4').text(t('_lanes.routing.walk_title', { road: roadName(graph, found.focus.wayID) }));
            routes.append('p').text(t('_lanes.routing.walk_reach', { n: result.reach, streets: result.reached.join(', ') || '—' }));
            routes.append('p').text(t('_lanes.routing.walk_crossings', { n: result.crossings.length }));
            return;
        }

        const { focus, result } = found;
        const way = graph.entity(focus.wayID) as osmWay;
        const arrows = laneArrows(way, focus.ref.direction, focus.ref.index);
        const title = routes.append('h3').text(t('_lanes.routing.from', { road: roadName(graph, focus.wayID), lane: focus.ref.index + 1 }));
        if (arrows) title.append('span').attr('class', 'routing-arrows').text(` (${t('_lanes.routing.lane_arrows', { arrows })})`);

        routes.append('h4').text(t('_lanes.routing.routes'));
        const list = routes.append('ol').attr('class', 'routing-list');
        if (!result.routes.length) list.append('li').attr('class', 'routing-none').text(t('_lanes.routing.none'));
        result.routes.forEach((route, i) => {
            const item = list.append('li');
            item.append('span').attr('class', 'routing-swatch').style('background', routeColours[i % routeColours.length]).text(i + 1);
            item.append('span').attr('class', 'routing-words').text(routeWords(route, graph, focus.wayID));
            const end = route.end === 'limit' ? '' : `, ${t(`_lanes.routing.ends.${route.end}`)}`;
            item.append('span').attr('class', 'routing-length').text(`${t('_lanes.routing.length', { n: Math.round(route.metres) })}${end}`);
        });

        if (result.incoming.length) {
            const incoming = body.append('div').attr('class', 'routing-section');
            incoming.append('h4').text(t('_lanes.routing.incoming'));
            const names = [...new Set(result.incoming.map(r => roadName(graph, `w${r.way}`)))];
            incoming.append('p').attr('class', 'routing-incoming').text(names.join(', '));
        }
        if (result.blocked.length) {
            const blocked = body.append('div').attr('class', 'routing-section');
            blocked.append('h4').text(t('_lanes.routing.blocked'));
            const items = blocked.append('ul').attr('class', 'routing-blocked');
            for (const b of result.blocked) {
                items.append('li').text(t('_lanes.routing.ab.refused', { road: roadName(graph, `w${b.way}`), why: b.why }));
            }
        }
    }

    /** What the roads' colours mean for the vehicle picked, with how many roads in view have each */
    function accessKey(body: Div) {
        const profile = routing.profile();
        const roads = context.history().intersects(context.map().extent()).filter(isLaneRoad) as osmWay[];
        const counts = new Map<AccessClass | 'untagged', number>();
        for (const road of roads) {
            const cls = laneAccess(road.tags, profile)?.cls ?? 'untagged';
            counts.set(cls, (counts.get(cls) ?? 0) + 1);
        }
        const section = body.append('div').attr('class', 'routing-section routing-access');
        section.append('h4').text(t('_lanes.routing.access.title', { vehicle: t(`_lanes.routing.profiles.${profile}`) }));
        const list = section.append('ul').attr('class', 'access-key');
        for (const cls of accessClasses) {
            const item = list.append('li').classed('none-in-view', !counts.get(cls));
            item.append('span').attr('class', `access-swatch access-${cls}`);
            const label = item.append('span').attr('class', 'access-key-label');
            label.append('span').text(t(`_lanes.routing.access.classes.${cls}`));
            label.append('span').attr('class', 'access-key-values').text(` ${accessClassValues[cls].join(', ')}`);
            item.append('span').attr('class', 'access-key-count').text(t('_lanes.speed_tool.roads', { n: counts.get(cls) ?? 0 }));
        }
        const untagged = list.append('li').classed('none-in-view', !counts.get('untagged'));
        untagged.append('span').attr('class', 'access-swatch').style('background', 'var(--lanes-road-fill, #555)');
        untagged.append('span').attr('class', 'access-key-label').text(t('_lanes.routing.access.untagged'));
        untagged.append('span').attr('class', 'access-key-count').text(t('_lanes.speed_tool.roads', { n: counts.get('untagged') ?? 0 }));
        const marks = section.append('ul').attr('class', 'access-key access-key-marks');
        const inherited = marks.append('li');
        inherited.append('span').attr('class', 'access-swatch access-yes access-inherited-sample');
        inherited.append('span').attr('class', 'access-key-label').text(t('_lanes.routing.access.inherited'));
        const conditional = marks.append('li');
        conditional.append('span').attr('class', 'access-swatch access-conditional-sample');
        conditional.append('span').attr('class', 'access-key-label').text(t('_lanes.routing.access.conditional'));
    }

    // the counts follow the map as it moves (at most once a frame)
    let _frame = 0;
    const later = () => {
        cancelAnimationFrame(_frame);
        _frame = requestAnimationFrame(render);
    };

    return {
        /** the component for iD's sidebar, rendered into the selection given */
        panel,
        /** the panel in the sidebar, following the pointer, the edits and the map */
        render(selection: Div) {
            panel(selection);
            routing.on(`change.${name}`, render);
            ab.listen(name, render);
            context.history().on(`change.${name}`, render);
            context.map().on(`move.${name}`, later);
        },
        remove() {
            cancelAnimationFrame(_frame);
            routing.on(`change.${name}`, null);
            ab.listen(name, null);
            context.history().on(`change.${name}`, null);
            context.map().on(`move.${name}`, null);
            _body = null;
        }
    };
}
