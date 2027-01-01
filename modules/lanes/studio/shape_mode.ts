import { t } from '../../core/localizer';
import type { Edge } from '../../actions/add_midpoint';
import { geoChooseEdge } from '../../geo';
import type { Vec2 } from '../../geo/vector';
import { modeBrowse } from '../../modes/browse';
import { modeSelect } from '../../modes/select';
import { svgIcon } from '../../svg/icon';
import type { EntityId, NodeId, WayId } from '../../osm';
import type { osmNode } from '../../osm/node';
import type { osmWay } from '../../osm/way';
import { svgEventDatum } from '../../svg/pick';
import { isDrag } from '../core/mode_routing';
import { guidedPoint } from './guides';
import { applying, applyWithClicks, type ApplyTool, type HoldingMode } from './apply';
import { isTyping } from './keys';
import { drawSketch, sketchOverlay, type Sketch } from './sketch';
import { laneStudio, type StudioMode, type StudioTool } from './studio';
import { studioTool } from './tools';

type Selection = d3.Selection<any>;

/*
 * The shape tools' place on the map (rework step 8c). A tool in use is a gesture: it is told of the pointer, says what
 * to draw over the map and makes its edit, as one undo step. An iD mode of its own holds it, so a click doesn't select
 * and iD keeps the selection's look; once the tool is done or let go of, the map is handed back as it was: to the
 * pick clicks were applying, else to the selection.
 */

/** Where the pointer is, and what it is on */
export interface Pointer {
    loc: Vec2;
    /** in the map's pixels */
    px: Vec2;
    /** the node under it, or the way there and the edge of it (null with Alt held: nothing is joined to) */
    node?: NodeId;
    edge?: Edge;
    way?: WayId;
    shift: boolean;
    alt: boolean;
    /** Ctrl, or Command */
    ctrl: boolean;
    event?: MouseEvent;
}

export interface Gesture {
    /** what the next click or drag does, for the footer and the sidebar */
    hint(): string;
    sketch(): Sketch[];
    move?(p: Pointer): void;
    click?(p: Pointer): void;
    /** the pointer went down: true to take the drag, which else moves the map (no click follows one taken) */
    grab?(p: Pointer): boolean;
    drag?(p: Pointer): void;
    drop?(p: Pointer): void;
    /** a key, by its name (`Enter`, `[`): whether it was used */
    key?(key: string): boolean;
    /** the wheel, by its direction: whether it was used, rather than zooming */
    wheel?(towards: 1 | -1): boolean;
    /** Esc: lets go of what was started, and says whether there was any */
    letGo?(): boolean;
    /** its choices, in the sidebar */
    fields?(body: Selection): void;
    /** it is drawing: a pointer on nothing settles on the snapping guides, from the points these are, last first */
    guided?(): Vec2[] | undefined;
    /** the road stretches it splits out take the value picked in the mode */
    usesPick?: boolean;
}

/** What a gesture is started with */
export interface GestureTools {
    context: iD.Context;
    /** what was selected */
    ids: EntityId[];
    /** the value picked in the mode, if any */
    pick(): ApplyTool | null;
    /** done: selects what it made (new features open iD's list of feature types), or hands the map back */
    done(ids?: EntityId[], newFeature?: boolean): void;
    /** the sketch, hint or choices changed: the sidebar's choices are drawn again */
    changed(): void;
}

export type StartGesture = (tools: GestureTools) => Gesture;

interface ShapeMode extends HoldingMode {
    tool: string;
    gesture: Gesture;
    panel?: StudioMode['panel'];
    enter(): void;
    exit(): void;
    escape(): void;
    selectedIDs(): EntityId[];
}

/** The shape tool in use, by its id, or null */
export function shaping(context: iD.Context): ShapeMode | null {
    const mode = context.mode() as unknown as ShapeMode | undefined;
    return mode?.id === 'lanes-shape' ? mode : null;
}

/** How near the pointer has to be to something to be on it, in pixels */
export const NEAR_PX = 12;

const nodeLoc = (context: iD.Context, id: NodeId) => (context.entity(id) as osmNode).loc as Vec2;

