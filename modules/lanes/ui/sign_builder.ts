import { dispatch as d3_dispatch } from 'd3-dispatch';

import { actionAddMember } from '../../actions/add_member';
import { actionChangeTags } from '../../actions/change_tags';
import { t } from '../../core/localizer';
import { geoSphericalDistance } from '../../geo';
import { modeSelect } from '../../modes/select';
import type { NodeId, OsmEntity, osmNode, osmRelation, osmWay, RelationId, WayId } from '../../osm';
import { presetManager } from '../../presets';
import { uiFields } from '../../ui/fields';
import { utilHighlightEntities } from '../../util';
import { utilDisplayLabel } from '../../util/utilDisplayLabel';
import { actionAddDestinationSign, destinationSign, signApproaches, signNode, signRelations } from '../actions/destination_sign';
import { laneDriveSide } from '../core/drive_side';
import { isLaneRoad } from '../core/roads';
import { roadCountry } from '../core/speed_unit';
import type { SignLane } from '../engine/direction_sign';
import { laneOneway, parseLanes, type LaneDirection, type LaneModel } from '../model';
import {
    minorNumbers, readDestinationKey, readRelationSign, readSign, relationColumns, signModes, signsOn, usualLook, writeRelationSign, writeSign,
    type SignAt, type SignColumns
} from '../model/destination_sign';
import { drawnLaneKind } from '../model/kinds';
import { laneStudio } from '../studio/studio';
import { accessModeName } from './access_field';
import { choiceButtons, fieldNote, fieldReference, inlineChoice, laneSuggestions } from './lane_fields';
import { drawLaneSigns, signWords, type SignLooks } from './sign_preview';
import { roleRows } from './role_rows';
import { signEditor } from './sign_editor';

type Selection = d3.Selection<any>;

/*
 * The sign builder (plan: Destinations): what the signs for a road say, as the wiki tags it. A sign every approach sees
 * is tagged on the road leaving the junction (`destination`, with `:forward` or `:backward` on a two-way road), what the
 * lanes' signs say before it on the lanes (`destination:lanes`), and a sign seen from one road alone is a
 * `type=destination_sign` relation. It is in the road's fields, in the Signs mode (which has the lanes' too), in the
 * junction panel and on the relation itself.
 */

/** What is being looked at of each road's signs, kept as the sidebar draws them again */
interface Looking { direction?: 'forward' | 'backward'; lanes?: number[]; mode: string; approaches?: boolean }
const looking = new Map<string, Looking>();

export const signLooks = (way: osmWay, graph: iD.Graph): SignLooks => {
    const country = roadCountry(way, graph) ?? '';
    return { country, usual: usualLook(country, way.tags.highway ?? ''), minor: minorNumbers(way.tags) };
};

/** What is at the foot of the signs over a road's lanes one way: their arrows, and who each is kept for */
export const signLanes = (model: LaneModel, tags: Tags, direction: LaneDirection): SignLane[] => model.lanes[direction].map(({ values }) => {
    const kind = drawnLaneKind(values, tags, direction);
    return { turn: values['turn:lanes'], use: kind === 'general' || kind === 'variable' ? '' : kind };
});

/** Suggestions for a sign's lists: the places and road numbers signed or named nearby */
export const signSuggestions = (context: iD.Context, way: osmWay | undefined) => (column: string) => {
    if (!way) return [];
    const base = column.replace(/:to$/, '');
    return laneSuggestions(context, way, base ? `destination:${base}` : 'destination');
};

export interface SignBuilderOptions {
    /** the lanes' signs too, each on its own */
    lanes?: boolean;
    /** the one way its traffic goes that is asked about (out of the junction clicked) */
    direction?: 'forward' | 'backward';
}

/** Looks at one of a road's signs the next time its builder is drawn */
export function lookAtSign(wayID: string, look: Partial<Looking>) {
    const before = looking.get(wayID);
    if (looking.size > 500) looking.clear();
    looking.set(wayID, { mode: '', ...before, ...look });
}

/** the builders in the sidebar now, by their road, and the road whose sign was clicked on the map, to scroll to once drawn */
let drawn: { wayID: string; node: HTMLElement; redraw: () => void }[] = [];
let reveal: string | null = null;

