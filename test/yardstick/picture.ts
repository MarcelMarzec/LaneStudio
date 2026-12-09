/*
 * A picture of one test junction's drawing, with each check's failures circled and numbered, to see what the checks
 * found. The yardstick writes one per junction to test/yardstick/out/pictures/ (SVG).
 */
import type { CheckResult } from './checks';
import type { Drawing, Vec } from './drawing';

const LANE_FILL: Record<string, string> = { bus: '#d9a3a3', bicycle: '#9cc995', cycleway: '#9cc995', pedestrian: '#c9c3b0' };

export interface PictureOptions {
    /** metres from the middle of the picture to its edge (the checked radius and 15 m) */
    view?: number;
    /** the middle of the picture, in metres from the junction's centre */
    centre?: Vec;
    /** pixels across */
    size?: number;
    /** dots to draw over it, as the region labels' review shows a region's nodes */
    dots?: { at: Vec; colour: string; r?: number }[];
    /** a line under the title */
    caption?: string;
}

/** an SVG of everything within `radius` metres (and a margin) of the centre, failures marked */
export function picture(drawing: Drawing, results: CheckResult[], radius: number, title: string, options: PictureOptions = {}): string {
    const r = options.view ?? radius + 15;
    const [cx0, cy0] = options.centre ?? [0, 0];
    const size = options.size ?? 900;
    const k = size / (2 * r);
    const xy = ([x, y]: Vec) => `${((x - cx0 + r) * k).toFixed(1)},${((r - y + cy0) * k).toFixed(1)}`;
    // (a line or ring with no width or height is left out: renderers choke on an empty box)
    const flat = (line: Vec[]) => {
        const xs = line.map(p => p[0]);
        const ys = line.map(p => p[1]);
        return Math.max(...xs) - Math.min(...xs) < 0.01 || Math.max(...ys) - Math.min(...ys) < 0.01;
    };
    // (and so is one wholly outside the picture)
    const outside = (line: Vec[]) => line.every(p => p[0] - cx0 < -r) || line.every(p => p[0] - cx0 > r) ||
        line.every(p => p[1] - cy0 < -r) || line.every(p => p[1] - cy0 > r);
    const path = (line: Vec[], close = false) => line.length > 1 && !flat(line) && !outside(line) ? `M${line.map(xy).join('L')}${close ? 'Z' : ''}` : '';
    const out: string[] = [];
    const push = (s: string) => {
        if (!s.includes(' d=""')) out.push(s);
    };

    push(`<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size + 40}" viewBox="0 0 ${size} ${size + 40}" font-family="Helvetica, Arial, sans-serif">`);
    push(`<rect width="${size}" height="${size + 40}" fill="#eef0e8"/>`);
    const [ox, oy] = xy([0, 0]).split(',');
    push(`<circle cx="${ox}" cy="${oy}" r="${radius * k}" fill="none" stroke="#999" stroke-dasharray="6 6"/>`);
    for (const road of drawing.roads) {
        for (const lane of road.lanes) {
            if (lane.polygon.length < 3) continue;
            push(`<path d="${path(lane.polygon, true)}" fill="${LANE_FILL[lane.kind] ?? (road.inJunction ? '#9aa1a8' : '#a9afb5')}" stroke="#7d848b" stroke-width="0.6"/>`);
        }
        for (const edge of [road.edges[0], road.edges[road.edges.length - 1]]) {
            if (edge) push(`<path d="${path(edge)}" fill="none" stroke="#555" stroke-width="1"/>`);
        }
        for (const line of road.paint) push(`<path d="${path(line)}" fill="none" stroke="#fff" stroke-width="${Math.max(1, 0.15 * k)}" stroke-dasharray="${3 * k} ${3 * k}"/>`);
        for (const arrow of road.arrows) {
            // a white triangle 2.5 m long pointing the way of travel
            const [x, y] = arrow.at;
            const l = Math.hypot(arrow.ahead[0] - x, arrow.ahead[1] - y) || 1;
            const [dx, dy] = [(arrow.ahead[0] - x) / l, (arrow.ahead[1] - y) / l];
            push(`<path d="${path([[x + dx * 1.25, y + dy * 1.25], [x - dx * 1.25 - dy * 0.6, y - dy * 1.25 + dx * 0.6], [x - dx * 1.25 + dy * 0.6, y - dy * 1.25 - dx * 0.6]], true)}" fill="#fff"/>`);
        }
    }
    // junctions over the roads, see-through, so a road running under one shows
    for (const junction of drawing.junctions) {
        push(`<path d="${junction.polygons.map(ring => path(ring, true)).join('')}" fill="#4f5d6b" fill-opacity="0.35" stroke="#2c3742" stroke-width="1"/>`);
    }
    for (const line of drawing.connectors) push(`<path d="${path(line)}" fill="none" stroke="#1d8a3a" stroke-width="1.2" opacity="0.8"/>`);
    for (const m of drawing.movements) push(`<path d="${path(m.line)}" fill="none" stroke="#1f5fd6" stroke-width="1.6" opacity="0.7"/>`);
    for (const stop of drawing.stopLines) {
        push(`<path d="${path(stop.line)}" fill="none" stroke="${stop.kind === 'give_way_line' ? '#f2c230' : '#fff'}" stroke-width="${Math.max(2, 0.3 * k)}"/>`);
    }
    for (const result of results) {
        for (const mark of result.marks) {
            const [cx, cy] = xy(mark.at).split(',');
            push(`<g><title>${escape(`${result.check}. ${mark.why}`)}</title><circle cx="${cx}" cy="${cy}" r="9" fill="none" stroke="#d0201b" stroke-width="2"/>`
                + `<text x="${cx}" y="${Number(cy) + 4}" font-size="11" font-weight="bold" text-anchor="middle" fill="#d0201b">${result.check}</text></g>`);
        }
    }
    for (const dot of options.dots ?? []) {
        const [dx, dy] = xy(dot.at).split(',');
        push(`<circle cx="${dx}" cy="${dy}" r="${dot.r ?? 6}" fill="${dot.colour}" stroke="#fff" stroke-width="2"/>`);
    }
    const tally = options.caption ?? `failed/checked  ${results.map(x => `${x.check}: ${x.failed}/${x.units}`).join('  ')}`;
    push(`<text x="10" y="${size + 16}" font-size="14" font-weight="bold">${escape(title)}</text>`);
    push(`<text x="10" y="${size + 33}" font-size="12" fill="#333">${escape(tally)}</text>`);
    push('</svg>');
    return out.join('\n');
}

const escape = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
