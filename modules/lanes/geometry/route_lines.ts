import type { Vec2 } from '../../geo/vector';
import type { RouteLines, SegmentEnd } from '../engine/protocol';
import { offsetPolyline, pointAlong, slicePolyline } from './frame';

/*
 * Route lines on the screen (rework step 9f): the engine says which lines share each stretch of street and in what
 * order (engine/crates/lane_engine/src/route_lines.rs); here they are laid side by side in pixels, so they keep their
 * width at every zoom, with a curve from one stretch to the next where a line changes place or turns off.
 */

/** the space between two lines' edges, in pixels */
const GAP = 1;
/** how far outside the view a stretch is still drawn, so a line's curve off the edge doesn't jump */
const MARGIN = 80;
/** how far apart a line's badges are along a long stretch */
const BADGES_EVERY = 420;
/** the shortest a stretch can be in view to get badges */
const BADGES_FROM = 150;
/** how near two groups of badges can be when one already names all the other's lines */
const SAME_BADGES = 260;
/** the most badges in a group; the rest are counted */
export const MOST_BADGES = 12;

export interface RouteLineStyle {
    /** a line's width in pixels, and the most a street's lines take up together (they are thinner where there are many) */
    width: number;
    most: number;
}

/** The lines' widths at a zoom: as wide as a transit map's when streets are close together, wider close up */
export const routeLineStyle = (zoom: number): RouteLineStyle =>
    ({ width: Math.max(3, Math.min(7, 4 + (zoom - 16))), most: Math.max(36, Math.min(110, 48 + (zoom - 16) * 16)) });

/** One line's path at one width, `picked` where the routes asked for use it */
export interface RouteLinePath { key: string; line: number; width: number; picked: boolean; d: string }
/** A stop: a bar across the lines that call there */
export interface RouteStopBar { key: string; from: Vec2; to: Vec2; width: number; lines: number[] }
/** Lines' badges together at a place, left to right as the lines run, and how many more there are */
export interface RouteBadges { key: string; at: Vec2; lines: number[]; more: number; end: boolean }

export interface RouteLinesDrawn { paths: RouteLinePath[]; stops: RouteStopBar[]; badges: RouteBadges[] }

/** A stretch as drawn: its middle line cut back from the junctions, and each line's own */
interface Laid {
    /** the whole stretch, before it is cut */
    whole: Vec2[];
    length: number;
    cut: [number, number];
    middle: Vec2[];
    /** how far right of the middle each line is, in the order they run */
    offsets: number[];
    width: number;
}

const point = (p: Vec2) => `${p[0].toFixed(1)},${p[1].toFixed(1)}`;
const distance = (a: Vec2, b: Vec2) => Math.hypot(a[0] - b[0], a[1] - b[1]);

function lengthOf(points: Vec2[]) {
    let length = 0;
    for (let i = 1; i < points.length; i++) length += distance(points[i - 1], points[i]);
    return length;
}

/** The points of a line with those less than a pixel or so from the last left out, its ends kept */
function thinned(points: Vec2[]): Vec2[] {
    const out: Vec2[] = [points[0]];
    for (const p of points.slice(1, -1)) {
        if (distance(p, out[out.length - 1]) >= 1.5) out.push(p);
    }
    const end = points[points.length - 1];
    if (out.length > 1 && distance(end, out[out.length - 1]) < 1.5) out.pop();
    out.push(end);
    return out;
}

/** The direction out of a stretch's end, away from the stretch (`length` 1) */
function outward(points: Vec2[], last: boolean): Vec2 {
    const [end, before] = last ? [points[points.length - 1], points[points.length - 2]] : [points[0], points[1]];
    const d = distance(end, before) || 1;
    return [(end[0] - before[0]) / d, (end[1] - before[1]) / d];
}

/**
 * Lays the lines out in pixels: `project` puts `[lon, lat]` on the screen, `size` is the view's, and `picked` says
 * which routes are the ones asked for (their lines are drawn over the others'); lines that aren't `named` get no badge
 */
