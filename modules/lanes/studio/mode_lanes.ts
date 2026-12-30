import { t } from '../../core/localizer';
import type { osmWay } from '../../osm/way';
import { actionChangeLanes } from '../actions/change_lanes';
import { actionPaintLane } from '../actions/paint_lane';
import { actionSplitAt } from '../actions/split_at';
import { laneDriveSide } from '../core/drive_side';
import { removeSelectedLanes } from '../core/lane_keys';
import { laneState } from '../core/lane_state';
import { laneTools, type LaneTool } from '../core/lane_tools';
import { laneEngineCanvasStats } from '../engine/canvas';
import { insertLane, laneCount, laneKindKeys, parseLanes, turnValues, type LaneDirection } from '../model';
import { fieldNote, laneField, laneSuggestions } from '../ui/lane_fields';
import { applying, applyWithClicks } from './apply';
import { selectedRoad } from './mode_draw';
import { modePanel } from './panel';
import { roadsPressable } from './pressable';
import { shape } from './shape_tools';
import type { StudioMode, StudioTool } from './studio';
import { applyTool, studioTool } from './tools';
import { toolsPanel } from './tools_panel';

type Selection = d3.Selection<any>;

/** What the Paint tool can write */
const paintKeys = [
    { key: 'kind', label: 'inspector.kind' },
    { key: 'turn:lanes', label: 'inspector.turn' },
    { key: 'change:lanes', label: 'inspector.change' },
    { key: 'maxspeed:lanes', label: 'field.maxspeed' },
    { key: 'access:lanes', label: 'field.access' },
    { key: 'surface:lanes', label: 'field.surface' },
    { key: 'width:lanes', label: 'field.width' }
];

export const paintChoices: Record<string, { value: string; label: string }[]> = {
    'kind': Object.keys(laneKindKeys).map(kind => ({ value: kind, label: `_lanes.kind.${kind}` })),
    'turn:lanes': turnValues.map(value => ({ value, label: `_lanes.turn.${value}` })),
    'change:lanes': ['yes', 'no', 'not_left', 'not_right'].map(value => ({ value, label: `_lanes.change.${value}` }))
};

/** What Paint writes, picked in the sidebar: a lane type, arrows or any other lane value */
function paintFields(context: iD.Context, body: Selection) {
    const tools = laneTools(context);
    const paint = tools.paint();
    laneField(context, body, {
        id: 'paint-key',
        label: t('_lanes.tools.paint_key'),
        info: 'paint',
        value: paint.key,
        present: false,
        strict: true,
        suggestions: paintKeys.map(key => ({ value: key.key, title: t(`_lanes.${key.label}`) })),
        onChange: key => tools.setPaint({ key, value: key === 'kind' ? 'bus' : key === 'turn:lanes' ? 'left' : key === 'change:lanes' ? 'no' : '' })
    });
    // a fixed choice of values, or any value, with suggestions from the roads in view
    const choices = paintChoices[paint.key];
    const near = context.history().intersects(context.map().extent()).find(e => e.type === 'way' && e.tags.highway) as osmWay | undefined;
    laneField(context, body, {
        id: 'paint-value',
        label: t('_lanes.tools.paint_value'),
        info: 'paint',
        value: paint.value,
        present: false,
        strict: !!choices,
        suggestions: choices ? choices.map(choice => ({ value: choice.value, title: t(choice.label) }))
            : near ? laneSuggestions(context, near, paint.key) : [],
        onChange: value => tools.setPaint({ key: paint.key, value })
    });
    fieldNote(body, t('_lanes.tools.paint_hint'));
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
    const roadPicked = () => (selectedRoad(context) ? null : t('_lanes.studio.select_road'));
    return {
        id: 'lanes',
        pressable: roadsPressable,
        get panel() {
            return applying(context)?.id === 'paint' ? panel : idle;
        },
        exit: letGo,
        escape() {
            const on = tools.tool() !== 'select' || !!applying(context);
            letGo();
            return on;
        },
        onChange(listener) {
            tools.on('change.lanes-mode', () => {
                panel.update();
                listener();
            });
            laneState(context).on('change.lanes-mode', listener);
        },
        tools: () => [
            studioTool('select_lanes', { active: () => tools.tool() === 'select' && !applying(context), run: letGo }),
            applyTool(context, 'paint', ({ way, lane, graph }) => (lane ? actionPaintLane(graph, way.id, lane, tools.paint())
                ?? { refused: t('_lanes.studio.read_only') } : null)),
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
            applyTool(context, 'lane_section', ({ way, loc, graph }) => {
                const split = actionSplitAt(graph, way.id, loc);
                // (the part from the click on is selected, to give it its lanes)
                return split ? {
                    action: split.action, annotation: t('_lanes.annotation.lane_section'),
                    select: g => g.parentWays(g.entity(split.nodeID)).find(w => w.first() === split.nodeID)?.id
                } : { refused: t('_lanes.studio.at_the_end') };
            }),
            shape(context, 'improve_way'),
            shape(context, 'fillet'),
            shape(context, 'split_here', { more: true })
        ]
    };
}
