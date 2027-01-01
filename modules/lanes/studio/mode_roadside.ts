import { t } from '../../core/localizer';
import type { osmWay } from '../../osm/way';
import {
    cyclewayValue, roadContraflowSide, shoulderValue, sidewalkValue, withCycleway, withShoulder, withSidewalk, type Side
} from '../core/roadside';
import { shoulderSideOf } from '../ui/roadside_menu';
import { kerbMarking, parkingValue, withParkingValue } from '../model/parking';
import type { ApplyTarget, Applied } from './apply';
import type { StudioMode, StudioTool } from './studio';
import { shape } from './shape_tools';
import { applyTool, tagsChange } from './tools';
import { toolsPanel } from './tools_panel';

export type RoadsideFeature = 'pavement' | 'cycle_lane' | 'cycle_track' | 'no_waiting' | 'bus_bay' | 'hard_shoulder' | 'verge' |
    `separation_${string}` | `parking_${string}` | `kerb_${string}` | `median_${string}`;

/** A tag said once for both sides, or for one (`bus_bay=left`, `verge=both`), with a side added or taken away */
function withSidedValue(tags: Tags, key: string, side: Side): Tags {
    const now = tags[key];
    const sides = { left: now === 'left' || now === 'both' || now === 'yes', right: now === 'right' || now === 'both' || now === 'yes' };
    sides[side] = !sides[side];
    const next = { ...tags };
    if (!sides.left && !sides.right) delete next[key];
    else next[key] = sides.left && sides.right ? 'both' : sides.left ? 'left' : 'right';
    return next;
}

/** `<key>:<side>:<detail>=<value>`, or taken away where it is that already; a value for both sides is split into its two */
function withSideDetail(tags: Tags, key: string, side: Side, detail: string, value: string): Tags {
    const next = { ...tags };
    const both = next[`${key}:both:${detail}`] ?? next[`${key}:${detail}`];
    if (both !== undefined) {
        delete next[`${key}:both:${detail}`];
        delete next[`${key}:${detail}`];
        for (const s of ['left', 'right']) next[`${key}:${s}:${detail}`] ??= both;
    }
    const own = `${key}:${side}:${detail}`;
    if (next[own] === value) delete next[own];
    else next[own] = value;
    return next;
}

/** A road's tags with a feature on one side, or without it where that side has it already */
export function withRoadsideFeature(way: osmWay, graph: iD.Graph, side: Side, feature: RoadsideFeature): { tags: Tags } | { refused: string } {
    const to = (next: Tags) => ({ tags: next });
    const tags = way.tags;
    const contraflow = roadContraflowSide(way, graph);
    const [kind, value] = feature.includes('_') ? [feature.slice(0, feature.indexOf('_')), feature.slice(feature.indexOf('_') + 1)] : [feature, ''];
    if (feature === 'pavement') return to(withSidewalk(tags, side, sidewalkValue(tags, side) === 'yes' ? undefined : 'yes'));
    if (kind === 'cycle') {
        const wanted = value === 'lane' ? 'lane' : 'track';
        return to(withCycleway(tags, side, cyclewayValue(tags, side, contraflow) === wanted ? undefined : wanted, contraflow));
    }
    if (kind === 'separation') {
        const cycleway = cyclewayValue(tags, side, contraflow);
        if (cycleway !== 'track' && cycleway !== 'lane') return { refused: t('_lanes.studio.no_cycleway') };
        return to(withSideDetail(tags, 'cycleway', side, 'separation', value));
    }
    if (kind === 'parking') {
        const position = value === 'on_kerb' ? 'on_kerb' : 'lane';
        const orientation = value === 'on_kerb' ? 'parallel' : value;
        const same = parkingValue(tags, side) === position && (parkingValue(tags, side, 'orientation') ?? 'parallel') === orientation;
        let next = withParkingValue(tags, side, '', same ? undefined : position);
        next = withParkingValue(next, side, 'orientation', same ? undefined : orientation);
        // (parking where there were no-waiting lines: the lines go)
        if (/^no_(parking|stopping)$/.test(parkingValue(next, side, 'restriction') ?? '')) next = withParkingValue(next, side, 'restriction', undefined);
        return to(next);
    }
    if (feature === 'no_waiting') {
        const on = kerbMarking(tags, side) === 'double_yellow';
        return to(withParkingValue(withParkingValue(tags, side, '', on ? undefined : 'no'), side, 'restriction', on ? undefined : 'no_parking'));
    }
    if (feature === 'bus_bay') return to(withSidedValue(tags, 'bus_bay', side));
    if (feature === 'hard_shoulder') {
        const oneSide = shoulderSideOf(way, graph);
        return to(withShoulder(tags, side, shoulderValue(tags, side, oneSide) === 'yes' ? undefined : 'yes', oneSide));
    }
    if (feature === 'verge') return to(withSidedValue(tags, 'verge', side));
    if (kind === 'kerb') {
        if (sidewalkValue(tags, side) !== 'yes') return { refused: t('_lanes.studio.no_pavement') };
        return to(withSideDetail(tags, 'sidewalk', side, 'kerb', value));
    }
    // median=* (proposed), the whole road's
    const next = { ...tags };
    if (next.median === value) delete next.median;
    else next.median = value;
    return to(next);
}

/** The kinds of separation between a cycleway and the traffic (wiki: Key:cycleway:separation) */
const separations = ['flex_post', 'bollard', 'vertical_panel', 'bump', 'kerb', 'planter', 'greenery', 'hedge', 'tree_row'];

/** Roadside (⇧K): what is beside the lanes, put on the side of the road clicked; clicked again, it is taken away */
export function roadsideMode(context: iD.Context): StudioMode {
    const tool = (feature: RoadsideFeature, rest: Partial<StudioTool> = {}) => applyTool(context, feature, (target: ApplyTarget): Applied => {
        const done = withRoadsideFeature(target.way, target.graph, target.side, feature);
        return 'refused' in done ? done : tagsChange(target, done.tags, t('_lanes.annotation.roadside'));
    }, rest);
    const group = (id: string, items: StudioTool[]): StudioTool => ({
        id, label: t(`_lanes.studio.tools.${id}`), tip: t(`_lanes.studio.tips.${id}`), items: () => items, active: () => items.some(item => item.active?.())
    });
    return {
        id: 'roadside',
        panel: toolsPanel(context, 'roadside'),
        tools: () => [
            tool('pavement'),
            tool('cycle_lane'),
            tool('cycle_track'),
            group('separation', separations.map(value => tool(`separation_${value}`, { tip: `cycleway:<left|right>:separation=${value}` }))),
            group('parking', [
                ...['parallel', 'diagonal', 'perpendicular', 'on_kerb'].map(value => tool(`parking_${value}`)),
                shape(context, 'parking_spaces', { heading: t('_lanes.studio.micromapping') })
            ]),
            tool('no_waiting'),
            tool('bus_bay'),
            tool('hard_shoulder'),
            tool('verge'),
            { ...group('kerb', ['raised', 'lowered', 'flush'].map(value => tool(`kerb_${value}`))), more: true },
            ...['stripes', 'surface'].map((value): StudioTool => tool(`median_${value}`, { more: true, heading: t('_lanes.studio.median') }))
        ]
    };
}
