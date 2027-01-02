import { t } from '../../core/localizer';
import { actionAddMidpoint } from '../../actions/add_midpoint';
import { actionDeleteNode } from '../../actions/delete_node';
import { actionMoveNode } from '../../actions/move_node';
import { actionScale } from '../../actions/scale';
import { geoExtent } from '../../geo';
import type { Vec2 } from '../../geo/vector';
import { osmNode } from '../../osm/node';
import type { osmWay } from '../../osm/way';
import type { NodeId, WayId } from '../../osm';
import { utilGetAllNodes } from '../../util';
import { actionCreateJunctions } from '../actions/create_junctions';
import { actionExtrudeSide, dragDistance, partPressed, type ExtrudeKind, type Side } from '../actions/extrude_side';
import { actionFilletCorner, type Corner } from '../actions/fillet_corner';
import { actionSplitAt, actionSplitStretch } from '../actions/split_at';
import { actionTerrace, firstNumber, terraceCuts, terraceProblem, TERRACE_MAX, TERRACE_MIN, type TerraceOptions } from '../actions/terrace';
import { len, metricFrame, sub, unit } from '../geometry/frame';
import { isCorner } from '../geometry/shapes';
import { offsetFromWay } from '../geometry/way_offset';
import { applyTarget, flash, type ApplyTarget } from './apply';
import { NEAR_PX, onWay, pixels, type Gesture, type GestureTools, type Pointer } from './shape_mode';
import type { Sketch } from './sketch';
import { applyButton, checkChoice, numberChoice } from './shape_fields';
import { shownLength } from './shapes_draw';
import { spaceCount, spaceFields, spaceTagsIn, spaceWidth } from './spaces';

/*
 * The shared editing tools (rework step 8c): Improve way, Fillet corner, Extrude, Split here, Terrace, Create junction
 * and Scale. Each edit is one undo step, and what is edited keeps its ids.
 */

const hint = (key: string, replacements: Record<string, string | number> = {}) => t(`_lanes.shape.hint.${key}`, replacements);

/** the ways within a few pixels of the pointer, those selected first */
function waysNear(context: iD.Context, p: Pointer, ids: string[]): osmWay[] {
    const pad = NEAR_PX * 1.5;
    const corners = [[-pad, -pad], [pad, pad]].map(([x, y]) => context.projection.invert([p.px[0] + x, p.px[1] + y]) as Vec2);
    const box = geoExtent(corners[0], corners[0]).extend(geoExtent(corners[1], corners[1]));
    const near = context.history().intersects(box).filter((e): e is osmWay => e.type === 'way' && e.nodes.length > 1);
    return [...near.filter(way => ids.includes(way.id)), ...near.filter(way => !ids.includes(way.id))];
}

