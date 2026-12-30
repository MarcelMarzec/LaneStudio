import { dispatch as d3_dispatch } from 'd3-dispatch';

import { actionChangeTags } from '../../actions/change_tags';
import { t } from '../../core/localizer';
import type { OsmEntity } from '../../osm';
import type { osmWay } from '../../osm/way';
import { presetManager } from '../../presets';
import { uiFields } from '../../ui/fields';
import { utilHighlightEntities } from '../../util';
import { actionChangeLanes } from '../actions/change_lanes';
import { laneDriveSide } from '../core/drive_side';
import { laneState } from '../core/lane_state';
import {
    busValue, cyclewayValue, hasOldCycleways, isSidewalkWay, parallelWays, roadContraflowSide, shoulderValue, sidewalkValue,
    upgradeOldCycleways, withCycleway, withShoulder, withSidewalk
} from '../core/roadside';
import { isLaneRoad, laneRoadHighways, sidewalkExpectedHighways } from '../core/roads';
import { hasPlacement, laneLayout, placementKey, placementShiftOf } from '../geometry/layout';
import { pickAt, placementIcon, placementPicks, withPlacement } from './placement';
import {
    canBeManaged, managedScheme, managedSchemes, variableSpeedReasons, variableSpeedReasonsOf, withManagedScheme, withVariableSpeed,
    type ManagedScheme
} from '../model/managed';
import { hasOldParkingTags, isParkingKey, parkingPositions, parkingValue, upgradeOldParking, withParkingValue, type ParkingSide } from '../model/parking';
import { roadWidthKey, widthEnds, withRoadWidth } from '../model/widths';
import { centreLine, centreLines, withCentreLine, type CentreLine } from '../model/street_features';
import {
    insertLane, laneCount, laneDirections, laneKindOf, laneOneway, laneRefsInWayOrder, parseLanes, removeLane, setLaneKind,
    type LaneDirection, type LaneModel
} from '../model';
import type { InfoTopic } from './field_info';
import { compactChoice, fieldNote, fieldReference, sidedRows } from './lane_fields';
import { conditionalEditor } from './conditional_editor';
import { conditionalValues } from './conditional_values';
import { atTimes, entityLoc } from './hours_field';
import { parkingSideDetails, roadParkingScope } from './parking_fields';
import { centreLineIcon } from './section_lanes';
import { upgradeOldBusway } from '../model/kinds';
import { cyclewaySideDetails } from './cycleway_fields';
import { uiFieldLanesAccess } from './access_field';
import { taggedAccessKeys } from '../model/access';
import {
    advisoryLimits, formatSpeed, isUkSpeedType, parseSpeed, roadSpeedPick, speedChoice, speedText, speedTypeOf, ukSpeedTypes, valuePick,
    withRoadMinspeed, withRoadSpeed, type SpeedPick, type SpeedUnit
} from './speed_roundels';
import { roadCountry, roadSpeedUnit } from '../core/speed_unit';
import { readDestinationKey } from '../model/destination_sign';
import { signBuilder } from './sign_builder';

type Div = d3.Selection<HTMLDivElement>;

/*
 * Lane Studio's road inputs as fields of iD's own, in iD's Fields section among iD's fields: the number of lanes, the
 * centre line, the speed limit and minimum speed, hard shoulders, pavements, cycleways, street parking and active
 * traffic management. iD draws their label rows, bin and undo buttons and lists the ones not shown in "Add field";
 * their i button opens Lane Studio's overview with its wiki link. They replace iD's own fields for the same tags on the
 * roads Lane Studio edits, and edit one road at a time (with several selected, iD's fields are there instead).
 */

interface RoadFieldDef {
    /** the field id, `lanes/<name>` */
    id: string;
    keys: string[];
    /** all the keys of the road's tags the field edits, for its bin and undo */
    owns: (key: string) => boolean;
    info: InfoTopic;
    label: string;
    draw: (context: iD.Context, wrap: Div, road: osmWay, field: { id: string }) => void;
    /** classes of its input wrap */
    wrapClass: string;
}

/** the road's own signs and its lanes' (which the Lanes section has too); those at times have a field of their own */
const ownsRoadSign = (key: string) => {
    const read = readDestinationKey(key);
    return !!read && !read.conditional;
};

const prefixed = (...bases: string[]) => (key: string) => bases.some(base => key === base || key.startsWith(`${base}:`));

/** The side of the way a one-way road's plain `shoulder=yes` is on: its driving side */
function shoulderSide(road: osmWay, graph: iD.Graph): ParkingSide | null {
    const oneway = laneOneway(road.tags);
    const driveSide = laneDriveSide(road, graph);
    return oneway === 'forward' ? driveSide
        : oneway === 'backward' ? (driveSide === 'left' ? 'right' : 'left') : null;
}

/** The way's sides, forward first (beside traffic going the way's drawing direction), and their names */
function sidesOf(road: osmWay, graph: iD.Graph) {
    const forwardSide: ParkingSide = laneDriveSide(road, graph) === 'left' ? 'left' : 'right';
    const sides = [forwardSide, forwardSide === 'left' ? 'right' : 'left'] as ParkingSide[];
    const nameOf = (side: ParkingSide) => (side === forwardSide ? 'forward' : 'backward');
    return { sides, nameOf };
}


/* ---------- what each field draws ---------- */

