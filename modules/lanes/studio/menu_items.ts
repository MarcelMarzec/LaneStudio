import { actionDeleteMember } from '../../actions/delete_member';
import { actionMoveMember } from '../../actions/move_member';
import { t } from '../../core/localizer';
import type { Vec2 } from '../../geo/vector';
import { modeAddArea } from '../../modes/add_area';
import { modeAddLine } from '../../modes/add_line';
import { modeAddPoint } from '../../modes/add_point';
import { modeSelect } from '../../modes/select';
import type { EntityId, NodeId, OsmEntity, RelationId, WayId } from '../../osm';
import type { osmRelation } from '../../osm/relation';
import type { osmWay } from '../../osm/way';
import { presetManager } from '../../presets';
import { uiCmd } from '../../ui/cmd';
import { drawAuxiliaryGeometry } from '../../ui/edit_menu';
import { utilDisplayName, utilHighlightEntities } from '../../util';
import { utilDisplayLabel } from '../../util/utilDisplayLabel';
import { actionArrange } from '../actions/arrange_features';
import { actionChangeLanes } from '../actions/change_lanes';
import { actionSectionRoundabout, roundaboutRing, sectionRoundaboutPlan, type SectionAt } from '../actions/section_roundabout';
import { actionSplitAt } from '../actions/split_at';
import { actionTraceRoadArea } from '../actions/trace_road_area';
import { laneDriveSide } from '../core/drive_side';
import { removeSelectedLanes } from '../core/lane_keys';
import { laneRouting } from '../core/lane_routing';
import { laneNumbers, laneState } from '../core/lane_state';
import { highwayRank, isLaneRoad } from '../core/roads';
import { roadCountry, roadSpeedUnit } from '../core/speed_unit';
import { laneEngineJunctionAt, laneEngineRoadOf } from '../engine/bridge';
import { laneEngineCanvasStats, laneEnginePick } from '../engine/canvas';
import type { JunctionHandles } from '../engine/protocol';
import type { LineUp, Spread } from '../geometry/arrange';
import { offsetFromWay } from '../geometry/way_offset';
import {
    formatTurn, insertLane, laneCount, laneKindOf, laneRefOf, laneValue, parseLanes, parseTurn, sameLaneRef, setLaneKind,
    setLaneValue, type LaneRef
} from '../model';
import { accessPicks, withoutAccess } from '../model/access_picks';
import { isCarPark } from '../model/car_park';
import { isRoadJunction, junctionRoads } from '../osm/next_junction';
import { pieceEnd, routePieces } from '../osm/route_gaps';
import {
    pickValue, speedPickLabel, speedText, speedTypesFor, withRoadSpeed, type SpeedPick
} from '../ui/speed_roundels';

import { alignNeeds } from './arrange_tools';
import { applyTo, flash, type ApplyTarget, type Applied } from './apply';
import type { Command } from './command_list';
import { addDocksAs } from './docks';
import { studioKey } from './keys';
import { junctionTools } from './mode_connect';
import { traceRoadArea } from './mode_draw';
import { rowLimits } from './mode_speed';
import { openPane, openSection } from './panes';
import { pressOnMap } from './press_on_map';
import { addSelected, addTarget, relationName } from './relation_tools';
import { applyRule } from './rule_panel';
import { shape, type ToolID } from './shape_tools';
import { addSpacesAs } from './spaces';
import { copyTags, operationProblem, pasteTags, plainWords, runOperation, tagsCopied, type IDOperation } from './shared';
import { laneStudio } from './studio';
import { todoList } from './todo';
import { studioTool, tagsChange } from './tools';

export type { IDOperation };

/*
 * What the right-click menu has for what was clicked (rework step 8e). First what is done most to that kind of thing,
 * always in the same order, then the rest of iD's operations, the tags and what is the same everywhere. An item that
 * can't be used stays, greyed, with its reason.
 */