/** Improve way: a click moves the way's nearest node to the pointer; Ctrl adds one, Ctrl and Alt take one away; Shift keeps the node */
export function improveGesture({ context, ids }: GestureTools): Gesture {
    const wayID = ids[0] as WayId;
    const way = () => context.graph().hasEntity(wayID) as osmWay | undefined;
    let at: Pointer | null = null;
    let kept: NodeId | null = null;

    const nearest = (p: Pointer): NodeId | null => {
        if (p.shift && kept && way()?.nodes.includes(kept)) return kept;
        let best = Infinity;
        for (const node of way() ? context.graph().childNodes(way()!) : []) {
            const d = pixels(context, node.loc as Vec2, p.loc);
            if (d < best) [best, kept] = [d, node.id];
        }
        return kept;
    };
    /** the pointer's own place: what it is over is what is being improved, so it joins nothing */
    const place = (p: Pointer) => context.projection.invert(p.px) as Vec2;
    return {
        hint: () => hint('improve'),
        sketch(): Sketch[] {
            const now = way();
            if (!now || !at) return [];
            const loc = place(at);
            const node = at.ctrl && !at.alt ? null : nearest(at);
            if (at.ctrl && at.alt) return node ? [{ dot: (context.entity(node) as osmNode).loc as Vec2, look: 'target' }] : [];
            // the way's sides as they would run to the pointer
            const nodes = context.graph().childNodes(now);
            if (!node) {
                const edge = onWay(context, now, at.px);
                return edge ? [{ line: [nodes[edge.index - 1].loc as Vec2, loc, nodes[edge.index].loc as Vec2] }, { dot: loc, look: 'target' }] : [];
            }
            const i = now.nodes.indexOf(node);
            const last = now.nodes.length - 1;
            const sides = [i > 0 ? i - 1 : now.isClosed() ? last - 1 : null, i < last ? i + 1 : null].filter((k): k is number => k !== null);
            return [
                ...sides.map((k): Sketch => ({ line: [nodes[k].loc as Vec2, loc] })),
                { dot: nodes[i].loc as Vec2, look: 'target' }, { dot: loc }
            ];
        },
        move(p) {
            at = p;
        },
        click(p) {
            const now = way();
            if (!now) return;
            if (p.ctrl && !p.alt) {
                const edge = onWay(context, now, p.px);
                if (edge) context.perform(actionAddMidpoint({ loc: place(p), edge: [now.nodes[edge.index - 1], now.nodes[edge.index]] }, new osmNode({})), t('_lanes.annotation.improve_way'));
                return;
            }
            const id = nearest(p);
            if (!id) return;
            if (p.ctrl) {
                const node = context.entity(id) as osmNode;
                const few = new Set(now.nodes).size <= (now.isClosed() ? 3 : 2);
                if (few || node.hasInterestingTags() || context.graph().parentWays(node).length > 1) flash(context, t('_lanes.shape.keep_node'));
                else context.perform(actionDeleteNode(id), t('_lanes.annotation.improve_way'));
                return;
            }
            context.perform(actionMoveNode(id, place(p)), t('_lanes.annotation.improve_way'));
        }
    };
}

/** Fillet corner: a corner dragged inward becomes an arc touching both its sides */
export function filletGesture({ context, ids }: GestureTools): Gesture {
    let over: NodeId | null = null;
    let corner: Corner | null = null;
    let depth = 0;

    /** the nodes either side of a node, on every way through it */
    const neighbours = (id: NodeId): NodeId[] => {
        const found = new Set<NodeId>();
        for (const way of context.graph().parentWays(context.entity(id) as osmNode)) {
            way.nodes.forEach((node, i) => {
                if (node !== id) return;
                for (const beside of [way.nodes[i - 1], way.nodes[i + 1]]) if (beside && beside !== id) found.add(beside);
            });
        }
        return [...found];
    };
    const loc = (id: NodeId) => (context.entity(id) as osmNode).loc as Vec2;
    const find = (p: Pointer): NodeId | null => {
        let best = NEAR_PX * 1.5;
        let found: NodeId | null = null;
        for (const way of waysNear(context, p, ids)) {
            for (const node of context.graph().childNodes(way)) {
                const d = Math.hypot(...(sub(context.projection(node.loc) as Vec2, p.px)));
                if (d >= best) continue;
                const around = neighbours(node.id);
                if (!around.some((a, i) => around.slice(i + 1).some(b => {
                    const frame = metricFrame(node.loc as Vec2);
                    return isCorner(frame.toMetres(loc(a)), [0, 0], frame.toMetres(loc(b)));
                }))) continue;
                [best, found] = [d, node.id];
            }
        }
        return found;
    };
    /** the two sides the pointer is between: at a junction, the corner dragged alone is rounded */
    const between = (id: NodeId, to: Vec2): Corner | null => {
        const frame = metricFrame(loc(id));
        const angle = (p: Vec2) => Math.atan2(p[1], p[0]);
        const at = angle(frame.toMetres(to));
        const sides = neighbours(id).map(n => ({ n, turn: (angle(frame.toMetres(loc(n))) - at + 4 * Math.PI) % (2 * Math.PI) })).sort((a, b) => a.turn - b.turn);
        if (sides.length < 2) return null;
        const [left, right] = [sides[0], sides[sides.length - 1]];
        // (more than half a turn between them: the pointer is outside the corner)
        return left.turn + 2 * Math.PI - right.turn < Math.PI * 0.99 ? { node: id, from: right.n, to: left.n } : null;
    };
    const made = () => (corner && depth > 0 ? actionFilletCorner(context.graph(), corner, depth) : null);
    return {
        hint: () => hint('fillet'),
        sketch(): Sketch[] {
            const fillet = made();
            if (fillet && corner) {
                return [
                    { line: [loc(corner.from), loc(corner.node), loc(corner.to)], look: 'guide' }, { line: fillet.arc },
                    { label: t('_lanes.shape.radius', { length: shownLength(fillet.radius) }), at: fillet.arc[(fillet.arc.length - 1) / 2] }
                ];
            }
            return over && context.hasEntity(over) ? [{ dot: loc(over), look: 'target' }] : [];
        },
        move(p) {
            over = find(p);
        },
        grab(p) {
            over = find(p);
            corner = null;
            depth = 0;
            return !!over;
        },
        drag(p) {
            if (!over) return;
            const to = context.projection.invert(p.px) as Vec2;
            corner = between(over, to);
            if (!corner) return;
            const frame = metricFrame(loc(over));
            const [u, v] = [corner.from, corner.to].map(id => unit(frame.toMetres(loc(id))));
            const inward = unit([u[0] + v[0], u[1] + v[1]]);
            const d = frame.toMetres(to);
            depth = Math.max(0, d[0] * inward[0] + d[1] * inward[1]);
        },
        drop() {
            const fillet = made();
            if (fillet && fillet.radius >= 0.3) context.perform(fillet.action, t('_lanes.annotation.fillet'));
            over = null;
            corner = null;
            depth = 0;
        }
    };
}

