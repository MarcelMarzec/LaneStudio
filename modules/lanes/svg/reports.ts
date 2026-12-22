import { t } from '../../core/localizer';
import type { Projection } from '../../geo/raw_mercator';
import type { Vec2 } from '../../geo/vector';
import type { EntityId } from '../../osm';
import type { osmNode } from '../../osm/node';
import type { osmWay } from '../../osm/way';
import { laneRefsOf } from '../core/lane_hash';
import { laneReports, reportsOnMap } from '../core/lane_reports';
import type { ExistingReport } from '../core/report';
import { laneRefOf, sameLaneRef } from '../model';
import { laneEngineDrawsLanes } from '../engine/canvas';
import { laneEngineOnPieces, laneEnginePieces } from '../engine/pieces';
import { drawnRoadPieces } from './lanes';
import { attrChanged, joinPaths, pathFor } from './street';

type Group = d3.Selection<SVGGElement>;

/*
 * Rendering reports on the map, over iD's data: the features of the report being written, outlined in red while the
 * Report pane is open (its lanes, else the road's carriageway, else the way's line or the point), and the reports
 * already on GitHub as pins with a tools icon (a tick once fixed), which open the pane at the report when clicked.
 */

/** Reports are pinned from iD's notes' zoom: below it the map is too far out to edit */
const minZoom = 12;

/** iD's point pin, its tip at the report's place */
const pinPath = 'M 17,8 C 17,13 11,21 8.5,23.5 C 6,21 0,13 0,8 C 0,4 4,-0.5 8.5,-0.5 C 13,-0.5 17,4 17,8 z';

interface Outline { key: string; cls: string; d: string }

