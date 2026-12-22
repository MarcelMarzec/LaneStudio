import { dispatch as d3_dispatch } from 'd3-dispatch';

import type { osmWay } from '../../osm/way';
import { laneEngineSetColours } from '../engine/bridge';
import { parseLanes } from '../model';
import type { AccessClass } from '../model/access';
import { tightestLimit, type LimitClass, type LimitVehicle } from '../model/vehicle_limits';
import { drawnLaneKind } from '../model/kinds';
import { laneRouting } from './lane_routing';
import { laneSpeed, speedClassOf, speedTypeKind, type SpeedClass, type SpeedTypeKind } from './lane_speed';
import { mapTime, onMapTime } from './map_time';
import { isLaneRoad } from './roads';
import { laneAccess } from './route_access';

/*
 * What the lanes are coloured by while a mode is on (rework step 8b): their speed limit (Speed), who may use them
 * (Access and Route) or their tightest limit for a vehicle (Limits). Both drawings read it: the lanes layer as classes
 * (svg/lanes.ts), the new engine as a colour for each lane, worked out here by the same rules and from the same colours
 * (the CSS variables of css-lanes/40_routing.css), so the panel's key holds for both.
 */

/** What the lanes are coloured by */
export type LaneLookBy = 'speed' | 'access' | 'limits';

export interface LaneLook {
    /** the colouring shown, or null for the lanes' own colours */
    by(): LaneLookBy | null;
    /** colours by access or limits (Speed's is `laneSpeed().setActive`, the Route tool's `laneRouting().setActive`) */
    setBy(by: Exclude<LaneLookBy, 'speed'> | null): void;
    /** the vehicle the limits are shown for */
    vehicle(): LimitVehicle;
    setVehicle(vehicle: LimitVehicle): void;
    on(type: `change${string}`, listener: (() => void) | null): LaneLook;
}

const looks = new WeakMap<iD.Context, LaneLook>();

/** The lanes' colouring, one per iD context */
export function laneLook(context: iD.Context): LaneLook {
    const existing = looks.get(context);
    if (existing) return existing;
    const dispatch = d3_dispatch('change');
    const speed = laneSpeed(context);
    const routing = laneRouting(context);
    let _by: LaneLookBy | null = null;
    let _vehicle: LimitVehicle = 'lorry';
    const look: LaneLook = {
        by: () => (speed.active() ? 'speed' : routing.active() ? 'access' : _by),
        setBy(by) {
            if (by === _by) return;
            _by = by;
            context.container().classed('lanes-access', by === 'access').classed('lanes-limits', by === 'limits');
            dispatch.call('change', look);
        },
        vehicle: () => _vehicle,
        setVehicle(vehicle) {
            _vehicle = vehicle;
            dispatch.call('change', look);
        },
        on(type, listener) {
            dispatch.on(type as 'change', listener as () => void);
            return look;
        }
    };
    looks.set(context, look);
    return look;
}

/** No colour of its own: the lane keeps the engine's (lane_colours.rs, NO_COLOUR) */
export const NO_COLOUR = 0xffffffff;
/** What is laid over a colour, by the packed colour's top byte (lane_colours.rs, Pattern) */
const patternCode: Record<SpeedTypeKind | 'conditional', number> = { national: 1, motorway: 2, zone: 3, restricted: 4, conditional: 4 };

/** A `#rrggbb` colour as the engine reads it, with a pattern over it */
export function packColour(hex: string, pattern: SpeedTypeKind | 'conditional' | null = null): number {
    const m = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex.trim());
    if (!m) return NO_COLOUR;
    const [r, g, b] = m.slice(1).map(part => parseInt(part, 16));
    return r + g * 256 + b * 65536 + (pattern ? patternCode[pattern] : 0) * 16777216;
}

/** The colours a colouring uses, by their CSS variable (`speed-30`, `access-no`, `limit-over`) */
export type LookColours = (name: `speed-${SpeedClass}` | `access-${AccessClass}` | `limit-${LimitClass}`) => string;

