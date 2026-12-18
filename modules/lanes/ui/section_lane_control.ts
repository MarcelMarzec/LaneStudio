import { actionChangeTags } from '../../actions/change_tags';
import { t } from '../../core/localizer';
import type { NodeId } from '../../osm';
import type { osmNode } from '../../osm/node';
import { uiSection } from '../../ui/section';
import { laneDriveSide } from '../core/drive_side';
import { isLaneRoad } from '../core/roads';
import { parseLanes } from '../model';
import { choiceButtons, fieldNote, fieldShell } from './lane_fields';

type Div = d3.Selection<HTMLDivElement>;
type Tags = Record<string, string>;

/** The per-lane key for each kind of line, and its two values (the line, and none), as the proposal writes them */
export const laneControls = {
    stop: { key: 'stop:lanes', on: 'yes', off: 'no' },
    give_way: { key: 'give_way:lanes', on: 'yes', off: 'no' },
    traffic_signals: { key: 'traffic_signals:lanes', on: 'signal', off: 'continuous_green' }
} as const;
export type LaneControl = keyof typeof laneControls;
export const PER_LANE_PROPOSAL = 'https://wiki.openstreetmap.org/wiki/Proposal:Per-lane_or_vehicle-based_priority_and_signal_control';

/**
 * What a stop, give way or signals node says per lane of the traffic it faces: the key, how many lanes that traffic
 * has on the way through the node, and each lane's value (left to right, driving), or why it can't say (no single road,
 * or a two-way road with no `direction`)
 */
export function laneControlOf(graph: iD.Graph, node: osmNode):
    { control: LaneControl; key: string; lanes: number; values: string[] } | { problem: 'road' | 'direction' } | null {
    const control = node.tags.highway as LaneControl;
    if (!(control in laneControls)) return null;
    const ways = graph.parentWays(node).filter(isLaneRoad);
    if (ways.length !== 1) return { problem: 'road' };
    const way = ways[0];
    const model = parseLanes(way.tags, { driveSide: laneDriveSide(way, graph) });
    const direction = node.tags.direction === 'forward' || node.tags.direction === 'backward' ? node.tags.direction
        : model.oneway === 'forward' || model.oneway === 'backward' ? model.oneway : null;
    if (!direction) return { problem: 'direction' };
    const lanes = model.lanes[direction].length;
    const { key, on } = laneControls[control];
    const tagged = (node.tags[key] ?? '').split('|');
    const values = Array.from({ length: lanes }, (_, i) => (tagged.length === lanes && tagged[i] ? tagged[i] : on));
    return { control, key, lanes, values };
}

/** The node's tags with lane `i`'s value set: the key goes where every lane has the line, as no tag says */
export function withLaneControl(tags: Tags, control: LaneControl, values: string[], i: number, value: string): Tags {
    const { key, on } = laneControls[control];
    const next = values.map((v, k) => (k === i ? value : v));
    const out = { ...tags };
    if (next.every(v => v === on)) delete out[key];
    else out[key] = next.join('|');
    return out;
}

/**
 * Per-lane lines (plan step 3f; proposed: Proposal:Per-lane or vehicle-based priority and signal control): on a
 * selected stop, give way or signals node on one road, which lanes of the traffic it faces stop at its line, written
 * as `stop:lanes`, `give_way:lanes` or `traffic_signals:lanes`, marked Proposed. The new engine leaves the line off
 * the lanes it frees.
 */
export function uiSectionLaneControl(context: iD.Context) {
    let _entityIDs: string[] = [];
    const node = () => {
        if (_entityIDs.length !== 1 || !_entityIDs[0].startsWith('n')) return null;
        return (context.hasEntity(_entityIDs[0] as NodeId) as osmNode | undefined) ?? null;
    };
    const section = (uiSection('lanes-lane-control', context) as any)
        .label(() => `${t('_lanes.lane_control.title')} (${t('_lanes.junction_shape.proposed')})`)
        .shouldDisplay(() => {
            const n = node();
            return !!n && !!laneControlOf(context.graph(), n);
        })
        .disclosureContent(render);

    function render(selection: Div) {
        selection.selectAll('*').remove();
        const n = node();
        const found = n && laneControlOf(context.graph(), n);
        if (!n || !found) return;
        const box = selection.append('div').attr('class', 'lanes-editor lanes-lane-control');
        if ('problem' in found) {
            fieldNote(box, t(`_lanes.lane_control.${found.problem}`));
            return;
        }
        const { control, key, values } = found;
        const { on, off } = laneControls[control];
        values.forEach((value, i) => {
            const { wrap } = fieldShell(box, { id: `lane-control-${i}`, label: t('_lanes.lane_control.lane', { n: i + 1 }), wrapClass: 'lane-field-body' });
            choiceButtons(wrap, [
                { value: on, label: t(`_lanes.lane_control.${control}.on`) },
                { value: off, label: t(`_lanes.lane_control.${control}.off`) }
            ], value === off ? off : on, picked => context.perform(
                actionChangeTags(n.id, withLaneControl(n.tags, control, values, i, picked)), t('_lanes.annotation.lane_control')));
        });
        const note = box.append('p').attr('class', 'lanes-note');
        note.append('span').text(`${t('_lanes.lane_control.writes', { key })} `);
        note.append('a').attr('href', PER_LANE_PROPOSAL).attr('target', '_blank').attr('rel', 'noopener')
            .text(t('_lanes.lane_control.proposal'));
    }

    section.entityIDs = function(val?: string[]) {
        if (!arguments.length) return _entityIDs;
        _entityIDs = val ?? [];
        return section;
    };
    return section;
}