/** How many lanes go each way, one row each: the count, then − and + (iD's number field) */
function drawCounts(context: iD.Context, wrap: Div, road: osmWay) {
    const model = parseLanes(road.tags, { driveSide: laneDriveSide(road, context.graph()) });
    const total = laneCount(model);
    const groups: LaneDirection[] = model.oneway ? [model.oneway] : [...laneDirections];
    const perform = (change: (m: LaneModel) => LaneModel, annotation: string) =>
        context.perform(actionChangeLanes(road.id, change), t(`_lanes.annotation.${annotation}`));
    const list = wrap.append('ul').attr('class', 'rows lanes-counts');
    for (const direction of groups) {
        const n = model.lanes[direction].length;
        const row = list.append('li').attr('class', `labeled-input lanes-count-row lanes-count-${direction}`);
        row.append('div').attr('class', 'label lanes-count-label')
            .text(model.oneway ? t('_lanes.section.counts.lanes') : t(`_lanes.section.counts.${direction}`));
        const input = row.append('div').attr('class', 'form-field-input-wrap form-field-input-number lanes-count-input');
        const setCount = (count: number) => {
            const target = Math.max(0, Math.min(12, count));
            if (!Number.isFinite(target) || target === n || total - n + target < 1) return;
            perform(m => {
                let next = m;
                while (next.lanes[direction].length < target) next = insertLane(next, direction);
                while (next.lanes[direction].length > target) next = removeLane(next, { direction, index: next.lanes[direction].length - 1 });
                return next;
            }, target > n ? 'add_lane' : 'remove_lane');
        };
        input.append('input').attr('type', 'text').attr('inputmode', 'numeric')
            .attr('id', `lane-field-count-${direction}`)
            .attr('class', 'lanes-count-value')
            .attr('aria-label', model.oneway ? t('_lanes.section.counts.lanes') : t(`_lanes.section.counts.${direction}`))
            .property('value', n)
            .on('change', function(this: HTMLInputElement) {
                setCount(parseInt(this.value, 10));
                this.value = String(n);
            });
        input.append('button').attr('type', 'button').attr('class', 'form-field-button decrement lanes-count-remove')
            .attr('title', t('_lanes.section.counts.remove'))
            .attr('disabled', n === 0 || total <= 1 ? true : null)
            .on('click', () => perform(m => removeLane(m, { direction, index: m.lanes[direction].length - 1 }), 'remove_lane'));
        input.append('button').attr('type', 'button').attr('class', 'form-field-button increment lanes-count-add')
            .attr('title', t('_lanes.section.counts.add'))
            .on('click', () => perform(m => insertLane(m, direction), 'add_lane'));
    }
    // bus lanes tagged the old way (busway:<side>=lane): one click makes each a lane of its own, bus:lanes=designated
    const graph = context.graph();
    const oneSide = shoulderSide(road, graph);
    const contraflow = roadContraflowSide(road, graph);
    const oldBus = (['left', 'right'] as const).filter(side => busValue(road.tags, side, oneSide, contraflow) === 'lane');
    if (oldBus.length && !laneRefsInWayOrder(model).some(ref => ['bus', 'psv'].includes(laneKindOf(model, ref)))) {
        const note = fieldNote(wrap, t('_lanes.section.old_busway'), 'lanes-suggestion');
        note.append('button').attr('type', 'button').text(t('_lanes.parking.upgrade'))
            .on('click', () => context.perform((g: iD.Graph) => {
                const changed = actionChangeLanes(road.id, m => upgradeOldBusway(m, oldBus))(g);
                const way = changed.entity(road.id) as osmWay;
                const next = { ...way.tags };
                for (const key of ['busway', 'busway:both', 'busway:left', 'busway:right']) delete next[key];
                return actionChangeTags(road.id, next)(changed);
            }, t('_lanes.annotation.add_lane')));
    }
}


/** The centre line, picked from its four paintings (wiki: Key:overtaking) */
function drawCentreLine(context: iD.Context, wrap: Div, road: osmWay) {
    const model = parseLanes(road.tags, { driveSide: laneDriveSide(road, context.graph()) });
    if (model.oneway || !model.lanes.forward.length || !model.lanes.backward.length) {
        fieldNote(wrap, t('_lanes.centre_line.oneway'));
        return;
    }
    const current = centreLine(road.tags);
    const tagged = Object.keys(road.tags).some(prefixed('overtaking'));
    compactChoice(context, wrap, {
        id: 'centre-line',
        choices: centreLines.map(line => ({
            value: line,
            label: t(`_lanes.centre_line.values.${line}`),
            terms: centreLineTerms[line],
            icon: (box: d3.Selection<any>) => centreLineIcon(box, line, model.driveSide)
        })),
        current: tagged ? current : undefined,
        onPick: (line: CentreLine) =>
            context.perform(actionChangeTags(road.id, withCentreLine(road.tags, line)), t('_lanes.annotation.overtaking'))
    });
    // lorries may be banned from overtaking where others may (wiki: Key:overtaking:hgv)
    sidedRows(context, wrap, [{
        id: 'overtaking-hgv', label: t('_lanes.centre_line.hgv'), value: road.tags['overtaking:hgv'] ?? '', strict: true,
        emptyTitle: t('_lanes.centre_line.hgv_same'), placeholder: t('_lanes.centre_line.hgv_same'),
        suggestions: ['no', 'yes'].map(value => ({ value, title: t(`_lanes.centre_line.hgv_values.${value}`) })),
        onChange: value => context.perform(actionChangeTags(road.id, withTag(road.tags, 'overtaking:hgv', value)), t('_lanes.annotation.overtaking'))
    }]);
}

/** Tags with `key` set to `value`, or removed when it is empty */
function withTag(tags: Tags, key: string, value: string): Tags {
    const next = { ...tags };
    if (value) next[key] = value;
    else delete next[key];
    return next;
}

/** A speed value tagged as a number, as a pick (no value: none); undefined where it is no number */
function numberPick(value: string | undefined): SpeedPick | undefined {
    if (!value) return { kind: 'none' };
    const speed = parseSpeed(value);
    return speed ? { kind: 'speed', ...speed } : undefined;
}

/** The limit for lorries (`maxspeed:hgv`), lower than the road's on some roads, as roundels */
function drawHgvSpeed(context: iD.Context, wrap: Div, road: osmWay) {
    const value = road.tags['maxspeed:hgv'];
    speedChoice(context, wrap, 'maxspeed-hgv', {
        current: numberPick(value), unit: roadSpeedUnit(road, context.graph()),
        none: true, noneLabel: t('_lanes.speed.hgv_none'),
        onPick: next => context.perform(actionChangeTags(road.id,
            withTag(road.tags, 'maxspeed:hgv', next.kind === 'speed' ? formatSpeed(next.n, next.unit) : '')), t('_lanes.annotation.speed'))
    });
    const odd = unusualSpeed(value);
    if (odd) wrap.append('p').attr('class', 'speed-tagged').text(t('_lanes.speed.tagged', { value: odd }));
}

/** Speed limits at times or in conditions (`maxspeed:conditional`), as rules */
function drawConditionalSpeed(context: iD.Context, wrap: Div, road: osmWay) {
    conditionalEditor(context, wrap, {
        id: `conditional-${road.id}-maxspeed-conditional`, key: 'maxspeed:conditional', value: road.tags['maxspeed:conditional'] ?? '',
        values: conditionalValues('maxspeed:conditional', roadSpeedUnit(road, context.graph())),
        base: road.tags.maxspeed ? `maxspeed=${road.tags.maxspeed}` : undefined, loc: entityLoc(context, road.id),
        onChange: value => writeConditionalSpeed(context, road, value)
    });
}
const writeConditionalSpeed = (context: iD.Context, road: osmWay, value: string) =>
    context.perform(actionChangeTags(road.id, withTag(road.tags, 'maxspeed:conditional', value)), t('_lanes.annotation.speed'));

/** Which way has priority on a narrow stretch (`priority=forward|backward`, the signs at each end) */
function drawPriority(context: iD.Context, wrap: Div, road: osmWay) {
    compactChoice(context, wrap, {
        id: 'priority',
        choices: ['none', 'forward', 'backward'].map(value => ({ value, label: t(`_lanes.priority.${value}`),
            terms: value === 'none' ? ['no'] : [value] })),
        current: road.tags.priority === 'forward' || road.tags.priority === 'backward' ? road.tags.priority : road.tags.priority ? undefined : 'none',
        onPick: value => context.perform(actionChangeTags(road.id, withTag(road.tags, 'priority', value === 'none' ? '' : value)),
            t('_lanes.annotation.priority'))
    });
}

