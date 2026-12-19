import { t } from '../../core/localizer';
import { laneEngineRoute, laneEngineRunning } from '../engine/bridge';
import type { EngineRoute, RouteStep } from '../engine/protocol';
import { choiceButtons, laneArrowIcon } from './lane_fields';

type Div = d3.Selection<HTMLDivElement>;
type Point = [number, number];

const SVG = 'http://www.w3.org/2000/svg';
const NAMESPACE = 'lanes-route-ab';

/** The travellers the new engine's router knows (engine/crates/lane_engine/src/route.rs `Mode::named`) */
export const routeModes = ['car', 'motorcycle', 'van', 'lorry', 'hazmat', 'bus', 'bicycle', 'foot'] as const;
export type RouteMode = typeof routeModes[number];

/** A duration in minutes, or seconds under a minute */
const duration = (seconds: number) => seconds < 60
    ? t('_lanes.routing.ab.seconds', { n: Math.round(seconds) })
    : t('_lanes.routing.ab.minutes', { n: Math.round(seconds / 60) });

/** A distance in metres, or kilometres from one */
const distance = (metres: number) => metres < 1000
    ? t('_lanes.routing.length', { n: Math.round(metres) })
    : t('_lanes.routing.ab.km', { n: Math.round(metres / 100) / 10 });

/** A step in words: the turn, onto which road, toward where */
export function stepWords(step: RouteStep): string {
    const turn = t(`_lanes.routing.ab.turns.${step.turn}`, { default: step.turn.replace(/_/g, ' ') });
    const onto = step.road && step.turn !== 'arrive' ? ` ${t('_lanes.routing.ab.onto', { road: step.road })}` : '';
    const toward = step.destination ? ` ${t('_lanes.routing.ab.toward', { places: step.destination })}` : '';
    return `${turn}${onto}${toward}`;
}

/**
 * Route from A to B with the new engine (plan step 6e, the Route tool): in the Routing tool's panel while the engine
 * runs. Pick a start and an end on the map, a traveller and a departure time; the route is drawn over the map, and
 * each junction on it gets its guidance: the turn, the road and where it leads, the approach's lanes with the ones to
 * use, and the turns it couldn't take with the tag or relation why.
 */
