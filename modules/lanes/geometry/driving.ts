import type { Vec2 } from '../../geo/vector';
import { add, len, pointAlong, polylineLength, rightNormal, scale, sub } from './frame';

/*
 * How a vehicle turns, in metres: its front wheels steer as far as the real ones do, and its back wheels, and a
 * trailer's, are pulled along behind and cut the corner. All the scale helper's ghosts drive by this.
 */

/** What a vehicle's turning is worked out from, in metres */
export interface Steering {
    /** from the front bumper to the front axle, and on to the back one (the middle of a pair) */
    overhang: number;
    wheelbase: number;
    /** between the outsides of its wheels */
    track: number;
    /** the tightest circle its outer front wheel can follow, as its maker or the design vehicle gives it ("kerb to kerb") */
    kerbRadius: number;
    /** the circle it turns round in where that is wider, as its trailer would fold up in the tightest */
    roundRadius?: number;
    /** the length of the part in front; the whole vehicle where it has no trailer */
    body: number;
    /** what it pulls: where it is joined, from the front bumper, and from the join to its front, its axle and its back */
    trailer?: { hitch: number; front: number; axle: number; back: number };
}

/** Where a vehicle is: its front axle, and the way it and its trailer face (radians, anticlockwise from east) */
export interface Pose {
    front: Vec2;
    heading: number;
    trailer: number;
}

/** how far it goes between one pose and the next, in metres */
export const STEP_M = 0.25;
/** a place further round than this is behind it, which it backs to rather than turning round for */
const BEHIND = 100 * Math.PI / 180;
/** a trailer folded further than this is against the cab (radians) */
const FOLDED = 85 * Math.PI / 180;
/** how much more than its lock a bend may ask before it is too tight: lines are drawn with corners */
const SPARE = 3 * Math.PI / 180;
/** a line is rounded over this much of it either side, as a driver would, in metres */
const ROUND_M = 2.5;
/** the shortest stretch that is worth saying is too tight, in metres */
const TIGHT_M = 0.75;

export const along = (angle: number, by = 1): Vec2 => [Math.cos(angle) * by, Math.sin(angle) * by];
const angleOf = (v: Vec2) => Math.atan2(v[1], v[0]);
/** an angle as the shortest way round to it, -π to π */
export const wrap = (angle: number) => angle - 2 * Math.PI * Math.round(angle / (2 * Math.PI));

/** From the middle of its tightest turn to the back axle, across, in metres */
const turnAcross = ({ kerbRadius, wheelbase, track }: Steering) => Math.sqrt(kerbRadius ** 2 - wheelbase ** 2) - track / 2;
/** How far its front wheels steer, taken as one in the middle (radians) */
export const lockOf = (steering: Steering) => Math.atan2(steering.wheelbase, turnAcross(steering));

const backAxle = (pose: Pose, { wheelbase }: Steering) => sub(pose.front, along(pose.heading, wheelbase));
/** where the trailer is joined on */
const joinOf = (pose: Pose, { overhang }: Steering, hitch: number) => add(pose.front, along(pose.heading, overhang - hitch));

/** a step is worked out in this many parts: the back wheels are pulled along a curve, not a corner */
const PARTS = 10;

/** Moves the front axle `metres` towards `direction`, its wheels turned no further than `lock` */
function step(pose: Pose, steering: Steering, direction: number, metres: number, lock: number): Pose {
    let now = pose;
    for (let i = 0; i < PARTS; i++) now = part(now, steering, direction, metres / PARTS, lock);
    return now;
}
function part(pose: Pose, steering: Steering, direction: number, metres: number, lock: number): Pose {
    const steer = Math.max(-lock, Math.min(lock, wrap(direction - pose.heading)));
    const front = add(pose.front, along(pose.heading + steer, metres));
    const next: Pose = { front, heading: angleOf(sub(front, backAxle(pose, steering))), trailer: 0 };
    const { trailer } = steering;
    if (!trailer) return { ...next, trailer: next.heading };
    const axle = sub(joinOf(pose, steering, trailer.hitch), along(pose.trailer, trailer.axle));
    return { ...next, trailer: angleOf(sub(joinOf(next, steering, trailer.hitch), axle)) };
}

/** Whether a place is inside its tightest turn, to either side: it can't steer there from where it is */
function insideTurn(pose: Pose, steering: Steering, place: Vec2): boolean {
    const across = turnAcross(steering);
    const back = backAxle(pose, steering);
    const side = scale(rightNormal(along(pose.heading)), across);
    return [add(back, side), sub(back, side)].some(middle => len(sub(place, middle)) < Math.hypot(across, steering.wheelbase) - 0.01);
}

/**
 * Drives the front axle towards a place, steering no tighter than the vehicle can, and gives the poses on the way: none
 * where it can't be steered to or is behind it (`rewound`)
 */
export function driveTo(pose: Pose, steering: Steering, place: Vec2, most = 200): Pose[] {
    const lock = lockOf(steering);
    const poses: Pose[] = [];
    let now = pose;
    while (poses.length * STEP_M < most) {
        const to = sub(place, now.front);
        if (len(to) < STEP_M || Math.abs(wrap(angleOf(to) - now.heading)) > BEHIND || insideTurn(now, steering, place)) break;
        now = step(now, steering, angleOf(to), STEP_M, lock);
        if (Math.abs(wrap(now.heading - now.trailer)) > FOLDED) break;
        poses.push(now);
    }
    return poses;
}

