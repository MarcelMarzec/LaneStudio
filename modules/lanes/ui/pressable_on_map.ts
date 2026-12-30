import { t } from '../../core/localizer';
import { modeSelect } from '../../modes/select';
import type { NodeId, OsmEntity } from '../../osm';
import { utilDisplayName } from '../../util';
import { isDrag } from '../core/mode_routing';
import { laneEngineJunctionsIn, laneEngineOnApplied } from '../engine/bridge';
import { laneEngineCanvasStats } from '../engine/canvas';
import type { JunctionHandles } from '../engine/protocol';
import { junctionRoads } from '../osm/next_junction';
import { memberLoc } from '../osm/route_order';
import { laneStudio } from '../studio/studio';
import { isStop } from '../studio/transit_tools';

type Vec = [number, number];

const NAMESPACE = 'lanes-press';
const SVG = 'http://www.w3.org/2000/svg';
/** lanes, and so their connections, are drawn from this zoom */
const MIN_ZOOM = 17;
/** a junction's dot and the ring round a stop's picture, and how far above its place that picture stands, in pixels */
const DOT = 8;
const RING = 17;
const PICTURE_UP = 20;

/** a circle as a path */
const circle = ([x, y]: Vec, r: number) => `M${(x - r).toFixed(1)},${y.toFixed(1)}a${r},${r} 0 1,0 ${2 * r},0a${r},${r} 0 1,0 ${-2 * r},0Z`;

/** Something to press: a junction's outline, or a stop's place */
interface Spot {
    /** what a press selects */
    id: string;
    label: string;
    rings: Vec[][];
    at?: Vec;
    /** how far above its place its picture stands, in pixels (a point's, over iD's pin) */
    up?: number;
    /** it, or its junction, is what is selected */
    on: boolean;
}

/** The outline a junction is lit up with: its surface, or (with none drawn) a circle where its lanes meet */
export function junctionOutline(junction: JunctionHandles): { rings: Vec[][]; at?: Vec } {
    const rings = junction.surface.filter(ring => ring.length > 2);
    if (rings.length) return { rings };
    const ends = junction.laneEnds.map(end => end.point);
    if (!ends.length) return { rings: [] };
    const mean = (k: 0 | 1) => ends.reduce((sum, p) => sum + p[k], 0) / ends.length;
    return { rings: [], at: [mean(0), mean(1)] };
}

/** Whether there is something to connect: a junction, or a join where the number of lanes changes or a relation says how they lead */
export function hasConnections(junction: JunctionHandles): boolean {
    if (!junction.join) return junction.arms.length > 1;
    return !!junction.relations.length || junction.connectors.some(c =>
        junction.arms[c.from[0]].in.length !== junction.arms[c.to[0]].leaving.length);
}

/**
 * What can be pressed, lit up over the map (the user's "make it clear what the user can press"): in Connect the junctions
 * in view, in Transit the stops. A press selects one; the others stay lit, so the next is a press away.
 */
