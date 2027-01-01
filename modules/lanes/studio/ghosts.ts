import { dispatch as d3_dispatch } from 'd3-dispatch';

import type { Vec2 } from '../../geo/vector';
import type { osmWay } from '../../osm/way';
import type { WayId } from '../../osm';
import { laneEngineRoute } from '../engine/bridge';
import { laneEnginePick } from '../engine/canvas';
import { driveAlong, driveTo, isBehind, rewound, type Pose } from '../geometry/driving';
import { len, metricFrame, sub } from '../geometry/frame';
import type { GhostKind } from '../geometry/ghosts';

/*
 * The ghosts on the map (the scale helper, on OpenGeofiction only): vehicles, buildings and bends at their real size, to
 * judge what is drawn by. They are nobody's data: nothing of them is saved, and they go when the page does.
 */

/** the longest way a ghost is driven, in metres */
const FURTHEST_M = 1000;

export interface Ghost {
    id: number;
    kind: GhostKind;
    /** the place its pose is measured from */
    at: Vec2;
    pose: Pose;
    /** a bend to the right rather than the left */
    flipped: boolean;
    /** everywhere it has been since it was put down, the pose now last */
    trail: Pose[];
    /** where the road asks it to steer further than it can */
    tight: Vec2[][];
    /** its tightest turn to each side is shown */
    turns: boolean;
}

/** What came of the last time a ghost was sent somewhere */
export type Sent = 'picking' | 'finding' | 'none' | 'there' | null;

export interface Ghosts {
    all(): readonly Ghost[];
    selected(): Ghost | null;
    select(id: number | null): void;
    /** puts one at a place, facing along the lane there */
    add(kind: GhostKind, at: Vec2): Ghost;
    remove(id: number): void;
    clear(): void;
    /** moved, turned or changed otherwise: where it has been no longer holds unless its trail is given too */
    change(id: number, to: Partial<Pick<Ghost, 'pose' | 'flipped' | 'turns' | 'trail' | 'tight'>>): void;
    /** puts its front (a vehicle's front wheels) at a place, lined up with the lane there */
    moveTo(id: number, at: Vec2): void;
    /** steers a vehicle towards a place, or back along the way it came */
    steer(id: number, towards: Vec2): void;
    /** what came of sending the selected one, and whether the next click on the map says where to */
    sent(): Sent;
    pickPlace(on: boolean): void;
    /** drives the selected one to a place by the roads between, in their lanes */
    send(to: Vec2): Promise<void>;
    on(type: `change${string}`, listener: (() => void) | null): Ghosts;
}

/** The way the traffic of the lane drawn at a place goes there (radians, anticlockwise from east); null where there is none */
export function laneHeading(context: iD.Context, at: Vec2): number | null {
    const [x, y] = context.projection(at) as Vec2;
    const lane = laneEnginePick(x, y);
    const way = lane && context.hasEntity(`w${lane.way.replace(/^w/, '')}` as WayId) as osmWay | undefined;
    if (!way) return null;
    const { toMetres } = metricFrame(at);
    const points = context.graph().childNodes(way).map(node => toMetres(node.loc as Vec2));
    let best: { off: number; heading: number } | null = null;
    for (let i = 1; i < points.length; i++) {
        const [a, b] = [points[i - 1], points[i]];
        const along = sub(b, a);
        const length = len(along);
        if (!length) continue;
        const share = Math.max(0, Math.min(1, -(a[0] * along[0] + a[1] * along[1]) / length ** 2));
        const off = Math.hypot(a[0] + along[0] * share, a[1] + along[1] * share);
        if (!best || off < best.off) best = { off, heading: Math.atan2(along[1], along[0]) };
    }
    return best && (lane!.ref.startsWith('backward') ? best.heading + Math.PI : best.heading);
}

const ghostsOf = new WeakMap<iD.Context, Ghosts>();