export function layRouteLines(lines: RouteLines, project: (loc: Vec2) => Vec2, size: Vec2, style: RouteLineStyle,
    picked: ReadonlySet<number> = new Set(), named: (line: number) => boolean = () => true): RouteLinesDrawn {
    const inView = ([x, y]: Vec2, margin = 0) => x >= -margin && y >= -margin && x <= size[0] + margin && y <= size[1] + margin;

    // the stretches in view, each line's place across them
    const laid = lines.segments.map((segment): Laid | null => {
        const whole = thinned(segment.points.map(project));
        const xs = whole.map(p => p[0]);
        const ys = whole.map(p => p[1]);
        if (Math.max(...xs) < -MARGIN || Math.max(...ys) < -MARGIN || Math.min(...xs) > size[0] + MARGIN || Math.min(...ys) > size[1] + MARGIN) return null;
        const length = lengthOf(whole);
        if (length < 0.5) return null;
        const count = segment.lines.length;
        const step = Math.min(style.width + GAP, style.most / count);
        return {
            whole, length, cut: [0, 0], middle: whole, width: Math.max(1, step - (step > 3 ? GAP : 0.4)),
            offsets: segment.lines.map((_, i) => (i - (count - 1) / 2) * step)
        };
    });
    const place = (segment: number, line: number) => lines.segments[segment].lines.findIndex(l => l[0] === line);

    // cut back at each junction as far as the lines need to turn and change places in
    for (const [from, to, on] of lines.joins) {
        const [a, b] = [laid[from[0]], laid[to[0]]];
        if (!a || !b) continue;
        const [out, on2] = [outward(a.whole, from[1]), outward(b.whole, to[1])];
        // 0 where the line goes straight on, up to a half turn
        const turn = Math.acos(Math.max(-1, Math.min(1, -(out[0] * on2[0] + out[1] * on2[1]))));
        const half = Math.max(a.offsets.length ? -a.offsets[0] : 0, b.offsets.length ? -b.offsets[0] : 0) + style.width;
        let shift = 0;
        for (const line of on) {
            const [p, q] = [a.offsets[place(from[0], line)], b.offsets[place(to[0], line)]];
            // (the same side is the other sign when one stretch points in and the other out the same way)
            shift = Math.max(shift, Math.abs(p - (from[1] === to[1] ? -q : q)));
        }
        const need = Math.min(70, half * Math.tan(Math.min(turn, 2.2) / 2) + shift * 1.5 + 1);
        for (const [s, last] of [from, to]) {
            const at = Number(last);
            laid[s]!.cut[at] = Math.max(laid[s]!.cut[at], Math.min(need, laid[s]!.length * 0.45));
        }
    }
    for (const l of laid) {
        if (l && (l.cut[0] || l.cut[1])) l.middle = slicePolyline(l.whole, l.cut[0], l.length - l.cut[1]);
    }

    const paths = new Map<string, RouteLinePath>();
    const draw = (line: number, width: number, isPicked: boolean, d: string) => {
        const w = Math.round(width * 2) / 2;
        const key = `${line}-${w}${isPicked ? '-picked' : ''}`;
        const path = paths.get(key);
        if (path) path.d += d;
        else paths.set(key, { key, line, width: w, picked: isPicked, d });
    };
    const uses = (segment: number, i: number) => lines.segments[segment].lines[i][1].some(route => picked.has(route));

    // along the stretches
    const own = laid.map((l, s) => l && l.offsets.map((offset, i) => {
        // (offsetPolyline takes right as it is with north up; on the screen y runs down)
        const points = offset ? offsetPolyline(l.middle, l.middle.map(() => -offset)) : l.middle;
        draw(lines.segments[s].lines[i][0], l.width, uses(s, i), `M${points.map(point).join('L')}`);
        return points;
    }));
    // and from one to the next
    for (const [from, to, on] of lines.joins) {
        const [a, b] = [laid[from[0]], laid[to[0]]];
        if (!a || !b) continue;
        for (const line of on) {
            const [i, j] = [place(from[0], line), place(to[0], line)];
            const [p, q] = [own[from[0]]![i], own[to[0]]![j]];
            const [start, end] = [p[from[1] ? p.length - 1 : 0], q[to[1] ? q.length - 1 : 0]];
            const reach = distance(start, end) * 0.4;
            const [d1, d2] = [outward(a.middle, from[1]), outward(b.middle, to[1])];
            const c1: Vec2 = [start[0] + d1[0] * reach, start[1] + d1[1] * reach];
            const c2: Vec2 = [end[0] + d2[0] * reach, end[1] + d2[1] * reach];
            draw(line, Math.min(a.width, b.width), uses(from[0], i) && uses(to[0], j), `M${point(start)}C${point(c1)} ${point(c2)} ${point(end)}`);
        }
    }

    return {
        paths: [...paths.values()].sort((a, b) => Number(a.picked) - Number(b.picked) || a.line - b.line),
        stops: stopBars(lines, laid, inView),
        badges: badgeGroups(lines, laid, inView, named)
    };
}