/** A motorroad (`motorroad=yes`): a road for motor vehicles only, with no cycles or walkers */
function drawMotorroad(context: iD.Context, wrap: Div, road: osmWay) {
    compactChoice(context, wrap, {
        id: 'motorroad',
        choices: ['yes', 'no'].map(value => ({ value, label: t(`_lanes.motorroad.${value}`), terms: [value] })),
        current: road.tags.motorroad === 'yes' ? 'yes' : !road.tags.motorroad || road.tags.motorroad === 'no' ? 'no' : undefined,
        onPick: value => context.perform(actionChangeTags(road.id, withTag(road.tags, 'motorroad', value === 'yes' ? 'yes' : '')),
            t('_lanes.annotation.motorroad'))
    });
}

/** `junction=*` on a road: the wiki's values, then those proposals put forward, marked Proposed (plan step 3f) */
export const junctionValues: { value: string; proposal?: 'junction' | 'intersection' }[] = [
    { value: 'roundabout' }, { value: 'circular' }, { value: 'jughandle' },
    { value: 'intersection', proposal: 'intersection' },
    ...['slip', 'ramp', 'onramp', 'offramp', 'traffic_circle', 'raindrop', 'braid', 'weave', 'racket', 'leaf']
        .map(value => ({ value, proposal: 'junction' as const }))
];
/** `roundabout:shape=*` (proposed: Proposal:Roundabout details) */
export const roundaboutShapes = ['circle', 'oval', 'dogbone', 'square'];
const proposalPages = {
    junction: 'https://wiki.openstreetmap.org/wiki/Proposal:Junction',
    intersection: 'https://wiki.openstreetmap.org/wiki/Proposal:Junction=intersection',
    roundabout: 'https://wiki.openstreetmap.org/wiki/Proposal:Roundabout_details'
};

/**
 * The road's junction shape: `junction=*` (iD's Junction field, with the values proposals put forward after the
 * wiki's, marked Proposed), and on a roundabout its `roundabout:shape` (proposed). Picking a value changes only its tag.
 */
function drawJunction(context: iD.Context, wrap: Div, road: osmWay) {
    const tags = road.tags;
    const proposed = t('_lanes.junction_shape.proposed');
    compactChoice(context, wrap, {
        id: 'junction',
        choices: [{ value: 'none', label: t('_lanes.junction_shape.none'), terms: ['no'] },
            ...junctionValues.map(({ value, proposal }) => ({ value, terms: [value.replace('_', ' ')],
                label: proposal ? `${t(`_lanes.junction_shape.values.${value}`)} (${proposed})` : t(`_lanes.junction_shape.values.${value}`) }))],
        current: !tags.junction ? 'none' : junctionValues.some(j => j.value === tags.junction) ? tags.junction : undefined,
        placeholder: tags.junction && !junctionValues.some(j => j.value === tags.junction) ? tags.junction : undefined,
        onPick: value => context.perform(actionChangeTags(road.id, withTag(tags, 'junction', value === 'none' ? '' : value)),
            t('_lanes.annotation.junction'))
    });
    const proposal = junctionValues.find(j => j.value === tags.junction)?.proposal;
    if (tags.junction === 'roundabout' || tags['roundabout:shape']) {
        fieldNote(wrap, `${t('_lanes.junction_shape.shape')} (${proposed})`);
        compactChoice(context, wrap, {
            id: 'roundabout_shape',
            choices: [{ value: 'none', label: t('_lanes.junction_shape.none'), terms: ['no'] },
                ...roundaboutShapes.map(value => ({ value, label: t(`_lanes.junction_shape.shapes.${value}`), terms: [value] }))],
            current: !tags['roundabout:shape'] ? 'none' : roundaboutShapes.includes(tags['roundabout:shape']) ? tags['roundabout:shape'] : undefined,
            onPick: value => context.perform(actionChangeTags(road.id, withTag(tags, 'roundabout:shape', value === 'none' ? '' : value)),
                t('_lanes.annotation.junction'))
        });
    }
    const links = [proposal, tags.junction === 'roundabout' || tags['roundabout:shape'] ? 'roundabout' as const : undefined]
        .filter((p): p is keyof typeof proposalPages => !!p);
    for (const p of links) {
        const note = wrap.append('p').attr('class', 'lanes-note');
        note.append('span').text(`${t('_lanes.junction_shape.proposed_note')} `);
        note.append('a').attr('href', proposalPages[p]).attr('target', '_blank').attr('rel', 'noopener')
            .text(t(`_lanes.junction_shape.proposal.${p}`));
    }
}

/**
 * Where the way is drawn on the road (`placement`): the middle (no tag), along a lane or one of its edges, or moving
 * from one road to the next (`transition`). Lane Studio draws the carriageway round the way line from it.
 */
function drawPlacement(context: iD.Context, wrap: Div, road: osmWay) {
    const layout = laneLayout(road, context.graph());
    const picks = placementPicks(layout);
    const tags = road.tags;
    const n = layout.lanes.length;
    const shift = placementShiftOf(tags, 'start', layout);
    const plain = ['placement', 'placement:forward', 'placement:backward'].map(key => tags[key]?.trim()).filter(Boolean);
    const index = pickAt(picks, shift);
    const current = !hasPlacement(tags) ? 'none' : plain.includes('transition') ? 'transition' : index >= 0 ? String(index) : undefined;
    compactChoice(context, wrap, {
        id: 'placement',
        choices: [
            { value: 'none', label: t('_lanes.placement.none'), terms: ['no', 'centre', 'center', 'middle'],
                icon: (box: d3.Selection<any>) => placementIcon(box, n, 'none') },
            { value: 'transition', label: t('_lanes.placement.transition'), terms: ['transition'],
                icon: (box: d3.Selection<any>) => placementIcon(box, n, 'transition') },
            ...picks.map((pick, i) => ({ value: String(i), label: pick.label, terms: [`${pick.key}=${pick.value}`, pick.value],
                icon: (box: d3.Selection<any>) => placementIcon(box, n, pick.slot) }))
        ],
        current,
        onPick: (value: string) => {
            // one placement at a time: the others (and their ends) would say something else
            const pick = picks[Number(value)];
            const next = withPlacement(tags, pick, pick);
            if (value === 'transition') next.placement = 'transition';
            context.perform(actionChangeTags(road.id, next), t('_lanes.annotation.placement'));
        }
    });
    // what is tagged, as the wiki writes it, and the ends where they differ
    const tagged = Object.entries(tags).filter(([key]) => placementKey.test(key)).map(([key, value]) => `${key}=${value}`);
    fieldNote(wrap, tagged.length ? t('_lanes.placement.tagged', { tags: tagged.join(', ') }) : t('_lanes.placement.note'));
}