/** The pixels between two places as the map shows them now */
export function pixels(context: iD.Context, a: Vec2, b: Vec2): number {
    const [p, q] = [context.projection(a), context.projection(b)];
    return Math.hypot(p[0] - q[0], p[1] - q[1]);
}

/** The place on a way nearest the pointer: its edge, by the index of the node it ends at, and how far off in pixels */
export function onWay(context: iD.Context, way: osmWay, px: Vec2): { index: number; loc: Vec2; distance: number } | null {
    const found = way.nodes.length > 1 ? geoChooseEdge(context.graph().childNodes(way), px, context.projection) as any : null;
    return found && found.index !== undefined ? { index: found.index, loc: found.loc, distance: found.distance } : null;
}

/** The pointer of an event, with the node or way under it */
function pointerAt(context: iD.Context, event: MouseEvent): Pointer | null {
    const px = context.map().mouse(event) as Vec2 | null;
    if (!px) return null;
    const pointer: Pointer = {
        px, loc: context.projection.invert(px) as Vec2, event,
        shift: event.shiftKey, alt: event.altKey, ctrl: event.ctrlKey || event.metaKey
    };
    const datum = svgEventDatum(event);
    const entity = datum?.properties?.entity ?? datum;
    if (entity?.type === 'node' && context.hasEntity(entity.id)) return { ...pointer, node: entity.id, loc: nodeLoc(context, entity.id) };
    if (entity?.type !== 'way') return pointer;
    const way = context.hasEntity(entity.id) as osmWay | undefined;
    if (!way) return pointer;
    const at = onWay(context, way, px);
    // (inside an area, the pointer is on the way but on none of its edges)
    if (!at || at.distance > NEAR_PX) return { ...pointer, way: way.id };
    const edge: Edge = [way.nodes[at.index - 1], way.nodes[at.index]];
    const node = edge.find(id => pixels(context, nodeLoc(context, id), pointer.loc) < NEAR_PX / 2);
    return node ? { ...pointer, way: way.id, node, loc: nodeLoc(context, node) } : { ...pointer, way: way.id, edge, loc: at.loc };
}

/** Starts a shape tool, in place of the one in use; one that is in use is let go of */
export function useShapeTool(context: iD.Context, tool: string, start: StartGesture) {
    const now = shaping(context);
    if (now?.tool === tool) {
        now.escape();
        return;
    }
    const held = applying(context);
    context.enter(shapeMode(context, tool, start, held, context.selectedIDs() as EntityId[]) as any);
}