/** Whether a place is behind a vehicle */
export const isBehind = (pose: Pose, place: Vec2) => Math.abs(wrap(angleOf(sub(place, pose.front)) - pose.heading)) > BEHIND;

/** The poses it drove through without those since it was nearest to a place: dragged back, it goes back the way it came */
export function rewound(poses: Pose[], place: Vec2): Pose[] {
    let n = poses.length;
    while (n > 1 && len(sub(poses[n - 2].front, place)) <= len(sub(poses[n - 1].front, place))) n--;
    return poses.slice(0, n);
}

/** A line with a point every step, its corners rounded as a driver rounds them */
function rounded(line: Vec2[], most: number): Vec2[] {
    const length = polylineLength(line);
    const count = Math.floor(Math.min(length, most) / STEP_M);
    const points = Array.from({ length: count + 1 }, (_, i) => pointAlong(line, i * STEP_M).point);
    const sums: Vec2[] = [[0, 0]];
    for (const p of points) sums.push(add(sums[sums.length - 1], p));
    const reach = Math.round(ROUND_M / STEP_M);
    return points.map((_, i) => {
        // (as far either side as there is line, so the ends stay where they are)
        const by = Math.min(reach, i, points.length - 1 - i);
        return scale(sub(sums[i + by + 1], sums[i - by]), 1 / (2 * by + 1));
    });
}

/**
 * Drives the front axle along a line from its start (at most `most` metres of it), and gives the poses and the
 * stretches where it would have to steer further than it can
 */
export function driveAlong(line: Vec2[], steering: Steering, most = 1000): { poses: Pose[]; tight: Vec2[][] } {
    if (polylineLength(line) < 2 * STEP_M) return { poses: [], tight: [] };
    const points = rounded(line, most);
    const heading = angleOf(sub(pointAlong(points, 1).point, points[0]));
    const lock = lockOf(steering);
    let now: Pose = { front: points[0], heading, trailer: heading };
    const poses = [now];
    const tight: Vec2[][] = [];
    let stretch: Vec2[] = [];
    const ended = () => {
        if (polylineLength(stretch) >= TIGHT_M) tight.push(stretch);
        stretch = [];
    };
    for (const point of points.slice(1)) {
        const to = sub(point, now.front);
        if (len(to) < 1e-6) continue;
        if (Math.abs(wrap(angleOf(to) - now.heading)) > lock + SPARE) stretch.push(now.front, point);
        else ended();
        now = step(now, steering, angleOf(to), len(to), Math.PI / 2);
        poses.push(now);
    }
    ended();
    return { poses, tight };
}

/** Between the kerbs it can turn round in, in metres */
export const turningCircle = ({ kerbRadius, roundRadius }: Steering) => 2 * (roundRadius ?? kerbRadius);

/** Turns as tightly as it can to one side until it faces the other way */
export function turnRound(pose: Pose, steering: Steering, side: 'left' | 'right'): Pose[] {
    const lock = lockOf({ ...steering, kerbRadius: turningCircle(steering) / 2 });
    const poses = [pose];
    let turned = 0;
    while (Math.abs(turned) < Math.PI && poses.length < 1000) {
        const now = poses[poses.length - 1];
        const next = step(now, steering, now.heading + (side === 'left' ? 1 : -1) * Math.PI / 2, STEP_M, lock);
        turned += wrap(next.heading - now.heading);
        poses.push(next);
    }
    return poses;
}

/** A point of a part of the vehicle: so far forward of its origin and so far to its left */
const at = (origin: Vec2, heading: number, forward: number, left: number): Vec2 => add(origin, add(along(heading, forward), along(heading + Math.PI / 2, left)));

/** The vehicle's parts as they lie on the ground, each from above, front left corner first */
export function bodies(pose: Pose, steering: Steering, width: number): Vec2[][] {
    const box = (origin: Vec2, heading: number, front: number, back: number): Vec2[] =>
        ([[front, 1], [front, -1], [back, -1], [back, 1]] as Vec2[]).map(([forward, side]) => at(origin, heading, forward, side * width / 2));
    const { overhang, body, trailer } = steering;
    const parts = [box(pose.front, pose.heading, overhang, overhang - body)];
    if (trailer) parts.push(box(joinOf(pose, steering, trailer.hitch), pose.trailer, trailer.front, -trailer.back));
    return parts;
}

/** Its wheels where they touch the ground, left then right: the front axle's, the back's and the trailer's */
export function wheels(pose: Pose, steering: Steering): Vec2[] {
    const { track, wheelbase, trailer } = steering;
    const pair = (origin: Vec2, heading: number, forward: number) => [1, -1].map(side => at(origin, heading, forward, side * track / 2));
    return [
        ...pair(pose.front, pose.heading, 0), ...pair(pose.front, pose.heading, -wheelbase),
        ...(trailer ? pair(joinOf(pose, steering, trailer.hitch), pose.trailer, -trailer.axle) : [])
    ];
}

/** The poses whose outlines cover everywhere it went: closer together where it turns */
export function outlined(poses: Pose[], length: number): Pose[] {
    const kept: Pose[] = [];
    let since = 0;
    poses.forEach((pose, i) => {
        const last = kept[kept.length - 1];
        if (last) since += len(sub(pose.front, poses[i - 1].front));
        const turned = last ? Math.max(Math.abs(wrap(pose.heading - last.heading)), Math.abs(wrap(pose.trailer - last.trailer))) : 0;
        if (last && i < poses.length - 1 && since < length / 2 && turned < 0.04) return;
        kept.push(pose);
        since = 0;
    });
    return kept;
}
