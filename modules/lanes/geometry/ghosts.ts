import type { Vec2 } from '../../geo/vector';
import { add, scale, sub, unit } from './frame';
import { along, bodies, type Pose, type Steering } from './driving';

/*
 * What the scale helper puts on the map, at its real size in metres. The vehicles are design vehicles that swept paths are
 * checked with in the United Kingdom (FTA 1998, DB32, Phoenix 2 refuse vehicle, Cycle Infrastructure Design LTN 1/20), or
 * a common make (Mercedes-Benz Sprinter, Citaro and Citaro G); the longest turn round in the 12.5 m radius European law asks
 * of them (Directive 96/53/EC). Roundabouts are within the sizes of CD 116, and bends are the
 * desirable minimum radius of CD 109 for their speed.
 */

export type GhostGroup = 'vehicles' | 'places' | 'roads';

/** The travellers of the engine's router a vehicle is sent along roads as */
type RoutedAs = 'car' | 'van' | 'lorry' | 'bus' | 'bicycle';

export interface GhostKind {
    id: string;
    group: GhostGroup;
    /** in metres; a circle's are the same */
    length: number;
    width: number;
    steering?: Steering;
    routedAs?: RoutedAs;
    /** a bend's radius in metres (its middle), and the speed it is for */
    radius?: number;
    speed?: { kmh: number; mph: number };
    /** lines seen from above: each so far forward of its middle and so far to its left */
    lines: () => Vec2[][];
    /** what of a vehicle is drawn on its outline */
    look?: Look;
}

/** How a vehicle looks from above, in metres back from its front */
interface Look {
    /** how round its corners are */
    round: number;
    /** each window: where it starts and ends, and how wide it is at each as a share of the vehicle */
    glass: [from: number, to: number, wide: number, wider: number][];
    /** lines across it, and boxes on its roof: from, to and how wide */
    across?: number[];
    roof?: [from: number, to: number, wide: number][];
    /** where its mirrors are */
    mirrors?: number;
}

const box = (length: number, width: number, forward = 0, left = 0): Vec2[] => {
    const [x, y] = [length / 2, width / 2];
    return [[forward + x, left + y], [forward + x, left - y], [forward - x, left - y], [forward - x, left + y], [forward + x, left + y]];
};
const arc = (radius: number, from: number, to: number, middle: Vec2 = [0, 0]): Vec2[] => {
    const n = Math.max(4, Math.ceil(Math.abs(to - from) * 180 / Math.PI / 5));
    return Array.from({ length: n + 1 }, (_, i) => add(middle, along(from + (to - from) * i / n, radius)));
};
const circle = (radius: number, middle?: Vec2) => arc(radius, 0, 2 * Math.PI, middle);
const mirrored = (half: Vec2[]): Vec2[] => [...half, ...half.map(([x, y]): Vec2 => [x, -y]).reverse()];

/** an airliner from above, its nose forward: shares of its length and span */
const airliner = (length: number, span: number): Vec2[] => mirrored(([
    [0.5, 0], [0.47, 0.03], [0.43, 0.055], [0.13, 0.055], [-0.1, 0.5], [-0.15, 0.5], [-0.07, 0.055], [-0.36, 0.045], [-0.46, 0.18], [-0.5, 0.18], [-0.47, 0]
] as Vec2[]).map(([x, y]): Vec2 => [x * length, y * span]));

/** the lines of a football pitch (the Laws of the Game), and a running track's two edges */
const pitch = (): Vec2[][] => [
    box(105, 68), [[0, 34], [0, -34]], circle(9.15),
    ...[1, -1].flatMap(end => [box(16.5, 40.32, end * 44.25), box(5.5, 18.32, end * 49.75)])
];
const track = (radius: number): Vec2[] => [
    ...arc(radius, -Math.PI / 2, Math.PI / 2, [42.195, 0]), ...arc(radius, Math.PI / 2, 3 * Math.PI / 2, [-42.195, 0]), [42.195, -radius]
];

/** the width of the road a bend and a roundabout are drawn with: two lanes of 3.65 m */
const ROAD_M = 7.3;
/** a quarter turn to the left, the middle of its road through the origin half way round */
const bend = (radius: number): Vec2[][] => {
    const [inner, outer] = [-1, 1].map(side => arc(radius + side * ROAD_M / 2, -Math.PI / 4, Math.PI / 4).map(([x, y]): Vec2 => [y, radius - x]));
    return [[...inner, ...outer.reverse(), inner[0]], arc(radius, -Math.PI / 4, Math.PI / 4).map(([x, y]): Vec2 => [y, radius - x])];
};