/** How wide the road is where the way starts and where it ends (`width:start`, `width:end`), kerb to kerb */
function drawWidthEnds(context: iD.Context, wrap: Div, road: osmWay) {
    sidedRows(context, wrap, widthEnds.map(end => ({
        id: `width-${end}`, label: t(`_lanes.width_tool.${end}`), value: road.tags[roadWidthKey(road.tags, end)] ?? '',
        placeholder: road.tags[roadWidthKey(road.tags)] ?? '', suggestions: [],
        onChange: value => context.perform(actionChangeTags(road.id, withRoadWidth(road.tags, value, end)), t(`_lanes.annotation.width_${end}`))
    })));
}

// words that pick a centre line when typed
const centreLineTerms: Record<CentreLine, string[]> = {
    dashed: ['dashed', 'yes', 'overtaking'], no_forward: ['overtaking:forward=no'], no_backward: ['overtaking:backward=no'],
    no_both: ['double', 'double white', 'no', 'overtaking=no']
};

/** A value no pick shows as it is tagged (`fast`, `50 kmh`), named under the roundels so it is not lost */
function unusualSpeed(value: string | undefined) {
    if (!value || /^\d+( mph)?$/.test(value)) return undefined;
    return valuePick(value) && !/kmh|kph|km\/h|knots/i.test(value) ? undefined : value;
}

/** The road's speed limit, as roundels, the country's limit types and the values with no number */
function drawSpeed(context: iD.Context, wrap: Div, road: osmWay) {
    const pick = roadSpeedPick(road.tags);
    speedChoice(context, wrap, 'maxspeed', {
        current: pick, types: true, none: true,
        unit: roadSpeedUnit(road, context.graph()), country: roadCountry(road, context.graph()),
        onPick: next => context.perform(actionChangeTags(road.id, withRoadSpeed(road.tags, next)), t('_lanes.annotation.speed'))
    });
    const odd = pick.kind !== 'type' ? unusualSpeed(road.tags.maxspeed) : undefined;
    if (odd) wrap.append('p').attr('class', 'speed-tagged').text(t('_lanes.speed.tagged', { value: odd }));
    // the lower national limit for some vehicles, as the Highway Code sets it
    const type = speedTypeOf(road.tags);
    const lower = isUkSpeedType(type) ? ukSpeedTypes[type].lower : undefined;
    if (lower) fieldNote(wrap, t(`_lanes.speed.lower.${lower.vehicles}`, { mph: lower.mph }), 'speed-lower');
    atTimes(context, wrap, road, 'maxspeed:conditional', conditionalValues('maxspeed:conditional', roadSpeedUnit(road, context.graph())),
        value => writeConditionalSpeed(context, road, value));
}

/** The road's minimum speed, as blue roundels */
function drawMinspeed(context: iD.Context, wrap: Div, road: osmWay) {
    speedChoice(context, wrap, 'minspeed', {
        current: numberPick(road.tags.minspeed), unit: roadSpeedUnit(road, context.graph()),
        minimum: true, none: true, noneLabel: t('_lanes.speed.min_none'),
        onPick: next => context.perform(actionChangeTags(road.id, withRoadMinspeed(road.tags, next)), t('_lanes.annotation.minspeed'))
    });
    const odd = unusualSpeed(road.tags.minspeed);
    if (odd) wrap.append('p').attr('class', 'speed-tagged').text(t('_lanes.speed.tagged', { value: odd }));
}

/**
 * A speed that is not a limit, as a dropdown of plates: the advisory speed on a plate below a warning sign
 * (`maxspeed:advisory`, wiki: Key:maxspeed:advisory) or the speed the road can practically be driven at
 * (`maxspeed:practical`, wiki: Key:maxspeed:practical), in the unit used where the road is
 */
function drawPlateSpeed(context: iD.Context, wrap: Div, road: osmWay, key: 'maxspeed:advisory' | 'maxspeed:practical') {
    const value = road.tags[key];
    const unit = roadSpeedUnit(road, context.graph());
    const speed = parseSpeed(value);
    const offered = advisoryLimits[unit].map(n => ({ n, unit }));
    const shown = speed && !offered.some(o => o.n === speed.n && o.unit === speed.unit) ? [speed, ...offered] : offered;
    const name = key === 'maxspeed:advisory' ? 'advisory' : 'practical';
    compactChoice(context, wrap, {
        id: name,
        choices: [
            ...shown.map(o => ({ value: `${o.n}:${o.unit}`, label: t(`_lanes.speed.${name}_speed`, { speed: speedText(o.n, o.unit) }),
                terms: [`${o.n}`, formatSpeed(o.n, o.unit), `${o.n} ${o.unit}`], icon: advisoryPlate(o.n, o.unit) })),
            { value: 'none', label: t(`_lanes.speed.${name}_none`), terms: ['none', 'no'] }
        ],
        current: !value ? 'none' : speed ? `${speed.n}:${speed.unit}` : undefined,
        custom: text => {
            const m = text.trim().match(/^(\d{1,3})\s*(mph|km\/h|kmh|kph)?$/i);
            return m ? `${Number(m[1])}:${m[2] ? (/mph/i.test(m[2]) ? 'mph' : 'km/h') : unit}` : undefined;
        },
        onPick: next => {
            const [n, u] = next.split(':');
            context.perform(actionChangeTags(road.id, withTag(road.tags, key, next === 'none' ? '' : formatSpeed(Number(n), u as SpeedUnit))),
                t('_lanes.annotation.speed'));
        }
    });
    const odd = value && !speed ? value : undefined;
    if (odd) wrap.append('p').attr('class', 'speed-tagged').text(t('_lanes.speed.tagged', { value: odd }));
}

const drawAdvisory = (context: iD.Context, wrap: Div, road: osmWay) => drawPlateSpeed(context, wrap, road, 'maxspeed:advisory');
const drawPractical = (context: iD.Context, wrap: Div, road: osmWay) => drawPlateSpeed(context, wrap, road, 'maxspeed:practical');

/** An advisory speed plate, as in the UK (TSRGD diagram 513): the number over MPH (or km/h) on a white rectangle */
const advisoryPlate = (n: number, unit: SpeedUnit) => (box: d3.Selection<any>) => {
    const svg = box.append('svg').attr('width', 20).attr('height', 22).attr('viewBox', '0 0 20 22');
    svg.append('rect').attr('x', 1).attr('y', 1).attr('width', 18).attr('height', 20).attr('rx', 2)
        .attr('fill', '#fff').attr('stroke', '#111').attr('stroke-width', 1.4);
    svg.append('text').attr('x', 10).attr('y', 12).attr('text-anchor', 'middle').attr('font-size', 9).attr('font-weight', 700)
        .attr('fill', '#111').text(n);
    svg.append('text').attr('x', 10).attr('y', 18.5).attr('text-anchor', 'middle').attr('font-size', 5).attr('fill', '#111').text(unit === 'mph' ? 'MPH' : 'km/h');
};