/** Extrude: a side dragged out into an L or in as a notch; Ctrl moves the side, Alt makes a new way of it */
export function extrudeGesture({ context, ids, done }: GestureTools): Gesture {
    let over: Side | null = null;
    let from: Vec2 | null = null;
    let distance = 0;
    let kind: ExtrudeKind = 'extrude';

    const find = (p: Pointer): Side | null => {
        let best = NEAR_PX;
        let side: Side | null = null;
        for (const way of waysNear(context, p, ids)) {
            const at = onWay(context, way, p.px);
            // (a selected way's side goes before another's just beside it)
            if (!at || at.distance >= best) continue;
            const [a, b] = [way.nodes[at.index - 1], way.nodes[at.index]].map(id => context.projection((context.entity(id) as osmNode).loc) as Vec2);
            const t0 = len(sub(context.projection(at.loc) as Vec2, a)) / Math.max(1, len(sub(b, a)));
            best = at.distance - 2;
            side = { way: way.id, index: at.index, part: partPressed(t0) };
        }
        return side;
    };
    const made = () => (over && Math.abs(distance) >= 0.1 && context.hasEntity(over.way) ? actionExtrudeSide(context.graph(), over, distance, kind) : null);
    return {
        hint: () => hint('extrude'),
        sketch(): Sketch[] {
            const drawn = made();
            if (drawn) return [{ line: drawn.outline, closed: true, look: 'fill' }, { label: shownLength(Math.abs(distance)), at: drawn.outline[2] }];
            // the part of the side a press takes
            const outline = over && context.hasEntity(over.way) ? actionExtrudeSide(context.graph(), over, 0, 'extrude')?.outline : null;
            return outline ? [{ line: [outline[0], outline[3]] }] : [];
        },
        move(p) {
            over = find(p);
        },
        grab(p) {
            over = find(p);
            from = context.projection.invert(p.px) as Vec2;
            distance = 0;
            return !!over;
        },
        drag(p) {
            if (!over || !from) return;
            kind = p.ctrl ? 'move' : p.alt ? 'new' : 'extrude';
            distance = dragDistance(context.graph(), over, from, context.projection.invert(p.px) as Vec2);
        },
        drop() {
            const drawn = made();
            distance = 0;
            over = null;
            from = null;
            if (!drawn) return;
            context.perform(drawn.action, t('_lanes.annotation.extrude'));
            if (drawn.wayID) done([drawn.wayID], true);
        }
    };
}