export interface MenuClick {
    loc: Vec2;
    /** in the map's pixels */
    point: Vec2;
    operations: IDOperation[];
    /** the items have changed: the engine has answered */
    changed(): void;
}

export interface MenuTarget {
    /** what was clicked, in words */
    title: string;
    items(): Command[];
    close?(): void;
}

const say = (key: string, replacements: Record<string, string | number> = {}) => t(`_lanes.menu.${key}`, replacements);
const onEngine = () => laneEngineCanvasStats().layer === 'lanes';
const needsMap = () => (onEngine() ? null : t('_lanes.studio.needs_engine_map'));

/** The lane drawn at a point: the new engine's while its map is on, else the lanes layer's; of a way given, if one is */
function laneAt(context: iD.Context, point: Vec2, wayID?: string): { way: osmWay; ref: LaneRef } | null {
    const drawn = onEngine() ? laneEnginePick(point[0], point[1]) : null;
    const found = drawn?.way ? { id: drawn.way, ref: laneRefOf(drawn.ref) } : (() => {
        const lane = laneRouting(context).laneAt(point);
        return lane?.kind === 'lane' ? { id: lane.wayID as string, ref: lane.ref } : null;
    })();
    if (!found?.ref || (wayID && found.id !== wayID)) return null;
    const way = context.hasEntity(found.id as WayId) as osmWay | undefined;
    return way && isLaneRoad(way) && parseLanes(way.tags).lanes[found.ref.direction][found.ref.index] ? { way, ref: found.ref } : null;
}

/** one of iD's operations as an item: its name, key and reason in iD's words, its features lit while it is pointed at */
function operationItem(context: iD.Context, operation: IDOperation): Command {
    return {
        id: operation.id, className: `edit-menu-item edit-menu-item-${operation.id}`,
        label: plainWords(operation.title), key: operation.keys[0],
        tip: plainWords(operation.tooltip()),
        disabled: () => operationProblem(operation),
        lit(on) {
            if (operation.relatedEntityIds) utilHighlightEntities(operation.relatedEntityIds() as EntityId[], on, context);
            if (operation.getAuxiliaryGeometry) drawAuxiliaryGeometry(context, on ? operation.getAuxiliaryGeometry() : []);
        },
        run: () => runOperation(operation)
    };
}

/** an area that is part of a road (`area:highway`, an island), which its lanes are drawn over */
function onRoadArea(context: iD.Context, id?: EntityId): boolean {
    const entity = id && context.hasEntity(id);
    return !!entity && entity.type !== 'node' && entity.geometry(context.graph()) === 'area' &&
        (!!entity.tags['area:highway'] || !!entity.tags.highway || entity.tags.traffic_calming === 'island');
}