/** Opens a road's sign, clicked on the map, in its Direction sign field: what is changed there changes the sign */
export function editDrawnSign(context: iD.Context, wayID: WayId, sign: { direction: 'forward' | 'backward'; lanes: boolean }) {
    lookAtSign(wayID, { direction: sign.direction, lanes: sign.lanes ? [0] : undefined });
    reveal = wayID;
    const ids = context.selectedIDs();
    if (ids.length !== 1 || ids[0] !== wayID) context.enter(modeSelect(context, [wayID]) as any);
    drawn = drawn.filter(builder => builder.node.isConnected);
    for (const builder of drawn) if (builder.wayID === wayID) builder.redraw();
}

/** Draws the builder for a road */
export function signBuilder(context: iD.Context, parent: Selection, wayID: WayId, options: SignBuilderOptions = {}) {
    const box = parent.append('div').attr('class', 'lanes-sign-builder');
    const redraw = () => {
        box.selectAll('*').remove();
        draw();
    };
    const node = box.node() as HTMLElement;
    drawn = [...drawn.filter(builder => builder.node.isConnected), { wayID, node, redraw }];
    function draw() {
        if (reveal === wayID) {
            // (once the sidebar has finished drawing: a later drawing of it may have taken this one's place)
            setTimeout(() => {
                if (reveal !== wayID || !node.isConnected) return;
                reveal = null;
                (node.closest('.form-field') ?? node).scrollIntoView({ block: 'nearest' });
            }, 50);
        }
        const graph = context.graph();
        const way = graph.hasEntity(wayID) as osmWay | undefined;
        if (!way) return;
        const look: Looking = looking.get(wayID) ?? { mode: '' };
        const set = (change: Partial<Looking>) => {
            if (looking.size > 500) looking.clear();
            looking.set(wayID, { ...look, ...change });
            redraw();
        };
        const oneway = laneOneway(way.tags);
        const tagged = signsOn(way.tags);
        const travel: 'forward' | 'backward' = oneway || options.direction || look.direction ||
            (tagged.some(s => s.direction === 'backward') && !tagged.some(s => s.direction === 'forward') ? 'backward' : 'forward');
        // (a one-way road's key has no direction, unless it is tagged with one)
        const directed = (['', ':lanes'] as const).some(l => way.tags[`destination${l}:${travel}`] !== undefined);
        const direction: LaneDirection | undefined = oneway && !directed ? undefined : travel;

        if (!oneway && !options.direction) {
            choiceButtons(box, (['forward', 'backward'] as const).map(value => ({ value, label: t(`_lanes.section.counts.${value}`) })), travel,
                value => set({ direction: value, lanes: undefined }));
        }
        const model = parseLanes(way.tags, { driveSide: laneDriveSide(way, graph) });
        const count = model.lanes[travel].length;
        const kept = options.lanes ? (look.lanes ?? []).filter(lane => lane < count) : [];
        /** the lanes whose signs are edited, left to right, or none for the whole road's */
        const picked = kept.length ? kept.sort((a, b) => a - b) : undefined;
        const pick = (lane: number, event: MouseEvent) => {
            const several = event.shiftKey || event.metaKey || event.ctrlKey;
            const others = (picked ?? []).filter(other => other !== lane);
            set({ lanes: !several ? [lane] : picked?.includes(lane) && others.length ? others : [...others, lane] });
        };
        if (options.lanes && count) {
            choiceButtons(box, [
                { value: 'road', label: t('_lanes.sign_builder.whole_road'), tip: t('_lanes.sign_builder.whole_road_tip') },
                ...Array.from({ length: count }, (_v, i) => ({ value: String(i), label: t('_lanes.sign_builder.lane', { n: i + 1 }), tip: t('_lanes.sign_builder.lane_tip', { n: i + 1 }) })),
                ...(count > 1 ? [{ value: 'all', label: t('_lanes.sign_builder.all_lanes'), tip: t('_lanes.sign_builder.all_lanes_tip') }] : [])
            ], !picked ? ['road'] : picked.length === count && count > 1 ? [...picked.map(String), 'all'] : picked.map(String), (value, event) => {
                if (value === 'road') set({ lanes: undefined });
                else if (value === 'all') set({ lanes: Array.from({ length: count }, (_v, i) => i) });
                else pick(Number(value), event);
            });
            if (picked && count > 1) fieldNote(box, t('_lanes.sign_builder.pick_lanes'));
        }
        whoFor(context, box, wayID, look.mode, [...new Set(tagged.map(s => s.mode).filter(Boolean))], mode => set({ mode }));

        const road: SignAt = { mode: look.mode, direction };
        const signsAt: SignAt[] = picked?.map(lane => ({ ...road, lane, lanes: count })) ?? [road];
        const looks = signLooks(way, graph);
        const suggestions = signSuggestions(context, way);
        signEditor(context, box, {
            id: `${way.id}-${look.mode}-${travel}-${picked?.join('_') ?? 'road'}`, signs: signsAt.map(at => readSign(way.tags, at)), ...looks, suggest: suggestions,
            // the lanes' signs beside each other, as they stand
            preview: picked && (to => drawLaneSigns(to, Array.from({ length: count }, (_v, lane) => readSign(way.tags, { ...road, lane, lanes: count })),
                signLanes(model, way.tags, travel), looks, picked, pick)),
            onChange: changes => {
                const tags = changes.reduce((to, changed, i) => Object.entries(changed).reduce((next, [column, value]) => writeSign(next, signsAt[i], column, value), to), way.tags);
                context.perform(actionChangeTags(way.id, tags), t('_lanes.annotation.destination'));
                redraw();
            }
        });
        // (tagged with no direction on a two-way road, which says nothing of who sees it: the check in Issues)
        if (!oneway && tagged.some(s => !s.direction)) {
            const key = Object.keys(way.tags).find(k => readDestinationKey(k)?.direction === undefined && readDestinationKey(k))!;
            fieldNote(box, t('_lanes.sign_builder.undirected', { key }), 'lanes-suggestion');
        }
        if (!picked) drawApproaches(way, travel, look, set);
        if (!options.lanes && count > 1) {
            box.append('div').attr('class', 'lanes-hours-actions').append('button').attr('type', 'button').text(t('_lanes.sign_builder.by_lane'))
                .attr('title', t('_lanes.sign_builder.by_lane_tip')).on('click', () => openSignBuilder(context, way.id, { direction: travel, lanes: [0] }));
        }
    }

    /** The signs only one approach sees, each a relation, and one more of them */
    function drawApproaches(way: osmWay, travel: 'forward' | 'backward', look: Looking, set: (change: Partial<Looking>) => void) {
        const graph = context.graph();
        const node = signNode(way, travel);
        const light = (element: Selection, id: string) => element
            .on('mouseenter', () => utilHighlightEntities([id as OsmEntity['id']], true, context))
            .on('mouseleave', () => utilHighlightEntities([id as OsmEntity['id']], false, context));
        const relations = signRelations(graph, way);
        const part = box.append('div').attr('class', 'lanes-sign-approaches');
        const list = part.append('ul').attr('class', 'speed-missing-list');
        for (const relation of relations) {
            const from = relation.members.filter(m => m.role === 'from').map(m => graph.hasEntity(m.id as WayId)).filter(e => !!e) as OsmEntity[];
            const button = list.append('li').append('button').attr('type', 'button').attr('class', 'speed-missing-road');
            button.append('span').text(from.length ? t('_lanes.sign_builder.seen_from', { road: from.map(e => utilDisplayLabel(e, graph)).join(', ') }) : t('_lanes.sign_builder.seen_from_all'));
            button.append('span').attr('class', 'speed-key-count').text(signWords(readRelationSign(relation.tags)));
            light(button, relation.id).on('click', () => {
                utilHighlightEntities([relation.id], false, context);
                context.enter(modeSelect(context, [relation.id]) as any);
            });
        }
        const approaches = signApproaches(graph, way, node);
        if (approaches.length < 2) return;
        if (!look.approaches) {
            part.append('div').attr('class', 'lanes-hours-actions').append('button').attr('type', 'button').text(t('_lanes.sign_builder.from_one'))
                .attr('title', t('_lanes.sign_builder.from_one_tip')).on('click', () => set({ approaches: true }));
            return;
        }
        fieldNote(part, t('_lanes.sign_builder.from_which'));
        const pick = part.append('div').attr('class', 'lanes-hours-actions');
        for (const approach of approaches) {
            const button = pick.append('button').attr('type', 'button').text(utilDisplayLabel(approach.way, graph));
            light(button, approach.way.id).on('click', () => {
                utilHighlightEntities([approach.way.id], false, context);
                looking.set(way.id, { ...look, approaches: false });
                // (it starts as the sign everyone sees says, to change to what this one does)
                const said = readSign(way.tags, { direction: laneOneway(way.tags) ? undefined : travel });
                const tags = Object.entries(said).reduce((next, [column, value]) => writeRelationSign(next, column, value), {} as Tags);
                const relation = destinationSign(way, node, approach, tags);
                context.perform(actionAddDestinationSign(relation), t('_lanes.annotation.destination_sign'));
                context.enter(modeSelect(context, [relation.id]) as any);
            });
        }
    }
    draw();
    return { redraw };
}

