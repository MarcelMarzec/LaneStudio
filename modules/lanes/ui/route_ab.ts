import { t } from '../../core/localizer';
import { mapTime } from '../core/map_time';
import { laneEngineRoute, laneEngineRouteTimes, laneEngineRunning, localTime } from '../engine/bridge';
import type { EngineRoute, RouteStep } from '../engine/protocol';
import { laneArrowIcon } from './lane_fields';

type Div = d3.Selection<HTMLDivElement>;
type Point = [number, number];

const SVG = 'http://www.w3.org/2000/svg';
const NAMESPACE = 'lanes-route-ab';

/** The travellers the new engine's router knows (engine/crates/lane_engine/src/route.rs `Mode::named`) */
export const routeModes = ['car', 'motorcycle', 'van', 'lorry', 'hazmat', 'bus', 'bicycle', 'foot'] as const;
export type RouteMode = typeof routeModes[number];

/** What a route can keep off (engine `Avoid::named`) */
export const routeAvoids = ['toll', 'ferry', 'motorway'] as const;
export type RouteAvoid = typeof routeAvoids[number];

/** the most stops between A and B (plan: "up to ten stops in between") */
export const MAX_STOPS = 10;

/**
 * The quickest order to visit the stops in, A first and B last (Held and Karp's dynamic programme over the times
 * between every pair: points 0 = A, 1…n the stops, n + 1 = B; null where some pair has no route): the stops' indices
 */
export function bestOrder(times: (number | null)[][]): number[] | null {
    const n = times.length - 2;
    if (n < 2) return n === 1 ? [0] : [];
    const cost = (a: number, b: number) => times[a]?.[b] ?? Infinity;
    const full = (1 << n) - 1;
    // best[set][last]: the quickest from A through the stops in `set`, ending at stop `last`
    const best: number[][] = Array.from({ length: 1 << n }, () => new Array(n).fill(Infinity));
    const from: number[][] = Array.from({ length: 1 << n }, () => new Array(n).fill(-1));
    for (let k = 0; k < n; k++) best[1 << k][k] = cost(0, k + 1);
    for (let set = 1; set <= full; set++) {
        for (let last = 0; last < n; last++) {
            if (!(set & (1 << last)) || best[set][last] === Infinity) continue;
            for (let next = 0; next < n; next++) {
                if (set & (1 << next)) continue;
                const to = set | (1 << next);
                const value = best[set][last] + cost(last + 1, next + 1);
                if (value < best[to][next]) {
                    best[to][next] = value;
                    from[to][next] = last;
                }
            }
        }
    }
    let end = -1;
    let total = Infinity;
    for (let last = 0; last < n; last++) {
        const value = best[full][last] + cost(last + 1, n + 1);
        if (value < total) {
            total = value;
            end = last;
        }
    }
    if (end < 0) return null;
    const order: number[] = [];
    for (let set = full, last = end; last >= 0;) {
        order.unshift(last);
        const before = from[set][last];
        set &= ~(1 << last);
        last = before;
    }
    return order;
}

/** One route from legs driven one after another: their lengths and times added, their paths and steps joined, each
 * leg's arrival but the last a stop */