/** What was clicked, and what can be done with it; a lane that was clicked is selected first, with its road */
export function menuFor(context: iD.Context, click: MenuClick): MenuTarget | null {
    let { operations } = click;
    let ids = context.selectedIDs() as EntityId[];
    const modeID = context.mode()?.id ?? '';
    // (a note, a photo or a mode of its own has its own right click, or none)
    if (!['browse', 'select'].includes(modeID)) return null;

    const state = laneState(context);
    // (an area of the road itself, such as a traffic island, gives way to the lane the pointer is on)
    const lane = ids.length > 1 ? null : laneAt(context, click.point, onRoadArea(context, ids[0]) ? undefined : ids[0]);
    if (lane) {
        if (ids[0] !== lane.way.id) {
            context.enter(modeSelect(context, [lane.way.id]));
            ids = [lane.way.id];
            operations = (context.mode() as unknown as { operations(): IDOperation[] }).operations();
            operations.forEach(operation => operation.point?.(click.point));
        }
        const selected = state.selected();
        if (!selected || selected.wayID !== lane.way.id || !selected.refs.some(ref => sameLaneRef(ref, lane.ref))) state.select(lane.way.id, [lane.ref]);
    }

    const rest = new Map(operations.map(operation => [operation.id, operation]));
    /** iD's operations by id, each once: those not asked for come after, in iD's order */
    const take = (...wanted: string[]): Command[] => wanted.flatMap(id => {
        const operation = rest.get(id);
        rest.delete(id);
        return operation ? [operationItem(context, operation)] : [];
    });
    const tool = (id: ToolID, more: Partial<Command> = {}): Command => ({ ...shape(context, id), heading: undefined, ...more });
    const here = (id: ToolID, label: string, first?: () => void): Command => {
        const at = shape(context, id);
        return { ...at, label, run: () => { first?.(); at.run?.(); pressOnMap(context, click.loc); } };
    };

    const entity = ids.length === 1 ? context.hasEntity(ids[0]) as OsmEntity | undefined : undefined;
    const road = isLaneRoad(entity) ? entity : null;
    const nodeRoads = entity?.type === 'node' ? (context.graph().parentWays(entity) as osmWay[]).filter(way => isLaneRoad(way)) : [];
    const junction = entity?.type === 'node' && isRoadJunction(context.graph(), entity.id as NodeId) ? entity.id as NodeId : null;

    const groups: (() => Command[])[] = [];
    let title: string;
    if (!ids.length) {
        title = say('empty');
        groups.push(emptyMap(context, click, take, here));
    } else if (ids.length > 1 || !entity) {
        title = say('several', { n: ids.length });
        groups.push(several(context, ids, tool));
    } else {
        title = junction ? say('junction', { roads: junctionRoads(context.graph(), junction).join(' / ') })
            : utilDisplayLabel(entity, context.graph()) as string;
        if (road && lane) {
            const refs = state.selected()?.refs ?? [lane.ref];
            title = say('lane_of', { lanes: laneNumbers(context, road, refs), road: title });
            groups.push(laneItems(context, road, click));
        }
        if (road) groups.push(roadItems(context, road, click, !!lane, tool, take));
        if (junction) groups.push(junctionItems(context, junction, nodeRoads, click));
        const outline = entity.type === 'way' ? (entity as osmWay).isClosed() : entity.type === 'relation' && (entity as osmRelation).isMultipolygon();
        if (isCarPark(entity) || entity.tags.service === 'parking_aisle' || entity.tags.amenity === 'parking_space') {
            groups.push(() => [
                tool('fill_spaces', { label: say('fill') }), here('parking_spaces', say('row_here'), () => addSpacesAs('row')),
                { ...here('parking_spaces', say('space_here'), () => addSpacesAs('one')), id: 'space_here' }, tool('count_capacity')
            ]);
        }
        if (outline) {
            groups.push(() => [
                ...take('orthogonalize'),
                tool('terrace', { label: `${tool('terrace').label}…` }), tool('extrude'), tool('scale'),
                ...(entity.tags.building ? [
                    here('docks', say('docks_here'), () => addDocksAs('row')), { ...here('docks', say('dock_here'), () => addDocksAs('one')), id: 'dock_here' }
                ] : []), ...take('extract')
            ]);
        } else if (entity.type === 'way' && !road) {
            groups.push(() => [tool('improve_way'), ...take('straighten', 'reverse', 'continue')]);
        }
        groups.push(routeItems(context, entity));
    }
    groups.push(openRelationItems(context, ids));

    // the rest: iD's own operations, then what is the same everywhere (deleting comes last)
    const remove = take('delete');
    // (taken by the groups as they are first listed)
    let others: Command[] | null = null;
    const last = (): Command[] => {
        if (!ids.length) return [];
        others ??= [...rest.values()].map(operation => operationItem(context, operation));
        return others;
    };
    const tagItems = (): Command[] => {
        if (!ids.length) return [];
        const todo = todoList(context);
        return [
            studioTool('copy_tags', { key: uiCmd('⌘⇧C'), run: () => copyTags(context) }),
            studioTool('paste_tags', {
                key: uiCmd('⌘⇧V'), disabled: () => (tagsCopied() ? null : t('_lanes.studio.no_tags_copied')), run: () => pasteTags(context)
            }),
            studioTool('todo_add', { run: () => todo.add(ids) })
        ];
    };
    // (each of iD's operations is read once: asking whether one can run may try it out)
    const cached = new Map<Command, string | null>();
    const steady = (command: Command): Command => (command.disabled ? {
        ...command, disabled: () => {
            if (!cached.has(command)) cached.set(command, command.disabled!());
            return cached.get(command)!;
        }
    } : command);
    const list = () => {
        const all = groups.map(group => group());
        return [...all, last(), tagItems(), remove]
            .flatMap(group => group.map((command, i): Command => ({ ...steady(command), line: i === 0 })));
    };
    let items = list();
    const changed = click.changed;
    click.changed = () => {
        cached.clear();
        rest.clear();
        operations.filter(operation => operation.id !== 'delete').forEach(operation => rest.set(operation.id, operation));
        others = null;
        items = list();
        changed();
    };
    return { title, items: () => items, close: () => { click.changed = () => {}; } };
}