/** The page's ghosts, one set per iD context */
export function laneGhosts(context: iD.Context): Ghosts {
    const existing = ghostsOf.get(context);
    if (existing) return existing;

    const dispatch = d3_dispatch('change');
    let list: Ghost[] = [];
    let selected: number | null = null;
    let sent: Sent = null;
    let last = 0;
    let asked = 0;
    const changed = () => dispatch.call('change', ghosts);
    const find = (id: number | null) => list.find(ghost => ghost.id === id) ?? null;
    const replace = (ghost: Ghost) => {
        list = list.map(other => (other.id === ghost.id ? ghost : other));
        changed();
    };
    /** vehicles that go in a lane line up with it; the rest stay as they were turned */
    const linedUp = (kind: GhostKind, at: Vec2) => (kind.steering || kind.id === 'tram' ? laneHeading(context, at) : null);
    const forget = () => {
        asked++;
        sent = null;
    };

    const ghosts: Ghosts = {
        all: () => list,
        selected: () => find(selected),
        select(id) {
            if (id === selected) return;
            selected = id;
            forget();
            changed();
        },
        add(kind, at) {
            const heading = linedUp(kind, at) ?? (kind.steering ? Math.PI / 2 : 0);
            const pose: Pose = { front: [0, 0], heading, trailer: heading };
            const ghost: Ghost = { id: ++last, kind, at, pose, flipped: false, trail: [pose], tight: [], turns: false };
            list = [...list, ghost];
            selected = ghost.id;
            forget();
            changed();
            return ghost;
        },
        remove(id) {
            list = list.filter(ghost => ghost.id !== id);
            if (selected === id) {
                selected = null;
                forget();
            }
            changed();
        },
        clear() {
            list = [];
            selected = null;
            forget();
            changed();
        },
        change(id, to) {
            const ghost = find(id);
            if (!ghost) return;
            const pose = to.pose ?? ghost.pose;
            replace({ ...ghost, ...(to.pose ? { trail: [pose], tight: [] } : {}), ...to });
        },
        moveTo(id, at) {
            const ghost = find(id);
            if (!ghost) return;
            const heading = linedUp(ghost.kind, at);
            const { pose } = ghost;
            const next: Pose = { front: [0, 0], heading: heading ?? pose.heading, trailer: heading ?? pose.trailer };
            replace({ ...ghost, at, pose: next, trail: [next], tight: [] });
        },
        steer(id, towards) {
            const ghost = find(id);
            if (!ghost?.kind.steering) return;
            const place = metricFrame(ghost.at).toMetres(towards);
            const trail = isBehind(ghost.pose, place) ? rewound(ghost.trail, place)
                : [...ghost.trail, ...driveTo(ghost.pose, ghost.kind.steering, place)].slice(-FURTHEST_M * 4);
            if (trail.length === ghost.trail.length) return;
            replace({ ...ghost, trail, pose: trail[trail.length - 1], tight: [] });
        },
        sent: () => sent,
        pickPlace(on) {
            asked++;
            sent = on ? 'picking' : null;
            changed();
        },
        async send(to) {
            const ghost = find(selected);
            const { steering, routedAs } = ghost?.kind ?? {};
            if (!ghost || !steering || !routedAs) return;
            const ask = ++asked;
            sent = 'finding';
            changed();
            const route = await laneEngineRoute(metricFrame(ghost.at).toLoc(ghost.pose.front), to, routedAs);
            if (ask !== asked) return;
            const line = route?.lanePath?.length ? route.lanePath : route?.path;
            const driven = line && line.length > 1 ? driveAlong(line.map(metricFrame(line[0]).toMetres), steering, FURTHEST_M) : null;
            const now = find(ghost.id);
            if (!driven?.poses.length || !now) {
                sent = 'none';
                changed();
                return;
            }
            sent = 'there';
            replace({ ...now, at: line![0], pose: driven.poses[driven.poses.length - 1], trail: driven.poses, tight: driven.tight });
        },
        on(type, listener) {
            dispatch.on(type as 'change', listener as () => void);
            return ghosts;
        }
    };
    ghostsOf.set(context, ghosts);
    return ghosts;
}
