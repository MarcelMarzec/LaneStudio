import { t } from '../../core/localizer';
import type { osmWay } from '../../osm/way';
import { actionChangeLanes } from '../actions/change_lanes';
import { actionPaintLane } from '../actions/paint_lane';
import { actionPaintLine, type LinePaint } from '../actions/paint_line';
import { actionSplitAt } from '../actions/split_at';
import { laneDriveSide } from '../core/drive_side';
import { removeSelectedLanes } from '../core/lane_keys';
import { laneState } from '../core/lane_state';
import { laneTools, type LaneTool } from '../core/lane_tools';
import { laneEngineCanvasStats } from '../engine/canvas';
import { insertLane, laneCount, parseLanes, type LaneDirection } from '../model';
import { nearestDivider } from '../svg/lane_overlay';
import { applying, applyWithClicks, type Applied, type ApplyTarget } from './apply';
import { selectedRoad } from './mode_draw';
import { paintFields } from './paint_panel';
import { modePanel } from './panel';
import { roadsPressable } from './pressable';
import { shape } from './shape_tools';
import type { StudioMode, StudioTool } from './studio';
import { applyTool, studioTool } from './tools';
import { toolsPanel } from './tools_panel';
import { widthFields } from './width_panel';

/** What a click does with Paint on: the lane clicked, or the line between lanes nearest the click */
function paintClick(context: iD.Context, { way, lane, loc, graph }: ApplyTarget): Applied {
    const paint = laneTools(context).paint();
    if (!lane) return null;
    if (paint.key !== 'line') return actionPaintLane(graph, way.id, lane, paint) ?? { refused: t('_lanes.studio.read_only') };
    if (laneEngineCanvasStats().layer !== 'lanes') return { refused: t('_lanes.studio.needs_engine_map') };
    if (way.tags.lane_markings === 'no') return { refused: t('_lanes.paint_tool.no_markings') };
    const line = nearestDivider(way, context.projection, context.projection(loc) as [number, number]);
    if (!line) return { refused: t('_lanes.paint_tool.no_line') };
    if (parseLanes(way.tags).keys['change:lanes']?.readonly) return { refused: t('_lanes.studio.read_only') };
    return actionPaintLine(graph, way.id, line.divider.left, line.divider.right, line.side, paint.value as LinePaint);
}

/** A lane added beside the last lane selected, going its way, or beside the kerb on the forward side of the road */
export function addLane(context: iD.Context) {
    const way = selectedRoad(context);
    if (!way) return;
    const state = laneState(context);
    const model = parseLanes(way.tags, { driveSide: laneDriveSide(way, context.graph()) });
    const refs = state.selected()?.wayID === way.id ? state.selected()!.refs : [];
    const beside = refs[refs.length - 1];
    const direction: LaneDirection = beside?.direction ?? (model.lanes.forward.length ? 'forward' : 'backward');
    const index = beside ? beside.index + 1 : model.lanes[direction].length;
    context.perform(actionChangeLanes(way.id, m => insertLane(m, direction, index)), t('_lanes.annotation.add_lane'));
    state.select(way.id, [{ direction, index }]);
}

/** Lanes (⇧L): paint lane types and arrows, drag widths, place the way line, add and remove lanes, start a lane section */
export function lanesMode(context: iD.Context): StudioMode {
    const tools = laneTools(context);
    const panel = modePanel(context, 'lanes', body => paintFields(context, body));
    const idle = toolsPanel(context, 'lanes');
    const width = modePanel(context, 'lanes', body => widthFields(context, body, () => width.update()));
    const letGo = () => {
        tools.setTool('select');
        applyWithClicks(context, null);
    };
    const onMap = (id: Exclude<LaneTool, 'select'>, rest: Partial<StudioTool> = {}) => studioTool(id, {
        active: () => tools.tool() === id,
        run: () => {
            const on = tools.tool() === id;
            letGo();
            if (!on) tools.setTool(id);
        },
        ...rest
    });
    // (a pick applied with clicks lets go of Width or Place first, as they let go of it)
    const onClicks = (tool: StudioTool): StudioTool => ({
        ...tool,
        run: () => {
            const on = tool.active?.();
            letGo();
            if (!on) tool.run?.();
        }
    });
    const roadPicked = () => (selectedRoad(context) ? null : t('_lanes.studio.select_road'));
    return {
        id: 'lanes',
        pressable: roadsPressable,
        get panel() {
            return applying(context)?.id === 'paint' ? panel : tools.tool() === 'width' ? width : idle;
        },
        // (the widths are of the road selected)
        get follows() {
            return tools.tool() === 'width';
        },
        exit: letGo,
        escape() {
            const on = tools.tool() !== 'select' || !!applying(context);
            letGo();
            return on;
        },
        onChange(listener) {
            // (another road selected is another road's widths)
            context.on('enter.lanes-width-panel', () => {
                if (tools.tool() === 'width') width.update();
            });
            tools.on('change.lanes-mode', () => {
                panel.update();
                listener();
            });
            laneState(context).on('change.lanes-mode', listener);
        },
        tools: () => [
            studioTool('select_lanes', { active: () => tools.tool() === 'select' && !applying(context), run: letGo }),
            onClicks(applyTool(context, 'paint', target => paintClick(context, target))),
            onMap('width'),
            onMap('place', { disabled: () => (laneEngineCanvasStats().layer === 'lanes' ? null : t('_lanes.studio.needs_engine_map')) }),
            studioTool('add_lane', { disabled: roadPicked, run: () => addLane(context) }),
            studioTool('remove_lane', {
                disabled: () => {
                    const selected = laneState(context).selected();
                    if (!selected) return t('_lanes.studio.select_lane');
                    const way = context.hasEntity(selected.wayID) as osmWay | undefined;
                    return way && selected.refs.length < laneCount(parseLanes(way.tags)) ? null : t('_lanes.studio.last_lane');
                },
                run: () => { removeSelectedLanes(context); }
            }),
            onClicks(applyTool(context, 'lane_section', ({ way, loc, graph }) => {
                const split = actionSplitAt(graph, way.id, loc);
                // (the part from the click on is selected, to give it its lanes)
                return split ? {
                    action: split.action, annotation: t('_lanes.annotation.lane_section'),
                    select: g => g.parentWays(g.entity(split.nodeID)).find(w => w.first() === split.nodeID)?.id
                } : { refused: t('_lanes.studio.at_the_end') };
            })),
            shape(context, 'improve_way'),
            shape(context, 'fillet'),
            shape(context, 'split_here', { more: true })
        ]
    };
}