function shapeMode(context: iD.Context, tool: string, start: StartGesture, held: ApplyTool | null, ids: EntityId[]): ShapeMode {
    let svg: SVGSVGElement | null = null;
    let frame = 0;
    let body: Selection | null = null;
    let down: { at: [number, number]; taken: boolean } | null = null;
    const alive = () => ids.filter(id => context.hasEntity(id));
    const map = () => context.container().select<HTMLElement>('.main-map').node();

    const draw = () => {
        const parent = map();
        if (!parent) return;
        if (!svg) {
            svg = sketchOverlay(parent);
        }
        drawSketch(context, svg, [...mode.gesture.sketch(), ...guides.map((line): Sketch => ({ line, look: 'guide' }))]);
    };
    let guides: Vec2[][] = [];
    /** the pointer of an event, settled on the guides around it while something is drawn */
    const pointer = (event: MouseEvent) => {
        const p = pointerAt(context, event);
        const points = mode.gesture.guided?.();
        const settled = p && points && !p.alt && !p.node && !p.edge ? guidedPoint(context, p.loc, points) : null;
        guides = settled?.lines ?? [];
        return settled ? { ...p!, loc: settled.loc } : p;
    };
    const changed = () => {
        cancelAnimationFrame(frame);
        frame = requestAnimationFrame(() => {
            if (shaping(context) !== mode) return;
            draw();
            renderPanel();
            laneStudio(context).changed();
        });
    };
    /** gives the map back to what had it */
    let over = false;
    const handBack = () => {
        over = true;
        if (mode.held) applyWithClicks(context, mode.held);
        else if (alive().length) context.enter(modeSelect(context, alive()));
        else context.enter(modeBrowse(context) as any);
    };

    let hinted = '';
    /** a choice was made: they are drawn again, as others may follow from it */
    let chosen = false;
    function renderPanel(again = false) {
        if (!body) return;
        const hint = mode.gesture.hint();
        if (!again && !chosen && hint === hinted) return;
        hinted = hint;
        body.select('.routing-hint').text(hint);
        // the choices follow the keys and the wheel; one being typed in is left alone, unless it was just made
        const fields = body.select('.lanes-shape-fields');
        const node = fields.node() as HTMLElement | null;
        const focused = node?.contains(document.activeElement) ? document.activeElement as HTMLElement : null;
        if (focused instanceof HTMLInputElement && focused.type === 'text' && !chosen) return;
        chosen = false;
        // (the keyboard stays where it was: in the same input, or on the same button of a field)
        const parts = focused?.closest('.form-field')?.className.match(/form-field-lane-\S+/)?.[0];
        const nth = parts ? [...node!.querySelectorAll(`.${parts} button`)].indexOf(focused!) : -1;
        fields.selectAll('*').remove();
        mode.gesture.fields?.(fields);
        if (focused?.id) node!.querySelector<HTMLElement>(`#${CSS.escape(focused.id)}`)?.focus({ preventScroll: true });
        else if (nth >= 0) node!.querySelectorAll<HTMLElement>(`.${parts} button`)[nth]?.focus({ preventScroll: true });
    }

    const mode: ShapeMode = {
        id: 'lanes-shape',
        tool,
        held,
        gesture: null!,
        hold(pick) {
            if (over || !mode.gesture.usesPick) return false;
            mode.held = pick;
            changed();
            return true;
        },
        selectedIDs: alive,
        enter() {
            context.container().classed('lanes-shaping', true);
            context.map().dblclickZoomEnable(false);
            const node = map();
            if (!node) return;
            node.addEventListener('pointerdown', onDown, true);
            node.addEventListener('click', onClick, true);
            node.addEventListener('contextmenu', onMenu, true);
            node.addEventListener('wheel', onWheel, { capture: true, passive: false });
            window.addEventListener('pointermove', onMove, true);
            window.addEventListener('pointerup', onUp, true);
            document.addEventListener('keydown', onKey, true);
            context.map().on('move.lanes-shape', draw).on('drawn.lanes-shape', draw);
            context.history().on('change.lanes-shape', changed);
            changed();
        },
        exit() {
            cancelAnimationFrame(frame);
            context.container().classed('lanes-shaping', false);
            const node = map();
            node?.removeEventListener('pointerdown', onDown, true);
            node?.removeEventListener('click', onClick, true);
            node?.removeEventListener('contextmenu', onMenu, true);
            node?.removeEventListener('wheel', onWheel, { capture: true });
            window.removeEventListener('pointermove', onMove, true);
            window.removeEventListener('pointerup', onUp, true);
            document.removeEventListener('keydown', onKey, true);
            context.map().on('move.lanes-shape', null).on('drawn.lanes-shape', null);
            context.history().on('change.lanes-shape', null);
            // (iD's own double click zooms again once the one that ended a line is over)
            setTimeout(() => context.map().dblclickZoomEnable(true), 500);
            svg?.remove();
            svg = null;
        },
        escape() {
            if (mode.gesture.letGo?.()) changed();
            else handBack();
        }
    };

    function onDown(event: PointerEvent) {
        // (what is typed in the sidebar is done with: it is set before the press, and the keys are the tool's again)
        const typing = document.activeElement as HTMLElement | null;
        if (typing && (body?.node() as HTMLElement | null)?.contains(typing)) typing.blur();
        if (event.button !== 0) return;
        const p = pointer(event);
        down = { at: [event.clientX, event.clientY], taken: !!p && !!mode.gesture.grab?.(p) };
        if (!down.taken) return;
        event.preventDefault();
        event.stopPropagation();
        changed();
    }
    function onMove(event: PointerEvent) {
        const taken = !!down?.taken;
        // (while the map is dragged, and off it, the sketch stays as it was)
        if (!taken && (event.buttons || !map()?.contains(event.target as Node))) return;
        const p = pointer(event);
        if (!p) return;
        if (taken) {
            event.stopPropagation();
            mode.gesture.drag?.(p);
        } else {
            mode.gesture.move?.(p);
        }
        changed();
    }
    function onUp(event: PointerEvent) {
        if (!down?.taken) return;
        down = null;
        swallow = true;
        // (a click that follows comes at once; none follows a drag that ends off the map)
        setTimeout(() => {
            swallow = false;
        }, 0);
        const p = pointer(event);
        if (p) mode.gesture.drop?.(p);
        changed();
    }
    let swallow = false;
    function onClick(event: MouseEvent) {
        event.stopPropagation();
        event.preventDefault();
        const from = down?.at ?? null;
        down = null;
        if (swallow || isDrag(from, [event.clientX, event.clientY])) return;
        const p = pointer(event);
        if (p) mode.gesture.click?.(p);
        changed();
    }
    // (Ctrl and a click is a right click on a Mac)
    function onMenu(event: MouseEvent) {
        event.stopPropagation();
        event.preventDefault();
        if (event.ctrlKey && event.button === 0) onClick(event);
    }
    function onWheel(event: WheelEvent) {
        if (!event.deltaY || event.ctrlKey || !mode.gesture.wheel?.(event.deltaY < 0 ? 1 : -1)) return;
        event.preventDefault();
        event.stopPropagation();
        changed();
    }
    function onKey(event: KeyboardEvent) {
        if (isTyping(event) || event.ctrlKey || event.metaKey || !mode.gesture.key?.(event.key)) return;
        event.preventDefault();
        event.stopImmediatePropagation();
        changed();
    }

    mode.gesture = start({
        context, ids,
        pick: () => mode.held ?? null,
        changed() {
            chosen = true;
            changed();
        },
        done(made, newFeature = false) {
            if (mode.held || !made?.length) handBack();
            else context.enter((modeSelect(context, made) as any).newFeature(newFeature));
        }
    });
    // its hint and choices in the sidebar, but in a mode with a pick on, whose own panel stays
    if (!held) {
        mode.panel = {
            render(selection) {
                const header = selection.append('div').attr('class', 'header fillL');
                header.append('button')
                    .attr('class', 'close')
                    .attr('title', t('_lanes.shape.close'))
                    .on('click', handBack)
                    .call(svgIcon('#iD-icon-close', ''));
                header.append('h2').text(t(`_lanes.studio.tools.${tool}`));
                body = selection.append('div').attr('class', 'body').append('div').attr('class', 'lanes-routing-sidebar lanes-mode-panel');
                body.append('p').attr('class', 'routing-hint').attr('role', 'status');
                body.append('div').attr('class', 'lanes-shape-fields');
                renderPanel(true);
            },
            remove() {
                body = null;
            }
        };
    }
    return mode;
}