const vehicle = (id: string, length: number, width: number, routedAs: RoutedAs, steering: Omit<Steering, 'body' | 'track'> & Partial<Steering>, look?: Look): GhostKind => ({
    id, group: 'vehicles', length, width, routedAs, steering: { body: length, track: width - 0.08, ...steering }, look, lines: () => []
});
/** a cab over its engine: a windscreen right at the front, and the cab's back */
const cab = (rest: Partial<Look> = {}): Look => ({ round: 0.25, glass: [[0.12, 0.55, 0.9, 0.8]], across: [2.1], mirrors: 0.35, ...rest });
const busLook = (hatches: number[]): Look => ({ round: 0.35, glass: [[0.1, 0.5, 0.9, 0.84]], roof: hatches.map(from => [from, from + 1.1, 0.5]), mirrors: 0.2 });
const place = (id: string, length: number, width: number, lines: () => Vec2[][] = () => [box(length, width)], group: GhostGroup = 'places'): GhostKind =>
    ({ id, group, length, width, lines });
const roundabout = (id: string, across: number, island: number) => place(id, across, across, () => [circle(across / 2), circle(island / 2)], 'roads');
const bendFor = (kmh: number, mph: number, radius: number): GhostKind =>
    ({ ...place(`bend_${kmh}`, (radius + ROAD_M / 2) * Math.SQRT2, radius * (1 - Math.SQRT1_2) + ROAD_M / 2 * (1 + Math.SQRT1_2), () => bend(radius), 'roads'), radius, speed: { kmh, mph } });

export const ghostKinds: GhostKind[] = [
    vehicle('bicycle', 1.8, 0.65, 'bicycle', { overhang: 0.35, wheelbase: 1.05, kerbRadius: 1.65, track: 0.05 }),
    vehicle('car', 4.5, 1.8, 'car', { overhang: 0.9, wheelbase: 2.7, kerbRadius: 5.8 },
        { round: 0.4, glass: [[1.25, 1.85, 0.86, 0.72], [3.45, 3.9, 0.7, 0.8]], mirrors: 1.6 }),
    vehicle('van', 6, 2, 'van', { overhang: 1, wheelbase: 3.67, kerbRadius: 6.7 },
        { round: 0.35, glass: [[0.75, 1.4, 0.88, 0.76]], across: [2], mirrors: 1.15 }),
    vehicle('fire_engine', 8.68, 2.18, 'lorry', { overhang: 1.52, wheelbase: 3.81, kerbRadius: 7.91 }, cab({ roof: [[3, 8.3, 0.35], [3.9, 7.4, 0.35]] })),
    vehicle('refuse', 10.52, 2.53, 'lorry', { overhang: 1.665, wheelbase: 4.9, kerbRadius: 9.95 }, cab({ across: [2.1, 8.6] })),
    vehicle('rigid', 10, 2.5, 'lorry', { overhang: 1.4, wheelbase: 6.1, kerbRadius: 11 }, cab()),
    vehicle('articulated', 16.48, 2.55, 'lorry', {
        overhang: 1.36, wheelbase: 3.8, kerbRadius: 6.55, roundRadius: 11.96, body: 6.1, trailer: { hitch: 4.48, front: 1.6, axle: 7.7, back: 12 }
    }, cab()),
    vehicle('bus', 12, 2.55, 'bus', { overhang: 2.72, wheelbase: 5.9, kerbRadius: 10.6 }, busLook([3, 8])),
    vehicle('bendy_bus', 18.13, 2.55, 'bus', {
        overhang: 2.72, wheelbase: 5.9, kerbRadius: 10.6, body: 9.7, trailer: { hitch: 10.2, front: -0.5, axle: 4.4, back: 7.93 }
    }, busLook([3, 7])),
    place('tram', 30, 2.65, () => [
        mirrored([[15, 0.7], [14, 1.325], [-14, 1.325], [-15, 0.7]]), ...[5, -5].map((x): Vec2[] => [[x, 1.325], [x, -1.325]]), ...[9, 0, -9].map(x => box(2.4, 1.3, x))
    ], 'vehicles'),
    place('carriage', 23, 2.8, () => [box(23, 2.8), ...[6, -6].map(x => box(3, 1.5, x)), [[11.2, 0], [-11.2, 0]]], 'vehicles'),
    place('a320', 37.57, 35.8, () => [airliner(37.57, 35.8)], 'vehicles'),
    place('b777', 73.9, 64.8, () => [airliner(73.9, 64.8)], 'vehicles'),

    place('person', 0.5, 0.5, () => [circle(0.25)]),
    place('parking_space', 4.8, 2.4),
    place('container', 12.19, 2.44, () => [box(12.19, 2.44), ...[-4.5, -3, -1.5, 0, 1.5, 3, 4.5].map((x): Vec2[] => [[x, 1], [x, -1]])]),
    place('terraced', 9, 5, () => [box(9, 5), [[0, 2.5], [0, -2.5]]]),
    place('detached', 9, 10, () => [box(9, 10), [[0, 5], [0, -5]]]),
    place('tennis', 23.77, 10.97, () => [box(23.77, 10.97), box(23.77, 8.23), [[0, 5.485], [0, -5.485]]]),
    place('pool', 50, 25, () => [box(50, 25), ...[-10, -7.5, -5, -2.5, 0, 2.5, 5, 7.5, 10].map((y): Vec2[] => [[25, y], [-25, y]])]),
    place('pitch', 105, 68, pitch),
    place('track', 176.91, 92.52, () => [track(46.26), track(36.5)]),

    roundabout('mini_roundabout', 20, 4),
    roundabout('compact_roundabout', 32, 20),
    roundabout('roundabout', 50, 35),
    bendFor(50, 30, 180), bendFor(70, 40, 360), bendFor(85, 50, 510), bendFor(100, 60, 720), bendFor(120, 70, 1020)
];