export function svgLaneReports(projection: Projection, context: iD.Context) {
    const store = laneReports(context);
    let _layer: Group | null = null;

    /** The red outlines of the report's features: lanes, roads, lines and points */
    function outlines(): Outline[] {
        if (!store.paneShown()) return [];
        const graph = context.graph();
        const path = pathFor(projection);
        const shapes: Outline[] = [];
        const circle = (key: string, loc: Vec2) => {
            const [x, y] = projection(loc);
            shapes.push({ key, cls: 'lanes-report-outline point', d: `M${(x - 11).toFixed(1)},${y.toFixed(1)}a11,11 0 1,0 22,0a11,11 0 1,0 -22,0Z` });
        };
        const add = (id: string, lanes: number[], depth: number) => {
            const entity = graph.hasEntity(id as EntityId);
            if (!entity) return;
            if (entity.type === 'node') {
                circle(id, (entity as osmNode).loc as Vec2);
            } else if (entity.type === 'way') {
                const way = entity as osmWay;
                // (each piece's lanes, with their outlines, and the whole road's)
                const band = (a: Vec2[], b: Vec2[]) => [...a, ...b.slice().reverse()];
                const pieces = laneEngineDrawsLanes()
                    ? laneEnginePieces(id).map(piece => {
                        const edges = piece.edges as Vec2[][];
                        return {
                            lanes: piece.refs.map((ref, i) => ({ ref: laneRefOf(ref), polygon: band(edges[i], edges[i + 1]) })),
                            carriageway: band(edges[0], edges[edges.length - 1])
                        };
                    })
                    : drawnRoadPieces(id).map(piece => ({
                        lanes: piece.layout.lanes.map((lane, i) => ({ ref: lane.ref, polygon: piece.lanes[i] })), carriageway: piece.carriageway
                    }));
                const refs = lanes.length ? laneRefsOf(way, graph, lanes.join(',')) : [];
                const lanePolygons = pieces.flatMap(piece => piece.lanes
                    .filter(lane => refs.some(ref => sameLaneRef(ref, lane.ref)) && lane.polygon.length > 2).map(lane => lane.polygon));
                if (lanePolygons.length) {
                    lanePolygons.forEach((polygon, i) => shapes.push({ key: `${id}-lane-${i}`, cls: 'lanes-report-outline lane', d: path(polygon, true) }));
                } else if (pieces.length) {
                    pieces.forEach((piece, i) => shapes.push({ key: `${id}-road-${i}`, cls: 'lanes-report-outline road', d: path(piece.carriageway, true) }));
                } else {
                    const locs = graph.childNodes(way).map(node => node.loc as Vec2);
                    shapes.push({ key: `${id}-way`, cls: 'lanes-report-outline line', d: path(locs, false) });
                }
            } else if (entity.type === 'relation' && depth < 1) {
                for (const member of (entity as any).members as { id: string }[]) add(member.id, [], depth + 1);
            }
        };
        for (const feature of store.draft.features) add(feature.id, feature.lanes, 0);
        return shapes;
    }

    /** The reports pinned in view: open ones, and fixed ones while the pane shows them */
    function pins(): { report: ExistingReport; point: Vec2 }[] {
        if (!reportsOnMap() || context.map().zoom() < minZoom) return [];
        store.load();
        const [width, height] = context.map().dimensions();
        return (store.reports() ?? [])
            .filter(report => report.open || store.showFixed())
            .flatMap(report => {
                const at = store.locationOf(report);
                if (!at) return [];
                const point = projection(at) as Vec2;
                const inView = point[0] > -20 && point[1] > -10 && point[0] < width + 20 && point[1] < height + 30;
                return inView ? [{ report, point }] : [];
            })
            // (lower pins drawn later, over those above them, as iD's points)
            .sort((a, b) => a.point[1] - b.point[1]);
    }

    function drawPins(group: Group) {
        const focused = store.focused();
        const data = pins();
        const items = group.selectAll<SVGGElement, typeof data[number]>('g.lanes-report-pin')
            .data(data, d => String(d.report.number));
        items.exit().remove();
        const enter = items.enter().append('g')
            .attr('tabindex', 0)
            .attr('role', 'button')
            .on('pointerdown', event => event.stopPropagation())
            .on('click', (event, d) => {
                event.stopPropagation();
                store.focus(d.report.number);
            })
            .on('keydown', (event: KeyboardEvent, d) => {
                if (event.key !== 'Enter' && event.key !== ' ') return;
                event.preventDefault();
                store.focus(d.report.number);
            });
        enter.append('ellipse').attr('class', 'stroke').attr('cx', 0.5).attr('cy', 1).attr('rx', 6.5).attr('ry', 3);
        enter.append('path').attr('class', 'shadow').attr('transform', 'translate(-8,-23)').attr('d', pinPath);
        enter.append('path').attr('class', 'fill').attr('transform', 'translate(-8,-23)').attr('d', pinPath);
        enter.append('use').attr('class', 'icon').attr('width', 10).attr('height', 10).attr('x', -4.5).attr('y', -20);
        enter.append('title');
        const all = enter.merge(items).order()
            .each(attrChanged('class', d => `lanes-report-pin ${d.report.open ? 'open' : 'fixed'}${d.report.number === focused ? ' focused' : ''}`))
            .each(attrChanged('transform', d => `translate(${d.point[0].toFixed(1)},${d.point[1].toFixed(1)})`))
            .each(attrChanged('aria-label', d => label(d.report)));
        all.select('use').each(attrChanged('href', d => (d.report.open ? '#fas-tools' : '#iD-icon-apply')));
        all.select('title').text(d => label(d.report));
    }

    const label = (report: ExistingReport) =>
        `#${report.number} ${report.title} (${t(report.open ? '_lanes.report.open' : '_lanes.report.fixed')})`;

    function redraw() {
        if (!_layer || _layer.empty()) return;
        let outlinesGroup = _layer.select<SVGGElement>('g.lanes-report-outlines');
        if (outlinesGroup.empty()) outlinesGroup = _layer.append('g').attr('class', 'lanes-report-outlines');
        let pinsGroup = _layer.select<SVGGElement>('g.lanes-report-pins');
        if (pinsGroup.empty()) pinsGroup = _layer.append('g').attr('class', 'lanes-report-pins');
        joinPaths(outlinesGroup, outlines(), d => d.key, d => d.cls, d => d.d);
        drawPins(pinsGroup);
    }

    function drawReports(selection: Group) {
        _layer = selection;
        redraw();
    }

    // the map redraws after every pan, zoom and edit; the store changes when reports load, or the report or pane changes
    context.map().on('drawn.lane-reports', redraw);
    store.on(redraw);
    // (the outlines of roads and lanes come from the engine a moment after they are asked for)
    laneEngineOnPieces('reports', () => { if (store.paneShown()) redraw(); });

    return drawReports;
}