/** Split here: a stretch dragged along a road is split out, and takes the value picked in the mode; a click splits the road once */
export function splitGesture({ context, pick, done }: GestureTools): Gesture {
    let target: ApplyTarget | null = null;
    let over: { way: osmWay; loc: Vec2 } | null = null;
    let from: Vec2 | null = null;
    let to: Vec2 | null = null;

    const on = (way: osmWay, p: Pointer): Vec2 => onWay(context, way, p.px)?.loc ?? p.loc;
    const stretch = (): Vec2[] => {
        const way = target && context.hasEntity(target.way.id) as osmWay | undefined;
        if (!way || !from || !to) return [];
        const graph = context.graph();
        const along = (loc: Vec2) => offsetFromWay(way, graph, loc).along;
        const [a, b] = along(from) <= along(to) ? [from, to] : [to, from];
        const [s, e] = [along(a), along(b)];
        const inside = graph.childNodes(way).map(node => node.loc as Vec2).filter(loc => along(loc) > s && along(loc) < e);
        return [a, ...inside, b];
    };
    return {
        usesPick: true,
        hint: () => hint(pick() ? 'split_value' : 'split'),
        sketch(): Sketch[] {
            const line = stretch();
            if (line.length > 1) {
                const frame = metricFrame(line[0]);
                const points = line.map(frame.toMetres);
                const length = points.slice(1).reduce((sum, p, i) => sum + len(sub(p, points[i])), 0);
                return [{ line }, { dot: line[0], look: 'target' }, { dot: line[line.length - 1], look: 'target' }, { label: shownLength(length), at: to! }];
            }
            return over ? [{ dot: over.loc, look: 'target' }] : [];
        },
        move(p) {
            const found = p.event && applyTarget(context, p.event);
            over = found ? { way: found.way, loc: on(found.way, p) } : null;
        },
        grab(p) {
            target = p.event ? applyTarget(context, p.event) : null;
            from = target && on(target.way, p);
            to = null;
            return !!target;
        },
        drag(p) {
            if (!target || !from) return;
            const at = on(target.way, p);
            to = pixels(context, from, at) > 5 ? at : null;
        },
        drop() {
            if (!target || !from) return;
            const { way } = target;
            const graph = context.graph();
            const [start, end, clicked] = [from, to, target];
            target = null;
            from = null;
            to = null;
            if (!end) {
                const split = actionSplitAt(graph, way.id, start);
                if (split) context.perform(split.action, t('operations.split.annotation.line', { n: 1 }));
                else flash(context, t('_lanes.studio.at_the_end'));
                return;
            }
            const split = actionSplitStretch(graph, way.id, start, end);
            if (!split) {
                flash(context, t('_lanes.shape.too_short'));
                return;
            }
            const value = pick();
            if (!value) {
                context.perform(split.action, t('_lanes.annotation.split_stretch'));
                done([split.stretchID]);
                return;
            }
            // the value goes on the stretch, as if it were clicked, in the same step as the split
            const after = split.action(graph);
            const applied = value.apply({ ...clicked, way: after.entity(split.stretchID) as osmWay, graph: after });
            if (!applied || 'refused' in applied) flash(context, applied?.refused ?? t('_lanes.shape.has_it'));
            else context.perform(g => applied.action(split.action(g)), applied.annotation);
        }
    };
}

/** the strips and numbering last asked for, for the next house */
let terraceStep = 2;