export function joinLegs(legs: EngineRoute[]): EngineRoute {
    return {
        metres: legs.reduce((sum, leg) => sum + leg.metres, 0),
        seconds: legs.reduce((sum, leg) => sum + leg.seconds, 0),
        ways: legs.flatMap(leg => leg.ways),
        path: legs.flatMap(leg => leg.path),
        lanes: legs.every(leg => leg.lanes) ? legs.flatMap(leg => leg.lanes!) : null,
        lanePath: legs.every(leg => leg.lanePath) ? legs.flatMap(leg => leg.lanePath!) : null,
        // (a step's distance and time are from the start: each leg's from the legs before it)
        steps: legs.flatMap((leg, i) => {
            const before = legs.slice(0, i);
            const metres = before.reduce((sum, l) => sum + l.metres, 0);
            const seconds = before.reduce((sum, l) => sum + l.seconds, 0);
            return leg.steps.map(step => ({
                ...step,
                metres: step.metres + metres,
                seconds: step.seconds + seconds,
                turn: step.turn === 'arrive' && i < legs.length - 1 ? 'stop' : step.turn
            }));
        })
    };
}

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
    const onto = step.road && step.turn !== 'arrive' && step.turn !== 'stop' ? ` ${t('_lanes.routing.ab.onto', { road: step.road })}` : '';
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
    let stops: Point[] = [];
    /** what the next click (or Enter, for the map's centre) sets: A, B, a new stop, or stop i moved */
    let picking: 'start' | 'end' | 'stop' | number | null = null;
    /** whether the panel lists each junction's guidance */
    let guided = true;
    let mode: RouteMode = 'car';
    let departure = '';
    const avoid = new Set<RouteAvoid>();
    let route: EngineRoute | null = null;
    let state: 'idle' | 'busy' | 'none' | 'ordering' = 'idle';
    let asked = 0;
    let svg: SVGSVGElement | null = null;
    /** the panels that show it, each drawn again as it changes, by name */
    const listeners = new Map<string, Listener>();

    function changed() {
        draw();
        for (const listener of [...listeners.values()]) listener();
    }

    const avoiding = () => [...avoid].join(',');
    /** the departure as the engine reads it: the one set, else the map's time */
    const leaving = () => departure || localTime(mapTime());
    const later = (at: string, seconds: number) => {
        const [date, time] = at.split('T');
        const [y, m, d] = date.split('-').map(Number);
        const [hh, mm] = time.split(':').map(Number);
        return localTime(new Date(new Date(y, m - 1, d, hh, mm).getTime() + seconds * 1000));
    };

    /** asks the engine for the route from A through each stop to B, a leg at a time, each leaving when the last
     * arrives (the latest ask wins) */
    async function find() {
        if (!start || !end) return;
        const ask = ++asked;
        state = 'busy';
        changed();
        const points = [start, ...stops, end];
        const legs: EngineRoute[] = [];
        let at = leaving();
        for (let i = 0; i + 1 < points.length; i++) {
            const leg = await laneEngineRoute(points[i], points[i + 1], mode, at, avoiding());
            if (ask !== asked) return;
            if (!leg) {
                route = null;
                state = 'none';
                changed();
                return;
            }
            legs.push(leg);
            at = later(at, leg.seconds);
        }
        route = joinLegs(legs);
        state = 'idle';
        changed();
    }

    /** puts the stops in the quickest order, A and B fixed */
    async function order() {
        if (!start || !end || stops.length < 2) return;
        const ask = ++asked;
        state = 'ordering';
        changed();
        const times = await laneEngineRouteTimes([start, ...stops, end], mode, leaving(), avoiding());
        if (ask !== asked) return;
        const best = times && bestOrder(times);
        if (best) stops = best.map(k => stops[k]);
        state = 'idle';
        find();
    }

    function togglePicking(which: 'start' | 'end' | 'stop' | number) {
        picking = picking === which ? null : which;
        changed();
    }

    /** sets the point being picked (a start, then an end; a stop) and finds the route once both ends are set */
    function pick(point: Point) {
        if (picking === 'start') {
            start = point;
            picking = end ? null : 'end';
        } else if (picking === 'end') {
            end = point;
            picking = null;
        } else if (picking === 'stop') {
            if (stops.length < MAX_STOPS) stops.push(point);
            picking = null;
        } else if (typeof picking === 'number') {
            stops[picking] = point;
            picking = null;
        }
        route = null;
        find();
        changed();
    }

    // picking by keyboard: Enter sets the point at the map's centre (the arrow keys move the map); Esc stops (the mode's)
    const keys = (event: KeyboardEvent) => {
        if (picking === null) return;
        const target = event.target as HTMLElement | null;
        // (from a field or another button, keys are theirs; the pressed button that started the picking passes them on)
        const started = target?.tagName === 'BUTTON' && target.closest('.route-ab') && target.classList.contains('active');
        if (target && !started && (['INPUT', 'TEXTAREA', 'SELECT', 'BUTTON'].includes(target.tagName) || target.isContentEditable)) return;
        if (event.key === 'Enter') {
            event.preventDefault();
            pick(context.map().center() as Point);
        }
    };

    /** the route, start and end over the map, redrawn as it moves */
    function draw() {
        const map = context.container().select<HTMLElement>('.main-map').node();
        if (!map || (!start && !end && !stops.length && picking === null)) {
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
            // lane by lane where the lane graph leads the whole way (an S-bend at each lane change), else along the roads
            const line = route.lanePath?.length ? route.lanePath : route.path;
            const d = line.map((p, i) => `${i ? 'L' : 'M'}${project(p).join(',')}`).join('');
            el('path', 'route-ab-casing', { d });
            el('path', 'route-ab-line', { d });
            for (const step of route.steps) {
                if (step.turn === 'arrive') continue;
                const [x, y] = project(step.at);
                el('circle', 'route-ab-step', { cx: x, cy: y, r: 4 });
            }
        }
        const pins: [Point | null, string][] = [[start, 'A'], ...stops.map((p, i): [Point, string] => [p, String(i + 1)]), [end, 'B']];
        for (const [point, label] of pins) {
            if (!point) continue;
            const [x, y] = project(point);
            el('circle', `route-ab-pin route-ab-pin-${/^\d/.test(label) ? 'stop' : label}`, { cx: x, cy: y, r: 9 });
            el('text', 'route-ab-pin-label', { x, y: y + 4 }).textContent = label;
        }
        if (picking !== null) {
            // where Enter puts the point: the map's centre
            const [w, h] = context.map().dimensions();
            el('path', 'route-ab-crosshair', { d: `M${w / 2 - 8},${h / 2}h16M${w / 2},${h / 2 - 8}v16` });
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
        /** whether the next click on the map sets a point (A, B or a stop) */
        picking: () => picking,
        /** picks where a point goes with the next click, or stops */
        togglePicking,
        pick,
        mode: () => mode,
        setMode(value: RouteMode) {
            mode = value;
            find();
            changed();
        },
        /** whether the panel lists each junction's guidance */
        guided: () => guided,
        toggleGuided() {
            guided = !guided;
            changed();
        },
        avoids: (what: RouteAvoid) => avoid.has(what),
        toggleAvoid(what: RouteAvoid) {
            if (!avoid.delete(what)) avoid.add(what);
            find();
            changed();
        },
        clear() {
            start = null;
            end = null;
            stops = [];
            route = null;
            picking = null;
            state = 'idle';
            asked++;
            changed();
        },
        /** follows the map's moves while a panel shows it, drawing that panel again on a change; `null` lets it go */
        listen(name: string, shown: (() => void) | null) {
            if (shown) listeners.set(name, shown);
            else listeners.delete(name);
            const listener = listeners.size > 0;
            context.map().on(`move.${NAMESPACE}`, listener ? draw : null).on(`drawn.${NAMESPACE}`, listener ? draw : null);
            document.removeEventListener('keydown', keys);
            if (listener) document.addEventListener('keydown', keys);
            if (!listener) {
                picking = null;
                svg?.remove();
                svg = null;
            } else draw();
        },
        /** the section in the Routing tool's panel (only while the new engine runs) */
        render(body: Div) {
            if (!laneEngineRunning()) return;
            const section = body.append('div').attr('class', 'routing-section route-ab');
            section.append('h4').text(t('_lanes.routing.ab.title'));
            const pins = section.append('div').attr('class', 'lane-buttons route-ab-pins');
            const pinButton = (parent: Div, which: 'start' | 'end' | 'stop' | number, label: string) => parent.append('button')
                .attr('type', 'button')
                .classed('active', picking === which)
                .attr('aria-pressed', picking === which)
                .text(label)
                .on('click', () => togglePicking(which));
            for (const which of ['start', 'end'] as const) {
                const set = which === 'start' ? start : end;
                pinButton(pins as any, which, t(`_lanes.routing.ab.${set ? `move_${which}` : `pick_${which}`}`));
            }
            pins.append('button')
                .attr('type', 'button')
                .attr('disabled', start || end || stops.length ? null : true)
                .text(t('_lanes.routing.ab.clear'))
                .on('click', () => this.clear());

            // the stops between, in the order driven: each moved, put earlier or later, or taken away
            const stopList = section.append('ol').attr('class', 'route-ab-stops');
            stops.forEach((_, i) => {
                const item = stopList.append('li').attr('class', 'route-ab-stop');
                item.append('span').attr('class', 'route-ab-stop-name').text(t('_lanes.routing.ab.stop', { n: i + 1 }));
                const buttons = item.append('span').attr('class', 'lane-buttons');
                pinButton(buttons as any, i, t('_lanes.routing.ab.move_stop'));
                const swap = (j: number) => {
                    [stops[i], stops[j]] = [stops[j], stops[i]];
                    find();
                };
                buttons.append('button').attr('type', 'button').text('↑')
                    .attr('aria-label', t('_lanes.routing.ab.earlier', { n: i + 1 }))
                    .attr('title', t('_lanes.routing.ab.earlier', { n: i + 1 }))
                    .attr('disabled', i === 0 ? true : null)
                    .on('click', () => swap(i - 1));
                buttons.append('button').attr('type', 'button').text('↓')
                    .attr('aria-label', t('_lanes.routing.ab.later', { n: i + 1 }))
                    .attr('title', t('_lanes.routing.ab.later', { n: i + 1 }))
                    .attr('disabled', i === stops.length - 1 ? true : null)
                    .on('click', () => swap(i + 1));
                buttons.append('button').attr('type', 'button').text('×')
                    .attr('aria-label', t('_lanes.routing.ab.remove_stop', { n: i + 1 }))
                    .attr('title', t('_lanes.routing.ab.remove_stop', { n: i + 1 }))
                    .on('click', () => {
                        stops.splice(i, 1);
                        if (picking === i) picking = null;
                        find();
                        changed();
                    });
            });
            const more = section.append('div').attr('class', 'lane-buttons route-ab-more');
            pinButton(more as any, 'stop', t('_lanes.routing.ab.add_stop'))
                .attr('disabled', stops.length >= MAX_STOPS ? true : null)
                .attr('title', t('_lanes.routing.ab.add_stop_tip', { n: MAX_STOPS }));
            more.append('button')
                .attr('type', 'button')
                .attr('disabled', start && end && stops.length >= 2 ? null : true)
                .attr('title', t('_lanes.routing.ab.best_order_tip'))
                .text(t('_lanes.routing.ab.best_order'))
                .on('click', () => {
                    order();
                });

            const time = section.append('label').attr('class', 'route-ab-departure');
            time.append('span').text(t('_lanes.routing.ab.departure'));
            time.append('input')
                .attr('type', 'datetime-local')
                .property('value', departure)
                .on('change', (event: Event) => {
                    departure = (event.target as HTMLInputElement).value.slice(0, 16);
                    find();
                });

            // what to keep off
            const avoidBox = section.append('fieldset').attr('class', 'route-ab-avoid');
            avoidBox.append('legend').text(t('_lanes.routing.ab.avoid'));
            for (const what of routeAvoids) {
                const label = avoidBox.append('label');
                label.append('input')
                    .attr('type', 'checkbox')
                    .property('checked', avoid.has(what))
                    .on('change', () => this.toggleAvoid(what));
                label.append('span').text(t(`_lanes.routing.ab.avoids.${what}`));
            }

            if (picking !== null) {
                const which = typeof picking === 'number' ? 'stop' : picking;
                section.append('p').attr('class', 'routing-hint')
                    .text(`${t(`_lanes.routing.ab.click_${which}`)} ${t('_lanes.routing.ab.enter_centre')}`);
            }
            if (state === 'busy') section.append('p').attr('class', 'routing-hint').text(t('_lanes.routing.ab.finding'));
            if (state === 'ordering') section.append('p').attr('class', 'routing-hint').text(t('_lanes.routing.ab.ordering'));
            if (state === 'none') section.append('p').attr('class', 'routing-none').text(t('_lanes.routing.ab.none'));
            if (!route) return;
            section.append('p').attr('class', 'route-ab-summary')
                .text(t('_lanes.routing.ab.summary', { distance: distance(route.metres), time: duration(route.seconds) }));
            if (!guided) return;
            if (route.lanes === null) section.append('p').attr('class', 'routing-hint').text(t('_lanes.routing.ab.no_lanes'));
            const list = section.append('ol').attr('class', 'routing-list route-ab-steps');
            for (const step of route.steps) guidance(list, step);
        }
    };
}

type Listener = () => void;

let shared: ReturnType<typeof routeAB> | null = null;

/** The one Route A to B for the page */
export function routeABFor(context: iD.Context) {
    shared ??= routeAB(context);
    return shared;
}