/** the arrows painted most, as the wiki's Key:turn has them, in the order the lanes stand in at a junction */
const arrowSets = [
    'left', 'left;through', 'through', 'through;right', 'right', 'left;right', 'left;through;right', 'slight_left', 'slight_right',
    'sharp_left', 'sharp_right', 'merge_to_left', 'merge_to_right', 'reverse', 'none'
];
const arrowWords = (value: string) => (value === 'none' ? t('_lanes.turn.none') : parseTurn(value).map(v => t(`_lanes.turn.${v}`)).join(' + '));

/** widths lanes are built to, in metres, offered before any other is typed */
const laneWidths = ['2.5', '2.75', '3', '3.25', '3.5', '3.65', '3.75'];

function laneItems(context: iD.Context, way: osmWay, click: MenuClick): () => Command[] {
    const state = laneState(context);
    const refs = () => state.selected()?.refs ?? [];
    const now = () => context.entity(way.id) as osmWay;
    const model = () => parseLanes(now().tags, { driveSide: laneDriveSide(now(), context.graph()) });
    const readOnly = (key: string) => () => (model().keys[key]?.readonly ? t('_lanes.studio.read_only') : null);
    /** the value every lane selected has, if they agree */
    const shared = (key: string) => {
        const values = new Set(refs().map(ref => laneValue(model(), ref, key)));
        return values.size === 1 ? [...values][0] ?? '' : null;
    };
    const set = (key: string, value: string, annotation: string) =>
        context.perform(actionChangeLanes(way.id, m => refs().reduce((next, ref) => setLaneValue(next, ref, key, value), m)), t(`_lanes.annotation.${annotation}`));
    const add = (side: 'left' | 'right') => {
        // beside the outermost lane selected on that side, going its way: its lanes count from the left of travel
        const all = refs();
        const beside = all.reduce((a, b) => ((side === 'left' ? b.index < a.index : b.index > a.index) ? b : a));
        const ref = { direction: beside.direction, index: beside.index + (side === 'right' ? 1 : 0) };
        context.perform(actionChangeLanes(way.id, m => insertLane(m, ref.direction, ref.index)), t('_lanes.annotation.add_lane'));
        state.select(way.id, [ref]);
    };
    const bus = () => refs().every(ref => laneKindOf(model(), ref) === 'bus');
    return () => [
        {
            id: 'arrows', label: say('arrows'), disabled: readOnly('turn:lanes'), words: 'turn:lanes',
            items: () => arrowSets.map(value => ({
                id: `arrows-${value}`, label: arrowWords(value), detail: value, active: () => shared('turn:lanes') === value,
                run: () => set('turn:lanes', shared('turn:lanes') === value ? '' : formatTurn(parseTurn(value)), 'turn')
            }))
        },
        {
            id: 'width', label: say('width'), disabled: readOnly('width:lanes'), words: 'width:lanes', tip: say('width_tip'),
            items: typed => {
                const own = parseFloat((typed ?? '').replace(',', '.'));
                const asked = own >= 0.5 && own <= 20 && !laneWidths.includes(String(own)) ? [String(own)] : [];
                return [...asked, ...laneWidths, ''].map(value => ({
                    id: `width-${value || 'none'}`, label: value ? say('metres', { n: value }) : say('no_width'),
                    active: () => !!value && shared('width:lanes') === value, run: () => set('width:lanes', value, 'width')
                }));
            }
        },
        {
            id: 'add_lane', label: t('_lanes.studio.tools.add_lane'),
            items: () => (['left', 'right'] as const).map(side => ({ id: `add_lane-${side}`, label: say(`add_${side}`), run: () => add(side) }))
        },
        {
            id: 'remove_lane', label: t('_lanes.studio.tools.remove_lane'), key: uiCmd('⌫'),
            disabled: () => (refs().length < laneCount(model()) ? null : t('_lanes.studio.last_lane')),
            run: () => { removeSelectedLanes(context); }
        },
        {
            id: 'bus_lane', label: bus() ? say('general_lane') : say('bus_lane'), words: 'bus:lanes',
            run: () => context.perform(actionChangeLanes(way.id, m => setLaneKind(m, refs(), bus() ? 'general' : 'bus')), t('_lanes.annotation.kind'))
        },
        splitHere(context, way, click.loc, 'lane_section'),
        { id: 'why', label: say('why'), tip: say('why_tip'), disabled: needsMap, run: () => openPane(context, 'lanes-why') }
    ];
}

