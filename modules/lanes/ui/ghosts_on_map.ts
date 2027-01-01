import { t } from '../../core/localizer';
import type { Vec2 } from '../../geo/vector';
import { utilIsDrawing } from '../../util';
import { isDrag } from '../core/mode_routing';
import { bodies, outlined, turnRound, wheels, type Pose } from '../geometry/driving';
import { add, len, metricFrame, scale, sub, unit } from '../geometry/frame';
import { ghostLines, middleOf, turned } from '../geometry/ghosts';
import { laneGhosts, type Ghost } from '../studio/ghosts';
import { anglesOf, bendOf } from '../studio/road_shape';
import { ghostName, shownDegrees, shownRadius } from './ghost_words';
import { scalePaneOpen } from './pane_scale';

const SVG = 'http://www.w3.org/2000/svg';
const NAMESPACE = 'lanes-ghosts';
const EARTH_RADIUS_M = 6378137;
/** a ghost smaller than this on screen gets a ring round it, and its handles stand this far off it, in pixels */
const SMALL = 14;
const OFF = 22;
/** the angles of a road's junctions are written from this zoom */
const ANGLES_ZOOM = 17;
/** how far a press of an arrow key moves a ghost (metres) and turns it (radians) */
const NUDGE_M = 1;
const NUDGE = 5 * Math.PI / 180;

const pathOf = (lines: Vec2[][], closed: boolean) =>
    lines.map(line => `M${line.map(p => `${p[0].toFixed(2)},${p[1].toFixed(2)}`).join('L')}${closed ? 'Z' : ''}`).join('');

/** What of a ghost is drawn in metres, and so only when it changes: the map's moves stretch it */
function inMetres(ghost: Ghost): { cls: string; d: string }[] {
    const { kind, pose, trail, tight } = ghost;
    const { steering, width, length } = kind;
    const paths: { cls: string; d: string }[] = [];
    if (steering) {
        const swept = (poses: Pose[], cls: string) => {
            const kept = outlined(poses, length);
            paths.push({ cls: `lanes-ghost-${cls}`, d: pathOf(kept.flatMap(p => bodies(p, steering, width)), true) });
            const tracks = kept.map(p => wheels(p, steering));
            // (the front wheels', and those of the last axle, which cut the corner)
            const last = tracks[0].length - 2;
            paths.push({ cls: 'lanes-ghost-wheels', d: pathOf([0, 1, last, last + 1].map(i => tracks.map(at => at[i])), false) });
        };
        if (ghost.turns) for (const side of ['left', 'right'] as const) swept(turnRound(pose, steering, side), 'turn');
        if (trail.length > 1) swept(trail, 'swept');
        if (tight.length) paths.push({ cls: 'lanes-ghost-tight', d: pathOf(tight, false) });
    }
    const { outlines, glass, details } = ghostLines(kind, pose, ghost.flipped);
    // (what is as large as a pitch is taken hold of by its edge, so the roads in it can still be clicked)
    paths.push({ cls: `lanes-ghost-body${kind.group === 'vehicles' || length < 15 ? '' : ' large'}`, d: pathOf(outlines, true) });
    if (glass.length) paths.push({ cls: 'lanes-ghost-glass', d: pathOf(glass, true) });
    if (details.length) paths.push({ cls: 'lanes-ghost-detail', d: pathOf(details, false) });
    return paths;
}

/**
 * The scale helper on the map: its ghosts over everything drawn, each dragged by its body, turned by a handle and (a
 * vehicle) driven by one at its front; and the tightest bend and the angles of the road selected, while its panel is open
 */