/** Structures a road can be on or in (wiki: Key:bridge, Key:tunnel…): the tags each writes */
export const structures = ['none', 'bridge', 'viaduct', 'tunnel', 'building_passage', 'embankment', 'cutting', 'ford', 'covered'] as const;
export type Structure = typeof structures[number];
const structureKeys = ['bridge', 'tunnel', 'embankment', 'cutting', 'ford', 'covered'];

/** The structure a road's tags say it is on or in */
export function structureOf(tags: Tags): Structure {
    if (tags.bridge === 'viaduct') return 'viaduct';
    if (tags.bridge && tags.bridge !== 'no') return 'bridge';
    if (tags.tunnel === 'building_passage') return 'building_passage';
    if (tags.tunnel && tags.tunnel !== 'no') return 'tunnel';
    for (const key of ['embankment', 'cutting', 'ford', 'covered'] as const) if (tags[key] && tags[key] !== 'no') return key;
    return 'none';
}

/**
 * Sets a road's structure, removing the others: a bridge or viaduct goes up a layer (`layer=1` when none is tagged),
 * a tunnel down (`layer=-1`); going back to none removes the layer it set
 */
export function withStructure(tags: Tags, structure: Structure): Tags {
    const before = structureOf(tags);
    const next = { ...tags };
    for (const key of structureKeys) delete next[key];
    if ((before === 'bridge' || before === 'viaduct') && next.layer === '1') delete next.layer;
    if ((before === 'tunnel' || before === 'building_passage') && next.layer === '-1') delete next.layer;
    switch (structure) {
        case 'bridge': next.bridge = 'yes'; break;
        case 'viaduct': next.bridge = 'viaduct'; break;
        case 'tunnel': next.tunnel = 'yes'; break;
        case 'building_passage': next.tunnel = 'building_passage'; break;
        case 'embankment': next.embankment = 'yes'; break;
        case 'cutting': next.cutting = 'yes'; break;
        case 'ford': next.ford = 'yes'; break;
        case 'covered': next.covered = 'yes'; break;
    }
    if ((structure === 'bridge' || structure === 'viaduct') && !next.layer) next.layer = '1';
    if ((structure === 'tunnel' || structure === 'building_passage') && !next.layer) next.layer = '-1';
    return next;
}

/** The road's structure (bridge, tunnel, embankment…) and, on a bridge or in a tunnel, its layer */
function drawStructure(context: iD.Context, wrap: Div, road: osmWay) {
    const current = structureOf(road.tags);
    const retag = (tags: Tags) => context.perform(actionChangeTags(road.id, tags), t('_lanes.annotation.structure'));
    compactChoice(context, wrap, {
        id: 'structure',
        choices: structures.map(value => ({ value, label: t(`_lanes.structure.values.${value}`), terms: [value] })),
        current,
        onPick: (value: Structure) => retag(withStructure(road.tags, value))
    });
    if (current === 'none') return;
    sidedRows(context, wrap, [{
        id: 'structure-layer',
        label: t('_lanes.structure.layer'),
        value: road.tags.layer ?? '',
        suggestions: ['-2', '-1', '1', '2', '3'].map(value => ({ value })),
        onChange: (value: string) => {
            const tags = { ...road.tags };
            if (value) tags.layer = value;
            else delete tags.layer;
            retag(tags);
        }
    }]);
}

type SidedFeature = 'shoulder' | 'sidewalk' | 'cycleway' | 'parking';

/** A roadside feature, one dropdown per side, named by the traffic beside it (forward, backward) */
function drawSided(feature: SidedFeature) {
    return (context: iD.Context, wrap: Div, road: osmWay) => {
        const graph = context.graph();
        const tags = road.tags;
        const oneSide = shoulderSide(road, graph);
        const contraflow = roadContraflowSide(road, graph);
        const { sides, nameOf } = sidesOf(road, graph);
        const retag = (next: Tags) => context.perform(actionChangeTags(road.id, next), t('_lanes.annotation.roadside'));
        const values: Record<SidedFeature, { values: string[]; read: (side: ParkingSide) => string | undefined; write: (side: ParkingSide, value: string | undefined) => Tags }> = {
            shoulder: { values: ['yes', 'no'], read: side => shoulderValue(tags, side, oneSide),
                write: (side, v) => withShoulder(tags, side, v as 'yes' | 'no' | undefined, oneSide) },
            sidewalk: { values: ['yes', 'no', 'separate', 'lane'], read: side => sidewalkValue(tags, side), write: (side, v) => withSidewalk(tags, side, v) },
            cycleway: { values: ['lane', 'track', 'shared_lane', 'share_busway', 'separate', 'no'], read: side => cyclewayValue(tags, side, contraflow),
                write: (side, v) => withCycleway(tags, side, v, contraflow) },
            parking: { values: [...parkingPositions], read: side => parkingValue(tags, side),
                write: (side, v) => (feature === 'parking' && !v ? withParkingValue(tags, side, '', undefined) : withParkingValue(tags, side, '', v)) }
        };
        const { values: offered, read, write } = values[feature];
        sidedRows(context, wrap, sides.map(side => {
            const current = read(side);
            // a value Lane Studio doesn't offer is kept in the list, so it shows as tagged
            const list = [...offered, ...(current && !offered.includes(current) ? [current] : [])];
            return {
                id: `roadside-${feature}-${side}`,
                label: t(`_lanes.roadside.${nameOf(side)}_short`),
                value: current ?? '',
                strict: true,
                emptyTitle: t('_lanes.roadside.unknown'),
                suggestions: list.map(value => ({ value, title: t(`_lanes.roadside.values.${value}`, { default: value }) })),
                onChange: (value: string) => retag(write(side, value || undefined))
            };
        }));

        if (feature === 'shoulder') drawShoulderExtras(context, wrap, road, sides, nameOf);
        if (feature === 'sidewalk') drawSidewalkExtras(context, wrap, road, sides, nameOf);
        if (feature === 'cycleway') cyclewaySideDetails(context, wrap, road, sides, nameOf);
        if (feature === 'cycleway' && hasOldCycleways(tags)) {
            const note = fieldNote(wrap, t('_lanes.roadside.old_cycleway'), 'lanes-suggestion');
            note.append('button').attr('type', 'button').text(t('_lanes.parking.upgrade'))
                .on('click', () => retag(upgradeOldCycleways(tags, contraflow)));
        }
        if (feature === 'parking') {
            for (const side of sides) {
                const hasDetails = Object.keys(tags).some(key => isParkingKey(key, side) && key !== `parking:${side}` && key !== 'parking:both');
                if (!parkingValue(tags, side) && !hasDetails) continue;
                parkingSideDetails(context, wrap, roadParkingScope(context, road, side), t(`_lanes.roadside.${nameOf(side)}`));
            }
            if (hasOldParkingTags(tags)) {
                const note = fieldNote(wrap, t('_lanes.parking.old_scheme'), 'lanes-suggestion');
                note.append('button').attr('type', 'button').text(t('_lanes.parking.upgrade'))
                    .on('click', () => retag(upgradeOldParking(tags)));
            }
        }
    };
}