/** splits the road level with where it was clicked, and selects the part from there on */
function splitHere(context: iD.Context, way: osmWay, loc: Vec2, id: 'lane_section' | 'split_road'): Command {
    const split = () => actionSplitAt(context.graph(), way.id, loc);
    return {
        id, label: id === 'lane_section' ? t('_lanes.studio.tools.lane_section') : say('split_here'),
        disabled: () => (split() ? null : t('_lanes.studio.at_the_end')),
        run: () => {
            const made = split();
            if (!made) return;
            context.perform(made.action, t(id === 'lane_section' ? '_lanes.annotation.lane_section' : 'operations.split.annotation.line'));
            const node = context.graph().entity(made.nodeID);
            const after = (context.graph().parentWays(node) as osmWay[]).find(w => w.first() === made.nodeID && (w.id === way.id || w.tags.highway === way.tags.highway));
            if (after) context.enter(modeSelect(context, [after.id]));
        }
    };
}

function roadItems(context: iD.Context, way: osmWay, click: MenuClick, onLane: boolean, tool: (id: ToolID) => Command, take: (...ids: string[]) => Command[]): () => Command[] {
    const graph = context.graph();
    const target = (): ApplyTarget => ({
        way: context.entity(way.id) as osmWay, lane: null, laneOnly: false, loc: click.loc as [number, number], graph: context.graph(),
        side: offsetFromWay(way, context.graph(), click.loc).offset < 0 ? 'left' : 'right'
    });
    const apply = (applied: (at: ApplyTarget) => Applied) => applyTo(context, { id: 'menu', apply: applied }, target());
    const tags = () => context.entity(way.id).tags;
    const [unit, country] = [roadSpeedUnit(way, graph), roadCountry(way, graph)?.toUpperCase()];
    let corridor: string[] | null = null;
    if (onEngine()) {
        laneEngineRoadOf(way.id).then(ways => {
            corridor = ways.map(w => w.way);
            click.changed();
        }).catch(() => { /* the engine stopped: Select corridor stays greyed */ });
    }
    const speeds = (typed?: string): Command[] => {
        const own = parseInt(typed ?? '', 10);
        const row = rowLimits(unit, country);
        const limits = [...(own >= 5 && own <= 160 && !row.includes(own) ? [own] : []), ...row];
        const item = (pick: SpeedPick, label: string, more: Partial<Command> = {}): Command => {
            const value = pickValue(pick);
            return {
                id: `speed-${pick.kind === 'type' ? pick.type : value || 'none'}`, label, detail: pick.kind === 'type' ? `maxspeed:type=${pick.type}` : undefined,
                active: () => (pick.kind === 'type' ? tags()['maxspeed:type'] === pick.type : !!value && tags().maxspeed === value),
                run: () => apply(at => tagsChange(at, withRoadSpeed(at.way.tags, pick), t('_lanes.annotation.speed'))), ...more
            };
        };
        return [
            ...limits.map(n => item({ kind: 'speed', n, unit }, speedText(n, unit))),
            ...speedTypesFor(country).map((type, i) => item({ kind: 'type', type }, speedPickLabel({ kind: 'type', type }), i ? {} : { line: true })),
            { ...item({ kind: 'none' }, say('no_limit')), line: true, disabled: () => (tags().maxspeed || tags()['maxspeed:type'] ? null : say('no_limit_tagged')) }
        ];
    };
    const access = (): Command[] => [
        ...accessPicks.map((pick): Command => ({
            id: `access-${pick.id}`, label: t(`_lanes.studio.tools.access_${pick.id}`), detail: pick.tags.map(tag => tag.join('=')).join(' + '),
            active: () => pick.tags.every(([key, value]) => tags()[key] === value),
            run: () => apply(at => applyRule(at, pick.tags, { lane: false, direction: false, times: '' }, t('_lanes.annotation.access')))
        })),
        {
            id: 'access-clear', label: t('_lanes.studio.tools.access_clear'), line: true,
            disabled: () => (JSON.stringify(withoutAccess(tags())) === JSON.stringify(tags()) ? say('no_access_tagged') : null),
            run: () => apply(at => tagsChange(at, withoutAccess(at.way.tags), t('_lanes.annotation.access')))
        }
    ];
    return () => [
        ...(onLane ? [] : [splitHere(context, way, click.loc, 'split_road')]),
        { id: 'speed', label: say('speed'), words: 'maxspeed', items: speeds },
        { id: 'access', label: say('access'), words: 'access restriction', items: access },
        tool('improve_way'),
        tool('fillet'),
        {
            id: 'corridor', label: say('corridor'), tip: say('corridor_tip'),
            disabled: () => needsMap() ?? (!corridor ? say('asking') : corridor.length > 1 ? null : say('one_way_road')),
            run: () => context.enter(modeSelect(context, corridor!))
        },
        ...take('reverse'),
        ...sectionItems(context, way),
        {
            id: 'trace_area', label: t('_lanes.studio.tools.trace_area'), tip: t('_lanes.studio.tips.trace_area'), disabled: needsMap,
            run: () => { traceRoadArea(context); }
        }
    ];
}