/** Who a sign is for: everyone, or one kind of traffic (`destination:hgv`; on a relation `hgv=yes`) */
function whoFor(context: iD.Context, box: Selection, id: string, current: string, tagged: string[], onPick: (mode: string) => void) {
    const line = box.append('div').attr('class', 'lanes-sign-who');
    line.append('span').text(t('_lanes.sign_builder.who'));
    inlineChoice(context, line, `sign-who-${id}`, t('_lanes.sign_builder.who'), ['', ...new Set([...tagged, current, ...signModes].filter(Boolean))].map(mode => {
        const name = mode ? accessModeName(mode) : t('_lanes.sign_builder.everyone');
        return { value: mode, label: tagged.includes(mode) ? `${name} •` : name };
    }), current, onPick);
}

/** Opens the builder for a road in the Signs mode, where its lanes' signs are too */
export function openSignBuilder(context: iD.Context, wayID: WayId, look: Partial<Looking>) {
    lookAtSign(wayID, look);
    // (before the mode's panel is drawn, which shows it)
    pickSignRoad(context, wayID);
    const studio = laneStudio(context);
    studio.setMode('signs');
    const tool = studio.tools().find(x => x.id === 'destination_sign');
    if (tool && !tool.active?.()) studio.press(tool);
}

const roadPicked = new WeakMap<iD.Context, WayId>();
/** The road the Signs mode's builder is of */
export const signRoad = (context: iD.Context) => {
    const id = roadPicked.get(context);
    return id && context.hasEntity(id) ? id : undefined;
};
export function pickSignRoad(context: iD.Context, wayID: WayId) {
    roadPicked.set(context, wayID);
    laneStudio(context).changed();
}


