import { dispatch as d3_dispatch } from 'd3-dispatch';

import type { NodeId, RelationId, WayId } from '../../osm';
import type { osmNode } from '../../osm/node';
import type { osmWay } from '../../osm/way';
import { laneEngineJunctionsIn, laneEngineOnApplied } from '../engine/bridge';
import type { JunctionHandles, LaneEnd } from '../engine/protocol';
import { sameLaneRef, type LaneRef } from '../model';

/**
 * A lane on one stretch of a road: the nodes the stretch runs between, in the order the lane is driven (a both_ways
 * lane in the way's direction)
 */
export interface LaneSpot {
    wayID: WayId;
    ref: LaneRef;
    from: NodeId;
    to: NodeId;
}

/** One lane leading into another through a junction, or across a join of two ways */
export interface LaneLink {
    key: string;
    junction: JunctionHandles;
    /** the lanes, as `[arm, place from the left]` */
    from: [number, number];
    to: [number, number];
    line: [number, number][];
    /** the connectivity relation that says so (else worked out) */
    relation?: RelationId;
    /** a lane change is needed to reach the to lane (`(n)` in the tag) */
    optional: boolean;
    /** two ways simply join here, with as many lanes each way: the lanes carry on */
    plain: boolean;
}

/** Every lane connection of the junctions given */
export function laneLinks(junctions: JunctionHandles[]): LaneLink[] {
    return junctions.flatMap(junction => junction.connectors.map((c): LaneLink => ({
        key: `${junction.nodes[0]}-${c.from.join(':')}-${c.to.join(':')}`, junction, from: c.from, to: c.to, line: c.line,
        relation: c.relation === undefined ? undefined : `r${c.relation}`, optional: !!c.optional,
        plain: !!junction.join && c.relation === undefined &&
            junction.arms[c.from[0]].in.length === junction.arms[c.to[0]].leaving.length
    })));
}

/** the engine's lane end for a lane of a junction's road: its way, the junction node the way reaches, its place from the left */
export function laneEndOf(junction: JunctionHandles, end: { arm: number; lane: number }): LaneEnd {
    const arm = junction.arms[end.arm];
    return { way: arm.way, node: arm.node, next: arm.next, lane: end.lane };
}

const nameOf = (ref: LaneRef) => `${ref.direction}:${ref.index}`;

/** Where a lane arrives at a junction, or (`leaving`) starts from it, as `[arm, place from the left]` */
export function laneAtJunction(junction: JunctionHandles, spot: LaneSpot, leaving: boolean): [number, number] | null {
    const ends = spot.ref.direction === 'both_ways' ? [spot.from, spot.to] : [leaving ? spot.from : spot.to];
    for (const [arm, road] of junction.arms.entries()) {
        if (`w${road.way}` !== spot.wayID || !ends.includes(`n${road.node}`)) continue;
        const place = (leaving ? road.leaving : road.in).indexOf(nameOf(spot.ref));
        if (place >= 0) return [arm, place];
    }
    return null;
}

const same = (a: [number, number], b: [number, number] | null) => !!b && a[0] === b[0] && a[1] === b[1];

/** Whether a connection leads from the lane `spot` */
export const linkFrom = (link: LaneLink, spot: LaneSpot) => same(link.from, laneAtJunction(link.junction, spot, false));

/**
 * The lanes a lane can lead into, at the junctions and joins it arrives at: every lane out along a road it isn't refused
 * (a turn restriction, a one-way road, a U-turn), with the connection there is
 */
export function linkTargets(junctions: JunctionHandles[], spot: LaneSpot): { junction: JunctionHandles; to: [number, number]; link?: LaneLink }[] {
    return junctions.flatMap(junction => {
        const from = laneAtJunction(junction, spot, false);
        if (!from) return [];
        const refused = new Set(junction.refused.filter(r => r[0] === from[0]).map(r => r[1]));
        const links = laneLinks([junction]).filter(l => same(l.from, from));
        return junction.arms.flatMap((road, arm) => (refused.has(arm) ? [] : road.leaving.map((_, lane) => {
            const to: [number, number] = [arm, lane];
            return { junction, to, link: links.find(l => same(l.to, to)) };
        })));
    });
}