/** Terrace: cuts a four-cornered building into strips, numbered if asked */
export function terraceGesture({ context, ids, done, changed }: GestureTools): Gesture {
    const wayID = ids[0] as WayId;
    const way = () => context.graph().hasEntity(wayID) as osmWay | undefined;
    const cuttable = () => !!way() && !terraceProblem(context.graph(), way());
    const park = way()?.tags.amenity === 'parking';
    /** about a house's width (or a parking space's) each to start with */
    const guess = () => {
        const wall = way() && cuttable() ? terraceCuts(context.graph(), way()!, 2) : [];
        if (!wall.length) return TERRACE_MIN;
        const outline = context.graph().childNodes(way()!).map(node => metricFrame(wall[0][0]).toMetres(node.loc as Vec2));
        const around = outline.slice(1).reduce((sum, p, i) => sum + len(sub(p, outline[i])), 0);
        const depth = len(metricFrame(wall[0][0]).toMetres(wall[0][1]));
        return Math.min(TERRACE_MAX, Math.max(TERRACE_MIN, Math.round((around / 2 - depth) / (park ? spaceWidth(context) : 5.5))));
    };
    /** the count is still the guess: a wider kind of space makes it another */
    let guessed = true;
    const options: TerraceOptions = { count: guess(), first: park ? undefined : firstNumber(way()?.tags ?? {}), step: terraceStep };
    const setCount = (n: number) => {
        guessed = false;
        options.count = Math.min(TERRACE_MAX, Math.max(TERRACE_MIN, n));
        changed();
    };
    const finish = () => {
        const cut = cuttable() ? actionTerrace(context.graph(), wayID, { ...options, space: i => spaceTagsIn(context, i) }) : null;
        if (!cut) return;
        terraceStep = options.step ?? terraceStep;
        context.perform(cut.action, t('_lanes.annotation.terrace', { n: options.count }));
        if (park) spaceCount.take(context.graph(), options.count, graph => !!graph.hasEntity(cut.ids[0]));
        done(cut.ids);
    };
    const label = (id: string) => t(`_lanes.shape.terrace.${id}`);
    return {
        hint: () => hint(park ? 'terrace_spaces' : 'terrace', { n: options.count }),
        sketch(): Sketch[] {
            if (!cuttable()) return [];
            const cuts = terraceCuts(context.graph(), way()!, options.count);
            const outline = context.graph().childNodes(way()!).map(node => node.loc as Vec2);
            const { count, first, step = 1, reversed } = options;
            // a number at each strip, between the cuts either side of it
            const middle = (a: [Vec2, Vec2]): Vec2 => [(a[0][0] + a[1][0]) / 2, (a[0][1] + a[1][1]) / 2];
            const mids = cuts.map(middle);
            const gap: Vec2 = mids.length > 1 ? sub(mids[1], mids[0]) : [0, 0];
            const number = (i: number) => (park ? spaceCount.at(context.graph(), i) : first === undefined ? undefined : String(first + step * i));
            const labels = !number(0) || mids.length < 2 ? [] : Array.from({ length: count }, (_, i): Sketch => ({
                label: number(reversed ? count - 1 - i : i) ?? '',
                at: [mids[0][0] + gap[0] * (i - 0.5), mids[0][1] + gap[1] * (i - 0.5)]
            }));
            return [{ line: outline }, ...cuts.map((line): Sketch => ({ line })), ...labels];
        },
        key(key) {
            if (key === 'Enter') finish();
            else if (key === '[' || key === ']') setCount(options.count + (key === ']' ? 1 : -1));
            else return false;
            return true;
        },
        wheel(towards) {
            setCount(options.count + towards);
            return true;
        },
        fields(body) {
            numberChoice(context, body, 'terrace-count', label('count'), options.count, n => setCount(Math.round(n ?? TERRACE_MIN)));
            if (!park) {
                numberChoice(context, body, 'terrace-first', label('first'), options.first, n => {
                    options.first = n && Math.round(n);
                    changed();
                });
                numberChoice(context, body, 'terrace-step', label('step'), options.step, n => {
                    options.step = Math.round(n ?? 1);
                    changed();
                });
            } else {
                spaceFields(context, body, () => {
                    if (guessed) options.count = guess();
                    changed();
                });
            }
            checkChoice(body, label('reversed'), !!options.reversed, on => {
                options.reversed = on;
                changed();
            });
            applyButton(body, label('apply'), finish);
        }
    };
}

