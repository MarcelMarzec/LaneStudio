import { t } from '../../core/localizer';
import { actionChangeTags } from '../../actions/change_tags';
import type { osmNode } from '../../osm/node';
import type { osmWay } from '../../osm/way';
import { actionAddMarking } from '../actions/add_marking';
import { chevronAreaPreset, paintedAreaPreset } from '../core/preset_fields';
import { metricFrame } from '../geometry/frame';
import { calmingValues, markingType, type MarkingType } from '../model/markings';
import type { ApplyTarget, Applied } from './apply';
import type { StudioMode, StudioTool } from './studio';
import { applyTool, drawTool } from './tools';
import { toolsPanel } from './tools_panel';

/** how close to a crossing a click of Tactile paving counts, in metres */
const NEAR_CROSSING_M = 6;

/** The crossing of a road nearest a point, within reach of it */
function crossingNear(way: osmWay, graph: iD.Graph, loc: [number, number]): osmNode | null {
    const frame = metricFrame(loc);
    let best: osmNode | null = null;
    let reach = NEAR_CROSSING_M;
    for (const node of graph.childNodes(way) as osmNode[]) {
        const [x, y] = frame.toMetres(node.loc as [number, number]);
        if (markingType(node.tags) !== 'crossing' || Math.hypot(x, y) > reach) continue;
        reach = Math.hypot(x, y);
        best = node;
    }
    return best;
}

/** Markings (⇧M): crossings, stop and give way lines, signals and calming put on the road clicked; painted arrows, words and areas drawn */
export function markingsMode(context: iD.Context): StudioMode {
    const place = (id: string, type: MarkingType, more: Tags = {}, rest: Partial<StudioTool> = {}) =>
        applyTool(context, id, ({ way, loc, graph }: ApplyTarget): Applied => {
            const { action, nodeID } = actionAddMarking(way.id, loc, type, graph);
            return {
                action: g => {
                    const next = action(g);
                    return Object.keys(more).length ? actionChangeTags(nodeID, { ...next.entity(nodeID).tags, ...more })(next) : next;
                },
                annotation: t('_lanes.annotation.marking'),
                select: () => nodeID
            };
        }, rest);
    const calming = () => calmingValues.map(value => place(`calming_${value}`, 'calming', { traffic_calming: value },
        { label: t(`_lanes.studio.calming.${value}`), tip: `traffic_calming=${value}` }));
    return {
        id: 'markings',
        panel: toolsPanel(context, 'markings'),
        tools: () => [
            place('crossing', 'crossing'),
            place('stop', 'stop'),
            place('give_way', 'give_way'),
            place('signals', 'traffic_signals'),
            {
                id: 'calming', label: t('_lanes.studio.tools.calming'), tip: t('_lanes.studio.tips.calming'), items: calming,
                active: () => calming().some(tool => tool.active?.())
            },
            applyTool(context, 'tactile', ({ way, loc, graph }) => {
                const node = crossingNear(way, graph, loc);
                if (!node) return { refused: t('_lanes.studio.no_crossing') };
                const tags = { ...node.tags };
                if (tags.tactile_paving === 'yes') delete tags.tactile_paving;
                else tags.tactile_paving = 'yes';
                return { action: actionChangeTags(node.id, tags), annotation: t('_lanes.annotation.marking') };
            }),
            drawTool(context, 'arrow', 'lanes/road_marking/arrow', 'line'),
            drawTool(context, 'text', 'lanes/road_marking/text', 'point'),
            drawTool(context, 'symbol', 'lanes/road_marking/symbol', 'point'),
            drawTool(context, 'hatching', paintedAreaPreset, 'area', { more: true }),
            drawTool(context, 'chevrons', chevronAreaPreset, 'area', { more: true }),
            drawTool(context, 'box_junction', 'lanes/road_marking/restriction/junction', 'area', { more: true }),
            drawTool(context, 'stop_line', 'lanes/road_marking/stop_line', 'line', { more: true })
        ]
    };
}