export function uiGhostsOnMap(context: iD.Context) {
    const ghosts = laneGhosts(context);
    let svg: SVGSVGElement | null = null;
    /** each ghost's group, and the ghost it was last drawn as */
    const groups = new Map<number, { node: SVGGElement; drawn: Ghost | null }>();
    let handles: SVGGElement;
    let road: SVGGElement;

    const make = (tag: string, cls: string, parent: Element, attributes: Record<string, string | number> = {}) => {
        const node = document.createElementNS(SVG, tag) as SVGElement;
        node.setAttribute('class', cls);
        for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, String(value));
        parent.appendChild(node);
        return node;
    };
    const project = (loc: Vec2) => context.projection(loc) as Vec2;
    const pixels = (ghost: Ghost) => context.projection.scale() / (EARTH_RADIUS_M * Math.cos(ghost.at[1] * Math.PI / 180));
    const placeAt = (event: { clientX: number; clientY: number }): Vec2 => {
        const box = svg!.getBoundingClientRect();
        return context.projection.invert([event.clientX - box.left, event.clientY - box.top]) as Vec2;
    };

    /** follows the pointer from a press until it is let go, telling a click from a drag */
    function hold(node: SVGElement, press: () => { move: (at: Vec2) => void; click?: () => void } | null) {
        node.addEventListener('pointerdown', down => {
            if (down.button !== 0) return;
            const held = press();
            if (!held) return;
            down.preventDefault();
            down.stopPropagation();
            (node as unknown as HTMLElement).focus({ preventScroll: true });
            let dragged = false;
            // (on the window: a handle is drawn again as it is dragged)
            const move = (event: PointerEvent) => {
                if (event.pointerId !== down.pointerId) return;
                dragged ||= isDrag([down.clientX, down.clientY], [event.clientX, event.clientY]);
                if (dragged) held.move(placeAt(event));
            };
            const up = (event: PointerEvent) => {
                if (event.pointerId !== down.pointerId) return;
                window.removeEventListener('pointermove', move);
                window.removeEventListener('pointerup', up);
                window.removeEventListener('pointercancel', up);
                if (!dragged) held.click?.();
            };
            window.addEventListener('pointermove', move);
            window.addEventListener('pointerup', up);
            window.addEventListener('pointercancel', up);
        });
        // (iD selects and lets go on clicks that reach the map)
        for (const type of ['click', 'dblclick']) node.addEventListener(type, event => event.stopPropagation());
    }

    const byKey = (node: SVGElement, press: (key: string) => boolean) => node.addEventListener('keydown', event => {
        if (!press(event.key)) return;
        event.preventDefault();
        event.stopPropagation();
    });
    const arrows: Record<string, Vec2> = { ArrowUp: [0, 1], ArrowDown: [0, -1], ArrowLeft: [-1, 0], ArrowRight: [1, 0] };
    const now = (id: number) => ghosts.all().find(ghost => ghost.id === id);

    function makeGhost(id: number): SVGGElement {
        const node = make('g', 'lanes-ghost', svg!, { tabindex: 0, role: 'button' }) as SVGGElement;
        make('title', '', node);
        make('g', 'lanes-ghost-metres', node);
        make('circle', 'lanes-ghost-ring', node, { r: SMALL });
        svg!.insertBefore(node, road);
        let grabbed: Vec2 | null = null;
        hold(node, () => {
            const ghost = now(id);
            if (!ghost) return null;
            ghosts.select(id);
            grabbed = null;
            return {
                move(at) {
                    const held = now(id);
                    if (!held) return;
                    const { toMetres, toLoc } = metricFrame(held.at);
                    grabbed ??= sub(held.pose.front, toMetres(at));
                    ghosts.moveTo(id, toLoc(add(toMetres(at), grabbed)));
                }
            };
        });
        byKey(node, key => {
            const ghost = now(id);
            if (!ghost) return false;
            if (key === 'Enter' || key === ' ') ghosts.select(id);
            else if (key === 'Delete' || key === 'Backspace') ghosts.remove(id);
            else if (key === 'Escape' && ghosts.selected()) ghosts.select(null);
            else if (arrows[key]) ghosts.moveTo(id, metricFrame(ghost.at).toLoc(add(ghost.pose.front, scale(arrows[key], NUDGE_M))));
            else return false;
            return true;
        });
        return node;
    }

    /** the handles are made once, for whichever ghost is selected */
    function makeHandles() {
        handles = make('g', 'lanes-ghost-handles', svg!) as SVGGElement;
        make('path', 'lanes-ghost-stem', handles);
        const turn = make('circle', 'lanes-ghost-turn', handles, { r: 7, tabindex: 0, role: 'slider', 'aria-label': t('_lanes.scale.turn_handle') });
        make('title', '', turn).textContent = t('_lanes.scale.turn_handle');
        const turnTo = (ghost: Ghost, heading: number) => ghosts.change(ghost.id, { pose: turned(ghost.kind, ghost.pose, heading) });
        hold(turn, () => ({
            move(at) {
                const ghost = ghosts.selected();
                if (!ghost) return;
                // (the handle is behind it)
                const from = sub(middleOf(ghost.kind, ghost.pose), metricFrame(ghost.at).toMetres(at));
                if (len(from)) turnTo(ghost, Math.atan2(from[1], from[0]));
            }
        }));
        byKey(turn, key => {
            const ghost = ghosts.selected();
            const by = { ArrowLeft: 1, ArrowUp: 1, ArrowRight: -1, ArrowDown: -1 }[key];
            if (ghost && by) turnTo(ghost, ghost.pose.heading + by * NUDGE);
            return !!ghost && !!by;
        });
        const drive = make('circle', 'lanes-ghost-drive', handles, { r: 8, tabindex: 0, role: 'button', 'aria-label': t('_lanes.scale.drive_handle') });
        make('title', '', drive).textContent = t('_lanes.scale.drive_handle');
        hold(drive, () => ({
            move(at) {
                const ghost = ghosts.selected();
                if (ghost) ghosts.steer(ghost.id, at);
            }
        }));
        byKey(drive, key => {
            const ghost = ghosts.selected();
            const turning = { ArrowUp: 0, ArrowLeft: 0.35, ArrowRight: -0.35, ArrowDown: Math.PI }[key];
            if (!ghost || turning === undefined) return false;
            const angle = ghost.pose.heading + turning;
            ghosts.steer(ghost.id, metricFrame(ghost.at).toLoc(add(ghost.pose.front, [2 * Math.cos(angle), 2 * Math.sin(angle)])));
            return true;
        });
        make('text', 'lanes-ghost-name', handles);
    }

    /** the handles and the name of the ghost selected, where it is on screen now */
    function drawHandles() {
        const ghost = ghosts.selected();
        handles.style.display = ghost ? '' : 'none';
        if (!ghost) return;
        const { kind, pose } = ghost;
        const { toLoc } = metricFrame(ghost.at);
        const k = pixels(ghost);
        const middle = project(toLoc(middleOf(kind, pose)));
        const ahead: Vec2 = [Math.cos(pose.heading), -Math.sin(pose.heading)];
        // (the trailer is behind too, so the handle that turns it stands clear of that)
        const [front, back] = kind.steering
            ? [project(toLoc(add(pose.front, [Math.cos(pose.heading) * kind.steering.overhang, Math.sin(pose.heading) * kind.steering.overhang]))), kind.length - kind.steering.body / 2]
            : [middle, kind.length / 2];
        const turn = add(middle, scale(ahead, -Math.min(Math.max(SMALL, back * k) + OFF, 260)));
        const drive = add(front, scale(ahead, OFF));
        const set = (selector: string, [x, y]: Vec2) => {
            const node = handles.querySelector(selector)!;
            node.setAttribute('cx', x.toFixed(1));
            node.setAttribute('cy', y.toFixed(1));
        };
        set('.lanes-ghost-turn', turn);
        set('.lanes-ghost-drive', drive);
        const degrees = Math.round(((90 - pose.heading * 180 / Math.PI) % 360 + 360) % 360);
        for (const [key, value] of Object.entries({ valuemin: 0, valuemax: 360, valuenow: degrees })) handles.querySelector('.lanes-ghost-turn')!.setAttribute(`aria-${key}`, String(value));
        (handles.querySelector('.lanes-ghost-drive') as SVGElement).style.display = kind.steering ? '' : 'none';
        const line = (from: Vec2, to: Vec2) => `M${from.map(v => v.toFixed(1)).join()}L${to.map(v => v.toFixed(1)).join()}`;
        handles.querySelector('.lanes-ghost-stem')!.setAttribute('d', line(middle, turn) + (kind.steering ? line(front, drive) : ''));
        const name = handles.querySelector('.lanes-ghost-name')!;
        name.setAttribute('x', middle[0].toFixed(1));
        name.setAttribute('y', (middle[1] - Math.min(Math.max(SMALL, Math.max(kind.width, Math.abs(ahead[1]) * kind.length) / 2 * k), 200) - 14).toFixed(1));
        name.textContent = ghostName(kind);
    }

    /** the tightest bend of the road selected and the angles at its junctions */
    function drawRoad() {
        road.replaceChildren();
        if (!scalePaneOpen(context) || utilIsDrawing(context.mode()?.id ?? '')) return;
        const ids = context.selectedIDs();
        const graph = context.graph();
        const write = (cls: string, [x, y]: Vec2, text: string) => {
            make('text', `lanes-ghost-angle ${cls}`, road, { x: x.toFixed(1), y: (y + 4).toFixed(1) }).textContent = text;
        };
        const bend = bendOf(graph, ids);
        if (bend) {
            const [x, y] = project(bend.at);
            make('circle', `lanes-ghost-bend ${bend.verdict ?? ''}`, road, { cx: x.toFixed(1), cy: y.toFixed(1), r: 9 });
            write(bend.verdict ?? '', [x, y - 20], shownRadius(bend.radius));
        }
        if (context.map().zoom() < ANGLES_ZOOM) return;
        for (const { at, label, degrees } of anglesOf(graph, ids)) {
            const from = project(at);
            const toward = sub(project(label), from);
            // (near the junction however far in the map is)
            write('', add(from, scale(unit(toward), Math.max(26, Math.min(70, len(toward))))), shownDegrees(degrees));
        }
    }

    function draw() {
        const map = context.container().select<HTMLElement>('.main-map').node();
        const wanted = map && (ghosts.all().length || ghosts.sent() === 'picking' || scalePaneOpen(context)) && !context.inIntro();
        if (!wanted) {
            svg?.remove();
            svg = null;
            groups.clear();
            return;
        }
        if (!svg || svg.parentNode !== map) {
            svg?.remove();
            groups.clear();
            svg = make('svg', 'lanes-ghost-overlay', map) as SVGSVGElement;
            road = make('g', 'lanes-ghost-road', svg) as SVGGElement;
            makeHandles();
            // while a place to drive to is picked, the next click is that, wherever on the map it is
            const cover = make('rect', 'lanes-ghost-cover', svg, { width: '100%', height: '100%' });
            let down: [number, number] | null = null;
            cover.addEventListener('pointerdown', event => {
                down = [event.clientX, event.clientY];
            });
            cover.addEventListener('click', event => {
                event.stopPropagation();
                if (!isDrag(down, [event.clientX, event.clientY])) ghosts.send(placeAt(event));
            });
        }
        svg.classList.toggle('picking', ghosts.sent() === 'picking');
        // a line being drawn goes through a ghost as if it weren't there
        svg.classList.toggle('away', !['browse', 'select'].includes(context.mode()?.id ?? ''));
        const gone = new Set(groups.keys());
        const selected = ghosts.selected()?.id;
        for (const ghost of ghosts.all()) {
            gone.delete(ghost.id);
            const group = groups.get(ghost.id) ?? { node: makeGhost(ghost.id), drawn: null };
            groups.set(ghost.id, group);
            const metres = group.node.querySelector('.lanes-ghost-metres')!;
            if (group.drawn !== ghost) {
                metres.replaceChildren();
                for (const { cls, d } of inMetres(ghost)) make('path', cls, metres, { d });
                group.node.querySelector('title')!.textContent = ghostName(ghost.kind);
                group.node.setAttribute('aria-label', ghostName(ghost.kind));
                group.drawn = ghost;
            }
            const k = pixels(ghost);
            const [x, y] = project(ghost.at);
            metres.setAttribute('transform', `translate(${x.toFixed(2)},${y.toFixed(2)}) scale(${k},${-k})`);
            const ring = group.node.querySelector<SVGElement>('.lanes-ghost-ring')!;
            const [cx, cy] = project(metricFrame(ghost.at).toLoc(middleOf(ghost.kind, ghost.pose)));
            ring.setAttribute('cx', cx.toFixed(1));
            ring.setAttribute('cy', cy.toFixed(1));
            ring.style.display = ghost.kind.length * k < SMALL ? '' : 'none';
            group.node.classList.toggle('selected', ghost.id === selected);
            group.node.setAttribute('aria-pressed', String(ghost.id === selected));
        }
        for (const id of gone) {
            groups.get(id)!.node.remove();
            groups.delete(id);
        }
        drawHandles();
        drawRoad();
    }

    ghosts.on(`change.${NAMESPACE}`, draw);
    context.map().on(`drawn.${NAMESPACE}`, draw).on(`move.${NAMESPACE}`, draw);
    context.history().on(`change.${NAMESPACE}`, draw);
    context.on(`enter.${NAMESPACE}`, () => {
        // (a feature picked on the map is what is worked on now)
        if (context.mode()?.id === 'select') ghosts.select(null);
        draw();
    });
    return draw;
}
