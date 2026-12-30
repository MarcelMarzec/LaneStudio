import { behaviorHover } from '../../behavior/hover';
import { t } from '../../core/localizer';
import { modeBrowse } from '../../modes/browse';
import { modeSelect } from '../../modes/select';
import type { coreGraph } from '../../core/graph';
import type { osmWay } from '../../osm/way';
import { svgEventDatum } from '../../svg/pick';
import { isDrag } from '../core/mode_routing';
import { isLaneRoad } from '../core/roads';
import { laneRouting } from '../core/lane_routing';
import { laneEngineCanvasStats, laneEnginePick } from '../engine/canvas';
import { offsetFromWay } from '../geometry/way_offset';
import { laneRefOf, type LaneRef } from '../model';

/*
 * Applying a pick to roads with clicks: what Speed, Limits, Access, Roadside, Paint and the markings and signs share. A
 * mode of iD's own kind, so a click applies the pick rather than selecting; letting go of the pick goes back to
 * selecting.
 */

type Action = (graph: coreGraph) => coreGraph;

/** The road clicked, and where on it */
export interface ApplyTarget {
    way: osmWay;
    /** the lane clicked, where one is drawn there */
    lane: LaneRef | null;
    /** Shift was held: the lane alone, for tools that can */
    laneOnly: boolean;
    /** the side of the way clicked, looking along it */
    side: 'left' | 'right';
    loc: [number, number];
    graph: coreGraph;
}

/** What a pick does to the road clicked: an edit, or why there is none (said to the user) */
export type Applied =
    /** `select`: the feature to select once it is done, which lets go of the pick; `say`: what it did, said to the user; `done`: called after it */
    | { action: Action; annotation: string; select?: (graph: coreGraph) => string | undefined; say?: string; done?: (graph: coreGraph) => void }
    | { refused: string } | null;

export interface ApplyTool {
    /** which pick it is, for the tests and the cursor */
    id: string;
    apply: (target: ApplyTarget) => Applied;
}

/** The road under the pointer and where on it, or null off the roads */
export function applyTarget(context: iD.Context, event: MouseEvent): ApplyTarget | null {
    const point = context.map().mouse(event) as [number, number] | null;
    if (!point) return null;
    // the lane drawn there, whatever is on top of it; over a road's own line where its lanes are not drawn, its nearest
    const datum = svgEventDatum(event);
    const entity = (datum?.properties?.entity ?? datum) as Partial<osmWay> | undefined;
    const road = entity?.type === 'way' && isLaneRoad(entity as osmWay) ? entity.id as string : null;
    const lanes = laneRouting(context);
    // (the lane the new engine draws there, while its map is on: the lanes layer can have it elsewhere)
    const drawn = laneEngineCanvasStats().layer === 'lanes' ? laneEnginePick(point[0], point[1]) : null;
    const found = drawn?.way ? { kind: 'lane' as const, wayID: drawn.way as osmWay['id'], ref: laneRefOf(drawn.ref) } : lanes.laneAt(point) ?? (road ? lanes.laneAt(point, road) : null);
    const lane = found?.kind === 'lane' ? found : null;
    const id = lane?.wayID ?? road;
    const graph = context.graph();
    const way = id ? graph.hasEntity(id as osmWay['id']) as osmWay | undefined : undefined;
    if (!way) return null;
    const loc = context.projection.invert(point) as [number, number];
    return {
        way, lane: lane?.ref ?? null, laneOnly: event.shiftKey, loc, graph,
        side: offsetFromWay(way, graph, loc).offset < 0 ? 'left' : 'right'
    };
}

const toolByContext = new WeakMap<iD.Context, ApplyTool>();

/** iD's mode while a shape tool is in use: it holds the pick that was on, to hand back to or to give a stretch */
export interface HoldingMode {
    id: string;
    held?: ApplyTool | null;
    /** takes another pick without letting go of the tool, where the tool has a use for one */
    hold?: (tool: ApplyTool) => boolean;
}

/** The pick clicks apply now (or will again once the shape tool in use is done), or null while they select */
export const applying = (context: iD.Context): ApplyTool | null => {
    const mode = context.mode() as HoldingMode | undefined;
    return mode?.id === 'lanes-apply' ? toolByContext.get(context) ?? null : mode?.held ?? null;
};

/** Starts applying a pick with clicks, or (null) goes back to selecting */
export function applyWithClicks(context: iD.Context, tool: ApplyTool | null) {
    const mode = context.mode() as HoldingMode | undefined;
    if (tool) {
        if (mode?.hold?.(tool)) return;
        toolByContext.set(context, tool);
        if (context.mode()?.id !== 'lanes-apply') context.enter(modeLaneApply(context) as any);
    } else if (mode?.id === 'lanes-apply' || mode?.held) {
        context.enter(modeBrowse(context) as any);
    }
}

/** Says something in iD's footer for a moment: why an edit wasn't made, or what it did */
export function flash(context: iD.Context, text: string, icon = '#iD-icon-no') {
    (context.ui() as any).flash.iconName(icon).label(text)();
}

/** Applies a pick to a target, as one undo step; returns whether anything changed */
export function applyTo(context: iD.Context, tool: ApplyTool, target: ApplyTarget): boolean {
    const done = tool.apply(target);
    if (!done) return false;
    if ('refused' in done) {
        flash(context, done.refused);
        return false;
    }
    context.perform(done.action, done.annotation);
    if (done.say) flash(context, done.say, '#iD-icon-apply');
    done.done?.(context.graph());
    const select = done.select?.(context.graph());
    if (select) context.enter(modeSelect(context, [select as osmWay['id']]));
    return true;
}

/** iD's mode while a pick is applied with clicks: roads light up under the pointer, and a click applies it */
export function modeLaneApply(context: iD.Context) {
    let hover: any;
    const mode = {
        id: 'lanes-apply',
        button: 'lanes-apply',
        title: t.append('_lanes.studio.title'),
        enter() {
            hover = behaviorHover(context);
            context.install(hover);
            let down: [number, number] | null = null;
            context.surface()
                .on('pointerdown.lanes-apply', (event: PointerEvent) => {
                    down = [event.clientX, event.clientY];
                })
                .on('click.lanes-apply', (event: MouseEvent) => {
                    // a click ending a drag (panning the map) applies nothing
                    if (isDrag(down, [event.clientX, event.clientY])) return;
                    const tool = applying(context);
                    const target = tool && applyTarget(context, event);
                    if (tool && target) applyTo(context, tool, target);
                });
            context.container().classed('lanes-applying', true);
        },
        exit() {
            context.uninstall(hover);
            context.surface().on('pointerdown.lanes-apply', null).on('click.lanes-apply', null);
            context.container().classed('lanes-applying', false);
        },
        selectedIDs: () => [] as string[]
    };
    return mode;
}