/** A rectangle with its corners cut round, from its front left corner clockwise */
function roundCorners(corners: Vec2[], by: number): Vec2[] {
    return corners.flatMap((corner, i) => {
        const toward = (other: Vec2, share: number) => add(corner, scale(unit(sub(other, corner)), by * share));
        const [before, after] = [corners[(i + 3) % 4], corners[(i + 1) % 4]];
        return [toward(before, 1), add(toward(before, 0.3), sub(toward(after, 0.3), corner)), toward(after, 1)];
    });
}

/** What is drawn of one in a pose: its outlines and its windows, closed, and the lines on them */
export interface GhostDrawing {
    outlines: Vec2[][];
    glass: Vec2[][];
    details: Vec2[][];
}

export function ghostLines(kind: GhostKind, pose: Pose, flipped = false): GhostDrawing {
    const { steering, width, look } = kind;
    if (!steering) {
        const placed = kind.lines().map(line => line.map(([x, y]) => add(pose.front, add(along(pose.heading, x), along(pose.heading + Math.PI / 2, flipped ? -y : y)))));
        return { outlines: placed.slice(0, 1), glass: [], details: placed.slice(1) };
    }
    const parts = bodies(pose, steering, width);
    const front = scale(add(parts[0][0], parts[0][1]), 0.5);
    /** a point so far back from its front, and so much of its half width to its left */
    const at = (back: number, left: number) => add(front, add(along(pose.heading, -back), along(pose.heading + Math.PI / 2, left * width / 2)));
    if (!look) {
        // a bicycle: its frame, and its rider's shoulders and handlebar
        const shoulders = Array.from({ length: 16 }, (_, i) => at(0.95 + 0.16 * Math.cos(i * Math.PI / 8), 0.75 * Math.sin(i * Math.PI / 8)));
        return { outlines: [[at(0, 0.12), at(0, -0.12), at(kind.length, -0.12), at(kind.length, 0.12)], shoulders], glass: [], details: [[at(0.5, 1), at(0.5, -1)]] };
    }
    const { round, glass, across = [], roof = [], mirrors } = look;
    const bar = (from: number, to: number, wide: number, wider: number) => [at(from, wide), at(from, -wide), at(to, -wider), at(to, wider)];
    return {
        outlines: parts.map((part, i) => roundCorners(part, i ? 0.12 : round)),
        glass: glass.map(window => bar(...window)),
        details: [
            ...across.map(back => [at(back, 0.96), at(back, -0.96)]),
            ...roof.map(([from, to, wide]) => [...bar(from, to, wide, wide), at(from, wide)]),
            ...(mirrors === undefined ? [] : [1, -1].map(side => [at(mirrors, side), at(mirrors + 0.1, side * (1 + 0.36 / width))]))
        ]
    };
}

/** The middle of one, which it turns about */
export function middleOf(kind: GhostKind, pose: Pose): Vec2 {
    const { steering } = kind;
    return steering ? add(pose.front, along(pose.heading, steering.overhang - steering.body / 2)) : pose.front;
}

/** One turned about its middle to face another way, its trailer with it */
export function turned(kind: GhostKind, pose: Pose, heading: number): Pose {
    const middle = middleOf(kind, pose);
    const { steering } = kind;
    const front = steering ? add(middle, along(heading, steering.body / 2 - steering.overhang)) : middle;
    return { front, heading, trailer: pose.trailer + heading - pose.heading };
}