export function uiPressableOnMap(context: iD.Context) {
    let svg: SVGSVGElement | null = null;
    let junctions: JunctionHandles[] = [];
    let asked = 0;
    let timer: ReturnType<typeof setTimeout> | null = null;

    const studio = laneStudio(context);
    const connecting = () => studio.mode() === 'connect' && context.mode()?.id !== 'lanes-connectivity' &&
        laneEngineCanvasStats().layer === 'lanes' && context.map().zoom() >= MIN_ZOOM;
    const stopping = () => studio.mode() === 'transit' && context.map().editableDataEnabled();

    function look() {
        if (timer) clearTimeout(timer);
        timer = null;
        const ask = ++asked;
        if (!connecting()) return;
        const [[west, south], [east, north]] = context.map().extent() as unknown as [Vec, Vec];
        laneEngineJunctionsIn([west, south, east, north]).then(found => {
            if (ask !== asked) return;
            junctions = found.filter(hasConnections);
            draw();
        });
    }
    const lookSoon = () => {
        if (connecting()) timer ??= setTimeout(look, 150);
    };

    function spots(): Spot[] {
        const graph = context.graph();
        const selected = new Set<string>(context.selectedIDs());
        if (connecting()) {
            return junctions.flatMap(junction => {
                const ids = junction.nodes.map(n => `n${n}` as NodeId).filter(id => context.hasEntity(id));
                if (!ids.length) return [];
                const roads = [...new Set(ids.flatMap(id => junctionRoads(graph, id)))].join(' / ');
                return [{
                    id: ids[0], label: roads ? t('_lanes.studio.press.junction_label', { roads }) : t('_lanes.studio.press.junction_plain'),
                    ...junctionOutline(junction), on: ids.some(id => selected.has(id))
                }];
            });
        }
        if (!stopping()) return [];
        return (context.history().intersects(context.map().extent()) as OsmEntity[]).filter(entity => isStop(entity) && !(context.features() as any).isHidden(entity, graph, entity.geometry(graph))).flatMap(entity => {
            const at = memberLoc(graph, entity.id) as Vec | null;
            return at ? [{ id: entity.id, label: utilDisplayName(entity) || t('_lanes.studio.press.stop_label'), rings: [], at, on: selected.has(entity.id),
                up: entity.geometry(graph) === 'point' ? PICTURE_UP : 0 }] : [];
        });
    }

    function draw() {
        const map = context.container().select<HTMLElement>('.main-map').node();
        const found = map ? spots() : [];
        if (!map || !found.length) {
            svg?.remove();
            svg = null;
            return;
        }
        if (!svg || svg.parentNode !== map) {
            svg = document.createElementNS(SVG, 'svg');
            svg.setAttribute('class', 'lanes-press-overlay');
            map.appendChild(svg);
        }
        svg.classList.toggle('stops', stopping());
        const project = (p: Vec) => (context.projection(p) as Vec).map(v => v.toFixed(1)).join();
        const kept = new Map([...svg.children].map(child => [(child as SVGElement).dataset.id, child as SVGGElement]));
        for (const spot of found) {
            const group = kept.get(spot.id) ?? make(svg, spot);
            kept.delete(spot.id);
            group.classList.toggle('on', spot.on);
            group.setAttribute('aria-pressed', String(spot.on));
            if (group.getAttribute('aria-label') !== spot.label) {
                group.setAttribute('aria-label', spot.label);
                group.querySelector('title')!.textContent = spot.label;
            }
            const place = spot.at && context.projection(spot.at) as Vec;
            const d = place ? circle([place[0], place[1] - (spot.up ?? 0)], stopping() ? RING : DOT)
                : spot.rings.map(ring => `M${ring.map(project).join('L')}Z`).join('');
            group.classList.toggle('dot', !!spot.at);
            for (const path of group.querySelectorAll('path')) path.setAttribute('d', d);
        }
        for (const gone of kept.values()) gone.remove();
    }

    function make(parent: SVGSVGElement, { id }: Spot): SVGGElement {
        const group = document.createElementNS(SVG, 'g');
        group.dataset.id = id;
        group.setAttribute('class', 'lanes-press-spot');
        group.setAttribute('tabindex', '0');
        group.setAttribute('role', 'button');
        group.appendChild(document.createElementNS(SVG, 'title'));
        for (const cls of ['edge', 'fill']) group.appendChild(document.createElementNS(SVG, 'path')).setAttribute('class', `lanes-press-${cls}`);
        const press = () => {
            if (context.hasEntity(id as NodeId)) context.enter(modeSelect(context, [id as NodeId]));
        };
        let down: Vec | null = null;
        group.addEventListener('pointerdown', event => {
            down = [event.clientX, event.clientY];
        });
        group.addEventListener('click', event => {
            event.stopPropagation();
            if (!isDrag(down, [event.clientX, event.clientY])) press();
        });
        group.addEventListener('keydown', event => {
            if (event.key !== 'Enter' && event.key !== ' ') return;
            event.preventDefault();
            event.stopPropagation();
            press();
        });
        parent.appendChild(group);
        return group;
    }

    const refresh = () => {
        look();
        draw();
    };
    context.map().on(`drawn.${NAMESPACE}`, draw).on(`move.${NAMESPACE}`, () => {
        lookSoon();
        draw();
    });
    context.on(`enter.${NAMESPACE}`, refresh);
    laneEngineOnApplied('press-junctions', look);
    studio.on('mode.lanes-press', refresh);
}