/** Under the hard shoulders: their widths, and the picked one (clicked on the map) highlighted */
function drawShoulderExtras(context: iD.Context, wrap: Div, road: osmWay, sides: ParkingSide[], nameOf: (side: ParkingSide) => string) {
    const graph = context.graph();
    const tags = road.tags;
    const layout = laneLayout(road, graph);
    const withShoulders = sides.filter(side => layout.roadside[side].some(s => s.kind === 'shoulder'));
    const state = laneState(context);
    const picked = state.shoulder()?.wayID === road.id ? state.shoulder()!.side : null;
    if (withShoulders.length) {
        const rows = sidedRows(context, wrap, withShoulders.map(side => {
            const key = `shoulder:${side}:width`;
            return {
                id: `shoulder-width-${side}`,
                label: t('_lanes.roadside.side_width', { side: t(`_lanes.roadside.${nameOf(side)}_short`) }),
                value: tags[key] ?? tags['shoulder:both:width'] ?? tags['shoulder:width'] ?? '',
                suggestions: ['1', '1.5', '2', '2.5', '3', '3.3', '3.5'].map(v => ({ value: v, title: `${v} m` })),
                onChange: (value: string) => {
                    const next = { ...tags };
                    if (value) next[key] = value;
                    else delete next[key];
                    context.perform(actionChangeTags(road.id, next), t('_lanes.annotation.roadside'));
                }
            };
        }));
        rows.classed('lanes-shoulder-widths', true);
    }
    if (picked) {
        const node = wrap.node()?.closest('.form-field');
        node?.classList.add('lanes-picked');
        node?.scrollIntoView({ block: 'nearest' });
    }
}

/** Under the pavements: one mapped separately beside the road that its tags don't say */
function drawSidewalkExtras(context: iD.Context, wrap: Div, road: osmWay, sides: ParkingSide[], nameOf: (side: ParkingSide) => string) {
    const graph = context.graph();
    const tags = road.tags;
    const nearby = context.history().intersects(road.extent(graph).padByMeters(25));
    const sidewalks = parallelWays(road, graph, nearby, isSidewalkWay);
    for (const side of sides) {
        const found = sidewalks[side][0];
        const current = sidewalkValue(tags, side);
        if (!found || current === 'separate') continue;
        const sideName = t(`_lanes.roadside.${nameOf(side)}`).toLowerCase();
        const note = fieldNote(wrap, current === 'yes'
            ? t('_lanes.roadside.double_mapped', { side: sideName })
            : t('_lanes.roadside.separate_found', { side: sideName }), 'lanes-suggestion');
        note.append('button').attr('type', 'button').text(t('_lanes.roadside.use_separate'))
            .on('click', () => context.perform(actionChangeTags(road.id, withSidewalk(tags, side, 'separate')), t('_lanes.annotation.roadside')))
            .on('mouseenter', () => utilHighlightEntities([found.way.id], true, context))
            .on('mouseleave', () => utilHighlightEntities([found.way.id], false, context));
    }
}

/**
 * Active traffic management: the scheme, and whether the limit is variable and why. Picking dynamic hard shoulder adds
 * the running hard shoulder as a variable lane on the driving side, and picking another scheme takes it away, as one edit.
 */
function drawManaged(context: iD.Context, wrap: Div, road: osmWay) {
    const tags = road.tags;
    const model = parseLanes(tags, { driveSide: laneDriveSide(road, context.graph()) });
    const running = laneRefsInWayOrder(model).filter(ref => laneKindOf(model, ref) === 'variable');
    const current = managedScheme(tags, running.length > 0);
    const retag = (next: Tags) => context.perform(actionChangeTags(road.id, next), t('_lanes.annotation.managed'));
    const lanesFor = (scheme: ManagedScheme) => (m: LaneModel) => {
        // from the last lane back, so the lanes still to go keep their places
        if (scheme !== 'dynamic_hard_shoulder') {
            return running.slice().sort((a, b) => b.index - a.index).reduce((next, ref) => removeLane(next, ref), m);
        }
        if (running.length || !m.oneway) return m;
        const direction = m.oneway === 'backward' ? 'backward' : 'forward';
        const index = m.driveSide === 'left' ? 0 : m.lanes[direction].length;
        return setLaneKind(insertLane(m, direction, index), [{ direction, index }], 'variable');
    };

    compactChoice(context, wrap, {
        id: 'managed',
        // (a dynamic hard shoulder is a lane on one carriageway: two-way roads can't have one)
        choices: managedSchemes.filter(scheme => scheme !== 'dynamic_hard_shoulder' || model.oneway).map(scheme => ({
            value: scheme, label: t(`_lanes.managed.schemes.${scheme}`), terms: [scheme.replace(/_/g, ' ')]
        })),
        current,
        onPick: (scheme: ManagedScheme) => context.perform((graph: iD.Graph) => {
            const changed = actionChangeLanes(road.id, lanesFor(scheme))(graph);
            const way = changed.entity(road.id) as osmWay;
            return actionChangeTags(road.id, withManagedScheme(way.tags, scheme))(changed);
        }, t('_lanes.annotation.managed'))
    });
    fieldNote(wrap, t('_lanes.managed.hint'));

    // a variable limit, and why it varies
    const variable = tags['maxspeed:variable'] !== undefined && tags['maxspeed:variable'] !== 'no';
    const reasons = variableSpeedReasonsOf(tags);
    const check = wrap.append('label').attr('class', 'lane-check lanes-variable-speed').attr('title', t('_lanes.managed.variable_tip'));
    check.append('input').attr('type', 'checkbox').property('checked', variable)
        .on('change', function(this: HTMLInputElement) { retag(withVariableSpeed(tags, this.checked, reasons)); });
    check.append('span').text(t('_lanes.managed.variable'));
    if (tags.maxspeed === 'signals') fieldNote(wrap, t('_lanes.managed.signals'));
    if (!variable) return;
    fieldNote(wrap, t('_lanes.managed.reasons_label'));
    const list = wrap.append('div').attr('class', 'lane-multi-check');
    for (const reason of variableSpeedReasons) {
        const label = list.append('label').attr('class', 'lane-check');
        label.append('input').attr('type', 'checkbox').property('checked', reasons.includes(reason))
            .on('change', function(this: HTMLInputElement) {
                retag(withVariableSpeed(tags, true, this.checked ? [...reasons, reason] : reasons.filter(r => r !== reason)));
            });
        label.append('span').text(t(`_lanes.managed.reasons.${reason}`));
    }
}