/** Why the selection can't be cut into strips, in words, or null */
export function terraceNeeds(context: iD.Context): string | null {
    const ids = context.selectedIDs();
    const way = ids.length === 1 ? context.hasEntity(ids[0] as WayId) as osmWay | undefined : undefined;
    return terraceProblem(context.graph(), way?.type === 'way' ? way : undefined) ? t('_lanes.shape.needs_four_corners') : null;
}

/** Scale: the selection grows and shrinks about its centre as the pointer moves; Shift steps by 5% */
export function scaleGesture({ context, ids, done }: GestureTools): Gesture {
    const nodes = utilGetAllNodes(ids, context.graph()) as osmNode[];
    const extent = nodes.reduce((e, node) => e.extend(geoExtent(node.loc as Vec2, node.loc as Vec2)), geoExtent());
    const centre = extent.center() as Vec2;
    let start: number | null = null;
    let factor = 1;
    const away = (p: Pointer) => Math.max(8, len(sub(p.px, context.projection(centre) as Vec2)));
    const scaled = (loc: Vec2): Vec2 => [centre[0] + (loc[0] - centre[0]) * factor, centre[1] + (loc[1] - centre[1]) * factor];
    return {
        hint: () => hint('scale'),
        sketch(): Sketch[] {
            const ways = ids.flatMap(id => {
                const entity = context.hasEntity(id);
                return entity?.type === 'way' ? [entity as osmWay] : entity?.type === 'relation'
                    ? entity.members.map(m => context.hasEntity(m.id)).filter((e): e is osmWay => e?.type === 'way') : [];
            });
            return [
                ...ways.map((way): Sketch => ({ line: context.graph().childNodes(way).map(node => scaled(node.loc as Vec2)) })),
                { dot: centre }, { label: `${Math.round(factor * 100)}%`, at: scaled([centre[0], extent[1][1]]) }
            ];
        },
        move(p) {
            start ??= away(p);
            const ratio = away(p) / start;
            factor = Math.min(20, Math.max(0.05, p.shift ? Math.round(ratio * 20) / 20 : ratio));
        },
        click(p) {
            this.move!(p);
            if (Math.abs(factor - 1) > 0.001) {
                context.perform(actionScale(ids, context.projection(centre) as Vec2, factor, context.projection), t('_lanes.annotation.scale'));
            }
            done(ids);
        }
    };
}

/** Whether there is more than one node selected to scale, in words where not */
export function scaleNeeds(context: iD.Context): string | null {
    const ids = context.selectedIDs();
    if (!ids.length) return t('_lanes.studio.select_feature');
    return utilGetAllNodes(ids, context.graph()).length > 1 && !ids.some(id => context.hasHiddenConnections(id)) ? null : t('_lanes.studio.does_not_fit');
}

/** Create junction: shared nodes where the selected ways cross without one */
export function createJunctions(context: iD.Context) {
    const made = actionCreateJunctions(context.graph(), context.selectedIDs().filter(id => id.startsWith('w')) as WayId[]);
    if (made) context.perform(made.action, t('_lanes.annotation.create_junction', { n: made.count }));
}

/** Why there is no junction to make of the selection, in words, or null */
export function junctionNeeds(context: iD.Context): string | null {
    const ways = context.selectedIDs().filter(id => id.startsWith('w')) as WayId[];
    if (ways.length < 2) return t('_lanes.shape.needs_two_ways');
    return actionCreateJunctions(context.graph(), ways) ? null : t('_lanes.shape.no_crossing');
}