/** Section roundabout, on a roundabout's ring: what each way of splitting it would make is beside it */
export function sectionItems(context: iD.Context, way: osmWay | undefined): Command[] {
    if (!way || !roundaboutRing(context.graph(), way.id)) return [];
    return [{
        id: 'section_roundabout', label: say('section_roundabout'),
        items: () => (['arms', 'exits'] as SectionAt[]).map(at => {
            const plan = sectionRoundaboutPlan(context.graph(), way.id, at);
            const split = plan?.splitAt.length ?? 0;
            return {
                id: `section-${at}`, label: say(`section_${at}`),
                detail: plan ? say('section_plan', { n: plan.sections.length, relations: plan.relations.length }) : undefined,
                disabled: () => (split ? null : say('sectioned')),
                run: () => {
                    context.perform(actionSectionRoundabout(way.id, at), t('_lanes.annotation.section_roundabout'));
                    context.enter(modeSelect(context, [way.id]));
                    openSection(context, 'lanes-roundabout');
                }
            };
        })
    }];
}

function junctionItems(context: iD.Context, node: NodeId, roads: osmWay[], click: MenuClick): () => Command[] {
    let junction: JunctionHandles | null = null;
    if (onEngine()) {
        laneEngineJunctionAt(node).then(answer => {
            junction = answer;
            click.changed();
        }).catch(() => { /* the engine stopped: its items stay greyed */ });
    }
    const [noUTurns, , reset] = junctionTools(context, () => junction);
    const ring = roads.find(way => roundaboutRing(context.graph(), way.id));
    const needsJunction = () => needsMap() ?? (junction ? null : say('asking'));
    const main = [...roads].sort((a, b) => (highwayRank[b.tags.highway ?? ''] ?? 0) - (highwayRank[a.tags.highway ?? ''] ?? 0))[0];
    return () => [
        { id: 'junction_panel', label: say('junction_panel'), disabled: needsJunction, run: () => openSection(context, 'lanes-junction') },
        {
            id: 'connect', label: say('connect'), key: studioKey(context, 'mode.connect'),
            run: () => {
                laneStudio(context).setMode('connect');
                if (onEngine()) context.enter(modeSelect(context, [node]));
            }
        },
        ...sectionItems(context, ring),
        noUTurns,
        reset,
        {
            id: 'trace_junction', label: say('trace_junction'), tip: say('trace_junction_tip'),
            disabled: () => needsJunction() ?? (junction!.surface.length && main?.tags.highway ? null : say('no_surface')),
            run: () => {
                const { action, wayIDs } = actionTraceRoadArea(junction!.surface as Vec2[][], main!.tags.highway!);
                context.perform(action, t('_lanes.annotation.trace_road_area'));
                context.enter(modeSelect(context, wayIDs));
            }
        }
    ];
}