/** Lane Studio's road fields, in the order they come in iD's Fields section */
export const roadFieldDefs: RoadFieldDef[] = [
    { id: 'lanes/counts', keys: ['lanes', 'lanes:forward', 'lanes:backward', 'lanes:both_ways'], owns: key => /^lanes(:(forward|backward|both_ways))?$/.test(key),
        info: 'lanes', label: '_lanes.section.counts.title', draw: drawCounts, wrapClass: 'lane-field-rows' },
    { id: 'lanes/centre_line', keys: ['overtaking', 'overtaking:forward', 'overtaking:backward'], owns: prefixed('overtaking'),
        info: 'centre_line', label: '_lanes.centre_line.title', draw: drawCentreLine, wrapClass: 'lane-field-body' },
    { id: 'lanes/maxspeed', keys: ['maxspeed', 'maxspeed:type', 'source:maxspeed'], owns: key => ['maxspeed', 'maxspeed:type', 'source:maxspeed'].includes(key),
        info: 'maxspeed', label: '_lanes.speed.road_label', draw: drawSpeed, wrapClass: 'lane-field-body form-field-speed' },
    { id: 'lanes/minspeed', keys: ['minspeed'], owns: key => key === 'minspeed',
        info: 'minspeed', label: '_lanes.speed.min_road_label', draw: drawMinspeed, wrapClass: 'lane-field-body form-field-speed' },
    { id: 'lanes/advisory', keys: ['maxspeed:advisory'], owns: key => key === 'maxspeed:advisory',
        info: 'advisory', label: '_lanes.speed.advisory_label', draw: drawAdvisory, wrapClass: 'lane-field-body form-field-speed' },
    { id: 'lanes/practical', keys: ['maxspeed:practical'], owns: key => key === 'maxspeed:practical',
        info: 'practical', label: '_lanes.speed.practical_label', draw: drawPractical, wrapClass: 'lane-field-body form-field-speed' },
    { id: 'lanes/maxspeed_hgv', keys: ['maxspeed:hgv'], owns: key => key === 'maxspeed:hgv',
        info: 'maxspeed_hgv', label: '_lanes.speed.hgv_label', draw: drawHgvSpeed, wrapClass: 'lane-field-body form-field-speed' },
    { id: 'lanes/maxspeed_conditional', keys: ['maxspeed:conditional'], owns: key => key === 'maxspeed:conditional',
        info: 'maxspeed_conditional', label: '_lanes.speed.conditional_label', draw: drawConditionalSpeed, wrapClass: 'lane-field-body' },
    { id: 'lanes/priority', keys: ['priority'], owns: key => key === 'priority',
        info: 'priority', label: '_lanes.priority.title', draw: drawPriority, wrapClass: 'lane-field-body' },
    { id: 'lanes/motorroad', keys: ['motorroad'], owns: key => key === 'motorroad',
        info: 'motorroad', label: '_lanes.motorroad.title', draw: drawMotorroad, wrapClass: 'lane-field-body' },
    { id: 'lanes/junction', keys: ['junction', 'roundabout:shape'], owns: key => key === 'junction' || key === 'roundabout:shape',
        info: 'junction_shape', label: '_lanes.junction_shape.title', draw: drawJunction, wrapClass: 'lane-field-body' },
    { id: 'lanes/structure', keys: ['bridge', 'tunnel', 'embankment', 'cutting', 'ford', 'covered', 'layer'],
        owns: key => [...structureKeys, 'layer'].includes(key), info: 'structure', label: '_lanes.structure.title', draw: drawStructure,
        wrapClass: 'lane-field-body' },
    { id: 'lanes/shoulder', keys: ['shoulder', 'shoulder:left', 'shoulder:right', 'shoulder:both'], owns: prefixed('shoulder'),
        info: 'shoulder', label: '_lanes.roadside.shoulder', draw: drawSided('shoulder'), wrapClass: 'lane-field-rows' },
    { id: 'lanes/sidewalk', keys: ['sidewalk', 'sidewalk:left', 'sidewalk:right', 'sidewalk:both'], owns: prefixed('sidewalk'),
        info: 'sidewalk', label: '_lanes.roadside.sidewalk', draw: drawSided('sidewalk'), wrapClass: 'lane-field-rows' },
    { id: 'lanes/cycleway', keys: ['cycleway', 'cycleway:left', 'cycleway:right', 'cycleway:both'], owns: prefixed('cycleway'),
        info: 'cycleway', label: '_lanes.roadside.cycleway', draw: drawSided('cycleway'), wrapClass: 'lane-field-rows' },
    { id: 'lanes/parking', keys: ['parking:left', 'parking:right', 'parking:both'], owns: key => isParkingKey(key) || /^parking:(lane|condition)(:|$)/.test(key),
        info: 'parking', label: '_lanes.roadside.parking', draw: drawSided('parking'), wrapClass: 'lane-field-rows' },
    { id: 'lanes/placement', keys: ['placement', 'placement:forward', 'placement:backward', 'placement:start', 'placement:end'],
        owns: key => placementKey.test(key), info: 'placement', label: '_lanes.placement.title', draw: drawPlacement, wrapClass: 'lane-field-body' },
    { id: 'lanes/width_ends', keys: ['width:start', 'width:end'], owns: key => /^(width|width:carriageway|est_width):(start|end)$/.test(key),
        info: 'width_ends', label: '_lanes.width_tool.at_ends', draw: drawWidthEnds, wrapClass: 'lane-field-rows' },
    { id: 'lanes/managed', keys: ['active_traffic_management', 'maxspeed:variable'], owns: key => key === 'active_traffic_management' || key.startsWith('maxspeed:variable'),
        info: 'managed', label: '_lanes.managed.title', draw: drawManaged, wrapClass: 'lane-field-body' },
    { id: 'lanes/destination_sign', keys: ['destination'], owns: ownsRoadSign, info: 'destination_sign', label: '_lanes.sign_builder.title',
        draw: (context, wrap, road) => signBuilder(context, wrap, road.id, { lanes: true }), wrapClass: 'lane-field-body' }
];


/** An iD field type drawing one of Lane Studio's road fields for the selected road */
function roadFieldType(def: RoadFieldDef) {
    const type = function(field: { id: string }, context: iD.Context) {
        const dispatch = d3_dispatch('change');
        let _selection: Div | null = null;
        let _entityIDs: string[] = [];

        const draw = () => {
            if (!_selection) return;
            let wrap = _selection.selectAll<HTMLDivElement, unknown>('.lane-road-field-wrap').data([0]);
            wrap = wrap.enter().append('div').attr('class', `form-field-input-wrap lane-road-field-wrap ${def.wrapClass}`).merge(wrap as any) as any;
            wrap.selectAll('*').remove();
            const entity = _entityIDs.length === 1 ? context.hasEntity(_entityIDs[0] as OsmEntity['id']) : undefined;
            if (isLaneRoad(entity)) def.draw(context, wrap as Div, entity, field);
        };

        // (iD calls tags() straight after drawing the field, so that draws it)
        const impl: any = (selection: Div) => {
            _selection = selection;
        };
        impl.tags = () => {
            draw();
            return impl;
        };
        impl.entityIDs = (ids: string[]) => {
            _entityIDs = ids;
            return impl;
        };
        impl.focus = () => {
            _selection?.select<HTMLElement>('input, button.lane-choice, .speed-roundel').node()?.focus();
        };
        impl.on = (name: string, listener: any) => {
            dispatch.on(name as 'change', listener);
            return impl;
        };
        // the hard shoulder picked on the map is shown in its field
        if (def.id === 'lanes/shoulder') laneState(context).on('change.road-field-shoulder', draw);
        return impl;
    };
    // one road at a time: with several selected, iD's own fields are there instead
    (type as any).supportsMultiselection = false;
    return type;
}