/** A bar across the lines that call at each stop, one for each run of neighbouring lines */
function stopBars(lines: RouteLines, laid: (Laid | null)[], inView: (p: Vec2, margin?: number) => boolean): RouteStopBar[] {
    const out: RouteStopBar[] = [];
    lines.calls.forEach(([s, metres, calling], n) => {
        const l = laid[s];
        if (!l) return;
        // metres along the stretch to pixels along it, off the curves at its ends
        const along = metres / metresOf(lines.segments[s].points) * l.length;
        const { point: at, direction } = pointAlong(l.whole, Math.max(l.cut[0], Math.min(l.length - l.cut[1], along)));
        if (!inView(at, 20)) return;
        const across = (offset: number): Vec2 => [at[0] - direction[1] * offset, at[1] + direction[0] * offset];
        const places = lines.segments[s].lines.flatMap(([line], i) => (calling.includes(line) ? [i] : []));
        for (let i = 0; i < places.length;) {
            let j = i;
            while (places[j + 1] === places[j] + 1) j++;
            out.push({
                key: `${n}-${i}`, from: across(l.offsets[places[i]]), to: across(l.offsets[places[j]]), width: l.width,
                lines: places.slice(i, j + 1).map(p => lines.segments[s].lines[p][0])
            });
            i = j + 1;
        }
    });
    return out;
}

function metresOf(points: [number, number][]) {
    const east = 111_195 * Math.cos(points[0][1] * Math.PI / 180);
    let metres = 0;
    for (let i = 1; i < points.length; i++) metres += Math.hypot((points[i][0] - points[i - 1][0]) * east, (points[i][1] - points[i - 1][1]) * 111_195);
    return metres || 1;
}

/** The lines' badges: beyond where they end, then along the streets, the longest in view first */
function badgeGroups(lines: RouteLines, laid: (Laid | null)[], inView: (p: Vec2, margin?: number) => boolean, named: (line: number) => boolean): RouteBadges[] {
    const out: RouteBadges[] = [];
    /** Adds a group of badges unless there is no room for it, and says whether its lines are named there or nearby */
    const add = (key: string, at: Vec2, on: number[], end: boolean): boolean => {
        if (!inView(at)) return false;
        const [across, down] = badgeRoom(on.length);
        if (!end && out.some(other => !other.more && distance(at, other.at) < SAME_BADGES && on.every(line => other.lines.includes(line)))) return true;
        for (const other of out) {
            const [w, h] = badgeRoom(other.lines.length + (other.more ? 1 : 0));
            if (Math.abs(at[0] - other.at[0]) < (across + w) / 2 && Math.abs(at[1] - other.at[1]) < (down + h) / 2) return false;
        }
        out.push({ key, at, lines: on.slice(0, MOST_BADGES), more: Math.max(0, on.length - MOST_BADGES), end });
        return true;
    };

    const ends = new Map<string, { at: Vec2; lines: number[] }>();
    for (const [line, [s, last]] of lines.termini) {
        const l = laid[s];
        if (!l || !named(line)) continue;
        const key = endKey(lines, [s, last]);
        const [x, y] = l.whole[last ? l.whole.length - 1 : 0];
        const away = outward(l.whole, last);
        const group = ends.get(key) ?? { at: [x + away[0] * 16, y + away[1] * 16] as Vec2, lines: [] };
        if (!group.lines.includes(line)) group.lines.push(line);
        ends.set(key, group);
    }
    for (const [key, group] of ends) add(`end-${key}`, group.at, group.lines, true);

    laid.flatMap((l, s) => {
        if (!l) return [];
        // the part of it in view, by looking every few pixels
        const step = Math.max(6, l.length / 200);
        let [from, to] = [-1, -1];
        for (let at = 0; at <= l.length; at += step) {
            if (!inView(pointAlong(l.whole, at).point, -10)) continue;
            if (from < 0) from = at;
            to = at;
        }
        return to - from >= BADGES_FROM ? [{ s, l, from, to }] : [];
    }).sort((a, b) => (b.to - b.from) - (a.to - a.from)).forEach(({ s, l, from, to }) => {
        const count = Math.max(1, Math.round((to - from) / BADGES_EVERY));
        const on = lines.segments[s].lines.map(line => line[0]).filter(named);
        for (let i = 0; on.length && i < count; i++) {
            // in the middle of its part of the stretch, or where there is room either side of that
            [0.5, 0.35, 0.65, 0.2, 0.8].some(t => add(`${s}-${i}-${count}`, pointAlong(l.whole, from + (to - from) * (i + t) / count).point, on, false));
        }
    });
    return out;
}

/** The room a group of badges takes, in pixels across and down */
export function badgeRoom(count: number): Vec2 {
    const shown = Math.min(count, MOST_BADGES + 1);
    const columns = badgeColumns(shown);
    return [columns * 30, Math.ceil(shown / columns) * 18];
}

/** Badges in a row, or in rows of up to four */
export const badgeColumns = (count: number) => (count <= 4 ? Math.max(1, count) : count <= 6 ? 3 : 4);

/** The place a stretch ends at, the same for every stretch that ends there */
const endKey = (lines: RouteLines, [s, last]: SegmentEnd) => {
    const points = lines.segments[s].points;
    return points[last ? points.length - 1 : 0].join(',');
};