/** A road's own tags, or its lanes', that say anything different from one lane to the next */
const LANE_KEYS = /:lanes(:|$)|:(forward|backward|both_ways)(:|$)|^cycleway|^busway/;

/**
 * A road's colours for the engine (`lane_colours.rs`): its number, its lanes by direction, its own colour, then each
 * lane's; just the road's where nothing tagged differs by lane
 */
export function wayColours(way: osmWay, by: LaneLookBy, context: iD.Context, colours: LookColours): number[] {
    const tags = way.tags;
    const speed = laneSpeed(context);
    const at = mapTime();
    const profile = laneRouting(context).profile();
    const vehicle = laneLook(context).vehicle();
    interface LaneOf { values: Record<string, string>; kind: string; direction: 'forward' | 'backward' | 'both_ways' }

    const colourOf = (lane?: LaneOf): number => {
        if (by === 'speed') {
            const measure = speed.measure();
            const cls = speedClassOf(lane?.values[`${measure}:lanes`], way, measure, lane?.direction, speed.unit());
            if (measure === 'minspeed' && cls === 'missing') return NO_COLOUR;
            const kind = measure === 'maxspeed' && cls !== 'missing'
                ? speedTypeKind(lane?.values['maxspeed:lanes'], way, lane?.values['maxspeed:type:lanes']) : null;
            return packColour(colours(`speed-${cls}`), kind);
        }
        if (by === 'access') {
            const access = laneAccess(tags, profile, lane, at);
            return access ? packColour(colours(`access-${access.cls}`), access.conditional ? 'conditional' : null) : NO_COLOUR;
        }
        const limit = tightestLimit(tags, vehicle, lane, at);
        return limit ? packColour(colours(`limit-${limit.cls}`), limit.conditional ? 'conditional' : null) : NO_COLOUR;
    };

    const id = Number(way.id.slice(1));
    const road = colourOf();
    if (!Object.keys(tags).some(key => LANE_KEYS.test(key))) return [id, 0, 0, 0, road];
    const model = parseLanes(tags);
    const lanes = (['forward', 'backward', 'both_ways'] as const).map(direction => model.lanes[direction].map(({ values }) =>
        colourOf({ values, direction, kind: drawnLaneKind(values, tags, direction) })));
    return [id, ...lanes.map(list => list.length), road, ...lanes.flat()];
}

/** Keeps the new engine's lanes in the mode's colours: sent again when the colouring, its choices or the map's time change */
export function laneLookOnEngine(context: iD.Context) {
    const speed = laneSpeed(context);
    const routing = laneRouting(context);
    const look = laneLook(context);
    let sent = '';
    const update = () => {
        const by = look.by();
        // (hovering and pinning in the Route tool change nothing here)
        const key = !by ? '' : by === 'speed' ? `speed ${speed.measure()} ${speed.unit()}`
            : by === 'access' ? `access ${routing.profile()} ${mapTime().getTime() / 60000 | 0}` : `limits ${look.vehicle()} ${mapTime().getTime() / 60000 | 0}`;
        if (key === sent) return;
        sent = key;
        if (!by) {
            laneEngineSetColours(null);
            return;
        }
        const node = context.container().node();
        const style = node ? getComputedStyle(node) : null;
        const known = new Map<string, string>();
        const colours: LookColours = name => {
            if (!known.has(name)) known.set(name, style?.getPropertyValue(`--${name}`).trim() ?? '');
            return known.get(name)!;
        };
        laneEngineSetColours((way: osmWay) => (isLaneRoad(way) ? wayColours(way, by, context, colours) : []));
    };
    speed.on('change.lane-look', update);
    routing.on('change.lane-look', update);
    look.on('change.lane-look', update);
    onMapTime(update);
    // (the unit follows where the map is, and the classes of a number follow the unit)
    let unit = '';
    context.map().on('move.lane-look', () => {
        if (look.by() !== 'speed' || speed.unit() === unit) return;
        unit = speed.unit();
        update();
    });
}