/** Which fields a road shows from the start, and which wait in "Add field" until tagged or picked */
function placeFor(id: string, highway: string): 'fields' | 'more' | null {
    const motorway = highway === 'motorway';
    switch (id) {
        case 'lanes/counts':
        case 'lanes/maxspeed': return 'fields';
        case 'lanes/centre_line': return ['motorway', 'motorway_link', 'trunk_link', 'primary_link', 'secondary_link', 'tertiary_link'].includes(highway) ? 'more' : 'fields';
        case 'lanes/minspeed': return motorway ? 'fields' : 'more';
        case 'lanes/shoulder': return motorway || highway === 'trunk' ? 'fields' : 'more';
        case 'lanes/sidewalk': return sidewalkExpectedHighways.has(highway) ? 'fields' : 'more';
        case 'lanes/cycleway': return 'more';
        case 'lanes/parking': return ['residential', 'living_street'].includes(highway) ? 'fields' : 'more';
        case 'lanes/managed': return motorway ? 'fields' : canBeManaged({ highway }) ? 'more' : null;
        case 'lanes/advisory':
        case 'lanes/practical':
        case 'lanes/structure':
        case 'lanes/maxspeed_hgv':
        case 'lanes/maxspeed_conditional':
        case 'lanes/priority':
        case 'lanes/junction':
        case 'lanes/width_ends':
        case 'lanes/placement': return 'more';
        // (iD has its destination fields on every link road from the start)
        case 'lanes/destination_sign': return highway.endsWith('_link') ? 'fields' : 'more';
        case 'lanes/motorroad': return ['trunk', 'primary', 'secondary'].includes(highway) ? 'more' : null;
    }
    return null;
}

/** iD's fields Lane Studio's replace on the roads it edits */
const replacedFields = ['lanes', 'maxspeed', 'minspeed', 'sidewalk', 'cycleway', 'parking/side/parking', 'parking/side/orientation',
    'destination/ref_oneway', 'destination/symbol_oneway'];
/** iD's fields replaced where they stand, by Lane Studio's field for the same tags */
const replacedInPlace: Record<string, string> = { junction_line: 'lanes/junction', structure: 'lanes/structure', 'maxspeed/advisory': 'lanes/advisory', 'maxspeed/hgv': 'lanes/maxspeed_hgv',
    destination_oneway: 'lanes/destination_sign' };

/**
 * Registers Lane Studio's road fields with iD (as field types and fields) and puts them in the presets of the roads
 * Lane Studio edits, among iD's own fields in place of iD's for the same tags: the number of lanes and the centre line
 * where iD has Lanes, the speed limits where iD has its speed limit, and the roadside after iD's fields.
 */
export function laneStudioRoadFields() {
    for (const def of roadFieldDefs) (uiFields as any)[`lanes_${def.id.slice('lanes/'.length)}`] = roadFieldType(def);
    // iD's Allowed Access field, on every feature it is on, with every transport mode and value the wiki lists
    (uiFields as any).access = uiFieldLanesAccess;
    presetManager.ensureLoaded().then(() => {
        const access = presetManager.field('access') as any;
        if (access) {
            const keys: string[] = access.keys;
            // its bin and undo cover every access key tagged, as well as the rows it starts with
            access.allKeys = (tags: Tags) => [...new Set([...keys, ...taggedAccessKeys(tags ?? {})])];
            access.terms = () => [...keys, 'access', 'hgv', 'psv', 'bus', 'goods', 'delivery', 'destination', 'customers', 'private'];
            access.referenceComponent = () => fieldReference('road_access', 'access');
        }
        presetManager.merge({
            fields: Object.fromEntries(roadFieldDefs.map(def => [def.id, {
                type: `lanes_${def.id.slice('lanes/'.length)}`, keys: def.keys, geometry: ['line'], label: def.id
            }])) as any
        });
        for (const def of roadFieldDefs) {
            const field = presetManager.field(def.id) as any;
            if (!field) continue;
            field.label = () => t.append(def.label);
            field.title = () => t(def.label);
            field.terms = () => [...def.keys, t(def.label).toLowerCase()];
            field.allKeys = (tags: Tags) => [...new Set([...def.keys, ...Object.keys(tags ?? {}).filter(def.owns)])];
            field.referenceComponent = () => fieldReference(def.info, def.id.replace('/', '-'));
        }
        for (const preset of presetManager.collection as any[]) {
            const highway = preset.tags?.highway;
            if (!laneRoadHighways.has(highway) || preset.suggestion || !preset.geometry?.includes('line')) continue;
            arrangeFields(preset.originalFields, preset.originalMoreFields, highway);
        }
    }).catch(() => { /* without presets there are no fields to add to */ });
}

/** A road preset's fields with Lane Studio's in place of iD's for the same tags (both lists are changed in place) */
export function arrangeFields(fields: string[], more: string[], highway: string) {
    const place = (id: string) => placeFor(id, highway);
    // iD's structure and advisory speed fields give way to Lane Studio's, where they stand
    for (const list of [fields, more]) list.forEach((id, k) => { if (replacedInPlace[id]) list[k] = replacedInPlace[id]; });
    // the number of lanes, the centre line and the speed limits together, where iD has the first of Lanes or its
    // speed limit, else after oneway (or the name)
    const road = ['lanes/counts', 'lanes/centre_line', 'lanes/maxspeed', 'lanes/minspeed'].filter(id => place(id) === 'fields');
    const first = fields.findIndex(id => id === 'lanes' || id === 'maxspeed');
    const result = fields.filter(id => !replacedFields.includes(id));
    let at = first >= 0 ? fields.slice(0, first).filter(id => !replacedFields.includes(id)).length : -1;
    if (at < 0) {
        const anchors = ['name', 'ref_road_number', 'service', 'oneway', 'oneway_yes'].map(id => result.indexOf(id));
        const best = Math.max(...anchors);
        at = best >= 0 ? best + 1 : 0;
    }
    result.splice(at, 0, ...road);
    // the roadside after iD's fields
    for (const id of ['lanes/shoulder', 'lanes/sidewalk', 'lanes/parking', 'lanes/managed']) {
        if (place(id) === 'fields' && !result.includes(id)) result.push(id);
    }
    const others = more.filter(id => !replacedFields.includes(id));
    for (const def of roadFieldDefs) {
        if (place(def.id) === 'more' && !result.includes(def.id) && !others.includes(def.id)) others.push(def.id);
    }
    fields.splice(0, fields.length, ...result);
    more.splice(0, more.length, ...others);
}