/**
 * A tool with more than one way of working (one at a time, or a row), chosen first in its sidebar: each is a gesture of
 * its own, and the one in use is let go of when another is chosen
 */
export function eitherGesture<K extends string>(tools: GestureTools, now: () => K, starts: Record<K, StartGesture>, choice: (body: Selection) => void): Gesture {
    let kind = now();
    let gesture = starts[kind](tools);
    const current = () => {
        if (kind !== now()) {
            gesture.letGo?.();
            kind = now();
            gesture = starts[kind](tools);
        }
        return gesture;
    };
    return {
        hint: () => current().hint(),
        sketch: () => current().sketch(),
        move: p => current().move?.(p),
        click: p => current().click?.(p),
        grab: p => !!current().grab?.(p),
        drag: p => current().drag?.(p),
        drop: p => current().drop?.(p),
        key: key => !!current().key?.(key),
        wheel: towards => !!current().wheel?.(towards),
        letGo: () => !!current().letGo?.(),
        guided: () => current().guided?.(),
        fields(body) {
            choice(body);
            current().fields?.(body);
        }
    };
}

/** A shape tool, for the rows and drop-downs; `needs` says why it can't start on the selection */
export function shapeTool(context: iD.Context, id: string, start: StartGesture, rest: Partial<StudioTool> & { needs?: () => string | null } = {}): StudioTool {
    const { needs, ...more } = rest;
    return studioTool(id, {
        active: () => shaping(context)?.tool === id,
        disabled: () => (!context.editable() ? t('_lanes.studio.zoom_in') : shaping(context)?.tool === id ? null : needs?.() ?? null),
        run: () => useShapeTool(context, id, start),
        ...more
    });
}
