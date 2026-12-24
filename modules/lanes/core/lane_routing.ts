import { dispatch as d3_dispatch } from 'd3-dispatch';

import type { WayId } from '../../osm';
import { laneEngineLaneRoutes, laneEngineOnApplied } from '../engine/bridge';
import type { LaneRoutes } from '../engine/protocol';
import { walkingRoutes, type WalkingRoutes } from '../geometry/walking';
import type { LaneRef } from '../model';
import type { RoutingProfile } from './route_rules';

/** What the routes are drawn from: a lane on a stretch of road (node indexes, in the order driven), or a footway */
export type RoutingFocus =
    | { kind: 'lane'; wayID: WayId; ref: LaneRef; from: number; to: number }
    | { kind: 'walk'; wayID: WayId };

/** The routes from a lane, by the engine, or where people can walk to from a footway */
export type FocusRoutes =
    | { kind: 'lane'; focus: Extract<RoutingFocus, { kind: 'lane' }>; result: LaneRoutes }
    | { kind: 'walk'; focus: Extract<RoutingFocus, { kind: 'walk' }>; result: WalkingRoutes };

/** The engine's name for each vehicle (engine/crates/lane_engine/src/route.rs, `Mode`) */
const engineModes: Record<RoutingProfile, string> = {
    car: 'car', motorcycle: 'motorcycle', van: 'van', hgv: 'lorry', bus: 'bus', taxi: 'taxi', bicycle: 'bicycle'
};

export interface LaneRouting {
    /** the Routing tool is in use */
    active(): boolean;
    setActive(active: boolean): void;
    profile(): RoutingProfile;
    setProfile(profile: RoutingProfile): void;
    /** what the pointer is over, and what a click pinned (shown until another click or Esc) */
    hovered(): RoutingFocus | null;
    setHovered(focus: RoutingFocus | null): void;
    pinned(): RoutingFocus | null;
    setPinned(focus: RoutingFocus | null): void;
    /** the pinned focus, else the hovered one */
    focus(): RoutingFocus | null;
    /**
     * the routes from the focus: the engine works them out, so they follow a moment later (a change says so), and the
     * last ones are given until then; null with nothing in focus
     */
    routes(): FocusRoutes | null;
    /** the lane drawn at a point on screen, found by the lanes layer (whatever else is drawn on top of it); given a way, its nearest lane */
    laneAt(point: [number, number], wayID?: string): RoutingFocus | null;
    setLaneLocator(locator: ((point: [number, number], wayID?: string) => RoutingFocus | null) | null): void;
    on(type: `change${string}`, listener: (() => void) | null): LaneRouting;
}

const sameFocus = (a: RoutingFocus | null, b: RoutingFocus | null) => JSON.stringify(a) === JSON.stringify(b);

const routingByContext = new WeakMap<iD.Context, LaneRouting>();

/** The Routing tool's state, one per iD context */
export function laneRouting(context: iD.Context): LaneRouting {
    const existing = routingByContext.get(context);
    if (existing) return existing;

    const dispatch = d3_dispatch('change');
    let _active = false;
    let _profile: RoutingProfile = 'car';
    let _hovered: RoutingFocus | null = null;
    let _pinned: RoutingFocus | null = null;
    let _locator: ((point: [number, number], wayID?: string) => RoutingFocus | null) | null = null;
    const changed = () => dispatch.call('change', routing);

    // the routes last found, and what for: the focus, the vehicle and the map as it was; and what has been asked for
    let _found: { key: string; routes: FocusRoutes | null } = { key: '', routes: null };
    let _asked = '';
    let _applied = 0;
    laneEngineOnApplied('lane-routes', () => {
        _applied++;
        if (_active && routing.focus()?.kind === 'lane') changed();
    });
    function routesNow(): FocusRoutes | null {
        const focus = routing.focus();
        const graph = context.graph();
        if (!_active || !focus || !graph.hasEntity(focus.wayID)) return null;
        if (focus.kind === 'walk') {
            if (_walked?.graph !== graph || _walked.wayID !== focus.wayID) _walked = { graph, wayID: focus.wayID, result: walkingRoutes(graph, focus.wayID) };
            return { kind: 'walk', focus, result: _walked.result };
        }
        const key = JSON.stringify([focus, _profile, _applied]);
        if (key !== _found.key && key !== _asked) {
            _asked = key;
            laneEngineLaneRoutes(focus.wayID, Math.min(focus.from, focus.to), focus.ref.direction, focus.ref.index, engineModes[_profile]).then(result => {
                if (key !== _asked) return;
                _asked = '';
                _found = { key, routes: result && { kind: 'lane', focus, result } };
                changed();
            });
        }
        return _found.routes;
    }
    let _walked: { graph: iD.Graph; wayID: WayId; result: WalkingRoutes } | null = null;

    const routing: LaneRouting = {
        active: () => _active,
        setActive(active) {
            if (_active === active) return;
            _active = active;
            _hovered = null;
            _pinned = null;
            context.container().classed('lanes-routing', active);
            changed();
        },
        profile: () => _profile,
        setProfile(profile) {
            _profile = profile;
            changed();
        },
        hovered: () => _hovered,
        setHovered(focus) {
            if (sameFocus(focus, _hovered)) return;
            _hovered = focus;
            changed();
        },
        pinned: () => _pinned,
        setPinned(focus) {
            if (sameFocus(focus, _pinned)) return;
            _pinned = focus;
            changed();
        },
        focus: () => _pinned ?? _hovered,
        routes: routesNow,
        laneAt: (point, wayID) => _locator?.(point, wayID) ?? null,
        setLaneLocator(locator) {
            _locator = locator;
        },
        on(type, listener) {
            dispatch.on(type as 'change', listener as () => void);
            return routing;
        }
    };

    routingByContext.set(context, routing);
    return routing;
}

/** One colour per route, matched between the map and the routes list; they stand out on a dark road surface */
export const routeColours = ['#ffb000', '#4cc9f0', '#f72585', '#7bd389', '#b388ff', '#ff6b35', '#00d1b2', '#ffd6e0'];
