import { actionChangeTags } from '../../actions/change_tags';
import { t } from '../../core/localizer';
import type { osmWay } from '../../osm/way';
import { actionChangeLanes } from '../actions/change_lanes';
import { laneDriveSide } from '../core/drive_side';
import { laneLayout, laneWidthScale, stripOnCarriageway } from '../geometry/layout';
import { laneRefsInWayOrder, parseLanes, setLaneValue, type LaneRef } from '../model';
import { hasWidthEnds, laneWidthTag, roadWidthKey, widthEnds, withRoadWidth, withoutWidthEnds, type WidthEnd } from '../model/widths';
import { choiceButtons, fieldNote, fieldShell, laneInput, laneSuggestions } from '../ui/lane_fields';
import { hideOnDemand, isShownOnDemand, showOnDemand } from '../ui/road_sections';
import { selectedRoad } from './mode_draw';
import { roadLabel } from './panel';

type Selection = d3.Selection<any>;

/** remembered for a road until it is left, as its other fields shown on demand are */
const ENDS = 'width-ends';

const metres = (width: number) => String(Math.round(width * 100) / 100);

/** How wide the road and each lane are drawn, at an end or along the rest of it: what a width left empty comes to */
function drawnWidths(way: osmWay, graph: iD.Graph, end?: WidthEnd): { road: number; lanes: number[] } {
    const layout = laneLayout(way, graph);
    const lanes = (end && layout.widthsAlong ? layout.widthsAlong[end] : layout.lanes.map(lane => lane.width)).map(w => w / laneWidthScale());
    const strips = [...layout.roadside.left, ...layout.roadside.right].reduce((sum, strip) => sum + (stripOnCarriageway(strip) ? strip.width : 0), 0);
    return { road: lanes.reduce((sum, w) => sum + w, strips), lanes };
}

/**
 * The Width tool's settings, in the sidebar: whether the selected road is as wide all along or has a width at each end,
 * then the road's width and each lane's. What is left empty shows how wide it is drawn
 */
export function widthFields(context: iD.Context, body: Selection, redraw: () => void) {
    const way = selectedRoad(context);
    if (!way) {
        fieldNote(body, t('_lanes.width_tool.pick'));
        return;
    }
    const graph = context.graph();
    const tags = way.tags;
    const tagged = hasWidthEnds(tags);
    const split = tagged || isShownOnDemand(way.id, ENDS);
    const model = parseLanes(tags, { driveSide: laneDriveSide(way, graph) });
    const columns: (WidthEnd | undefined)[] = split ? [...widthEnds] : [undefined];
    const drawn = columns.map(end => drawnWidths(way, graph, end));
    const note = (end?: WidthEnd) => t(`_lanes.annotation.width${end ? `_${end}` : ''}`);
    const write = (next: Tags, end?: WidthEnd) => context.perform(actionChangeTags(way.id, next), note(end));

    body.append('h3').attr('class', 'lanes-width-road').text(roadLabel(way));

    const { wrap: along } = fieldShell(body, { id: 'width-along', label: t('_lanes.width_tool.along'), info: 'width_ends', wrapClass: 'lane-field-body' });
    choiceButtons(along, (['same', 'ends'] as const).map(value => ({ value, label: t(`_lanes.width_tool.${value}`), tip: t(`_lanes.width_tool.${value}_tip`) })),
        split ? 'ends' : 'same', value => {
            if (value === 'ends') showOnDemand(way.id, ENDS);
            else {
                hideOnDemand(way.id, ENDS);
                if (tagged) write(withoutWidthEnds(tags));
            }
            redraw();
        });
    if (split) fieldNote(along, t('_lanes.width_tool.ends_note'));

    // a row with one width, or one for each end
    const table = (parent: Selection) => {
        const list = parent.append('ul').attr('class', 'rows rows-table lanes-width-rows');
        if (split) {
            const head = list.append('li').attr('class', 'labeled-input lanes-width-head');
            head.append('div').attr('class', 'label');
            for (const end of widthEnds) head.append('div').text(t(`_lanes.width_tool.${end}`));
        }
        return (label: string, cell: (wrap: Selection, end: WidthEnd | undefined, column: number) => void) => {
            const row = list.append('li').attr('class', 'labeled-input');
            row.append('div').attr('class', 'label').text(label);
            columns.forEach((end, i) => cell(row.append('div').attr('class', 'form-field-input-wrap'), end, i));
        };
    };

    const { wrap: road } = fieldShell(body, {
        id: 'width-road', label: t('_lanes.width_tool.road'), info: 'road_width', wrapClass: 'form-field-input-directionalcombo',
        present: columns.some(end => !!tags[roadWidthKey(tags, end)]),
        onRemove: () => write(columns.reduce((next: Tags, end) => withRoadWidth(next, '', end), tags))
    });
    table(road)(t('_lanes.width_tool.kerbs'), (wrap, end, i) => {
        laneInput(context, wrap, {
            id: `width-road-${end ?? 'all'}`, value: tags[roadWidthKey(tags, end)] ?? '',
            // (from what it is drawn as, to round widths either side)
            suggestions: [-1, -0.5, 0, 0.5, 1].map(by => ({ value: metres(Math.max(2, Math.round((drawn[i].road + by) * 2) / 2)) })),
            onChange: value => write(withRoadWidth(tags, value, end), end)
        }).attr('placeholder', metres(drawn[i].road));
    });

    const key = (end?: WidthEnd) => (end ? `width:lanes:${end}` : 'width:lanes');
    const setLane = (refs: LaneRef[], value: string, ends: (WidthEnd | undefined)[]) => context.perform(actionChangeLanes(way.id, m =>
        ends.reduce((next, end) => (next.keys[key(end)] || value ? setLaneValue(next, refs, key(end), value) : next), m)), note(ends.length === 1 ? ends[0] : undefined));
    const refs = laneRefsInWayOrder(model);
    const readonly = columns.some(end => model.keys[key(end)]?.readonly);
    const { wrap: lanes } = fieldShell(body, {
        id: 'width-lanes', label: t('_lanes.width_tool.lanes'), info: 'width', wrapClass: 'form-field-input-directionalcombo',
        present: columns.some(end => !!model.keys[key(end)]),
        onRemove: readonly ? undefined : () => setLane(refs, '', columns)
    });
    if (readonly) {
        fieldNote(lanes, t('_lanes.inspector.readonly', { key: 'width:lanes' }));
        return;
    }
    const lane = table(lanes);
    const twoWay = !model.oneway;
    refs.forEach((ref, n) => {
        const name = t('_lanes.width_tool.lane', { n: n + 1 });
        lane(twoWay ? `${name} ${{ forward: '↑', backward: '↓', both_ways: '↕' }[ref.direction]}` : name, (wrap, end, i) => {
            const widths = laneSuggestions(context, way, 'width:lanes');
            laneInput(context, wrap, {
                id: `width-lane-${n}-${end ?? 'all'}`, value: laneWidthTag(tags, ref, end),
                suggestions: end ? [{ value: '0', title: t('_lanes.width_tool.nothing') }, ...widths] : widths,
                onChange: value => setLane([ref], value, [end])
            }).attr('placeholder', metres(drawn[i].lanes[n]));
        });
    });
    fieldNote(body, t(context.map().zoom() < 18 ? '_lanes.width_tool.zoom' : split ? '_lanes.width_tool.hint_ends' : '_lanes.width_tool.hint'));
}