export function routeAB(context: iD.Context) {
    let start: Point | null = null;
    let end: Point | null = null;
    let picking: 'start' | 'end' | null = null;
    let mode: RouteMode = 'car';
    let departure = '';
    let route: EngineRoute | null = null;
    let state: 'idle' | 'busy' | 'none' = 'idle';
    let asked = 0;
    let svg: SVGSVGElement | null = null;
    let onChange: () => void = () => {};

    function changed() {
        draw();
        onChange();
    }

    /** asks the engine for the route between the start and end (the latest ask wins) */
    function find() {
        if (!start || !end) return;
        const ask = ++asked;
        state = 'busy';
        changed();
        laneEngineRoute(start, end, mode, departure).then(found => {
            if (ask !== asked) return;
            route = found;
            state = found ? 'idle' : 'none';
            changed();
        });
    }

    function togglePicking(which: 'start' | 'end') {
        picking = picking === which ? null : which;
        changed();
    }

    /** the route, start and end over the map, redrawn as it moves */
    function draw() {
        const map = context.container().select<HTMLElement>('.main-map').node();
        if (!map || (!start && !end)) {
            svg?.remove();
            svg = null;
            return;
        }
        if (!svg || svg.parentNode !== map) {
            svg?.remove();
            svg = document.createElementNS(SVG, 'svg');
            svg.setAttribute('class', 'lanes-route-ab-overlay');
            map.appendChild(svg);
        }
        svg.replaceChildren();
        const project = (p: Point) => context.projection(p) as Point;
        const el = (name: string, cls: string, attrs: Record<string, string | number>) => {
            const e = document.createElementNS(SVG, name);
            e.setAttribute('class', cls);
            for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, String(v));
            svg!.appendChild(e);
            return e;
        };
        if (route?.path.length) {
            const d = route.path.map((p, i) => `${i ? 'L' : 'M'}${project(p).join(',')}`).join('');
            el('path', 'route-ab-casing', { d });
            el('path', 'route-ab-line', { d });
            for (const step of route.steps) {
                if (step.turn === 'arrive') continue;
                const [x, y] = project(step.at);
                el('circle', 'route-ab-step', { cx: x, cy: y, r: 4 });
            }
        }
        for (const [point, label] of [[start, 'A'], [end, 'B']] as const) {
            if (!point) continue;
            const [x, y] = project(point);
            el('circle', `route-ab-pin route-ab-pin-${label}`, { cx: x, cy: y, r: 9 });
            el('text', 'route-ab-pin-label', { x, y: y + 4 }).textContent = label;
        }
    }

    function guidance(list: d3.Selection<HTMLOListElement>, step: RouteStep) {
        const item = list.append('li').attr('class', 'route-ab-step-item');
        item.append('span').attr('class', 'route-ab-words').text(stepWords(step));
        item.append('span').attr('class', 'routing-length').text(`${distance(step.metres)}, ${duration(step.seconds)}`);
        if (step.lanes.length > 1 || step.lanes.some(l => !l.use)) {
            const lanes = item.append('div').attr('class', 'route-ab-lanes')
                .attr('aria-label', t('_lanes.routing.ab.lanes_label', { n: step.lanes.filter(l => l.use).length }));
            for (const lane of step.lanes) {
                const box = lanes.append('span')
                    .attr('class', 'route-ab-lane')
                    .classed('use', lane.use)
                    .classed('leads-on', lane.leadsOn && !lane.use)
                    .attr('title', [
                        t(lane.use ? '_lanes.routing.ab.lane_use' : lane.leadsOn ? '_lanes.routing.ab.lane_change' : '_lanes.routing.ab.lane_not'),
                        lane.destination
                    ].filter(Boolean).join(': '));
                laneArrowIcon(box as any, lane.arrows, 'travel', 22);
            }
        }
        if (step.refused.length) {
            const refused = item.append('ul').attr('class', 'route-ab-refused');
            for (const r of step.refused) {
                const name = (context.hasEntity(`w${r.way}`) as { tags?: Record<string, string> } | undefined)?.tags;
                const road = name?.name ?? name?.ref ?? `w${r.way}`;
                refused.append('li').text(t('_lanes.routing.ab.refused', { road, why: r.why }));
            }
        }
    }

    return {
        /** whether the next click on the map sets the start or the end */
        picking: () => picking,
        /** sets the point being picked (a start, then an end) and finds the route once both are set */
        pick(point: Point) {
            if (picking === 'start') {
                start = point;
                picking = end ? null : 'end';
            } else if (picking === 'end') {
                end = point;
                picking = null;
            }
            route = null;
            find();
            changed();
        },
        clear() {
            start = null;
            end = null;
            route = null;
            picking = null;
            state = 'idle';
            asked++;
            changed();
        },
        /** follows the map's moves and the panel's renders; `null` lets go */
        listen(listener: (() => void) | null) {
            onChange = listener ?? (() => {});
            context.map().on(`move.${NAMESPACE}`, listener ? draw : null).on(`drawn.${NAMESPACE}`, listener ? draw : null);
            if (!listener) {
                svg?.remove();
                svg = null;
            } else draw();
        },
        /** the section in the Routing tool's panel (only while the new engine runs) */
        render(body: Div) {
            if (!laneEngineRunning()) return;
            const section = body.append('div').attr('class', 'routing-section route-ab');
            section.append('h4').text(t('_lanes.routing.ab.title'));
            choiceButtons(section as any, routeModes.map(value => ({ value, label: t(`_lanes.routing.ab.modes.${value}`) })), mode, value => {
                mode = value;
                find();
                changed();
            });
            const pins = section.append('div').attr('class', 'lane-buttons route-ab-pins');
            for (const which of ['start', 'end'] as const) {
                const set = which === 'start' ? start : end;
                pins.append('button')
                    .attr('type', 'button')
                    .classed('active', picking === which)
                    .attr('aria-pressed', picking === which)
                    .text(t(`_lanes.routing.ab.${set ? `move_${which}` : `pick_${which}`}`))
                    .on('click', () => togglePicking(which));
            }
            pins.append('button')
                .attr('type', 'button')
                .attr('disabled', start || end ? null : true)
                .text(t('_lanes.routing.ab.clear'))
                .on('click', () => this.clear());
            const time = section.append('label').attr('class', 'route-ab-departure');
            time.append('span').text(t('_lanes.routing.ab.departure'));
            time.append('input')
                .attr('type', 'datetime-local')
                .property('value', departure)
                .on('change', (event: Event) => {
                    departure = (event.target as HTMLInputElement).value.slice(0, 16);
                    find();
                });
            if (picking) section.append('p').attr('class', 'routing-hint').text(t(`_lanes.routing.ab.click_${picking}`));
            if (state === 'busy') section.append('p').attr('class', 'routing-hint').text(t('_lanes.routing.ab.finding'));
            if (state === 'none') section.append('p').attr('class', 'routing-none').text(t('_lanes.routing.ab.none'));
            if (!route) return;
            section.append('p').attr('class', 'route-ab-summary')
                .text(t('_lanes.routing.ab.summary', { distance: distance(route.metres), time: duration(route.seconds) }));
            if (route.lanes === null) section.append('p').attr('class', 'routing-hint').text(t('_lanes.routing.ab.no_lanes'));
            const list = section.append('ol').attr('class', 'routing-list route-ab-steps');
            for (const step of route.steps) guidance(list, step);
        }
    };
}

let shared: ReturnType<typeof routeAB> | null = null;

/** The one Route A to B for the page */
export function routeABFor(context: iD.Context) {
    shared ??= routeAB(context);
    return shared;
}