function several(context: iD.Context, ids: EntityId[], tool: (id: ToolID, more?: Partial<Command>) => Command): () => Command[] {
    const arrange = (lineUp: LineUp, spread: Spread) => () => {
        const action = actionArrange(context.graph(), ids, lineUp, spread);
        if (action) context.perform(action, t('_lanes.annotation.align', { n: ids.length }));
        else flash(context, say('arranged'));
    };
    const needs = () => alignNeeds(context);
    return () => [
        tool('duplicate', { label: `${tool('duplicate').label}…` }),
        {
            id: 'align', label: say('align'), disabled: needs, items: () => (['left', 'middle', 'right'] as LineUp[]).map(to => ({
                id: `align-${to}`, label: t(`_lanes.shape.align.by.${to}`), run: arrange(to, 'none')
            }))
        },
        {
            id: 'distribute', label: say('distribute'), disabled: () => needs() ?? (ids.length > 2 ? null : say('needs_three')),
            items: () => (['gaps', 'middles'] as Spread[]).map(by => ({ id: `distribute-${by}`, label: t(`_lanes.shape.align.spreads.${by}`), run: arrange('none', by) }))
        }
    ];
}

/** Adding what was clicked to the relation that is open, unless it is in it already */
function openRelationItems(context: iD.Context, ids: EntityId[]): () => Command[] {
    const target = ids.length ? addTarget(context) : null;
    if (!target?.ids.length) return () => [];
    return () => [{
        id: 'add-to-relation', label: say('add_to_relation'), detail: relationName(target.relation),
        lit: on => utilHighlightEntities([target.relation.id], on, context), run: () => addSelected(context)
    }];
}

