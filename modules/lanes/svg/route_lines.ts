import type { Projection } from '../../geo/raw_mercator';
import type { Vec2 } from '../../geo/vector';
import type { RelationId } from '../../osm';
import type { osmRelation } from '../../osm/relation';
import { modeSelect } from '../../modes/select';
import { utilDisplayName } from '../../util';
import { currentMapView } from '../core/map_views';
import { laneSettings } from '../core/lane_settings';
import { laneEngineOnApplied, laneEngineRouteLines } from '../engine/bridge';
import type { RouteLines } from '../engine/protocol';
import { badgeColumns, layRouteLines, routeLineStyle, type RouteBadges, type RouteLinePath, type RouteLinesDrawn, type RouteStopBar } from '../geometry/route_lines';
import { osmcPaths, wayColour } from '../model/osmc_symbol';
import { transitRoutes } from '../model/relation_kinds';
import { recreationalRoutes } from '../model/relation_types';
import { isColour } from '../model/route_tags';
import { numberedRelation } from './members';
import { attrChanged } from './paths';

type Group = d3.Selection<SVGGElement>;

/*
 * Routes drawn as lines (rework step 9f): public transport in the Transit view or with Transit lines on in the Layers
 * pane, walking and cycling routes with theirs, and the route or route master that is open always. The engine orders the
 * lines on each street (engine/crates/lane_engine/src/route_lines.rs) whenever the map's data changes; panning and
 * zooming lay what it answered out again (geometry/route_lines.ts).
 */

/** how long after a change to the map the lines are asked for again, so loading many tiles asks once */
const ASK_AFTER_MS = 200;

/** A line's colour where its route has none tagged, by the kind of route */
const kindColours: Record<string, string> = {
    bus: '#c5221f', trolleybus: '#a8336a', minibus: '#c5221f', share_taxi: '#a05a00', tram: '#00838f', light_rail: '#00796b', subway: '#1a56c4',
    monorail: '#6a3fb5', train: '#37474f', funicular: '#6d4c41', ferry: '#0277bd', aerialway: '#5d4037',
    bicycle: '#7b2fbe', mtb: '#8a5a00', horse: '#8d5524', canoe: '#0277bd'
};
/** and of any other: a footpath's route */
const otherColour = '#b3261e';

/** How a line looks: its colour, black or white words on it, its number and its waymark */
interface LineLook { colour: string; ink: string; light: boolean; ref: string; symbol: string | null; title: string; open: RelationId }