/**
 * A lane picked before an edit, on the graph after it: a road split at a junction keeps the stretch the lane is on
 * under one of its halves, which may be the new way
 */
export function respot(graph: iD.Graph, spot: LaneSpot): LaneSpot | null {
    const has = (way: osmWay | undefined) => !!way && way.nodes.includes(spot.from) && way.nodes.includes(spot.to);
    if (has(graph.hasEntity(spot.wayID) as osmWay | undefined)) return spot;
    const node = graph.hasEntity(spot.to);
    if (!node) return null;
    const way = (graph.parentWays(node as osmNode) as osmWay[]).find(w => has(w));
    return way ? { ...spot, wayID: way.id } : null;
}

export interface LaneConnectivity {
    /** the Connectivity tool is in use */
    active(): boolean;
    setActive(active: boolean): void;
    /** the lane picked to connect from: its connections and the lanes it can lead into are shown */
    picked(): LaneSpot | null;
    setPicked(spot: LaneSpot | null): void;
    /** the lane under the pointer, whose connections are shown while nothing is picked */
    hovered(): LaneSpot | null;
    setHovered(spot: LaneSpot | null): void;
    /** the junctions and joins in view, as the engine last gave them */
    junctions(): JunctionHandles[];
    /** which connections are drawn: those Lane Studio works out, and those relations declare */
    showDefault(): boolean;
    setShowDefault(show: boolean): void;
    showDeclared(): boolean;
    setShowDeclared(show: boolean): void;
    on(type: `change${string}`, listener: (() => void) | null): LaneConnectivity;
}

export const sameSpot = (a: LaneSpot | null, b: LaneSpot | null) =>
    a === b || (!!a && !!b && a.wayID === b.wayID && a.from === b.from && a.to === b.to && sameLaneRef(a.ref, b.ref));

const connectivityByContext = new WeakMap<iD.Context, LaneConnectivity>();

/** The Connectivity tool's state, one per iD context */
export function laneConnectivity(context: iD.Context): LaneConnectivity {
    const existing = connectivityByContext.get(context);
    if (existing) return existing;

    const dispatch = d3_dispatch('change');
    let _active = false;
    let _picked: LaneSpot | null = null;
    let _hovered: LaneSpot | null = null;
    let _showDefault = true;
    let _showDeclared = true;
    const changed = () => dispatch.call('change', state);

    // the junctions in view (and a little beyond, so a small move shows them all): asked for again as the map moves and
    // as the engine takes in changes
    let _junctions: JunctionHandles[] = [];
    let _request = 0;
    let _timer: ReturnType<typeof setTimeout> | null = null;
    const look = () => {
        if (_timer) clearTimeout(_timer);
        _timer = null;
        if (!_active) return;
        const request = ++_request;
        const [[west, south], [east, north]] = context.map().extent().padByMeters(60) as unknown as [number, number][];
        laneEngineJunctionsIn([west, south, east, north]).then(junctions => {
            if (request !== _request || !_active) return;
            _junctions = junctions;
            changed();
        });
    };
    const lookSoon = () => {
        _timer ??= setTimeout(look, 150);
    };

    const state: LaneConnectivity = {
        active: () => _active,
        setActive(active) {
            if (_active === active) return;
            _active = active;
            _picked = null;
            _hovered = null;
            _junctions = [];
            context.container().classed('lanes-connectivity', active);
            laneEngineOnApplied('lane-links', active ? look : null);
            context.map().on('move.lane-links', active ? lookSoon : null);
            look();
            changed();
        },
        picked: () => _picked,
        setPicked(spot) {
            if (sameSpot(spot, _picked)) return;
            _picked = spot;
            changed();
        },
        hovered: () => _hovered,
        setHovered(spot) {
            if (sameSpot(spot, _hovered)) return;
            _hovered = spot;
            changed();
        },
        junctions: () => _junctions,
        showDefault: () => _showDefault,
        setShowDefault(show) {
            _showDefault = show;
            changed();
        },
        showDeclared: () => _showDeclared,
        setShowDeclared(show) {
            _showDeclared = show;
            changed();
        },
        on(type, listener) {
            dispatch.on(type as 'change', listener as () => void);
            return state;
        }
    };
    connectivityByContext.set(context, state);
    return state;
}