/** For a member of a route: the route, its place in it, and whether the route is in one piece */
function routeItems(context: iD.Context, entity: OsmEntity): () => Command[] {
    const routes = (context.graph().parentRelations(entity) as osmRelation[]).filter(relation => relation.tags.type === 'route');
    const itemsFor = (id: RelationId): Command[] => {
        const relation = context.graph().hasEntity(id) as osmRelation | undefined;
        if (!relation) return [];
        const at = relation.members.findIndex(member => member.id === entity.id);
        const move = (by: 1 | -1) => () => context.perform(actionMoveMember(id, at, at + by), t('operations.reorder_members.annotation'));
        const place = say('member', { n: at + 1, of: relation.members.length });
        return [
            { id: `route-${id}`, label: say('select_route'), detail: utilDisplayName(relation), lit: on => utilHighlightEntities([id], on, context), run: () => context.enter(modeSelect(context, [id])) },
            { id: `route-up-${id}`, label: say('route_up'), detail: place, disabled: () => (at > 0 ? null : say('first_member')), run: move(-1) },
            { id: `route-down-${id}`, label: say('route_down'), detail: place, disabled: () => (at < relation.members.length - 1 ? null : say('last_member')), run: move(1) },
            {
                id: `route-remove-${id}`, label: say('route_remove'), run: () => context.perform((graph: iD.Graph) => {
                    // (it can be a member more than once: a road used there and back)
                    let g = graph;
                    for (let i = relation.members.length - 1; i >= 0; i--) if (relation.members[i].id === entity.id) g = actionDeleteMember(id, i)(g);
                    return g;
                }, t('operations.delete_member.annotation', { n: 1 }))
            },
            { id: `route-gaps-${id}`, label: say('route_gaps'), run: () => checkGaps(context, id) }
        ];
    };
    return () => (routes.length === 1 ? itemsFor(routes[0].id) : routes.map(route => ({
        id: `route-of-${route.id}`, label: utilDisplayName(route) || route.id, items: () => itemsFor(route.id)
    })));
}

/** Says whether a route is in one piece, and goes to the nearest end of a piece apart from the rest */
export function checkGaps(context: iD.Context, id: RelationId) {
    const graph = context.graph();
    const { pieces, missing } = routePieces(graph, graph.entity(id) as osmRelation);
    const n = pieces.flat().length;
    const says = pieces.length > 1 ? say('gaps', { n: pieces.length }) : say('no_gaps', { n });
    flash(context, missing ? `${says} ${say('gaps_missing', { n: missing })}` : says);
    if (pieces.length < 2) return;
    const apart = pieces[pieces.length - 1];
    const end = pieceEnd(graph, apart, pieces.slice(0, -1).flat());
    if (end) context.map().centerZoomEase(end.loc, Math.max(18, context.map().zoom()));
    utilHighlightEntities(apart, true, context);
    setTimeout(() => utilHighlightEntities(apart, false, context), 4000);
}

function emptyMap(context: iD.Context, click: MenuClick, take: (...ids: string[]) => Command[], here: (id: ToolID, label: string) => Command): () => Command[] {
    const add = (geometry: 'point' | 'line' | 'area', key: string): Command => ({
        id: `add-${geometry}`, label: say(`add_${geometry}`), key,
        run: () => {
            const mode = { point: modeAddPoint, line: modeAddLine, area: modeAddArea }[geometry] as (c: iD.Context, m: object) => unknown;
            context.enter(mode(context, { title: '', button: geometry, preset: presetManager.item(geometry) }) as never);
            pressOnMap(context, click.loc);
        }
    });
    const [lon, lat] = click.loc;
    const coordinates = `${lat.toFixed(6)}, ${lon.toFixed(6)}`;
    const server = (context.connection() as unknown as { getUrlRoot?(): string } | undefined)?.getUrlRoot?.();
    return () => [
        add('point', '1'), add('line', '2'), add('area', '3'),
        here('building', say('building_here')),
        ...take('paste'),
        here('measure', say('measure_here')),
        {
            id: 'coordinates', label: say('copy_coordinates'), detail: coordinates,
            run: () => {
                navigator.clipboard?.writeText(coordinates).catch(() => flash(context, coordinates));
            }
        },
        ...(server ? [{
            id: 'open_server', label: say('open_server', { server: new URL(server).host.replace(/^www\./, '') }),
            href: `${server}/#map=${Math.round(context.map().zoom())}/${lat.toFixed(5)}/${lon.toFixed(5)}`
        }] : [])
    ];
}