/** `#rgb`, `#rrggbb` or a CSS colour name as `#rrggbb` */
function hexOf(colour: string): string {
    if (/^#[0-9a-f]{6}$/i.test(colour)) return colour;
    if (/^#[0-9a-f]{3}$/i.test(colour)) return `#${[...colour.slice(1)].map(c => c + c).join('')}`;
    // (a canvas reads the browser's names)
    const canvas = document.createElement('canvas').getContext?.('2d');
    if (!canvas) return colour;
    canvas.fillStyle = colour;
    return canvas.fillStyle as string;
}

/** How light a colour is, 0 to 1 (WCAG's relative luminance) */
function luminance(hex: string): number {
    const [r, g, b] = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255).map(c => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r + 0.7152 * g + 0.0722 * b || 0;
}

/** How the line of some route relations looks: from the first of them with each tag */
export function routeLineLook(routes: osmRelation[], master?: osmRelation): LineLook {
    const first = (key: string) => [...routes, ...(master ? [master] : [])].map(route => route.tags[key]).find(Boolean);
    const kind = routes[0].tags.route;
    const symbol = routes.map(route => route.tags['osmc:symbol']).find(Boolean) ?? null;
    const tagged = [...routes, ...(master ? [master] : [])].map(route => route.tags.colour).find(colour => colour && isColour(colour));
    const colour = hexOf((symbol && wayColour(symbol)) || tagged || kindColours[kind] || otherColour);
    const light = luminance(colour);
    // the ink with the higher contrast on the colour
    const ink = (light + 0.05) / 0.05 > 1.05 / (light + 0.05) ? '#111111' : '#ffffff';
    const open = (routes.length > 1 && master ? master : routes[0]);
    return { colour, ink, light: light > 0.6, ref: first('ref') ?? '', symbol, title: utilDisplayName(open), open: open.id };
}

/** The routes a selection asks for: the route open on its own, or those of the route master open */
function openRoutes(context: iD.Context): number[] {
    const ids = context.selectedIDs() as string[];
    const relation = ids.length === 1 && ids[0][0] === 'r' ? context.hasEntity(ids[0] as RelationId) as osmRelation | undefined : undefined;
    if (relation?.tags.type === 'route') return [Number(relation.id.slice(1))];
    if (relation?.tags.type !== 'route_master') return [];
    return relation.members.filter(member => member.type === 'relation').map(member => Number(member.id.slice(1)));
}

export function svgRouteLines(projection: Projection, context: iD.Context) {
    const settings = laneSettings(context);
    let _layer: Group | null = null;
    let _lines: RouteLines | null = null;
    let _looks: (LineLook | null)[] = [];
    let _picked: number[] = [];
    let _timer: ReturnType<typeof setTimeout> | null = null;
    /** the question last asked, so that an older answer is let go */
    let _asked = 0;

    const wanted = () => ({
        grouped: settings.showTransitLines() ? transitRoutes : [],
        single: settings.showTrailLines() ? recreationalRoutes : [],
        also: openRoutes(context)
    });

    function ask() {
        _timer = null;
        const { grouped, single, also } = wanted();
        const asked = ++_asked;
        if (!grouped.length && !single.length && !also.length) {
            _lines = null;
            redraw();
            return;
        }
        laneEngineRouteLines(grouped, single, also).then(lines => {
            if (asked !== _asked) return;
            _lines = lines;
            _looks = (lines?.lines ?? []).map(look);
            redraw();
        });
    }

    function askSoon(wait: number) {
        if (_timer) clearTimeout(_timer);
        _timer = setTimeout(ask, wait);
    }

    function look(ids: number[]): LineLook | null {
        const graph = context.graph();
        const routes = ids.map(id => graph.hasEntity(`r${id}` as RelationId) as osmRelation | undefined).filter(route => route !== undefined);
        if (!routes.length) return null;
        const master = routes.flatMap(route => graph.parentRelations(route)).find(parent => parent.tags.type === 'route_master') as osmRelation | undefined;
        return routeLineLook(routes, master);
    }

    /** Whether the lines have to be asked for again: a layer turned on or off, or another route opened */
    let _state = '';
    function check() {
        context.container().classed('lanes-transit-view', currentMapView(context)?.id === 'transit');
        const { grouped, single, also } = wanted();
        const state = [grouped.length, single.length, also.join()].join('|');
        _picked = also;
        if (state === _state) return redraw();
        _state = state;
        askSoon(0);
    }

    function redraw() {
        if (!_layer || _layer.empty()) return;
        const shown = _lines && context.map().editableDataEnabled();
        const open = numberedRelation(context);
        const numbered = open?.tags.type === 'route' ? Number(open.id.slice(1)) : null;
        const drawn: RouteLinesDrawn = shown
            ? layRouteLines(_lines!, loc => projection(loc) as Vec2, context.map().dimensions() as Vec2, routeLineStyle(context.map().zoom()), new Set(_picked),
                // (the open route's members are numbered along it: its own badges would lie under them)
                line => !!(_looks[line]?.ref || _looks[line]?.symbol) && !(numbered && _lines!.lines[line].includes(numbered)))
            : { paths: [], stops: [], badges: [] };
        const paths = drawn.paths.filter(path => _looks[path.line]);
        _layer.classed('has-picked', paths.some(path => path.picked) && paths.some(path => !path.picked));
        drawPaths(_layer, 'casing', paths);
        drawPaths(_layer, 'line', paths);
        drawStops(_layer, drawn.stops);
        drawBadges(_layer, drawn.badges);
    }

    function part(layer: Group, name: string): Group {
        const group = layer.selectAll<SVGGElement, string>(`g.${name}`).data([name]);
        return group.enter().append('g').attr('class', name).merge(group);
    }

    function drawPaths(layer: Group, name: 'casing' | 'line', data: RouteLinePath[]) {
        const items = part(layer, `route-${name}s`).selectAll<SVGPathElement, RouteLinePath>('path').data(data, d => d.key);
        items.exit().remove();
        const enter = items.enter().append('path');
        // (in Transit a line is pressed to open it, as its number is: css-lanes/18_relations.css)
        if (name === 'line') {
            enter.on('click', (event: Event, d) => {
                event.stopPropagation();
                context.enter(modeSelect(context, [_looks[d.line]!.open]));
            });
        }
        enter.merge(items).order()
            .each(attrChanged('class', d => `route-${name}${d.picked ? ' picked' : ''}${_looks[d.line]!.light ? ' light' : ''}`))
            .each(attrChanged('stroke', d => (name === 'line' ? _looks[d.line]!.colour : null)))
            .each(attrChanged('stroke-width', d => d.width + (name === 'casing' ? (d.width < 3 ? 1.2 : 2.5) : 0) + (d.picked && name === 'casing' ? 2 : 0)))
            .each(attrChanged('d', d => d.d));
    }

    function drawStops(layer: Group, data: RouteStopBar[]) {
        const bars = data.flatMap(stop => ['edge', 'bar'].map(cls => ({ ...stop, cls, key: `${stop.key}-${cls}` })));
        const items = part(layer, 'route-stops').selectAll<SVGPathElement, typeof bars[number]>('path').data(bars, d => d.key);
        items.exit().remove();
        items.enter().append('path').merge(items).order()
            .each(attrChanged('class', d => `route-stop-${d.cls}`))
            .each(attrChanged('stroke-width', d => d.width + (d.cls === 'edge' ? 4 : 1)))
            // (a stroke of no length draws its round ends: a dot)
            .each(attrChanged('d', d => `M${d.from.map(v => v.toFixed(1)).join()}L${d.to.map(v => v.toFixed(1)).join()}`));
    }

    interface Badge { key: string; at: Vec2; width: number; look: LineLook | null; text: string }

    /** A group's badges in rows, each a line's number on its colour or its waymark */
    function badgesOf(group: RouteBadges): Badge[] {
        const badges = group.lines.map(line => _looks[line]).filter(l => l !== null);
        const all: (LineLook | null)[] = group.more ? [...badges, null] : badges;
        const columns = badgeColumns(all.length);
        const out: Badge[] = [];
        for (let i = 0; i < all.length; i += columns) {
            const row = all.slice(i, i + columns);
            const texts = row.map(l => (l ? (l.symbol ? '' : l.ref) : `+${group.more}`));
            const widths = texts.map(text => Math.max(18, 8 + [...text].length * 7));
            const rows = Math.ceil(all.length / columns);
            let x = group.at[0] - (widths.reduce((a, b) => a + b, 0) + 2 * (row.length - 1)) / 2;
            const y = group.at[1] + (i / columns - (rows - 1) / 2) * 18;
            row.forEach((l, j) => {
                out.push({ key: `${group.key}-${l ? l.open : 'more'}-${i + j}`, at: [x + widths[j] / 2, y], width: widths[j], look: l, text: texts[j] });
                x += widths[j] + 2;
            });
        }
        return out;
    }

    function drawBadges(layer: Group, groups: RouteBadges[]) {
        const data = groups.flatMap(badgesOf);
        const items = part(layer, 'route-badges').selectAll<SVGGElement, Badge>('g.route-badge')
            .data(data, d => `${d.key}|${d.text}|${d.look?.colour}|${d.look?.symbol}`);
        items.exit().remove();
        const enter = items.enter().append('g').attr('class', d => `route-badge${d.look ? '' : ' more'}`);
        const opens = enter.filter(d => !!d.look)
            .on('pointerdown mousedown', event => event.stopPropagation())
            .on('click', (event: Event, d) => {
                event.stopPropagation();
                context.enter(modeSelect(context, [d.look!.open]));
            });
        opens.append('title').text(d => d.look!.title);
        enter.append('rect').attr('x', d => -d.width / 2).attr('y', -8).attr('width', d => d.width).attr('height', 16).attr('rx', 3)
            .attr('fill', d => (d.look && !d.look.symbol ? d.look.colour : null));
        enter.filter(d => !d.look?.symbol).append('text').attr('y', 4).attr('fill', d => d.look?.ink ?? null).text(d => d.text);
        enter.filter(d => !!d.look?.symbol).each(function(d) {
            const { paths, text, textColour } = osmcPaths(d.look!.symbol!);
            const mark = document.createElementNS('http://www.w3.org/2000/svg', 'g');
            mark.setAttribute('transform', 'translate(-8,-8) scale(0.16)');
            this.appendChild(mark);
            for (const path of paths) {
                const shape = document.createElementNS('http://www.w3.org/2000/svg', 'path');
                shape.setAttribute('d', path.d);
                shape.setAttribute('fill', path.fill ?? 'none');
                if (path.stroke) shape.setAttribute('stroke', path.stroke);
                if (path.width) shape.setAttribute('stroke-width', String(path.width));
                mark.appendChild(shape);
            }
            if (!text) return;
            const words = document.createElementNS('http://www.w3.org/2000/svg', 'text');
            words.setAttribute('y', '3.5');
            words.setAttribute('fill', textColour);
            words.setAttribute('class', 'waymark-text');
            words.textContent = text;
            this.appendChild(words);
        });
        enter.merge(items).order().each(attrChanged('transform', d => `translate(${d.at.map(v => v.toFixed(1)).join()})`));
    }

    laneEngineOnApplied('route-lines', () => askSoon(ASK_AFTER_MS));
    settings.on('change.route-lines', check);
    (context.features() as any).on('change.route-lines', check);
    context.on('enter.route-lines', check);
    context.map().on('drawn.route-lines', redraw);

    return (selection: Group) => {
        _layer = selection;
        check();
    };
}
