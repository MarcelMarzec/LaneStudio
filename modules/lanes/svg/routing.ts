import type { Vec2 } from '../../geo/vector';
import { laneRouting, routeColours } from '../core/lane_routing';
import { attrChanged } from './paths';

type Group = d3.Selection<SVGGElement>;

const pathOf = (points: Vec2[]) => points.length < 2 ? '' : 'M' + points.map(p => `${p[0].toFixed(1)},${p[1].toFixed(1)}`).join('L');

/** An arrowhead at the end of a line, `size` pixels long */
export function arrowhead(line: Vec2[], size: number, share = 0.55): string {
    const tip = line[line.length - 1];
    // (the way it goes over its last few pixels, not between two points a hair apart)
    const back = line.slice(0, -1).reverse().find(p => Math.hypot(tip[0] - p[0], tip[1] - p[1]) > 2);
    if (!back) return '';
    const l = Math.hypot(tip[0] - back[0], tip[1] - back[1]);
    const d: Vec2 = [(tip[0] - back[0]) / l, (tip[1] - back[1]) / l];
    const n: Vec2 = [-d[1], d[0]];
    const base: Vec2 = [tip[0] - d[0] * size, tip[1] - d[1] * size];
    const w = size * share;
    return `M${tip[0].toFixed(1)},${tip[1].toFixed(1)}L${(base[0] + n[0] * w).toFixed(1)},${(base[1] + n[1] * w).toFixed(1)}` +
        `L${(base[0] - n[0] * w).toFixed(1)},${(base[1] - n[1] * w).toFixed(1)}Z`;
}

/** The first few pixels of a line towards its end, for the stub of a way on that is closed */
function stubOf(line: Vec2[], length: number): Vec2[] {
    const [a, b] = line;
    if (!b) return [];
    const l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    return [a, [a[0] + (b[0] - a[0]) * length / l, a[1] + (b[1] - a[1]) * length / l]];
}

interface Shape {
    key: string;
    cls: string;
    d: string;
    colour?: string;
    title?: string;
}

/** Metres a closed way's stub is drawn, along the road it would lead onto */
const STUB_M = 9;

/**
 * The Route tool's drawing: the routes from the lane under the pointer (or pinned) in their colours, numbered at
 * their ends as in the panel, the lanes leading into it dashed, ways the vehicle may not take as red stubs; or the
 * paths someone walking can reach, dotted, with the crossings they use. `lane` is the outline of the lane they are from.
 */
export function drawRoutes(group: Group, context: iD.Context, project: (loc: Vec2) => Vec2, lane: Vec2[] | null = null) {
    const found = laneRouting(context).routes();
    const shapes: Shape[] = [];
    const labels: { key: string; at: Vec2; text: string; colour: string }[] = [];

    if (found?.kind === 'lane') {
        const { result } = found;
        const lines = result.routes.map(route => route.line.map(project));
        // the lanes leading in, dashed, ending where the lane starts
        result.incoming.forEach(({ line }, i) => shapes.push({ key: `in-${i}`, cls: 'route-incoming', d: pathOf(line.map(project)) }));
        // each route under its colour, the last drawn first so route 1 is on top where they share a road
        for (let i = lines.length - 1; i >= 0; i--) {
            const colour = routeColours[i % routeColours.length];
            shapes.push({ key: `casing-${i}`, cls: 'route-casing', d: pathOf(lines[i]) });
            shapes.push({ key: `route-${i}`, cls: 'route-line', d: pathOf(lines[i]), colour });
            shapes.push({ key: `head-${i}`, cls: 'route-head', d: arrowhead(lines[i], 11), colour });
            const end = lines[i][lines[i].length - 1];
            if (end) labels.push({ key: `n-${i}`, at: end, text: String(i + 1), colour });
        }
        // the lane itself
        if (lane) shapes.push({ key: 'start', cls: 'route-start', d: `${pathOf(lane.map(project))}Z` });
        result.blocked.forEach((b, i) => {
            const [from] = b.line;
            if (!from) return;
            const [p, up] = [project(from), project([from[0], from[1] + STUB_M / 111_195])];
            const stub = stubOf(b.line.map(project), Math.hypot(up[0] - p[0], up[1] - p[1]));
            const end = stub[1];
            if (!end) return;
            shapes.push({ key: `blocked-${i}`, cls: 'route-blocked', d: pathOf(stub), title: b.why });
            shapes.push({
                key: `blocked-end-${i}`, cls: 'route-blocked-end', title: b.why,
                d: `M${(end[0] - 6).toFixed(1)},${end[1].toFixed(1)}a6,6 0 1,0 12,0a6,6 0 1,0 -12,0M${(end[0] - 3.5).toFixed(1)},${end[1].toFixed(1)}h7`
            });
        });
    } else if (found?.kind === 'walk') {
        const { result } = found;
        result.segments.forEach((segment, i) => {
            const line = segment.points.map(project);
            shapes.push({ key: `walk-casing-${i}`, cls: 'walk-casing', d: pathOf(line) });
            shapes.push({ key: `walk-${i}`, cls: i === 0 ? 'walk-start' : 'walk-line', d: pathOf(line) });
        });
        result.crossings.forEach((loc, i) => {
            const p = project(loc);
            shapes.push({ key: `crossing-${i}`, cls: 'walk-crossing', d: `M${(p[0] - 5).toFixed(1)},${p[1].toFixed(1)}a5,5 0 1,0 10,0a5,5 0 1,0 -10,0` });
        });
    }

    const paths = group.selectAll<SVGPathElement, Shape>('path').data(shapes, d => d.key);
    paths.exit().remove();
    const entered = paths.enter().append('path');
    entered.append('title');
    entered.merge(paths)
        .each(attrChanged('class', d => `route ${d.cls}`))
        .each(attrChanged('d', d => d.d))
        .style('stroke', d => (d.colour && d.cls === 'route-line' ? d.colour : null))
        .style('fill', d => (d.colour && d.cls === 'route-head' ? d.colour : null))
        .order()
        .select('title').text(d => d.title ?? '');

    const badges = group.selectAll<SVGGElement, typeof labels[number]>('g.route-number').data(labels, d => d.key);
    badges.exit().remove();
    const badge = badges.enter().append('g').each(attrChanged('class', 'route-number'));
    badge.append('circle').each(attrChanged('r', 9));
    badge.append('text').attr('dy', '0.35em').attr('text-anchor', 'middle');
    badge.merge(badges)
        .each(attrChanged('transform', d => `translate(${d.at[0].toFixed(1)},${(d.at[1] - 16).toFixed(1)})`))
        .call(g => g.select('circle').style('fill', d => d.colour))
        .call(g => g.select('text').text(d => d.text));
}