/* ---------- on a destination_sign relation ---------- */

const ownsRelationKey = (key: string) => (relationColumns as readonly string[]).includes(key) || (!!readDestinationKey(key) && !key.endsWith(':conditional'));

function drawRelation(context: iD.Context, wrap: Selection, relation: osmRelation) {
    const graph = context.graph();
    const member = (role: string) => relation.members.filter(m => m.role === role).map(m => graph.hasEntity(m.id as WayId)).filter(e => !!e) as OsmEntity[];
    const road = [...member('to'), ...member('from')].find(e => isLaneRoad(e)) as osmWay | undefined;
    const looks: SignLooks = road ? { ...signLooks(road, graph), relation: true } : { usual: usualLook('', ''), country: '', relation: true };
    const retag = (tags: Tags) => context.perform(actionChangeTags(relation.id, tags), t('_lanes.annotation.destination_sign'));
    const forModes = signModes.filter(mode => relation.tags[mode] === 'yes');
    whoFor(context, wrap, relation.id, forModes[0] ?? '', [...forModes], mode => {
        const tags = { ...relation.tags };
        for (const other of forModes) delete tags[other];
        if (mode) tags[mode] = 'yes';
        retag(tags);
    });
    signEditor(context, wrap, {
        id: relation.id, signs: [readRelationSign(relation.tags)], ...looks, suggest: signSuggestions(context, road),
        onChange: ([changed]: SignColumns[]) => retag(Object.entries(changed).reduce((next, [column, value]) => writeRelationSign(next, column, value), relation.tags))
    });

    roleRows(context, wrap, relation, [
        { role: 'from', kinds: ['way', 'node'], several: true }, { role: 'intersection', kinds: ['node'] }, { role: 'to', kinds: ['way'] }, { role: 'sign', kinds: ['node'] }
    ]);

    // where it stands: a sign or guidepost mapped nearby, added with the role `sign`
    const near = member('intersection')[0] as osmNode | undefined ?? (road && graph.hasEntity(road.first()) as osmNode | undefined);
    if (!near || member('sign').length) return;
    const isSign = (e: OsmEntity) => e.type === 'node' && (!!e.tags.traffic_sign || e.tags.information === 'guidepost');
    const signs = (context.history().intersects(near.extent(graph).padByMeters(100)) as OsmEntity[]).filter(isSign) as osmNode[];
    const nearest = signs.map(node => ({ node, metres: geoSphericalDistance(node.loc, near.loc) })).sort((a, b) => a.metres - b.metres).slice(0, 3);
    if (!nearest.length) return;
    fieldNote(wrap, t('_lanes.sign_builder.stands_at'));
    const pick = wrap.append('div').attr('class', 'lanes-hours-actions');
    for (const { node, metres } of nearest) {
        pick.append('button').attr('type', 'button').text(`${utilDisplayLabel(node, graph)}, ${Math.round(metres)} m`)
            .on('mouseenter', () => utilHighlightEntities([node.id], true, context))
            .on('mouseleave', () => utilHighlightEntities([node.id], false, context))
            .on('click', () => {
                utilHighlightEntities([node.id], false, context);
                context.perform(actionAddMember(relation.id, { id: node.id as NodeId, type: 'node', role: 'sign' } as any, undefined as any), t('_lanes.annotation.destination_sign'));
            });
    }
}

