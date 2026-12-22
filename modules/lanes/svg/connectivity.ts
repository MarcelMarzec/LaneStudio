import type { Vec2 } from '../../geo/vector';
import type { WayId } from '../../osm';
import type { osmWay } from '../../osm/way';
import { laneAtJunction, laneConnectivity, laneLinks, linkFrom, linkTargets, type LaneLink, type LaneSpot } from '../core/lane_connectivity';
import { laneEnginePieces } from '../engine/pieces';
import type { JunctionHandles } from '../engine/protocol';
import { connectivityLane, laneRefOf } from '../model';
import { attrChanged } from './paths';
import { arrowhead } from './routing';

type Group = d3.Selection<SVGGElement>;

/** The outline of a way's lane (`forward:0`) on the piece that has a node at one end (or on the piece between two) */
function laneRing(graph: iD.Graph, wayID: string, ref: string, ends: string[]): Vec2[] | null {
    const way = graph.hasEntity(wayID as WayId) as osmWay | undefined;
    const piece = way && laneEnginePieces(wayID).find(p => ends.every(id => way.nodes[p.from] === id || way.nodes[p.to] === id) && p.refs.includes(ref));
    if (!piece) return null;
    const i = piece.refs.indexOf(ref);
    return [...piece.edges[i], ...piece.edges[i + 1].slice().reverse()] as Vec2[];
}

/** Where a lane's number goes: at its end by the junction, a little way along the lane so the numbers stand apart */
function numberAt(junction: JunctionHandles, [arm, lane]: [number, number], leaving: boolean, project: (loc: Vec2) => Vec2): Vec2 | null {
    const end = junction.laneEnds.find(e => e.arm === arm && e.lane === lane && e.leaving === leaving);
    if (!end) return null;
    const p = project(end.point);
    const out = junction.arms[arm].out * Math.PI / 180;
    return [p[0] + Math.cos(out) * 14, p[1] - Math.sin(out) * 14];
}

const pathOf = (points: Vec2[], closed = false) => points.length < 2 ? ''
    : 'M' + points.map(p => `${p[0].toFixed(1)},${p[1].toFixed(1)}`).join('L') + (closed ? 'Z' : '');

/** The number the `connectivity` tag gives a lane, by its place at a junction */
const numberOf = (junction: JunctionHandles, [arm, lane]: [number, number], leaving: boolean) =>
    connectivityLane(laneRefOf((leaving ? junction.arms[arm].leaving : junction.arms[arm].in)[lane]));

/**
 * The Connect tool's drawing of every connection in view: each as a line with an arrowhead, those worked out in one
 * colour and those a relation declares in another, dashed where a lane change is needed; where two ways simply join with
 * as many lanes, only the lane in focus's. The lane picked (or under the pointer) is outlined, its connections stand
 * out, and, once picked, the lanes it can lead into are outlined (filled where it already does), each numbered as the
 * `connectivity` tag counts it.
 */
export function drawConnectivity(group: Group, context: iD.Context, project: (loc: Vec2) => Vec2) {
    const state = laneConnectivity(context);
    const graph = context.graph();
    const shapes: { key: string; cls: string; d: string }[] = [];
    const labels: { key: string; at: Vec2; text: string; cls: string }[] = [];

    if (state.active()) {
        const junctions = state.junctions();
        const picked = state.picked();
        const focus = picked ?? state.hovered();
        const ofFocus = (link: LaneLink) => !!focus && linkFrom(link, focus);

        // the lines, the focus lane's last so they are on top
        const shown = laneLinks(junctions).map(link => ({ link, on: ofFocus(link) }))
            .filter(({ link, on }) => (link.relation ? state.showDeclared() : state.showDefault()) && (!link.plain || on));
        shown.sort((a, b) => Number(a.on) - Number(b.on) || Number(!!a.link.relation) - Number(!!b.link.relation));
        for (const { link, on } of shown) {
            const points = link.line.map(project);
            const cls = `${link.relation ? 'declared' : 'default'}${link.optional ? ' optional' : ''}` + (focus ? (on ? ' focus' : ' dim') : '');
            shapes.push({ key: `casing-${link.key}`, cls: `lane-link-casing ${cls}`, d: pathOf(points) });
            shapes.push({ key: `line-${link.key}`, cls: `lane-link ${cls}`, d: pathOf(points) });
            shapes.push({ key: `head-${link.key}`, cls: `lane-link-head ${cls}`, d: arrowhead(points, on ? 9 : 7, 0.5) });
        }

        if (focus) {
            const ring = laneRing(graph, focus.wayID, `${focus.ref.direction}:${focus.ref.index}`, [focus.from, focus.to]);
            if (ring) shapes.push({ key: 'focus', cls: picked ? 'lane-link-picked' : 'lane-link-hovered', d: pathOf(ring.map(project), true) });
            for (const junction of junctions) {
                const end = laneAtJunction(junction, focus, false);
                const at = end && numberAt(junction, end, false, project);
                if (at) labels.push({ key: `from-${junction.nodes[0]}`, at, text: numberOf(junction, end, false), cls: 'from' });
            }
        }
        if (picked) drawTargets(junctions, picked);
    }

    /** The lanes the one picked can lead into */
    function drawTargets(junctions: JunctionHandles[], picked: LaneSpot) {
        for (const { junction, to, link } of linkTargets(junctions, picked)) {
            const road = junction.arms[to[0]];
            const key = `${junction.nodes[0]}-${to.join(':')}`;
            const cls = link ? `connected ${link.relation ? 'declared' : 'default'}${link.optional ? ' optional' : ''}` : 'open';
            const ring = laneRing(graph, `w${road.way}`, road.leaving[to[1]], [`n${road.node}`]);
            if (ring) shapes.push({ key: `target-${key}`, cls: `lane-link-target ${cls}`, d: pathOf(ring.map(project), true) });
            const at = numberAt(junction, to, true, project);
            if (at) labels.push({ key: `to-${key}`, at, text: numberOf(junction, to, true), cls: link ? 'to connected' : 'to' });
        }
    }

    // lines below, numbers above
    const layer = (name: string) => {
        let g = group.select<SVGGElement>(`g.lane-links-${name}`);
        if (g.empty()) g = group.append('g').attr('class', `lane-links-${name}`);
        return g;
    };
    const lines = layer('lines');
    const numbers = layer('numbers');
    const paths = lines.selectAll<SVGPathElement, typeof shapes[number]>('path').data(shapes, d => d.key);
    paths.exit().remove();
    paths.enter().append('path').merge(paths)
        .each(attrChanged('class', d => d.cls))
        .each(attrChanged('d', d => d.d))
        .order();
    const texts = numbers.selectAll<SVGTextElement, typeof labels[number]>('text').data(labels, d => d.key);
    texts.exit().remove();
    texts.enter().append('text').attr('text-anchor', 'middle').attr('dominant-baseline', 'central').merge(texts)
        .each(attrChanged('class', d => `lane-link-number ${d.cls}`))
        .each(attrChanged('x', d => d.at[0].toFixed(1)))
        .each(attrChanged('y', d => d.at[1].toFixed(1)))
        .text(d => d.text);
}