/** iD's field type for a destination_sign relation: the sign builder */
function uiFieldLanesDestinationRelation(_field: any, context: iD.Context) {
    const dispatch = d3_dispatch('change');
    let _wrap: Selection | null = null;
    let _ids: string[] = [];
    const impl: any = (selection: Selection) => {
        const wrap = selection.selectAll('.form-field-input-wrap').data([0]);
        _wrap = wrap.enter().append('div').attr('class', 'form-field-input-wrap lane-field-body').merge(wrap as any) as any;
    };
    impl.tags = () => {
        const relation = _ids.length === 1 ? context.hasEntity(_ids[0] as RelationId) as osmRelation | undefined : undefined;
        if (_wrap && relation) {
            _wrap.selectAll('*').remove();
            drawRelation(context, _wrap, relation);
        }
        return impl;
    };
    impl.entityIDs = (ids: string[]) => {
        _ids = ids;
        return impl;
    };
    impl.focus = () => (_wrap?.node() as HTMLElement | null)?.querySelector('input')?.focus();
    impl.on = (name: string, listener: any) => {
        dispatch.on(name as 'change', listener);
        return impl;
    };
    return impl;
}
(uiFieldLanesDestinationRelation as any).supportsMultiselection = false;

/** Puts the sign builder on destination_sign relations, in place of iD's text fields for the same tags */
export function laneStudioSignFields() {
    (uiFields as any).lanes_destination_relation = uiFieldLanesDestinationRelation;
    presetManager.ensureLoaded().then(() => {
        const id = 'lanes/destination_relation';
        presetManager.merge({ fields: { [id]: { type: 'lanes_destination_relation', keys: ['destination'], label: id } } as any });
        const field = presetManager.field(id) as any;
        const preset = presetManager.item('type/destination_sign') as any;
        if (!field || !preset) return;
        field.label = () => t.append('_lanes.sign_builder.title');
        field.title = () => t('_lanes.sign_builder.title');
        field.terms = () => ['destination', 'direction sign'];
        field.allKeys = (tags: Tags) => ['destination', ...Object.keys(tags ?? {}).filter(k => k !== 'destination' && ownsRelationKey(k))];
        field.referenceComponent = () => fieldReference('destination_sign', 'lanes-destination-relation');
        preset.originalFields.splice(0, preset.originalFields.length, id);
    }).catch(() => { /* without presets there are no fields to add to */ });
}
